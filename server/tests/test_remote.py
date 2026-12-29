# -*- coding: utf-8 -*-
"""手機遙控埠：token、白名單、鎖定、啟停

主控台假設 127.0.0.1 上的頁面就是自己人；遙控埠沒有這個假設。
所以每一個請求都要帶配對 token、只開放派工相關的路徑、猜 token 猜太多次就擋，
而且整個埠只綁在 Tailscale 位址（測試裡用 127.0.0.1 代替）。
"""
from __future__ import annotations

import json
import shutil
import socket
import sys
import tempfile
import unittest
import urllib.error
import urllib.request
from pathlib import Path
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

import api  # noqa: E402


def _free_port() -> int:
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


def _asset_manifest(dist, main):
    manifest = {
        'index.html': {'file': 'assets/' + main, 'name': 'index', 'isEntry': True,
                       'dynamicImports': ['desktop', 'src/mobile/MobileApp.tsx']},
        'desktop': {'file': 'assets/App-AAAA1111.js', 'name': 'App'},
        'src/mobile/MobileApp.tsx': {'file': 'assets/MobileApp-BBBB2222.js', 'name': 'MobileApp',
                                    'imports': ['index.html']},
    }
    (dist / 'asset-manifest.json').write_text(json.dumps(manifest))
    (dist / 'assets' / 'App-AAAA1111.js').write_text('desktop_only')
    (dist / 'assets' / 'MobileApp-BBBB2222.js').write_text('phone_module')


class TestBoundAddress(unittest.TestCase):
    def test_local_listeners_do_not_block_on_reverse_dns(self):
        for server in (api.SingleInstanceServer, api.BoundAddressHTTPServer):
            with self.subTest(server=server.__name__), \
                 mock.patch.object(socket, 'getfqdn', side_effect=AssertionError('Unexpected reverse DNS')), \
                 server(('127.0.0.1', 0), api.Handler) as listener:
                self.assertEqual(listener.server_name, '127.0.0.1')
                self.assertGreater(listener.server_port, 0)
                self.assertEqual(listener.server_address, ('127.0.0.1', listener.server_port))
                self.assertEqual(listener.socket.getsockname(), listener.server_address)

    def test_second_desktop_listener_cannot_take_over(self):
        self.assertEqual(api.SingleInstanceServer.allow_reuse_address, sys.platform == "darwin")
        self.assertFalse(api.SingleInstanceServer.allow_reuse_port)
        with api.SingleInstanceServer(('127.0.0.1', 0), api.Handler) as first:
            with self.assertRaises(OSError):
                with api.SingleInstanceServer(first.server_address, api.Handler):
                    self.fail('A second desktop server claimed the same address')


    def test_desktop_reopens_after_server_closes_a_real_connection(self):
        with api.SingleInstanceServer(('127.0.0.1', 0), api.Handler) as first:
            address = first.server_address
            first.socket.settimeout(3)
            with socket.create_connection(address, timeout=3) as client:
                peer, _ = first.socket.accept()
                with peer:
                    peer.settimeout(3)
                    peer.sendall(b'X')
                    peer.shutdown(socket.SHUT_WR)
                    self.assertEqual(client.recv(1), b'X')
                    self.assertEqual(client.recv(1), b'')
                    client.shutdown(socket.SHUT_WR)
                    self.assertEqual(peer.recv(1), b'')
        # Windows uses its own exclusive binding policy. Only Darwin enables
        # immediate reuse of an address that still has closing connections.
        if sys.platform == 'darwin':
            with api.SingleInstanceServer(address, api.Handler) as reopened:
                self.assertEqual(reopened.server_address, address)
                with self.assertRaises(OSError):
                    api.SingleInstanceServer(address, api.Handler)


