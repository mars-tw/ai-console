"""Smoke-test two built desktop packages in disposable profiles on Windows.

No installation, new shortcut, persistent setting, provider request or remote
connection is needed. Only handles started by this process can be closed.
"""
from __future__ import annotations

import argparse
import ctypes
from ctypes import wintypes
import hashlib
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
import os
from pathlib import Path
import socket
import subprocess
import tempfile
import threading
import time
from urllib.request import build_opener, ProxyHandler, Request

CLIENT = build_opener(ProxyHandler({}))


def digest(file):
    with file.open('rb') as handle:
        h = hashlib.sha256()
        for block in iter(lambda: handle.read(1024 * 1024), b''):
            h.update(block)
        return h.hexdigest()


def verify_inventory(root):
    manifest = root / 'quick-payload.json'
    payload = json.loads(manifest.read_bytes())
    assert payload['schemaVersion'] == 1
    actual = set()
    for row in payload['files']:
        file = root / row['path']
        assert file.resolve().is_relative_to(root) and file.is_file() and not file.is_symlink()
        assert row['path'] not in actual and file.stat().st_size == row['size'] and digest(file) == row['sha256']
        actual.add(row['path'])
    assert {'AI控制台.exe', 'resources/app/server/api.py', 'resources/app/runtime/python/python.exe'} <= actual
    return {'version': payload['version'], 'files': len(actual), 'payloadSha256': digest(manifest),
            'executableSha256': digest(root / 'AI控制台.exe')}


def port_free(port):
    with socket.socket() as sock:
        try:
            sock.bind(('127.0.0.1', port))
            return True
        except OSError:
            return False


def wait_for(check, timeout=35):
    until = time.monotonic() + timeout
    while time.monotonic() < until:
        if check():
            return
        time.sleep(.12)
    raise RuntimeError('Desktop check timed out')


def own_windows(process, close=False):
    if process.poll() is not None:
        return
    user32 = ctypes.WinDLL('user32', use_last_error=True)
    callback = ctypes.WINFUNCTYPE(wintypes.BOOL, wintypes.HWND, wintypes.LPARAM)
    user32.GetWindowThreadProcessId.argtypes = (wintypes.HWND, ctypes.POINTER(wintypes.DWORD))
    user32.ShowWindowAsync.argtypes = (wintypes.HWND, ctypes.c_int)
    user32.PostMessageW.argtypes = (wintypes.HWND, wintypes.UINT, wintypes.WPARAM, wintypes.LPARAM)
    user32.GetClassNameW.argtypes = (wintypes.HWND, wintypes.LPWSTR, ctypes.c_int)
    @callback
    def visit(window, _):
        pid = wintypes.DWORD()
        user32.GetWindowThreadProcessId(window, ctypes.byref(pid))
        if pid.value == process.pid and process.poll() is None:
            cls = ctypes.create_unicode_buffer(128)
            user32.GetClassNameW(window, cls, 128)
            if cls.value == 'Chrome_WidgetWin_1':
                if close:
                    user32.PostMessageW(window, 0x0010, 0, 0)
                else:
                    user32.ShowWindowAsync(window, 0)
        return True
    user32.EnumWindows(visit, 0)


def read_health(port):
    try:
        with CLIENT.open(f'http://127.0.0.1:{port}/api/health', timeout=1) as reply:
            return json.loads(reply.read(8192))
    except (OSError, ValueError):
        return {}


