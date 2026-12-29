"""Non-destructive upgrade rehearsal with the real readers at three pinned Git commits."""
from __future__ import annotations

import argparse
import hashlib
import io
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import zipfile

ROOT = Path(__file__).resolve().parents[1]
BASELINES = {
    '1.6.0': '6f2cbc6092c90c6ced40b3ed6b5eb97def380307',
    '1.7.0': 'f696ed16c2ec90e10b98af359c7ab60b1c521c84',
    '1.9.2': '34785a769c5d8452caac35cc06f50b97c5b4c504',
}


def source_snapshot(version, destination, repositories):
    commit = BASELINES[version]
    for repo in repositories:
        probe = subprocess.run(['git', '-C', str(repo), 'cat-file', '-e', commit + '^{commit}'],
                               capture_output=True, timeout=12)
        if probe.returncode == 0:
            break
    else:
        raise RuntimeError('Missing baseline ' + version + '. Supply its local checkout with --repo.')
    archive = subprocess.check_output(['git', '-C', str(repo), 'archive', '--format=zip', commit,
                                       'server', 'tools', 'src/rpg', 'src/pixel', 'src/i18n', 'package.json'],
                                      timeout=45)
    with zipfile.ZipFile(io.BytesIO(archive)) as source:
        for item in source.infolist():
            relative = Path(item.filename)
            if (item.is_dir() or relative.suffix not in ('.py', '.ts') and item.filename != 'package.json'
                    or 'tests' in relative.parts or item.filename.endswith('.test.ts')):
                continue
            target = destination / relative
            if not target.resolve().is_relative_to(destination.resolve()) or item.file_size > 2 * 1024 * 1024:
                raise ValueError('Unsafe baseline member')
            target.parent.mkdir(parents=True, exist_ok=True)
            with target.open('xb') as out:
                out.write(source.read(item))
    if json.loads((destination / 'package.json').read_bytes())['version'] != version:
        raise RuntimeError('Baseline manifest mismatch')


def seed(home, version):
    def save(name, value):
        target = home / name
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_text(json.dumps(value, ensure_ascii=False), encoding='utf-8')

    save('.ai-console/connections.json', {'version': 1, 'connections': [
        {'id': 'alpha', 'type': 'openai-compatible', 'label': '測試服務', 'apiKeyEnv': '',
         'model': 'fixture', 'baseUrl': 'https://api.example.org/v1'}]})
    save('.ai-console/schedules.json', [{'id': 'paused', 'enabled': False, 'kind': 'daily'},
                                        {'id': 'active-fixture', 'enabled': True, 'kind': 'weekly'}])
    save('ai-hub/dispatch-log/_remote.json', {'enabled': True, 'bind': '127.0.0.1', 'token': 'fake-for-local-upgrade-only'})
    save('index/index.json', {'conversations': [
        {'id': version + '-' + str(i), 'tool': 'codex', 'title': 'Test', 'hasMessages': False}
        for i in range({'1.6.0': 2, '1.7.0': 3, '1.9.2': 4}[version])]})
    skill = home / '.codex/skills/migration-example/SKILL.md'
    skill.parent.mkdir(parents=True)
    skill.write_text('---\nname: migration-example\ndescription: Validate a synthetic example.\n---\nRead only.\n', encoding='utf-8')
    save('current.json', {'version': version, 'executable': f'versions/{version}/AI控制台.exe'})


def inventory(home):
    return {p.relative_to(home).as_posix(): hashlib.sha256(p.read_bytes()).hexdigest()
            for p in home.rglob('*') if p.is_file()}