class TestRemoteStartPersistence(unittest.TestCase):
    """Restarting an unchanged remote service must preserve its stored bytes."""

    def _start(self, stored, token=""):
        state = {"server": None, "thread": None, "bind": "", "token": ""}
        server = mock.Mock(server_address=("127.0.0.1", 5178))
        with mock.patch.object(api, "_REMOTE", state), \
             mock.patch.object(api, "_tailscale_ip", return_value="127.0.0.1"), \
             mock.patch.object(api, "_load_remote", return_value=stored), \
             mock.patch.object(api, "_save_remote") as save, \
             mock.patch.object(api, "_remote_status", return_value={}), \
             mock.patch.object(api, "BoundAddressHTTPServer", return_value=server), \
             mock.patch.object(api.threading, "Thread") as thread, \
             mock.patch.object(api.RemoteHandler, "ALLOWED_ORIGINS", set()):
            result = api._remote_start(token)
            thread.return_value.start.assert_called_once_with()
        self.assertTrue(result["ok"])
        return save

    def test_unchanged_settings_are_not_rewritten_on_start(self):
        stored = {"token": "fixture-token", "bind": "127.0.0.1", "enabled": True,
                  "created": "20261104-120000"}
        self._start(stored).assert_not_called()

    def test_changed_settings_are_still_saved(self):
        stored = {"token": "fixture-token", "bind": "127.0.0.1", "enabled": False,
                  "created": "20261104-120000"}
        self._start(stored, "replacement-fixture").assert_called_once_with({
            "token": "replacement-fixture", "bind": "127.0.0.1", "enabled": True,
            "created": "20261104-120000",
        })


