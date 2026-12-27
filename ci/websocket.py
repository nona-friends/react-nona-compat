"""Independent loopback WebSocket peer for the GTK collection scenario."""
import base64
import hashlib
from http.client import parse_headers
import json
from pathlib import Path
import socketserver
import struct
import sys
from threading import Lock
import time

tmp = Path(sys.argv[1])
root = tmp / 'ws-collection'
guid = b'258EAFA5-E914-47DA-95CA-C5AB0DC85B11'
normal = struct.pack('!H', 1000)
lock = Lock()
keys = set()


def require(condition, message):
    if not condition:
        raise AssertionError(message)


def receipt(name):
    print('PASS WS', name, flush=True)
    (tmp / ('ws-' + name)).write_text('ok')


class Peer(socketserver.StreamRequestHandler):
    disable_nagle_algorithm = True
    timeout = 25

    def send(self, opcode, data, final=True):
        # All fixture replies fit the short server-frame encoding.
        require(len(data) < 126, 'Oversized fixture frame')
        self.wfile.write(bytes([opcode | (0x80 if final else 0), len(data)]) + data)

    def read(self, size):
        data = self.rfile.read(size)
        require(len(data) == size, 'Unexpected EOF inside WebSocket exchange')
        return data

    def receive(self):
        first, second = self.read(2)
        require(first & 0xf0 == 0x80 and second & 0x80, 'Expected a complete masked frame')
        opcode = first & 15
        size = second & 127
        require(size != 127 and (opcode < 8 or size <= 125), 'Oversized frame')
        if size == 126:
            size = struct.unpack('!H', self.read(2))[0]
            require(size >= 126, 'Non-minimal frame size')
        mask = self.read(4)
        return opcode, bytes(byte ^ mask[i % 4] for i, byte in enumerate(self.read(size)))

    def first_session(self):
        receipt('open')
        # Split é across continuation frames with a control frame in between.
        ready = '{"state":"ready","city":"Café 東京"}'.encode()
        cut = ready.index(b'\xc3') + 1
        self.send(1, ready[:cut], final=False)
        self.send(9, b'from server')
        self.send(0, ready[cut:])
        expected = [('json', b'{\n  "action": "subscribe"\n}'),
                    ('text', b'hello green'), ('xml', b'<room>green</room>')]
        pings = 0
        pong = False
        while True:
            opcode, data = self.receive()
            if opcode == 9:
                self.send(10, data)
                pings += 1
                require(data in (b'', b'ping'), 'Unexpected Ping payload')
                if data == b'ping':
                    receipt('manual')
                elif pings == 1:
                    receipt('ping')
            elif opcode == 10:
                require(not pong and data == b'from server', 'Wrong or duplicate Pong')
                pong = True
                receipt('pong')
            elif opcode == 8:
                require(not expected and pong and pings >= 2, 'Premature disconnect')
                require(data == normal, 'Expected client Close 1000')
                self.send(8, normal)
                receipt('closed')
                return
            else:
                require(opcode == 1 and expected, 'Unexpected message or frame type')
                kind, content = expected.pop(0)
                require(data == content, 'Wrong ' + kind + ' message bytes')
                self.send(1, (kind + ' accepted').encode())
                receipt(kind)

    def second_session(self):
        self.send(1, b'reconnected')
        self.send(8, normal + b'done')
        while True:
            opcode, data = self.receive()
            if opcode == 9:
                self.send(10, data)
                continue
            require(opcode == 8 and data == normal + b'done', 'Missing server Close reply')
            receipt('reconnected')
            return

    def handshake(self):
        method, path, version = self.rfile.readline(4096).decode('ascii').split()
        require(method == 'GET' and version == 'HTTP/1.1', 'Expected HTTP/1.1 GET')
        headers = parse_headers(self.rfile)
        require(headers.get('Upgrade', '').lower() == 'websocket' and
                headers.get('Connection', '').lower() == 'upgrade', 'Missing WebSocket upgrade')
        require(headers.get_all('Sec-WebSocket-Version') == ['13'], 'Expected version 13')
        key = headers.get('Sec-WebSocket-Key', '').encode('ascii')
        require(len(base64.b64decode(key, validate=True)) == 16, 'Invalid WebSocket key')
        if path == '/timeout':
            # Deliberately withhold all response bytes until the client times out.
            self.connection.settimeout(5)
            start = time.monotonic()
            try:
                require(not self.rfile.read(1), 'Unexpected bytes during stalled upgrade')
            except ConnectionResetError:
                pass
            require(time.monotonic() - start >= .5, 'Premature cancellation of stalled upgrade')
            receipt('timeout')
            return
        if path == '/refused':
            self.wfile.write(b'HTTP/1.1 403 Forbidden\r\nContent-Length: 0\r\nConnection: close\r\n\r\n')
            receipt('refused')
            return
        require(path == '/ws/echo?room=green', 'Wrong path or unresolved query')
        require(headers.get_all('X-Room') == ['green'] and 'X-Disabled' not in headers,
                'Wrong interpolated or disabled header')
        offered = ','.join(headers.get_all('Sec-WebSocket-Protocol', []))
        require([item.strip() for item in offered.split(',')] == ['soap', 'mqtt'], 'Wrong subprotocols')
        with lock:
            require(key not in keys and len(keys) < 2, 'Unexpected retry or reused WebSocket key')
            keys.add(key)
            session = len(keys)
        accept = base64.b64encode(hashlib.sha1(key + guid).digest())
        self.wfile.write(b'HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n'
                         b'Sec-WebSocket-Accept: ' + accept + b'\r\nSec-WebSocket-Protocol: mqtt\r\n\r\n')
        if session == 1:
            self.first_session()
        else:
            self.second_session()

    def handle(self):
        try:
            self.handshake()
        except Exception as error:
            (tmp / 'failed').write_text('WebSocket fixture failed: ' + str(error))
            raise


