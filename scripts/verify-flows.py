"""Browser integration for an isolated local fixture. No live provider, account or phone."""
from __future__ import annotations

import argparse
import contextlib
import json
import os
from pathlib import Path
import socket
import sys
import tempfile
import threading
from urllib.parse import urlsplit
from urllib.request import Request, build_opener, ProxyHandler
from urllib.error import HTTPError
from unittest import mock

from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]
BASE = 'http://127.0.0.1:5187'
MOBILE = 'http://127.0.0.1:5188'


def run(browser_path=None, app_root=ROOT):
    results = {}
    with tempfile.TemporaryDirectory(prefix='ac-ui-fixture-') as folder, contextlib.ExitStack() as stack:
        home = Path(folder)
        stack.enter_context(mock.patch.dict(os.environ, {
            'HOME': folder, 'USERPROFILE': folder, 'AI_CONSOLE_PREVIEW': '1',
            'DEVSPACE_CONFIG_DIR': str(home / 'config'), 'APPDATA': str(home / 'roaming')}))
        sys.path.insert(0, str(app_root / 'server'))
        import api
        from ai_connections import AIConnections
        from devspace_console import DevSpaceConsole
        assert api.PREVIEW and api.PORT == 5187 and api.REMOTE_PORT == 5188 and api.PREVIEW_HOME.is_relative_to(home)
        assert api.APP_ROOT == app_root
        # Never use the machine's actual network, account state or index.
        api._tailscale_ip = lambda: '127.0.0.1'
        api.DATA_DIR = home / 'data'
        api.INDEX_JSON = api.DATA_DIR / 'index.json'
        api._DEVSPACE_CONSOLE = DevSpaceConsole(env={'PATH': ''}, home=home)
        api._DEVSPACE_CONSOLE._health = lambda _: False
        calls = []

        def provider(method, url, headers, body, *limits):
            assert method == 'POST' and urlsplit(url).hostname in ('a.example.org', 'b.example.org')
            calls.append((urlsplit(url).hostname, body['messages']))
            return 200, {'choices': [{'message': {'role': 'assistant', 'content': 'Fixture reply ' + str(len(calls))}}]}

        api._AI_CONNECTIONS = AIConnections(home / 'connections.json', env={'AI_CONSOLE_PREVIEW': '1'}, transport=provider)
        for n in (api.PORT, api.REMOTE_PORT):
            with socket.socket() as probe:
                probe.bind(('127.0.0.1', n))
        registry = home / 'ai-hub' / 'dispatch-log' / '_registry.json'
        registry.parent.mkdir(parents=True)
        log = registry.parent / '20261104-120000_codex.log'
        log.write_text("You've hit your usage limit.", encoding='utf-8')
        registry.write_text(json.dumps([{'id': '20261104-120000', 'tool': 'codex', 'task': 'Fixture order',
            'started': '20261104-120000', 'mode': 'headless', 'log': str(log)}]), encoding='utf-8')
        api.Handler.REGISTRY = registry
        api.Handler.DISPATCHES = []
        srv = api.SingleInstanceServer(('127.0.0.1', api.PORT), api.Handler)
        threading.Thread(target=srv.serve_forever, daemon=True).start()
        stack.callback(srv.server_close)
        stack.callback(srv.shutdown)
        stack.callback(lambda: api._remote_stop(forget=True))
        pw = stack.enter_context(sync_playwright())
        browser = pw.chromium.launch(executable_path=browser_path, args=['--disable-gpu', '--disable-background-networking'])
        stack.callback(browser.close)
        context = browser.new_context(locale='zh-TW', viewport={'width': 1280, 'height': 900}, service_workers='block')
        page = context.new_page()
        page.set_default_timeout(8500)
        errors, requests = [], []
        page.on('pageerror', lambda e: errors.append(str(e)))
        page.on('request', lambda req: requests.append((req.method, urlsplit(req.url).path)))
        def only_local(route):
            if urlsplit(route.request.url).netloc in ('127.0.0.1:5187', '127.0.0.1:5188'):
                return route.continue_()
            return route.abort()
        context.route('**/*', only_local)

        def go(title):
            page.keyboard.press('Control+k')
            page.locator('.cc-item').filter(has=page.get_by_text(title, exact=True)).click()

        page.goto(BASE + '/?view=connections')
        page.get_by_text('尚未加入', exact=True).wait_for()
        page.wait_for_function("document.querySelector('.cc-board-head span')?.textContent.includes(':')")
        assert [key for key in sorted(requests) if key[1].startswith('/api/')] == [
            ('GET', '/api/connectivity'), ('GET', '/api/devspace/summary')]
        scripts = set(url for method, url in requests if url.endswith('.js'))
        results['initialJsBytes'] = sum((app_root / 'dist' / url.lstrip('/')).stat().st_size for url in scripts)
        assert results['initialJsBytes'] < 500000
        print('Opening the profile import and export workflow', flush=True)
        go('問答服務設定')
        page.get_by_text('匯入與匯出連線設定', exact=True).click()
        picker = page.locator('input[type=file]')
        def select_profile(rows):
            body = {'version': 1, 'language': 'en', 'connections': rows}
            picker.set_input_files({'name': 'fixture.json', 'mimeType': 'application/json',
                                    'buffer': json.dumps(body).encode()})
        rows = [{'type': 'openai-compatible', 'label': name.upper(), 'model': 'fixture',
                 'baseUrl': 'https://' + name + '.example.org/v1'} for name in ('a', 'b')]
        select_profile([{**rows[0], 'apiKey': 'not-a-key'}])
        page.locator('details [role=alert]').wait_for()
        select_profile(rows)
        page.get_by_text('確認匯入', exact=True).click()
        page.get_by_text('匯出 2 個連線', exact=True).wait_for()
        assert not calls
        with page.expect_download() as item:
            page.get_by_text('匯出 2 個連線', exact=True).click()
        downloaded = json.loads(item.value.path().read_bytes())
        assert downloaded == {'version': 1, 'language': 'zh-TW', 'connections': rows}
        select_profile([rows[0]])
        page.get_by_text('已有相同名稱，請改名後另存。', exact=True).wait_for()
        assert page.get_by_text('確認匯入', exact=True).is_disabled()
        page.get_by_text('取消', exact=True).click()
        results['profileTransfer'] = True
        print('Checking isolated transcripts, previews and explicit quotes', flush=True)
        go('問 AI')
        service = page.locator('#ask-connection')
        box = page.locator('textarea')
        service.select_option(label='A')
        box.fill('First service material')
        page.get_by_text('送出問題', exact=True).click()
        page.get_by_text('Fixture reply 1', exact=True).wait_for()
        service.select_option(label='B')
        box.fill('Independent conversation')
        page.get_by_text('送出問題', exact=True).click()
        page.get_by_text('Fixture reply 2', exact=True).wait_for()
        assert len(calls[1][1]) == 2 and 'First service material' not in json.dumps(calls[1][1])
        page.get_by_text('從其他服務另選引用背景', exact=True).click()
        page.locator('details input[type=checkbox]').first.check()
        box.fill('Use the quote')
        page.get_by_text('查看將送出的內容', exact=True).click()
        assert page.locator('details ol li').count() == 5
        page.get_by_text('送出問題', exact=True).click()
        page.get_by_text('Fixture reply 3', exact=True).wait_for()
        assert len(calls) == 3 and len(calls[2][1]) == 5
        assert 'First service material' in json.dumps(calls[2][1]) and 'Fixture reply 1' not in json.dumps(calls[2][1])
        assert [name for name, _ in calls] == ['a.example.org', 'b.example.org', 'b.example.org']
        results['providerIsolation'] = True
        print('Checking skill fingerprint and read-only mode', flush=True)
        go('AI 技能')
        page.locator('input[name=starter-skill]').first.check()
        page.get_by_text('下一步：安全預覽', exact=True).click()
        page.locator('input[name=skill-install-target]:enabled').first.check()
        page.get_by_text('下一步：最後確認', exact=True).click()
        page.get_by_text('SHA-256', exact=True).wait_for()
        assert page.get_by_role('button', name='預覽版不安裝技能').is_disabled()
        assert ('POST', '/api/skills/import') not in requests
        results['skillReview'] = True
        print('Checking history and snapshot receipts', flush=True)
        go('工作心智圖')
        page.locator('[data-wm-node="tool:id:codex"]').click()
        page.get_by_role('button', name='查看工作紀錄').first.click()
        page.get_by_text('Fixture order', exact=True).wait_for()
        page.get_by_text('回執 · rcpt-', exact=False).wait_for()
        results['historyLink'] = True
        print('Checking phone shell, scoped assets, token rotation and revocation', flush=True)
        go('手機配對')
        page.get_by_text('開啟遙控', exact=True).click()
        page.locator('dialog img').wait_for()
        token = api._REMOTE['token']
        assert token and token not in page.locator('body').inner_text()
        def get_token_reply(path, value):
            req = Request(MOBILE + path, headers={'Authorization': 'Bearer ' + value})
            try:
                with build_opener(ProxyHandler({})).open(req, timeout=5) as response:
                    return response.status
            except HTTPError as failure:
                return failure.code
        assert get_token_reply('/api/dispatches', token) == 200
        for path in ['/api/remote', '/api/connectivity', '/api/devspace/summary', '/api/skills', '/data/index.json']:
            assert get_token_reply(path, token) == 403
        phone = context.new_page()
        phone.set_viewport_size({'width': 390, 'height': 844})
        phone.set_default_timeout(6000)
        phone.on('pageerror', lambda e: errors.append(str(e)))
        phone.goto(MOBILE + '/m/#t=' + token)
        phone.get_by_text('AI 控制台 遙控', exact=True).wait_for()
        assert token not in phone.url
        phone.close()
        page.on('dialog', lambda d: d.accept())
        page.get_by_text('換一把 token', exact=True).click()
        page.locator('dialog img').wait_for()
        replacement = api._REMOTE['token']
        assert replacement and replacement != token
        assert get_token_reply('/api/dispatches', token) == 401
        assert get_token_reply('/api/dispatches', replacement) == 200
        page.get_by_text('關閉並作廢 token', exact=True).click()
        page.get_by_text('開啟遙控', exact=True).wait_for()
        assert api._REMOTE['server'] is None and not api._REMOTE['token']
        assert not api.REMOTE_FILE.exists()
        assert not errors, errors
        results['phoneLoopback'] = True
        results['realPhone'] = False
        results['realCloud'] = False
        return results


if __name__ == '__main__':
    args = argparse.ArgumentParser(description=__doc__)
    args.add_argument('--browser', default=None, help='Existing Playwright Chromium binary')
    args.add_argument('--app-root', type=Path, default=ROOT)
    cli = args.parse_args()
    print(json.dumps(run(cli.browser, cli.app_root.resolve()), sort_keys=True))