def read_fixture(source, home, inject=False):
    # Always run in a new isolated interpreter. No process, network, service
    # starter or live profile participates in any compatibility readback.
    code = r"""
import sys, json, hashlib
from pathlib import Path
from unittest.mock import patch
root, home = map(Path, sys.argv[1:3])
assert Path.home().resolve() == home.resolve()
sys.path.insert(0, str(root / 'server'))
import api
api.INDEX_JSON = home/'index/index.json'
from ai_connections import AIConnections
with patch.object(api.subprocess, 'Popen', side_effect=AssertionError('no subprocess')), \
     patch.object(api, '_remote_start', side_effect=AssertionError('no remote listener')):
    manager = AIConnections(config_path=home/'.ai-console/connections.json', env={},
                            transport=lambda *args: (_ for _ in ()).throw(AssertionError('no network')))
    before = manager.catalog()
    if sys.argv[3] == 'fail':
        with patch('os.replace', side_effect=OSError('simulated storage loss')):
            result = manager.save({'id': 'new-row', 'type': 'openai-compatible', 'label': 'Extra',
                                   'baseUrl': 'https://extra.example.org/v1', 'model': 'demo'})
        assert not result['ok'] and before == manager.catalog()
    settings = before['connections']
    assert len(settings) == 1 and before['ok'] and settings[0]['credentialStatus'] == 'not_set'
    assert settings[0]['model'] == 'fixture' and settings[0]['label'] == '測試服務'
    assert settings[0]['baseUrl'] == 'https://api.example.org/v1' and not settings[0]['hasKey']
    rows = api._load_index_snapshot()[0]['conversations']
    skills = api._installed_skill_inventory(home)['skills']
    assert any(s['name'] == 'migration-example' and 'codex' in s['installedTargets'] for s in skills)
    pair = api._load_remote()
    assert pair['enabled'] and pair['token'] == 'fake-for-local-upgrade-only'
    schedules = [r['enabled'] for r in api.schedule.load()]
    assert schedules == [False, True]
    print(json.dumps({'connections': len(settings), 'indexRows':len(rows), 'skills':len(skills),
                      'pairingPreserved':True, 'scheduleEnabled': schedules}))
"""
    env = {**os.environ, 'HOME': str(home), 'USERPROFILE': str(home),
           'APPDATA': str(home / 'roaming'), 'LOCALAPPDATA': str(home / 'local')}
    for key in list(env):
        if key.startswith(('AI_CONSOLE_', 'DEVSPACE_')):
            del env[key]
    result = subprocess.run([sys.executable, '-B', '-I', '-X', 'utf8', '-c', code, str(source), str(home),
                             'fail' if inject else 'read'], cwd=home, env=env, timeout=40, capture_output=True)
    if result.returncode:
        raise RuntimeError('Synthetic reader failed: ' + result.stderr.decode('utf-8', 'replace')[-600:])
    return json.loads(result.stdout)


def verify_upgrade(repositories=(), candidate=ROOT):
    rows = []
    with tempfile.TemporaryDirectory(prefix='ai-console-upgrade-') as scratch:
        for version, commit in BASELINES.items():
            source = Path(scratch) / version / 'baseline'
            home = Path(scratch) / version / 'fixture'
            source_snapshot(version, source, (ROOT, *repositories))
            seed(home, version)
            unchanged = inventory(home)
            before = read_fixture(source, home)
            after = read_fixture(candidate, home)
            if before != after or unchanged != inventory(home):
                raise RuntimeError('Upgrade readback failed: ' + version)
            failed = read_fixture(candidate, home, inject=True)
            reopened = read_fixture(source, home)
            if failed != before or reopened != before or inventory(home) != unchanged:
                raise RuntimeError('Reopen after interrupted save failed: ' + version)
            saves = json.loads(subprocess.check_output(['node', str(ROOT / 'scripts/verify-saves.cjs'),
                                                         str(source)], cwd=ROOT, timeout=40))
            rows.append({'baseline': version, 'commit': commit, **after, 'saves': saves,
                         'preservedFiles': len(unchanged), 'interruptedWriteRolledBack': True,
                         'legacyReaderReopened': True, 'changedOriginals': 0})
    return {'schema': 1, 'ok': True, 'testData': 'synthetic', 'baselines': rows}


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--repo', action='append', type=Path, default=[], help='additional checkout with baseline commits')
    parser.add_argument('--candidate', type=Path, default=ROOT, help='candidate resources/app or source root')
    args = parser.parse_args()
    print(json.dumps(verify_upgrade([p.resolve() for p in args.repo], args.candidate.resolve()), indent=2))
