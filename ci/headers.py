"""Check actual GTK sends against Bruno's pinned timeline header fixtures."""
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path
from secrets import token_hex
import sys


tmp = Path(sys.argv[1])
root = tmp / 'headers-collection'
source = (Path(__file__).resolve().parents[1] / 'client/upstream/e2e/tests/response'
          / 'timeline-headers/fixtures/collections/bru')
defaults = {
    'User-Agent': 'bruno-runtime/2.0.0',
    'Accept': 'application/json, text/plain, */*',
    'Accept-Encoding': 'identity',
    'Connection': 'keep-alive',
}


def expected(number, host):
    # Keep the wire expectations independent of the client and script engine.
    fields = {'Host': host, 'shared-header-1': 'request-shared-value-1'}
    for scope in ('collection', 'folder-1', 'folder-2', 'request'):
        for index in (1, 2):
            fields[f'{scope}-header-{index}'] = f'{scope}-header-value-{index}'
            fields[f'{scope}-set-header-{index}'] = f'{scope}-set-header-script-{index}'
            fields[f'{scope}-delete-headers-{index}'] = None
        fields[f'{scope}-delete-header-1'] = None
        fields[f'{scope}-interpolated-1'] = f'{scope}-interpolated-script-1'
    fields.update({key: value if number == 1 else None for key, value in defaults.items()})
    if number >= 3:
        # A folder's explicit value wins over the request's default omission.
        fields['Accept'] = 'application/example'
    return fields


class Handler(BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def fail(self, reason):
        (tmp / 'failed').write_text(f'Incorrect headers request {self.server.count + 1}: {reason}\n')
        self.close_connection = True
        self.send_error(400)

    def do_GET(self):
        number = self.server.count + 1
        if number > 4 or self.path != '/headers':
            return self.fail('unexpected target or extra send')
        for name, value in expected(number, self.server.host).items():
            # Match case-insensitively and require exactly one copy.
            if self.headers.get_all(name, []) != ([] if value is None else [value]):
                return self.fail(name + (' should be absent' if value is None else ' missing, repeated or incorrect'))
        reply = token_hex(12).encode('ascii')
        self.send_response(200)
        self.send_header('Content-Type', 'text/plain')
        self.send_header('Content-Length', str(len(reply)))
        self.send_header('Connection', 'close')
        self.end_headers()
        self.wfile.write(reply)
        self.server.count = number
        (tmp / f'headers-{number}').write_bytes(reply)
        print('PASS headers request', number, flush=True)


with HTTPServer(('127.0.0.1', 0), Handler) as server:
    server.count = 0
    server.host = f'127.0.0.1:{server.server_port}'
    origin = 'http://' + server.host
    request = 'folder-1/folder-2/get-headers.bru'
    for path in ('bruno.json', 'collection.bru', 'folder-1/folder.bru', 'folder-1/folder-2/folder.bru', request):
        data = (source / path).read_bytes()
        if path == request:
            old = b'http://localhost:8081/headers'
            if data.count(old) != 1:
                raise ValueError('The pinned Bruno URL changed.')
            data = data.replace(old, (origin + '/headers').encode('ascii'))
        target = root / path
        target.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
        target.write_bytes(data)
    (tmp / 'headers-ready').write_text(origin)
    server.serve_forever()
