"""Coverage of the isolated launcher profile. No external service is contacted."""
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import Mock, patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import api
from ai_connections import AIConnections


class Request(api.Handler):
    def __init__(self, path, host="127.0.0.1:5177"):
        self.path = path
        self.headers = {"Host": host, "Origin": "http://127.0.0.1:5177"}

    def _json(self, obj, code=200):
        return code, obj


class PreviewTest(unittest.TestCase):
    def test_rejects_shared_mutations_and_local_model_calls(self):
        with patch.object(api, 'PREVIEW', True), patch.object(api, '_run') as run:
            for route in ('conv/archive', 'conv/delete', 'skills/import', 'dispatch/stop',
                          'dispatch/cancel', 'schedule/delete', 'chat', 'plan'):
                code, data = Request('/api/' + route).do_POST()
                self.assertEqual(code, 403)
                self.assertIn(data['code'], ('PREVIEW_LOCAL_DISABLED', 'PREVIEW_READ_ONLY'))
            for route in ('route?task=code', 'models'):
                self.assertEqual(Request('/api/' + route).do_GET()[0], 403)
            self.assertFalse(api.local_runtime_readiness()['ready'])
            with self.assertRaises(RuntimeError):
                api._lms_run(['unused'])
            run.assert_not_called()

    def test_loopback_cloud_presets_cannot_probe_in_preview(self):
        with tempfile.TemporaryDirectory() as tmp:
            transport = Mock()
            client = AIConnections(Path(tmp) / 'unused.json', env={'AI_CONSOLE_PREVIEW': '1'}, transport=transport)
            for host in ('localhost', '127.0.0.1', '[::1]'):
                result = client.probe({'label': 'Demo', 'baseUrl': 'http://' + host + ':11434/v1'})
                self.assertEqual(result['status'], 'local_disabled')
            transport.assert_not_called()

    def test_preview_has_separate_connection_file(self):
        with tempfile.TemporaryDirectory() as tmp, patch.object(api, 'PREVIEW', True), \
                patch.object(api, 'PREVIEW_HOME', Path(tmp)), patch.object(api, '_AI_CONNECTIONS', None):
            self.assertEqual(api._ai_connections().config_path, Path(tmp) / "connections.json")
            self.assertEqual(list(Path(tmp).iterdir()), [])

    def test_pairing_endpoints_require_exact_desktop_origin(self):
        with patch.object(api, '_remote_status') as status, patch.object(api, '_remote_start') as start, \
                patch.object(api, '_remote_stop') as stop:
            for name in ('enable', 'disable', 'rotate'):
                self.assertEqual(Request('/api/remote/' + name, 'localhost:5177').do_POST()[0], 403)
            self.assertEqual(Request('/api/remote', 'localhost:5177').do_GET()[0], 403)
            status.assert_not_called()
            start.assert_not_called()
            stop.assert_not_called()
            status.return_value = {'ok': True, 'enabled': False}
            self.assertEqual(Request('/api/remote').do_GET(), (200, status.return_value))
