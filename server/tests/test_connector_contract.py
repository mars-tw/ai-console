"""Exercise the public adapters without network, local model or CLI access."""
from pathlib import Path
import sys
import tempfile
import unittest
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from ai_connections import AIConnections
from connectors.base import Action, ConnectorSpec, PLATFORMS
from connectors.registry import load_connectors
from setup_catalog import setup_catalog, chat_counts
import api


def spec(name, probe, capabilities=frozenset({'discover'}), actions=None):
    return ConnectorSpec(name, name.title(), PLATFORMS, capabilities, probe, actions or {},
                         'https://example.org/guide', 'Install from vendor')


class Contracts(unittest.TestCase):
    def test_unknown_capability_duplicate_or_undeclared_action_is_closed(self):
        for capabilities, actions in [({'shell'}, {}), ({'discover'}, {'ask': Action('chat', dict)})]:
            with self.assertRaises(ValueError):
                spec('extra', lambda: True, capabilities, actions)
        probe = mock.Mock(return_value=True)
        reg = load_connectors(lambda _: True, extra=[spec('codex', probe), spec('new', probe), spec('new', probe)])
        self.assertEqual(reg.duplicates, {'codex', 'new'})
        self.assertNotIn('codex', [t['id'] for t in reg.tools()])
        probe.assert_not_called()
        for provider, action in [('codex', 'chat'), ('missing', 'status'), ('devspace', 'run'),
                                 ('openai-compatible', 'open'), ('tailscale', 'chat')]:
            with self.assertRaises(PermissionError):
                reg.invoke(provider, action)
        self.assertTrue(reg.specs['claude'].inspect(sys.platform))

    def test_capabilities_are_immutable_and_platform_is_enforced(self):
        calls = mock.Mock(return_value={'ok': True})
        actions = {'ask': Action('chat', calls)}
        service = ConnectorSpec('agent', 'Agent', {'linux'}, {'chat'}, lambda: True, actions)
        actions.clear()
        self.assertIsNone(service.inspect('linux'))
        with self.assertRaises(PermissionError):
            service.invoke('ask', 'darwin', {})
        calls.assert_not_called()
        self.assertEqual(service.invoke('ask', 'linux', {}), {'ok': True})
        with self.assertRaises(TypeError):
            service.actions['extra'] = None

    def test_unrecognized_probe_cannot_claim_login_or_abort_the_catalogue(self):
        reg = load_connectors(lambda _: False, extra=[spec('broken', mock.Mock(side_effect=OSError('private'))),
                                                       spec('unknown', lambda: 'yes'), spec('ok', lambda: True)])
        rows = reg.tools()
        self.assertEqual([r['installed'] for r in rows[-3:]], [None, None, True])
        self.assertTrue(all(r['authStatus'] == 'unknown' and r['capabilities']['dispatch'] is False for r in rows))
        self.assertTrue(next(r for r in rows if r['id'] == 'codex')['capabilities']['index'])
        self.assertFalse(next(r for r in rows if r['id'] == 'cursor')['capabilities']['index'])
        snap = {'ready': True, 'auto': 'qwen', 'tools': [{'id': 'qwen', 'ready': True}], 'local': {'ready': True}}
        setup = setup_catalog(None, [], [], tool_rows=rows, readiness=snap)
        self.assertTrue(setup['local']['ready'])
        self.assertFalse(setup['dispatch']['tools'][0]['ready'])
        self.assertIsNone(setup['auto'])
        self.assertFalse(setup['ready'])

    def test_two_independent_adapters_and_an_unknown_action(self):
        a = mock.Mock(return_value={'ok': True, 'content': 'One'})
        b = mock.Mock(return_value={'ok': True, 'content': 'Two'})
        registry = load_connectors(lambda _: False, extra=[
            spec('one', lambda: True, {'chat'}, {'chat': Action('chat', a)}),
            spec('two', lambda: True, {'chat'}, {'chat': Action('chat', b)})])
        self.assertEqual(registry.invoke('one', 'chat', {})['content'], 'One')
        self.assertEqual(registry.invoke('two', 'chat', {})['content'], 'Two')
        with self.assertRaises(PermissionError):
            registry.invoke('two', 'project', {})
        a.assert_called_once_with({})
        b.assert_called_once_with({})


