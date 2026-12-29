"""Audit a staged app, portable directory or source/portable ZIP before release.

Only counts and relative file names are printed. Private values never enter output.
"""
from __future__ import annotations

import argparse
import hashlib
import json
import re
from pathlib import Path, PurePosixPath, PureWindowsPath
import stat
import zipfile
import sys
sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'server'))
from asset_graph import audit_assets

TEXT_EXTENSIONS = {'.json', '.py', '.js', '.cjs', '.mjs', '.ts', '.tsx', '.md', '.html',
                   '.css', '.map', '.toml', '.yaml', '.yml', '.txt', '.bat', '.ps1', '.webmanifest', '.svg', '._pth'}
PYTHON_PIN = json.loads(Path(__file__).with_name('python-runtime.json').read_text(encoding='utf-8'))
FORBIDDEN_PARTS = {'.claude', '.codex', '.gemini', '.qwen', '.grok', '.agents', '.git',
                   '.playwright-cli', '.audit-tmp', '__pycache__', 'output', 'private'}
FORBIDDEN_FILES = {'config.json', 'connections.json', '_remote.json', 'auth.json', 'ai-console-mcp-oauth.json', '.env', '.graphify-project.json',
                   'graphify-boot.md', 'gemini.md'}
QUICK_FILES = ('快速安裝.cmd', '快速啟動.cmd', 'scripts/quick-install.ps1',
               'scripts/quick-launch.ps1', 'scripts/quick-payload.ps1', 'scripts/setup-devspace.ps1',
               'scripts/quick-start.json', 'docs/install-and-run.md', 'docs/quick-start.md',
               'docs/devspace-desktop.md', 'docs/chatgpt-conversation-workflow.md')


def _parts(name: str) -> tuple[str, ...]:
    return PurePosixPath(name.replace('\\', '/')).parts


def forbidden_path(name: str) -> bool:
    parts = tuple(part.casefold() for part in _parts(name))
    if not parts or '..' in parts or name.startswith(('/', '\\')) or PureWindowsPath(name).drive:
        return True
    # Dependency manifests and reference docs are not host configuration.
    dependency = 'node_modules' in parts
    if any(part in FORBIDDEN_PARTS for part in parts):
        return True
    if parts[-1] in FORBIDDEN_FILES or parts[-1].endswith(('.log', '.pyc', '.local', '.bak')):
        return True
    joined = '/'.join(parts)
    if any(fragment in joined for fragment in ('dist/data/', 'public/data/', 'dispatch-log/')):
        return True
    if not dependency and 'node_modules' not in parts and parts[-1].startswith('.env'):
        return True
    return False


def contents(path: Path):
    if path.is_dir():
        for file in sorted(path.rglob('*')):
            relative = file.relative_to(path).as_posix()
            if file.is_symlink() or getattr(file, 'is_junction', lambda: False)():
                yield relative, b'', True
            elif file.is_file():
                yield relative, file.read_bytes(), False
    else:
        with zipfile.ZipFile(path) as archive:
            for entry in archive.infolist():
                if not entry.is_dir():
                    yield entry.filename, archive.read(entry), stat.S_ISLNK(entry.external_attr >> 16)


