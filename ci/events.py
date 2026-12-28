"""GTK SSE fixture. An interrupted stream gets a receipt only on peer EOF/reset."""
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from threading import Event, Lock
import json
import select
import sys
import time

tmp = Path(sys.argv[1])
root = tmp / 'events-collection'
root.mkdir()
lock = Lock()
streams = 0
closed = {index: Event() for index in (1, 2, 4, 5)}


class Events(BaseHTTPRequestHandler):
    protocol_version = 'HTTP/1.1'
    disable_nagle_algorithm = True

    def chunk(self, data):
        self.wfile.write(f'{len(data):x}\r\n'.encode() + data + b'\r\n')
        self.wfile.flush()

    def progress(self):
        # Deliberately divide a UTF-8 BOM and a CRLF across HTTP chunks.
        self.chunk(b'\xef\xbb')
        time.sleep(.06)
        self.chunk(b'\xbf: connected\r\nevent: progress\r')
        time.sleep(.06)
        self.chunk(b'\ndata: {"state":"ready","count":2}\r\n\r\n')

    def multiline(self):
        self.chunk(b'data: Caf\xc3')
        time.sleep(.06)
        self.chunk(b'\xa9 ' + '東京'.encode() + b'\r')
        time.sleep(.06)
        self.chunk(b'\ndata: second line\r\n\r\n')

    def observe_close(self, number):
        # Never send the terminating HTTP chunk on these two connections.
        # A timeout, another request on the socket or a server-side close
        # cannot satisfy the cancellation check.
        self.connection.settimeout(30)
        try:
            if self.connection.recv(1):
                raise AssertionError('Unexpected data on a live SSE connection')
        except ConnectionResetError:
            pass
        self.close_connection = True
        print('PASS SSE closed', number, flush=True)
        (tmp / f'closed-{number}').write_text('closed')
        closed[number].set()

    def stream(self):
        global streams
        with lock:
            streams += 1
            number = streams
        if number > 7:
            raise AssertionError('Unexpected stream retry')
        if number - 1 in closed and not closed[number - 1].wait(3):
            raise AssertionError('Previous stream still connected')
        if number == 5:
            (tmp / 'before-headers').write_text('waiting')
            self.observe_close(number)
            return
        self.send_response(200)
        self.send_header('Content-Type', 'text/event-stream; charset=utf-8')
        self.send_header('Content-Encoding', 'identity')
        self.send_header('Transfer-Encoding', 'chunked')
        self.send_header('Cache-Control', 'no-cache')
        self.send_header('Connection', 'keep-alive' if number in closed else 'close')
        self.end_headers()
        if number == 7:
            self.chunk(b'data: switched away\n\n')
            (tmp / 'session-stream').write_text('waiting')
            deadline = time.monotonic() + 20
            while not (tmp / 'release-session').exists():
                if time.monotonic() > deadline or select.select([self.connection], [], [], .04)[0]:
                    raise AssertionError('Stream ended before history consent was revoked')
            self.chunk(b'data: only in memory\n\n')
            self.chunk(b'')
            return
        if number == 4:
            self.chunk(b'data: interrupted\n\ndata: pending')
            self.observe_close(number)
            return
        if number == 2:
            self.chunk(b'event: waiting\ndata: hold for cancel\n\n')
            self.observe_close(number)
            return
        self.progress()
        if number == 1:
            # Wait for the test to observe the first rendered event.
            deadline = time.monotonic() + 30
            while not (tmp / 'events-next').exists():
                if time.monotonic() > deadline or select.select([self.connection], [], [], .04)[0]:
                    raise AssertionError('Stream ended before the second event was requested')
        self.multiline()
        if number == 1:
            self.observe_close(number)
            return
        # Bruno delivers a final data line even without a blank line at EOF.
        self.chunk(b'data: EOF')
        self.chunk(b'')
        print('PASS SSE finite', flush=True)
        (tmp / 'events-finished').write_text('finished')

    def do_GET(self):
        try:
            if self.path == '/stream':
                return self.stream()
            if self.path != '/other':
                raise AssertionError('Unexpected URL')
            reply = b'ordinary response'
            self.send_response(200)
            self.send_header('Content-Type', 'text/plain')
            self.send_header('Content-Length', str(len(reply)))
            self.send_header('Connection', 'close')
            self.end_headers()
            self.wfile.write(reply)
            print('PASS SSE ordinary', flush=True)
            (tmp / 'events-other').write_text('ordinary')
        except Exception:
            (tmp / 'failed').write_text('Unexpected SSE request, disconnect or timeout')
            raise


server = ThreadingHTTPServer(('127.0.0.1', 0), Events)
host = 'http://127.0.0.1:' + str(server.server_port)
(root / 'bruno.json').write_text(json.dumps(dict(name='Event streams', version='1', type='collection')))
for index, name in enumerate(['Stream', 'Other'], 1):
    rows = ['meta {', '  name: ' + name, '  type: http', '  seq: ' + str(index), '}', '',
            'get {', '  url: ' + host + '/' + name.lower(), '  body: none', '  auth: none', '}', '']
    if name == 'Stream':
        rows.extend(['headers {', '  Accept: text/event-stream', '}', '',
                     'assert {', '  res.status: eq 200', '  res.body: contains data: EOF', '}', ''])
    (root / (name + '.bru')).write_text('\n'.join(rows), encoding='utf-8')
(tmp / 'events-dir').write_text(str(root.resolve()))
(tmp / 'events-ready').write_text(host)
server.serve_forever()