class TestRemoteServer(unittest.TestCase):

    def setUp(self):
        self.tmp = Path(tempfile.mkdtemp(prefix="acremote_"))
        self._orig_file, self._orig_port = api.REMOTE_FILE, api.REMOTE_PORT
        api.REMOTE_FILE = self.tmp / "_remote.json"
        api.REMOTE_PORT = _free_port()
        api._AUTH_FAILS.clear()
        self._ts = mock.patch.object(api, "_tailscale_ip", lambda: "127.0.0.1")
        self._ts.start()
        got = api._remote_start()
        self.assertTrue(got["ok"], got)
        self.token = api._REMOTE["token"]
        self.base = f"http://127.0.0.1:{api.REMOTE_PORT}"

    def tearDown(self):
        api._remote_stop(forget=True)
        self._ts.stop()
        api.REMOTE_FILE, api.REMOTE_PORT = self._orig_file, self._orig_port
        api._AUTH_FAILS.clear()
        shutil.rmtree(self.tmp, ignore_errors=True)

    def _req(self, path, token=None, method="GET", body=None, origin=True):
        headers = {}
        if token:
            headers["Authorization"] = f"Bearer {token}"
        if origin:
            headers["Origin"] = self.base
        data = json.dumps(body).encode("utf-8") if body is not None else None
        if data is not None:
            headers["Content-Type"] = "application/json"
        req = urllib.request.Request(self.base + path, data=data, headers=headers, method=method)
        try:
            with urllib.request.urlopen(req, timeout=10) as r:
                raw = r.read() or b"{}"
                try:
                    return r.status, json.loads(raw)
                except ValueError:
                    return r.status, {"raw": raw[:80]}      # 靜態頁是 HTML 不是 JSON
        except urllib.error.HTTPError as e:
            raw = e.read()
            try:
                return e.code, json.loads(raw)
            except ValueError:
                return e.code, {"raw": raw[:80]}

    # ── token ──
    def test_沒帶token就401(self):
        code, obj = self._req("/api/dispatches")
        self.assertEqual(code, 401)
        self.assertIn("配對", obj["error"])

    def test_錯的token也401(self):
        code, _ = self._req("/api/dispatches", token="x" * 32)
        self.assertEqual(code, 401)

    def test_對的token過得去(self):
        code, obj = self._req("/api/dispatch/tools", token=self.token)
        self.assertEqual(code, 200)
        self.assertTrue(obj.get("ok"))

    def test_health不用token(self):
        code, _ = self._req("/api/health")
        self.assertEqual(code, 200)

    def test_舊新增重派補話端點只回ChatGPT對話導引(self):
        for path, body in (
            ("/api/dispatch", {"task": "work", "tool": "auto"}),
            ("/api/dispatch/retry", {"id": "old"}),
            ("/api/dispatch/followup", {"id": "old", "text": "next"}),
        ):
            with self.subTest(path=path):
                code, obj = self._req(path, token=self.token, method="POST", body=body)
                self.assertEqual(code, 409)
                self.assertEqual(obj.get("code"), "USE_CHATGPT_CONVERSATION")
                self.assertEqual(obj.get("view"), "devspace")

    # ── 白名單 ──
    def test_對話索引與其他路徑一律不給(self):
        for path in ("/api/status", "/api/index", "/api/conv/tail?id=x", "/api/skills", "/data/index.json"):
            with self.subTest(path=path):
                code, obj = self._req(path, token=self.token)
                self.assertEqual(code, 403, obj)
                self.assertIn("不開放", obj["error"])

    def test_根路徑不給_那是整個桌面主控台(self):
        code, _ = self._req("/", token=self.token)
        self.assertEqual(code, 403)

    def test_遙控埠不能操作遙控設定(self):
        for path in ("/api/remote/enable", "/api/remote/disable", "/api/remote/rotate"):
            with self.subTest(path=path):
                code, _ = self._req(path, token=self.token, method="POST", body={})
                self.assertEqual(code, 403)
        code, _ = self._req("/api/remote", token=self.token)
        self.assertEqual(code, 403)

    def test_手機頁面本身不用token(self):
        code, _ = self._req("/m/")
        self.assertNotEqual(code, 401)       # 沒 dist 時是 404，有 dist 時 200；重點是不擋在 token

    def test_m底下的相對資產要對到dist的assets(self):
        """vite 的 base 是 './'，index.html 引用 ./assets/…；從 /m/ 開就會要 /m/assets/…。
        原本這條路找不到檔就退回 index.html（text/html），瀏覽器拒絕把它當模組執行，手機頁一片白。"""
        dist = self.tmp / "dist"
        (dist / "assets").mkdir(parents=True)
        _asset_manifest(dist, 'probe-a1b2c3d4.js')
        (dist / "assets" / "probe-a1b2c3d4.js").write_text("export const ok = 1\n", encoding="utf-8")
        (dist / "index.html").write_text("<html></html>", encoding="utf-8")
        with mock.patch.object(api, "DIST_DIR", dist):
            req = urllib.request.Request(self.base + "/m/assets/probe-a1b2c3d4.js")
            with urllib.request.urlopen(req, timeout=10) as r:
                body = r.read().decode("utf-8")
                ctype = r.headers.get("Content-Type", "")
        self.assertIn("export const ok", body)
        self.assertIn("javascript", ctype)

    def test_remote_static_never_exposes_dist_data_or_desktop_fallback(self):
        dist = self.tmp / "dist"
        (dist / "data").mkdir(parents=True)
        (dist / "assets").mkdir()
        (dist / "data" / "index.json").write_text('{"private_marker":true}', encoding="utf-8")
        (dist / "index.html").write_text("synthetic shell", encoding="utf-8")
        paths = (
            "/m/data/index.json", "/mdata/index.json",
            "/assets/../data/index.json", "/assets/%2e%2e/data/index.json",
            "/m/assets/%2e%2e%2fdata/index.json",
            "/m/assets/%2e%2e%5cdata%5cindex.json",
            "/m/assets/%252e%252e/data/index.json", "/m/index.html",
            "/assets/not-fingerprinted.js", "/assets/data-a1b2c3d4.json",
        )
        with mock.patch.object(api, "DIST_DIR", dist):
            for token in (None, self.token):
                for path in paths:
                    with self.subTest(path=path, authenticated=bool(token)):
                        api._AUTH_FAILS.clear()
                        code, body = self._req(path, token=token)
                        self.assertIn(code, (401, 403))
                        self.assertNotIn("private_marker", body)
                        self.assertNotIn("raw", body)
            missing, body = self._req("/m/assets/missing-a1b2c3d4.js")
            self.assertEqual(missing, 404)
            self.assertNotIn("raw", body)

    def test_remote_static_only_serves_known_shell_and_fingerprinted_assets(self):
        dist = self.tmp / "dist"
        (dist / "m").mkdir(parents=True)
        (dist / "assets").mkdir()
        (dist / "index.html").write_text("synthetic shell", encoding="utf-8")
        for name in ("sw.js", "manifest.webmanifest", "icon.svg"):
            (dist / "m" / name).write_text("synthetic mobile resource", encoding="utf-8")
        _asset_manifest(dist, 'index-Cdcth-fd.js')
        (dist / "assets" / "index-Cdcth-fd.js").write_text("synthetic module", encoding="utf-8")
        (dist / "favicon.png").write_bytes(b"synthetic favicon")
        with mock.patch.object(api, "DIST_DIR", dist):
            for path in ('/assets/App-AAAA1111.js', '/m/assets/App-AAAA1111.js'):
                for token in (None, self.token):
                    code, body = self._req(path, token=token)
                    self.assertEqual(code, 403)
                    self.assertNotIn('desktop_only', str(body))
            for path in ("/m", "/m/", "/m/sw.js", "/m/manifest.webmanifest", "/m/icon.svg", "/m/assets/MobileApp-BBBB2222.js",
                         "/assets/index-Cdcth-fd.js", "/m/assets/index-Cdcth-fd.js",
                         "/favicon.png", "/m/favicon.png"):
                with self.subTest(path=path):
                    code, _ = self._req(path)
                    self.assertEqual(code, 200)

    # ── 鎖定 ──
    def test_猜十次就鎖(self):
        for _ in range(api._AUTH_FAIL_MAX):
            self._req("/api/dispatches", token="nope")
        code, obj = self._req("/api/dispatches", token=self.token)     # 連對的都不收
        self.assertEqual(code, 429)
        self.assertIn("十分鐘", obj["error"])

    # ── 狀態與啟停 ──
    def test_狀態含配對網址而token只在井號後面(self):
        st = api._remote_status()
        self.assertTrue(st["enabled"])
        self.assertTrue(st["url"].startswith(f"http://127.0.0.1:{api.REMOTE_PORT}/m/#t="))
        self.assertTrue(st["url"].endswith(self.token))
        self.assertEqual(st["tokenTail"], self.token[-4:])

    def test_關掉就連不上_token也作廢(self):
        api._remote_stop(forget=True)
        self.assertFalse(api.REMOTE_FILE.exists())
        self.assertFalse(api._remote_status()["enabled"])
        with self.assertRaises(urllib.error.URLError):
            urllib.request.urlopen(self.base + "/api/health", timeout=2)

    def test_重開沿用同一把token(self):
        tok = self.token
        api._remote_stop(forget=False)
        got = api._remote_start()
        self.assertTrue(got["ok"])
        self.assertEqual(api._REMOTE["token"], tok)

    def test_再開一次只回already(self):
        got = api._remote_start()
        self.assertTrue(got.get("already"))


class TestRemoteNoTailscale(unittest.TestCase):

    def test_沒有Tailscale就不開_並說清楚(self):
        with mock.patch.object(api, "_tailscale_ip", lambda: ""):
            got = api._remote_start()
        self.assertFalse(got["ok"])
        self.assertIn("Tailscale", got["error"])
        self.assertIsNone(api._REMOTE["server"])

    def test_config可以指定綁定位址(self):
        with mock.patch.dict(api._CFG, {"remote_bind": "10.9.8.7"}):
            self.assertEqual(api._tailscale_ip(), "10.9.8.7")


if __name__ == "__main__":
    unittest.main()
