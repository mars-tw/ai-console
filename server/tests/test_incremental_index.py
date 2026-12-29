"""End-to-end local sync tests backed only by temporary conversation fixtures."""
from contextlib import ExitStack, redirect_stdout
from pathlib import Path
import io
import json
import os
import sys
import tempfile
import unittest
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / 'tools'))
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import api
import indexer
from index_snapshot import DETAIL


class IncrementalIndex(unittest.TestCase):
    def setUp(self):
        self.stack = ExitStack()
        self.addCleanup(self.stack.close)
        self.root = Path(self.stack.enter_context(tempfile.TemporaryDirectory(prefix='ac-incremental-')))
        self.data = self.root / 'output'
        self.conv = self.data / 'conv'
        self.index = self.data / 'index.json'
        self.sources = []
        self.documents = {}
        for tool in ('codex', 'claude', 'cursor'):
            folder = self.root / tool
            folder.mkdir()
            self.documents[tool] = folder / 'thread.jsonl'
            self.write(tool, tool + ' original')
            self.sources.append({'tool': tool, 'label': tool.title(), 'root': folder, 'pattern': '*.jsonl',
                                 'resume': lambda _id, _cwd: ''})
        for key, value in {'HOME': self.root, 'DATA_DIR': self.data, 'CONV_DIR': self.conv,
                           'SOURCES': self.sources, 'SOURCES_CACHE': self.data / 'sources.json',
                           'AI_HUB': self.root / 'hub', 'LAST_SCAN_REPORT': {'complete': True, 'reasons': []}}.items():
            self.stack.enter_context(mock.patch.object(indexer, key, value))
        sid = indexer.session_id_for(self.documents['claude'], self.documents['claude'].parent)
        self.stack.enter_context(mock.patch.object(indexer, 'load_claude_desktop', return_value={
            sid: indexer.SessionMetadata(session_id=sid, in_app=True, source='claude-desktop-card', title='Fixture')}))
        self.discover = self.stack.enter_context(mock.patch.object(indexer, 'discover_sources', return_value=[]))
        self.stack.enter_context(mock.patch.object(api, 'DATA_DIR', self.data))
        self.stack.enter_context(mock.patch.object(api, 'INDEX_JSON', self.index))
        self.stack.enter_context(mock.patch.dict(os.environ, {'AI_CONSOLE_SCAN_DIRS': ''}))

    def write(self, tool, text):
        self.documents[tool].write_text(json.dumps({'role': 'user', 'content': text}), encoding='utf-8')

    def build(self, *sources):
        options = ['indexer.py', '--rescan']
        for name in sources:
            options.extend(['--retry-source', name])
        with mock.patch.object(sys, 'argv', options), redirect_stdout(io.StringIO()):
            indexer.main()
        return json.loads(self.index.read_text(encoding='utf-8'))

    def test_unchanged_files_skipped_and_changed_file_parsed_once(self):
        before = self.build()
        self.assertEqual(len(before['conversations']), 3)
        self.assertTrue(all(DETAIL.fullmatch(r['detailKey']) for r in before['conversations']))
        b = {r['id']: r['detailKey'] for r in before['conversations']}
        with mock.patch.object(indexer, 'read_conversation_records', wraps=indexer.read_conversation_records) as read:
            again = self.build()
            self.assertEqual(sum(row['reusedFiles'] for row in again['sourceReports']), 3)
            read.assert_not_called()
            path = self.documents['cursor']
            previous = path.stat()
            self.write('cursor', 'cursor replaced')
            os.utime(path, ns=(previous.st_atime_ns, previous.st_mtime_ns))
            refreshed = self.build()
            self.assertEqual(read.call_count, 1)
        changed = [row for row in refreshed['conversations'] if row['detailKey'] != b[row['id']]]
        self.assertEqual([row['tool'] for row in changed], ['cursor'])
        self.assertEqual([h['id'] for h in api._search_conversations('cursor replaced')['hits']], [changed[0]['id']])
        self.assertEqual(api._search_conversations('cursor original')['hits'], [])
        self.assertEqual(len(list(self.conv.glob('*.json'))), 3)

    def test_corrupt_source_retains_previous_detail_retry_does_not_open_other_sources(self):
        first = self.build()
        self.documents['claude'].write_text('{"broken":', encoding='utf-8')
        broken = self.build()
        old = next(r for r in first['conversations'] if r['tool'] == 'claude')
        retained = next(r for r in broken['conversations'] if r['tool'] == 'claude')
        self.assertEqual(retained['detailKey'], old['detailKey'])
        self.assertTrue(retained['retained'])
        report = next(r for r in broken['sourceReports'] if r['sourceId'] == 'claude')
        self.assertEqual(report['partialReason'], 'index-invalid-line')
        self.assertEqual(report['retained'], 1)
        self.assertIsNotNone(report['lastSuccessAt'])
        self.assertFalse(broken['scan']['complete'])
        self.write('codex', 'not selected')
        self.write('claude', 'repaired chat')
        self.discover.reset_mock()
        with mock.patch.object(indexer, 'load_codex_threads', side_effect=AssertionError('unrelated catalog')), \
                mock.patch.object(indexer, 'read_conversation_records', wraps=indexer.read_conversation_records) as read:
            repaired = self.build('claude')
            self.assertEqual(read.call_count, 1)
            self.assertEqual(read.call_args.args[0], self.documents['claude'])
        self.discover.assert_not_called()
        self.assertTrue(repaired['scan']['complete'])
        self.assertEqual(len(repaired['conversations']), 3)
        self.assertEqual(repaired['scan']['retried'], ['claude'])
        self.assertFalse(api._search_conversations('not selected')['hits'])
        self.assertTrue(api._search_conversations('repaired chat')['hits'])

    def test_failure_before_commit_does_not_publish_an_incomplete_batch(self):
        self.build()
        before = self.index.read_bytes()
        details = {p.name: p.read_bytes() for p in self.conv.glob('*.json')}
        self.write('codex', 'pending change')
        original = indexer._atomic_write_json
        def blocked(path, data):
            if path == self.index:
                self.assertEqual(api._search_conversations('pending change')['hits'], [])
                raise OSError('synthetic no space')
            original(path, data)
        with mock.patch.object(indexer, '_atomic_write_json', side_effect=blocked), self.assertRaises(OSError):
            self.build()
        self.assertEqual(before, self.index.read_bytes())
        self.assertEqual(details, {p.name: p.read_bytes() for p in self.conv.glob('*.json')})
        self.assertTrue(api._search_conversations('codex original')['hits'])

    def test_invalid_retry_and_unsafe_scope_are_never_reinterpreted_as_full_refresh(self):
        for value in (['../secret'], ['cursor'] * 2, ['another'], [], [5], 'claude', None):
            with self.assertRaises(ValueError):
                api.refresh_arguments({'retrySources': value})
        for more in ({'deep': True}, {'extraRoots': [str(self.root)]}):
            with self.assertRaises(ValueError):
                api.refresh_arguments({'retrySources': ['codex'], **more})
        self.assertEqual(api.refresh_arguments({'retrySources': ['codex']})[-2:], ['--retry-source', 'codex'])
        with self.assertRaises(ValueError):
            self.build('codex')
        self.discover.assert_not_called()

    def test_missing_previous_source_and_tampered_export(self):
        first = self.build()
        row = next(r for r in first['conversations'] if r['tool'] == 'cursor')
        path = self.conv / (row['detailKey'] + '.json')
        path.write_text('not-json', encoding='utf-8')
        second = self.build()
        self.assertEqual(json.loads(path.read_text(encoding='utf-8'))['id'], row['id'])
        self.assertEqual(next(r for r in second['sourceReports'] if r['sourceId'] == 'cursor')['readFiles'], 1)
        self.documents['cursor'].unlink()
        self.documents['cursor'].parent.rmdir()
        failed = self.build()
        self.assertEqual(next(r for r in failed['sourceReports'] if r['sourceId'] == 'cursor')['state'], 'partial')
        self.assertTrue(path.exists())
