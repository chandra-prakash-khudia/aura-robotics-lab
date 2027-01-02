import http.client
from http.server import HTTPServer
import io
import json
from types import SimpleNamespace
import threading
import unittest
from unittest.mock import patch
from pathlib import Path

from tools.hardware_server import Handler, BACKEND, DIST

DIVIDER = {
    "analysis": {"kind": "op"},
    "components": [
        {"type": "V", "p": "supply", "n": "0", "volts": 5},
        {"type": "R", "p": "supply", "n": "mid", "ohms": 10000},
        {"type": "R", "p": "mid", "n": "0", "ohms": 10000},
    ],
}


class MemoryConnection:
    """Pass HTTP bytes through the production handler in socket-restricted workers."""
    def __init__(self, port):
        self.port = port
        self.buffer = bytearray()

    def sendall(self, data):
        self.buffer.extend(data)

    def settimeout(self, timeout):
        pass

    def makefile(self, *args):
        return io.BytesIO(self.buffer)

    def getresponse(self):
        request = bytes(self.buffer)
        self.buffer = bytearray()
        incoming = SimpleNamespace(makefile=lambda *args: io.BytesIO(request),
                                   settimeout=self.settimeout, sendall=self.sendall)
        Handler(incoming, ("127.0.0.1", 12345), SimpleNamespace(server_port=self.port))
        response = http.client.HTTPResponse(self)
        response.begin()
        return response


