"""Verify an installed DevSpace CLI against a disposable loopback workspace.

This does not authorize an owner, invoke a model, touch the user's .devspace
directory or turn a health check into evidence of a ChatGPT conversation.
"""
from __future__ import annotations

import argparse
import json
import os
from pathlib import Path
import secrets
import socket
import sys
import tempfile
from urllib.error import HTTPError
from urllib.request import build_opener, ProxyHandler, Request

ROOT = Path(__file__).resolve().parents[1]


def verify(cli: Path, app_root=ROOT):
    sys.path.insert(0, str(app_root / 'server'))
    from devspace_console import DevSpaceConsole
    manifest = json.loads((cli.parent.parent / 'package.json').read_bytes())
    if manifest.get('name') != '@waishnav/devspace' or not cli.is_file():
        raise ValueError('Expected the installed DevSpace CLI')
    with tempfile.TemporaryDirectory(prefix='ac-devspace-integration-') as scratch:
        home = Path(scratch)
        workspace = home / 'sample-project'
        workspace.mkdir()
        config = home / '.devspace'
        config.mkdir()
        with socket.socket() as probe:
            probe.bind(('127.0.0.1', 0))
            port = probe.getsockname()[1]
        settings = {'host': '127.0.0.1', 'port': port, 'allowedRoots': [str(workspace)],
                    'stateDir': str(home / 'state'), 'subagents': False}
        name = 'config.jsonc' if '"config.jsonc"' in (cli.parent / 'user-config.js').read_text(encoding='utf-8') else 'config.json'
        (config / name).write_text(json.dumps(settings), encoding='utf-8')
        env = {key: value for key, value in os.environ.items() if key.upper() in {
            'PATH', 'PATHEXT', 'SYSTEMROOT', 'COMSPEC', 'WINDIR', 'PROGRAMFILES', 'PROGRAMFILES(X86)'}}
        env.update({'HOME': str(home), 'USERPROFILE': str(home), 'TEMP': scratch, 'TMP': scratch,
                    'APPDATA': str(home / 'roaming'), 'LOCALAPPDATA': str(home / 'local'),
                    'DEVSPACE_CONFIG_DIR': str(config), 'DEVSPACE_STATE_DIR': str(home / 'state'),
                    'AI_CONSOLE_DEVSPACE_BIN': str(cli), 'DEVSPACE_OAUTH_OWNER_TOKEN': secrets.token_urlsafe(32),
                    'DEVSPACE_SUBAGENTS': 'false', 'DEVSPACE_SKILLS': 'false', 'DEVSPACE_WIDGETS': 'off',
                    'HOST': '127.0.0.1', 'PORT': str(port)})
        console = DevSpaceConsole(env=env, home=home)
        before = console.summary()
        assert before == {'ok': True, 'installed': True, 'configured': True, 'roots': 1, 'running': False}
        assert console.check_workspace({'cwd': str(workspace)}) == {'ok': True}
        assert not console.check_workspace({'cwd': str(home)})['ok']
        opener = build_opener(ProxyHandler({}))
        base = 'http://127.0.0.1:' + str(port)
        try:
            response = console.start()
            if response.get('ok') is not True:
                raise RuntimeError('Local DevSpace startup returned ' + response.get('code', 'unknown'))
            assert response['status']['service']['managed'] and response['status']['service']['running']
            assert console.summary()['running']
            with opener.open(base + '/.well-known/oauth-authorization-server', timeout=6) as r:
                metadata = json.loads(r.read(16384))
                assert all(metadata.get(name, '').startswith(base + '/') for name in ('authorization_endpoint', 'token_endpoint'))
            try:
                with opener.open(Request(base + '/mcp', headers={'Accept': 'text/event-stream'}), timeout=5):
                    raise RuntimeError('Anonymous access was not refused')
            except HTTPError as failure:
                assert failure.code == 401
        finally:
            if console._owned_child() is not None:
                stopped = console.stop()
                assert stopped['ok']
        assert not console.summary()['running']
        return {'ok': True, 'version': manifest['version'], 'service': 'isolated-loopback',
                'started': True, 'stopped': True, 'rootsEnforced': True, 'oauthMetadata': True,
                'anonymousRequestRefused': True, 'ownerLogin': False, 'modelCalled': False}


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--cli', type=Path, required=True)
    parser.add_argument('--app-root', type=Path, default=ROOT)
    options = parser.parse_args()
    print(json.dumps(verify(options.cli.resolve(), options.app_root.resolve())))