def audit(path: Path, kind: str, version: str, private_home: str | None = None,
          pairing_secret: bytes = b'') -> dict:
    home = private_home or str(Path.home())
    variants = {home, home.replace('\\', '/'), home.replace('\\', '\\\\')}
    needles = [value.casefold().encode('utf-8') for value in variants if len(value) > 5]
    files = {}
    asset_data = {}
    asset_receipt = None
    file_hashes = {}
    payload_manifests = {}
    runtime_hashes = {}
    runtime_metadata = {}
    folded_paths = set()
    issues = []
    total = 0
    for name, data, linked in contents(path):
        total += len(data)
        folded = '/'.join(_parts(name)).casefold()
        if folded in folded_paths:
            issues.append({'file': name, 'rule': 'duplicate-entry'})
        folded_paths.add(folded)
        files[name] = len(data)
        file_hashes[name] = hashlib.sha256(data).hexdigest()
        if name.endswith(('dist/index.html', 'dist/asset-manifest.json', 'dist/static-files.json')) and len(data) <= 524288:
            asset_data[name] = data
        if name.endswith('quick-payload.json'):
            try:
                payload_manifests[name] = json.loads(data)
            except (ValueError, UnicodeError):
                payload_manifests[name] = None
        if '/runtime/python/' in '/' + name:
            runtime_hashes[name] = hashlib.sha256(data).hexdigest()
            if name.endswith('/runtime.json'):
                try:
                    runtime_metadata[name] = json.loads(data)
                except (ValueError, UnicodeError):
                    runtime_metadata[name] = None
        if linked or forbidden_path(name):
            issues.append({'file': name, 'rule': 'private-or-linked-path'})
        if pairing_secret and pairing_secret in data:
            issues.append({'file': name, 'rule': 'pairing-secret'})
        if PurePosixPath(name).suffix.casefold() in TEXT_EXTENSIONS:
            lowered = data.lower()
            if any(needle in lowered for needle in needles):
                issues.append({'file': name, 'rule': 'host-absolute-path'})
    prefix = ''
    quick_version = bool(re.fullmatch(r'\d+\.\d+\.\d+', version)) and tuple(map(int, version.split('.'))) >= (1, 5, 1)
    if kind == 'bootstrap':
        quick_matches = [name for name in files if name.endswith('scripts/quick-start.json')]
        if len(quick_matches) != 1:
            issues.append({'file': 'scripts/quick-start.json', 'rule': 'missing-or-ambiguous-quick-manifest'})
        else:
            quick_prefix = quick_matches[0][:-len('scripts/quick-start.json')]
            expected = {quick_prefix + name for name in (*QUICK_FILES, 'LICENSE')}
            for name in sorted(expected - files.keys()):
                issues.append({'file': name, 'rule': 'missing-quick-start-file'})
            for name in sorted(files.keys() - expected):
                issues.append({'file': name, 'rule': 'unexpected-bootstrap-file'})
        matches = []
    elif kind == 'windows':
        matches = [name for name in files if name.endswith('resources/app/package.json')]
    elif kind == 'source':
        matches = [name for name in files if name.endswith('/package.json') and len(_parts(name)) == 2]
        if not matches and 'package.json' in files:
            matches = ['package.json']
    else:
        matches = ['package.json'] if 'package.json' in files else []
    if kind == 'bootstrap':
        pass
    elif len(matches) != 1:
        issues.append({'file': 'package.json', 'rule': 'missing-or-ambiguous-app-manifest'})
    else:
        manifest_name = matches[0]
        prefix = manifest_name[:-len('package.json')]
        manifest = next(data for name, data, _ in contents(path) if name == manifest_name)
        if json.loads(manifest).get('version') != version:
            issues.append({'file': manifest_name, 'rule': 'wrong-version'})
        required = ['server/api.py', 'server/ai_connections.py', 'server/setup_catalog.py',
                    'server/devspace_console.py',
                    'electron/main.cjs', 'scripts/find-python.cjs']
        if tuple(map(int, version.split('.'))) >= (1, 6, 0):
            required += ['electron/opencode.cjs', 'electron/devspace-mcp-bridge.cjs']
        if tuple(map(int, version.split('.'))) >= (1, 8, 0):
            required += ['electron/startup.cjs', 'licenses-ai-office-MIT.txt']
        if tuple(map(int, version.split('.'))) >= (2, 0, 0):
            required += ['server/asset_graph.py', 'server/connectors/__init__.py', 'server/connectors/base.py',
                         'server/connectors/registry.py', 'tools/index_snapshot.py', 'electron/preview.cjs',
                         'server/work_state.py', 'server/work_terminal_evidence.py', 'docs/bridge-compatibility.md']
            if kind != 'source':
                try:
                    asset_receipt = audit_assets(prefix, files, file_hashes, asset_data)
                except ValueError as error:
                    issues.append({'file': 'dist/', 'rule': 'asset-audit', 'reason': str(error)[:80]})
        if kind != 'source':
            required += ['dist/index.html', 'dist/m/manifest.webmanifest',
                         'node_modules/node-pty/prebuilds/win32-x64/conpty.node']
        else:
            required += ['src/mobile/MobileApp.tsx', 'src/pages/Home.tsx']
        for relative in required:
            if prefix + relative not in files:
                issues.append({'file': relative, 'rule': 'missing-runtime-file'})
        if quick_version and kind in ('source', 'windows'):
            quick_prefix = prefix[:-len('resources/app/')] if kind == 'windows' else prefix
            for relative in QUICK_FILES:
                if quick_prefix + relative not in files:
                    issues.append({'file': relative, 'rule': 'missing-quick-start-file'})
            if kind == 'windows':
                payload_name = quick_prefix + 'quick-payload.json'
                payload = payload_manifests.get(payload_name)
                expected_files = {name for name in files if name != payload_name}
                seen_files = set()
                valid = isinstance(payload, dict) and type(payload.get('schemaVersion')) is int and payload.get('schemaVersion') == 1 and payload.get('version') == version and isinstance(payload.get('files'), list)
                if valid:
                    for row in payload['files']:
                        if not isinstance(row, dict) or not isinstance(row.get('path'), str):
                            valid = False
                            break
                        full = quick_prefix + row['path']
                        if (forbidden_path(row['path']) or full in seen_files or type(row.get('size')) is not int
                                or row.get('size') != files.get(full) or row.get('sha256') != file_hashes.get(full)):
                            valid = False
                            break
                        seen_files.add(full)
                if not valid or seen_files != expected_files:
                    issues.append({'file': payload_name, 'rule': 'payload-manifest-mismatch'})
        if kind != 'source':
            runtime_prefix = prefix + 'runtime/python/'
            expected = {runtime_prefix + name for name in PYTHON_PIN['files']}
            metadata_name = runtime_prefix + 'runtime.json'
            expected.add(metadata_name)
            present = {name for name in files if name.startswith(runtime_prefix)}
            for name in sorted(expected - present):
                issues.append({'file': name, 'rule': 'missing-python-runtime-file'})
            for name in sorted(present - expected):
                issues.append({'file': name, 'rule': 'unexpected-python-runtime-file'})
            if runtime_metadata.get(metadata_name) != PYTHON_PIN:
                issues.append({'file': metadata_name, 'rule': 'python-runtime-metadata-mismatch'})
            for name, digest in PYTHON_PIN['files'].items():
                full = runtime_prefix + name
                if full in present and runtime_hashes.get(full) != digest:
                    issues.append({'file': full, 'rule': 'python-runtime-integrity-mismatch'})
    if kind == 'bootstrap' or (quick_version and kind in ('source', 'windows')):
        manifests = [(name, data) for name, data, _ in contents(path) if name.endswith('scripts/quick-start.json')]
        if len(manifests) == 1:
            try:
                quick = json.loads(manifests[0][1])
                valid = (quick.get('version') == version and quick.get('repository') == 'mars-tw/ai-console'
                         and quick.get('asset') == f'ai-console-win32-x64-v{version}.zip')
            except (ValueError, AttributeError):
                valid = False
            if not valid:
                issues.append({'file': manifests[0][0], 'rule': 'invalid-quick-manifest'})
        else:
            issues.append({'file': 'scripts/quick-start.json', 'rule': 'missing-or-ambiguous-quick-manifest'})
    digest = None
    if path.is_file():
        hasher = hashlib.sha256()
        with path.open('rb') as stream:
            for chunk in iter(lambda: stream.read(1024 * 1024), b''):
                hasher.update(chunk)
        digest = hasher.hexdigest()
    return {'ok': not issues, 'kind': kind, 'version': version, 'files': len(files),
            'bytes': total, 'suspicious': len(issues), 'issues': issues,
            'sha256': digest, 'frontend': asset_receipt}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('path', type=Path)
    parser.add_argument('--kind', choices=('source', 'stage', 'windows', 'bootstrap'), required=True)
    parser.add_argument('--version', required=True)
    parser.add_argument('--check-local-pairing', action='store_true',
                        help='Check the current app pairing secret in memory; never print it')
    args = parser.parse_args()
    # Only the explicitly requested release check reads the app pairing store.
    # Unit tests and ordinary artifact checks never touch live pairing state.
    pairing = b''
    if args.check_local_pairing:
        remote = Path.home() / 'ai-hub' / 'dispatch-log' / '_remote.json'
        if remote.is_file():
            try:
                token = json.loads(remote.read_text(encoding='utf-8')).get('token', '')
                if isinstance(token, str) and len(token) >= 20:
                    pairing = token.encode('utf-8')
            except (OSError, ValueError):
                raise RuntimeError('Cannot read app pairing state for the release leak check') from None
    result = audit(args.path.resolve(strict=True), args.kind, args.version, pairing_secret=pairing)
    print(json.dumps(result, ensure_ascii=True))
    raise SystemExit(0 if result['ok'] else 1)


if __name__ == '__main__':
    main()