class ProviderContract(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.config = Path(tmp.name) / 'test.json'
        self.transport = mock.Mock()
        self.manager = AIConnections(self.config, env={}, transport=self.transport)
        self.registry = load_connectors(lambda _: False, connections=lambda: self.manager)
        self.item = {'type': 'openai-compatible', 'label': 'Service A', 'model': 'demo', 'baseUrl': 'https://a.example.org/v1'}
        self.call('save', {**self.item, 'id': 'one', 'apiKey': 'example-redacted-value'})
        self.call('save', {**self.item, 'baseUrl': 'https://b.example.org/v1', 'id': 'two', 'label': 'Service B'})
        self.success = (200, {'choices': [{'message': {'role': 'assistant', 'content': 'OK'}}]})

    def call(self, name, body):
        return self.registry.invoke('openai-compatible', name, body)

    def test_error_matrix_never_retries_substitutes_or_retains_verified_badge(self):
        for response, reason in [
                ((401, {}), 'authentication_failed'), ((403, {}), 'authentication_failed'),
                ((404, {}), 'not_supported'), ((429, {}), 'rate_limited'),
                ((500, {}), 'provider_error'), ((503, {}), 'provider_error'), ((307, {}), 'redirect_rejected'),
                (TimeoutError('private'), 'timeout'), ((200, []), 'invalid_response'),
                ((200, {'choices': []}), 'invalid_response'),
                ((200, {'choices': [{'message': {'content': '   '}}]}), 'empty_reply')]:
            with self.subTest(reason=reason):
                self.transport.reset_mock()
                self.transport.side_effect = [self.success, response]
                self.assertTrue(self.call('test', {'id': 'one'})['ok'])
                self.assertEqual(chat_counts(self.manager.catalog())['verified'], 1)
                result = self.call('test', {'id': 'one'})
                self.assertFalse(result['ok'])
                self.assertEqual(result['status'], reason)
                self.assertEqual(self.transport.call_count, 2)
                self.assertEqual(chat_counts(self.manager.catalog())['verified'], 0)
                self.assertTrue(all(r.args[1] == 'https://a.example.org/v1/chat/completions' for r in self.transport.call_args_list))
                self.assertNotIn('private', str(result))

    def test_failed_recheck_clears_previous_verified_status(self):
        self.transport.side_effect = [self.success, (401, {})]
        self.assertTrue(self.call('test', {'id': 'one'})['ok'])
        self.assertFalse(self.call('probe', {**self.item, 'id': 'one'})['ok'])
        self.assertEqual(chat_counts(self.manager.catalog())['verified'], 0)

    def test_import_is_append_only_atomic_and_does_not_inherit_key_or_status(self):
        original = self.config.read_bytes()
        row = {**self.item, 'label': 'Copy'}
        envelope = {'version': 1, 'language': 'en', 'connections': [row]}
        for invalid in [{'label': 'Ｓｅｒｖｉｃｅ A'}, {'label': 'copy'}, {'id': 'one'}, {'apiKeyEnv': 'KEY'},
                        {'baseUrl': 'https://localhost/v1'}, {'baseUrl': 'http://127.0.0.1:8181/v1'},
                        {'baseUrl': 'https://abc.local'}, {'baseUrl': 'https://api.example.org/?token=a'},
                        {'model': 'example-redacted-value'}, {'label': 'Bearer password'}, {'model': '\ud800'}]:
            with self.subTest(invalid=repr(invalid)):
                result = self.call('import_profile', {**envelope, 'connections': [row, {**row, **invalid}]})
                self.assertFalse(result['ok'])
                self.assertEqual(self.config.read_bytes(), original)
                self.assertEqual(len(self.manager.catalog()['connections']), 2)
        result = self.call('import_profile', envelope)
        self.assertTrue(result['ok'])
        copy = result['connections'][0]
        self.assertNotIn(copy['id'], ('one', 'two'))
        self.assertFalse(copy['hasKey'])
        self.assertEqual(copy['status'], 'saved')
        self.assertEqual(len(AIConnections(self.config, env={}).catalog()['connections']), 3)
        self.assertFalse(self.call('import_profile', envelope)['ok'])
        self.transport.assert_not_called()

    def test_origin_check_precedes_import(self):
        handler = object.__new__(api.Handler)
        handler.headers = {'Origin': 'http://127.0.0.1:5177', 'Host': 'localhost:5177'}
        handler.path = '/api/ai-connections/import'
        handler._json = lambda obj, code=200: (code, obj)
        handler._body = mock.Mock(side_effect=AssertionError('must not read body'))
        self.assertEqual(handler.do_POST()[0], 403)
        self.assertNotIn(handler.path, api.REMOTE_ALLOWED_POST)
        handler._body.assert_not_called()