source = Path('client/upstream/e2e/tests/websockets/multi-message-bru/fixtures/collection/ws-multi-msg.bru')
original = source.read_bytes()
require(hashlib.sha256(original).hexdigest() == 'a2d0c053ec7acce94f74b7804a2b746f7e49e2d51af483a8346914e8509181bf',
        'Unexpected Bruno multi-message fixture')
root.mkdir()
server = socketserver.ThreadingTCPServer(('127.0.0.1', 0), Peer)
server.daemon_threads = True
base = 'ws://127.0.0.1:' + str(server.server_address[1])
(root / 'bruno.json').write_text(json.dumps(dict(name='Sockets', version='1', type='collection')))
(root / 'collection.bru').write_text('vars:pre-request {\n  socket: ' + base + '\n  room: green\n}\n')
echo = original.decode().replace('name: ws-multi-msg', 'name: Echo')
echo = echo.replace('ws://localhost:8081/ws/echo', '{{socket}}/ws/echo?room={{room}}')
fields = """headers {
  X-Room: {{room}}
  ~X-Disabled: never
  Sec-WebSocket-Protocol: soap
  Sec-WebSocket-Protocol: mqtt
  Sec-WebSocket-Version: 13
}

"""
(root / 'Echo.bru').write_text(echo.replace('body:ws {', fields + 'body:ws {', 1), encoding='utf-8')
for seq, name in enumerate(['Timeout', 'Refused'], 2):
    rows = ['meta {', '  name: ' + name, '  type: ws', '  seq: ' + str(seq), '}', '',
            'ws {', '  url: {{socket}}/' + name.lower(), '  body: ws', '  auth: none', '}', '']
    if name == 'Timeout':
        rows.extend(['settings {', '  timeout: 1000', '}', ''])
    (root / (name + '.bru')).write_text('\n'.join(rows), encoding='utf-8')
(tmp / 'ws-dir').write_text(str(root.resolve()))
(tmp / 'ws-ready').write_text(base)
server.serve_forever()