class Workspace(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.memory = False
        try:
            server = HTTPServer(("127.0.0.1", 0), Handler)
        except PermissionError:
            cls.memory = True
            cls.port = 8766
            cls.host = "127.0.0.1:8766"
            return
        cls.port = server.server_port
        cls.host = f"127.0.0.1:{cls.port}"
        thread = threading.Thread(target=server.serve_forever, args=(.02,))
        cls.addClassCleanup(server.server_close)
        cls.addClassCleanup(thread.join)
        cls.addClassCleanup(server.shutdown)
        thread.start()

    def request(self, path="/api/spice", method="POST", body=b"{}", **headers):
        conn = http.client.HTTPConnection("127.0.0.1", self.port, timeout=16)
        self.addCleanup(conn.close)
        headers = {"Host": self.host, "Origin": "http://" + self.host,
                   "Content-Type": "application/json", **headers}
        if self.memory:
            wire = MemoryConnection(self.port)
            conn.sock = wire
        conn.request(method, path, body, headers)
        if self.memory:
            conn.sock = None
            response = wire.getresponse()
        else:
            response = conn.getresponse()
        self.assertIsNone(response.getheader("Access-Control-Allow-Origin"))
        data = response.read()
        if response.status >= 400 or method == "POST":
            self.assertEqual(response.headers.get_content_type(), "application/json")
            data = json.loads(data)
            if response.status >= 400:
                self.assertIn("error", data)
                self.assertNotIn(str(BACKEND.parent), data["error"])
        elif path.endswith((".hex", ".txt")):
            self.assertEqual(response.headers.get_content_type(), "text/plain")
        return response.status, data

    def test_public(self):
        for path in ("/", "/index.html", "/workbench.html", "/spice.html",
                     "/spice.css", "/spice-app.mjs", "/firmware.html",
                     "/firmware-app.mjs", "/avr-firmware.mjs", "/vendor/avr8js.mjs",
                     "/vendor/AVR8JS-LICENSE.txt", "/firmware-fixtures/blink.hex",
                     "/firmware-fixtures/io.hex"):
            with self.subTest(path=path):
                status, body = self.request(path, "GET")
                self.assertEqual(status, 200)
                asset = DIST / (path[1:] or "spice.html")
                self.assertEqual(asset.resolve(strict=True), asset)
                self.assertTrue(body.strip())
                self.assertEqual(body, asset.read_bytes())
        host = f"localhost:{self.port}"
        self.assertEqual(self.request("/", "GET", Host=host, Origin="http://" + host)[0], 200)

    def test_private_and_routes(self):
        for path in ("/../tools/spice_backend.py", "/%2e%2e%2findex.html",
                     "/.git/config", "/.env", "/tools/", "/api/spice", "/dist/",
                     "/vendor/other.mjs", "/firmware-fixtures/other.hex",
                     "/vendor/%2e%2e/index.html", "/vendor//avr8js.mjs",
                     "/%5c..%5cindex.html", "/spice.html%00"):
            with self.subTest(path=path):
                self.assertEqual(self.request(path, "GET")[0], 404)
        for path in ("/", "/spice.html", "/api/spice?cmd=x", "/api/spice/"):
            self.assertEqual(self.request(path)[0], 404)
        self.assertGreaterEqual(self.request(method="OPTIONS")[0], 400)

    def test_resolved_escape(self):
        # Model an allowlisted filename resolving outside dist without opening it.
        with patch.object(Path, "resolve", return_value=BACKEND), \
                patch.object(Path, "read_bytes", side_effect=AssertionError("unexpected read")):
            self.assertEqual(self.request("/spice.html", "GET")[0], 404)
            self.assertEqual(self.request("/vendor/avr8js.mjs", "GET")[0], 404)

    def test_origin(self):
        for host in ("localhost", "127.0.0.1:0", f"localhost.invalid:{self.port}", ""):
            self.assertEqual(self.request(Host=host, Origin="http://" + host)[0], 403)
        for origin in ("null", "https://" + self.host, f"http://localhost:{self.port}",
                       "http://" + self.host + ".invalid"):
            self.assertEqual(self.request(Origin=origin)[0], 403)
            self.assertEqual(self.request("/", "GET", Origin=origin)[0], 403)

    def test_input(self):
        self.assertEqual(self.request(**{"Content-Type": "text/plain"})[0], 415)
        self.assertEqual(self.request(**{"Transfer-Encoding": "chunked"})[0], 400)
        self.assertEqual(self.request(**{"Content-Length": "-1"})[0], 400)
        self.assertEqual(self.request(body=b" " * 65537)[0], 413)
        for body in (b" " * 65536, b"[1]", b"\xff", b"{"):
            self.assertEqual(self.request(body=body)[0], 400)

    def test_schema(self):
        for body in (b'{"netlist":".end"}', json.dumps(DIVIDER).replace(
                '"kind":', '"kind":"op","kind":').encode(),
                     json.dumps(dict(DIVIDER, path="abc")).encode(),
                     json.dumps(DIVIDER).replace("mid", "bad.node").encode()):
            status, result = self.request(body=body)
            self.assertEqual(status, 400, result)

    def test_real_transient(self):
        circuit = {
            "analysis": {"kind": "tran", "step": .00005, "stop": .03},
            "components": [*DIVIDER["components"][:2],
                           {"type": "C", "p": "mid", "n": "0", "farads": 1e-6}],
        }
        status, result = self.request(body=json.dumps(circuit).encode())
        self.assertEqual(status, 200, result)
        times, values = result["seconds"], result["volts"]["mid"]
        self.assertEqual(len(times), len(values))
        self.assertTrue(all(a < b for a, b in zip(times, times[1:])))
        self.assertAlmostEqual(times[-1], .03)
        self.assertLess(values[0], values[-1])
        self.assertAlmostEqual(values[-1], 4.751, delta=.01)

    def test_real_divider(self):
        body = json.dumps(DIVIDER).encode().ljust(65536)
        status, result = self.request(body=body)
        self.assertEqual(status, 200, result)
        self.assertEqual(result["engine"], "ngspice")
        self.assertEqual(result["analysis"], "op")
        self.assertIn("version", result)
        self.assertAlmostEqual(result["volts"]["mid"][0], 2.5)


if __name__ == "__main__":
    unittest.main()