def desktop(root, home, *, conflict=False, previous=False):
    home.mkdir()
    app = root / 'resources' / 'app'
    runtime = app / 'runtime' / 'python' / 'python.exe'
    env = {**os.environ, 'HOME': str(home), 'USERPROFILE': str(home), 'APPDATA': str(home / 'roaming'),
           'LOCALAPPDATA': str(home / 'local'), 'TEMP': str(home), 'TMP': str(home),
           'DEVSPACE_CONFIG_DIR': str(home / 'devspace')}
    for key in list(env):
        if key.startswith('AI_CONSOLE_') or key in {'ELECTRON_RUN_AS_NODE', 'NODE_OPTIONS'}:
            del env[key]
    for folder in ('roaming', 'local'):
        (home / folder).mkdir()
    port = 5177 if previous else 5187
    logfile = home / ('ai-console-launch.log' if previous else 'ai-console-preview.log')
    options = subprocess.STARTUPINFO()
    options.dwFlags |= subprocess.STARTF_USESHOWWINDOW
    options.wShowWindow = 0
    run = dict(cwd=root, env=env, stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL,
               stderr=subprocess.DEVNULL, startupinfo=options, creationflags=subprocess.CREATE_NO_WINDOW)
    # Older releases leave the backend running. Own that exact child in the
    # test so a previous-version smoke never touches any pre-existing process.
    original_server = None
    process = None
    try:
        if previous:
            assert port_free(port)
            original_server = subprocess.Popen([str(runtime), '-B', '-X', 'utf8', str(app / 'server/api.py')], **run)
            wait_for(lambda: original_server.poll() is None and read_health(port).get('ok') is True)
        elif not conflict:
            assert port_free(port)
        start = time.monotonic()
        process = subprocess.Popen([str(root / 'AI控制台.exe'), '--user-data-dir=' + str(home / 'desktop'),
                                    '--disable-gpu', '--disable-background-networking', '--no-first-run'], **run)
        def ready():
            if process.poll() is not None:
                raise RuntimeError('Unexpected desktop exit')
            own_windows(process)
            message = logfile.read_text(encoding='utf-8') if logfile.is_file() else ''
            if '改顯示錯誤畫面' in message and not conflict:
                raise RuntimeError('Desktop rejected its own startup')
            return ('改顯示錯誤畫面' if conflict else '畫面載入成功') in message
        wait_for(ready)
        elapsed = round((time.monotonic() - start) * 1000)
        if conflict:
            assert '畫面載入成功' not in logfile.read_text(encoding='utf-8')
        else:
            response = read_health(port)
            assert response.get('ok') is True
            if not previous:
                assert response.get('version') == '2.0.0'
                assert response['serverCodeSha256'] == digest(app / 'server/api.py')
                assert response['appRootHash'] == hashlib.sha256(os.path.normcase(str(app.resolve())).encode()).hexdigest()
                request = Request(f'http://127.0.0.1:{port}/api/connectivity',
                                  headers={'Referer': f'http://127.0.0.1:{port}/?view=connections'})
                with CLIENT.open(request, timeout=5) as reply:
                    summary = json.loads(reply.read())
                assert summary['ok'] and summary['remote']['enabled'] is False and len(summary['tools']) == 7
                assert port_free(5188)
        return {'loaded': not conflict, 'conflictRejected': conflict, 'elapsedMs': elapsed}
    finally:
        if process and process.poll() is None:
            own_windows(process, close=True)
            try:
                process.wait(timeout=12)
            except subprocess.TimeoutExpired:
                process.terminate()
                process.wait(timeout=5)
                raise RuntimeError('Window did not close normally')
        if original_server and original_server.poll() is None:
            original_server.terminate()
            original_server.wait(timeout=10)


def check(candidate, previous):
    if os.name != 'nt':
        raise RuntimeError('Windows required')
    assert candidate != previous and all(port_free(port) for port in (5177, 5187, 5188))
    new_info, old_info = verify_inventory(candidate), verify_inventory(previous)
    assert new_info['version'] == '2.0.0' and old_info['version'] == '1.6.0'
    result = {'candidate': new_info, 'previous': old_info}
    with tempfile.TemporaryDirectory(prefix='ac-windows-startup-') as tmp:
        base = Path(tmp)
        result['coldStart'] = desktop(candidate, base / 'first')
        wait_for(lambda: port_free(5187), timeout=6)
        seen = []
        class Other(BaseHTTPRequestHandler):
            def do_GET(self):
                seen.append(self.path)
                self.send_response(200)
                self.end_headers()
                self.wfile.write(b'{"ok":true,"service":"other"}')
            def log_message(self, *_):
                pass
        server = ThreadingHTTPServer(('127.0.0.1', 5187), Other)
        threading.Thread(target=server.serve_forever, daemon=True).start()
        try:
            result['conflict'] = desktop(candidate, base / 'conflict', conflict=True)
            assert seen and set(seen) == {'/api/health'}
            assert read_health(5187).get('service') == 'other'
            result['unrelatedServicePreserved'] = True
        finally:
            server.shutdown()
            server.server_close()
        result['legacyReopen'] = desktop(previous, base / 'previous', previous=True)
        wait_for(lambda: port_free(5177), timeout=6)
        assert verify_inventory(previous) == old_info and verify_inventory(candidate) == new_info
        result.update(originalUnchanged=True, candidateUnchanged=True, portsReleased=True)
    return result


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('candidate', type=Path)
    parser.add_argument('previous', type=Path)
    args = parser.parse_args()
    print(json.dumps(check(args.candidate.resolve(), args.previous.resolve()), indent=2))
