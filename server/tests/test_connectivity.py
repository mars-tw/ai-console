"""Desktop-only passive inventory. No live model, pairing or network access."""
from pathlib import Path
import sys
import threading
import unittest
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import api
from setup_catalog import TOOL_GUIDES, chat_counts


class LocalRequest(api.Handler):
    def __init__(self, headers):
        self.path = '/api/connectivity'
        self.headers = headers

    def _json(self, obj, code=200):
        return code, obj


class ConnectivityTest(unittest.TestCase):
    def test_antigravity_is_not_confused_with_a_different_gemini_cli(self):
        with mock.patch.dict(api._CFG, {'bin': {}}), \
                mock.patch.dict(api.os.environ, {'AI_CONSOLE_GEMINI': ''}), \
                mock.patch.dict(api._BIN_CANDIDATES, {'gemini': []}), \
                mock.patch.object(api.shutil, 'which', side_effect=lambda exe: __file__ if exe == 'gemini' else None):
            self.assertFalse(api._resolved_bin_available(api._find_bin('gemini')))
            with mock.patch.object(api.shutil, 'which', side_effect=lambda exe: __file__ if exe == 'agy' else None):
                self.assertTrue(api._resolved_bin_available(api._find_bin('gemini')))

    def test_counts_require_matching_model_and_auth_evidence(self):
        verified = {'model': 'demo', 'verifiedModel': 'demo', 'credentialStatus': 'environment',
                    'status': 'reply_verified'}
        rows = [
            verified, {**verified, 'credentialStatus': 'not_set'},
            {**verified, 'credentialStatus': 'missing'},
            {**verified, 'verifiedModel': 'previous'}, {**verified, 'status': 'saved'},
            {**verified, 'model': '', 'verifiedModel': ''}, {**verified, 'credentialStatus': None},
        ]
        self.assertEqual(chat_counts({'ok': True, 'connections': rows}),
                         {'saved': 7, 'verified': 2, 'needsKey': 1})

    def test_unknown_is_distinct_from_empty_connections(self):
        for value in (None, {}, {'ok': False, 'connections': []},
                      {'ok': True, 'connections': [], 'loadError': 'private-data'},
                      {'ok': True, 'connections': {}}, {'ok': True, 'connections': [None]}):
            self.assertIsNone(chat_counts(value))
        self.assertEqual(chat_counts({'ok': True, 'connections': []}),
                         {'saved': 0, 'verified': 0, 'needsKey': 0})

    def test_inventory_lists_only_public_facts_and_has_no_side_effects(self):
        manager = mock.Mock()
        manager.catalog.return_value = {'ok': True, 'connections': [
            {'id': 'secret-id', 'label': 'private-name', 'baseUrl': 'private-url',
             'model': 'private-model', 'verifiedModel': 'private-model', 'status': 'reply_verified',
             'credentialStatus': 'memory', 'apiKeyEnv': 'PRIVATE_ENV'},
        ]}
        before = api.BIN.copy()
        request = LocalRequest({'Host': '127.0.0.1:5177', 'Referer': 'http://127.0.0.1:5177/?view=connections'})
        with mock.patch.object(api, '_ai_connections', return_value=manager), \
                mock.patch.object(api, '_REMOTE', {'server': object(), 'token': 'private-token'}), \
                mock.patch.object(api, '_remote_status') as pairing, \
                mock.patch.object(api, '_load_remote') as load_remote, \
                mock.patch.object(api, '_find_bin', side_effect=lambda key: __file__ if key == 'codex' else key), \
                mock.patch.object(api.shutil, 'which', side_effect=lambda key: '/bin/' + key if key in ('node', 'git') else None), \
                mock.patch.object(api, '_tailscale_installed', return_value=False), \
                mock.patch.object(api.Handler, '_readiness_snapshot') as readiness, \
                mock.patch.object(api.subprocess, 'Popen') as popen:
            code, result = request.do_GET()
        self.assertEqual(code, 200)
        self.assertEqual(result, {
            'ok': True, 'schema': 1,
            'tools': [{'id': key, 'label': label, 'installed': key == 'codex'}
                      for key, label, _, _ in TOOL_GUIDES],
            'chat': {'saved': 1, 'verified': 1, 'needsKey': 0},
            'runtime': {'node': True, 'git': True, 'opencode': False, 'tailscale': False},
            'remote': {'enabled': True},
        })
        self.assertEqual(api.BIN, before)
        self.assertEqual(manager.method_calls, [mock.call.catalog()])
        for operation in (pairing, load_remote, readiness, popen):
            operation.assert_not_called()

    def test_loading_errors_and_listener_transition_are_not_false_negatives(self):
        lock = threading.Lock()
        with mock.patch.object(api, '_ai_connections', side_effect=RuntimeError('private exception')), \
                mock.patch.object(api, '_find_bin', return_value=''), \
                mock.patch.object(api, '_REMOTE_LOCK', lock), \
                mock.patch.object(api, '_REMOTE', {'server': None}), \
                mock.patch.object(api.shutil, 'which', return_value=None), \
                mock.patch.object(api, '_tailscale_installed', return_value=True):
            with lock:
                result = api._connectivity_snapshot()
            self.assertIsNone(result['chat'])
            self.assertIsNone(result['remote'])
            self.assertTrue(result['runtime']['tailscale'])
            self.assertNotIn('private exception', str(result))
            self.assertEqual(api._connectivity_snapshot()['remote'], {'enabled': False})

    def test_inventory_error_is_fixed_and_never_echoes_paths(self):
        request = LocalRequest({'Host': 'localhost:5177', 'Origin': 'http://localhost:5177'})
        with mock.patch.object(api, '_connectivity_snapshot', side_effect=OSError('private path')):
            self.assertEqual(request.do_GET(), (503, {'ok': False, 'code': 'CONNECTIVITY_UNAVAILABLE'}))

    def test_mobile_rejects_all_three_routes_even_after_pairing(self):
        request = object.__new__(api.RemoteHandler)
        request.client_address = ('127.0.0.1', 10000)
        with mock.patch.object(request, '_remote_ok', return_value=True), \
                mock.patch.object(request, '_remote_reject') as reject, \
                mock.patch.object(api, '_AUTH_FAILS', {}):
            for path, method in [('/api/connectivity', 'GET'), ('/api/devspace/summary', 'GET'),
                                 ('/api/devspace/check-workspace', 'POST')]:
                self.assertNotIn(path, api.REMOTE_ALLOWED_GET | api.REMOTE_ALLOWED_POST)
                request.path = path + '?ignored=1'
                self.assertFalse(request._remote_gate(method))
                self.assertEqual(reject.call_args.args[1], 403)


if __name__ == '__main__':
    unittest.main()
