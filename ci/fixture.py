"""One synthetic Bruno session. No upstream network or real credentials."""

import json
import secrets
import inventory
import sys
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path


directory = Path(sys.argv[1])
target = "/echo?kind=bruno%20gtk&item=a&item=b"
body = '{"city":"Казань","label":"native"}'
sequence = iter(range(1, 8))
lock = threading.Lock()


def publish(name, value):
    temp = directory / (name + ".part")
    temp.write_text(value + "\n", encoding="utf-8")
    temp.replace(directory / name)


class Handler(BaseHTTPRequestHandler):
    def do_GET(self):
        inventory.check_auth(self, publish)

    def log_message(self, *args):
        # Emit only checked synthetic values below.
        pass

    def reply(self, status, nonce, outcome):
        payload = json.dumps({"reply": outcome + "-" + nonce}, separators=(",", ":")).encode()
        # Exactly four headers fit the first page of the upstream table.
        self.send_response_only(status)
        self.send_header("Bruno-Id", "h-" + nonce)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(payload)))
        self.send_header("Connection", "close")
        self.end_headers()
        self.wfile.write(payload)

    def await_disconnect(self, number):
        if number == 3:
            # Cancel an already exposed reader. The other pending exchanges
            # block before response headers to exercise both fetch phases.
            self.send_response_only(200)
            self.send_header("Content-Length", "1024")
            self.end_headers()
            self.wfile.write(b"partial response")
            self.wfile.flush()
        publish("waiting-" + str(number), "ready")
        try:
            self.connection.settimeout(9)
            if self.connection.recv(1):
                raise ValueError("extra data on pending connection")
        except ConnectionResetError:
            pass
        publish("closed-" + str(number), "disconnected")
        print("Peer disconnected", number, flush=True)

    def do_POST(self):
        if self.path.startswith("/inventory/"):
            return inventory.check_order(self, publish)
        with lock:
            number = next(sequence, 7)
        try:
            self.connection.settimeout(5)
            expected = body.encode("utf-8")
            if (self.path != target
                    or self.headers.get_all("X-Bruno-Case") != ["edited:42"]
                    or "X-Disabled" in self.headers
                    or self.headers.get_content_type() != "application/json"
                    or self.headers.get("Content-Length") != str(len(expected))
                    or self.rfile.read(len(expected)) != expected):
                raise ValueError("unexpected request target, headers or body")
            if number > 6:
                raise ValueError("unexpected extra request")
            print(json.dumps({
                "number": number, "method": self.command, "target": self.path,
                "X-Bruno-Case": self.headers["X-Bruno-Case"], "disabledAbsent": True,
                "body": body, "bytes": len(expected)
            }, ensure_ascii=False), flush=True)
            if number in (3, 4, 6):
                self.await_disconnect(number)
                return
            nonce = secrets.token_hex(6)
            status = 422 if number == 2 else 201
            self.reply(status, nonce, "invalid" if status == 422 else "accepted")
            publish("id-" + str(number), nonce)
            print("Response", number, status, nonce, flush=True)
        except (ValueError, OSError) as error:
            publish("failed", "Exchange " + str(number) + " failed: " + str(error))
            print("Fixture failure", number, error, flush=True)


with ThreadingHTTPServer(("127.0.0.1", 0), Handler) as server:
    base = "http://127.0.0.1:" + str(server.server_port)
    inventory.prepare(directory, base)
    publish("request.bru", """meta {
  name: Nona loopback
  type: http
  seq: 1
}

post {
  url: """ + base + target + """
  body: json
  auth: none
}

headers {
  X-Bruno-Case: original
  ~X-Disabled: never-send
}

body:json {
  """ + body + """
}""")
    publish("url", base)
    server.serve_forever()
