"""Private GTK fixture. Check the exact request target without logging it."""
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path
from secrets import token_hex
import json
import sys


tmp = Path(sys.argv[1])
root = tmp / 'auth-collection'
upstream = Path('client/upstream/e2e/tests/auth/apikey/fixtures/collections/apikey-auth-mode-test')

# Folders precede the top-level requests. The last two rows are the same
# request before and after switching from inherited to local authentication.
expected = [
    ('/folder?keep=1&folder_key=branch%2Bvalue%26more', None, None),
    ('/public', None, None),
    ('/header', 'x-api-key', 'secret-key-value'),
    ('/query?keep=1&api_key=secret-key-value', None, None),
    ('/root?keep=1', 'x-scope-key', 'scope-fixture'),
    ('/root?keep=1&edited_key=edited%2Bvalue%26more', None, None),
]


class Handler(BaseHTTPRequestHandler):
    def log_message(self, *args):
        # BaseHTTPRequestHandler normally logs complete URLs, including keys.
        pass

    def do_GET(self):
        number = self.server.received + 1
        try:
            path, name, value = expected[number - 1]
            fields = [(k.lower(), v) for k, v in self.headers.items() if
                      k.lower().startswith('x-') or k.lower() in
                      ('authorization', 'cookie', 'edited_key', 'folder_key', 'api_key')]
            if self.path != path or fields != ([(name, value)] if name else []):
                raise ValueError()
            if number == 6 and not (tmp / 'auth-reopened').exists():
                raise ValueError()
            reply = ('verified-' + token_hex(10)).encode('ascii')
            self.send_response(200)
            self.send_header('Content-Type', 'text/plain')
            self.send_header('Content-Length', str(len(reply)))
            self.end_headers()
            self.wfile.write(reply)
            self.server.received = number
            (tmp / f'auth-{number}').write_bytes(reply)
            print('PASS private authorization exchange', number, flush=True)
        except Exception:
            (tmp / 'failed').write_text(f'Unexpected authorization request {number}')
            self.close_connection = True


def request(path, name, seq, target):
    path.write_text('\n'.join([
        'meta {', '  name: ' + name, '  type: http', '  seq: ' + str(seq), '}', '',
        'get {', '  url: ' + host + target, '  body: none', '  auth: inherit', '}', '',
    ]))


server = HTTPServer(('127.0.0.1', 0), Handler)
server.received = 0
host = 'http://127.0.0.1:' + str(server.server_port)
root.mkdir(mode=0o700)
(root / 'bruno.json').write_text(json.dumps(dict(name='Private API keys', version='1', type='collection')))
(root / 'collection.bru').write_text("""auth {
  mode: apikey
}

auth:apikey {
  key: X-Scope-Key
  value: {{root_secret}}
  placement: header
}

vars:pre-request {
  root_secret: scope-fixture
}
""")
folder = root / 'Branch'
folder.mkdir()
(folder / 'folder.bru').write_text("""meta {
  name: Branch
  seq: 1
}

auth {
  mode: apikey
}

auth:apikey {
  key: folder_key
  value: {{folder_secret}}
  placement: queryparams
}

vars:pre-request {
  folder_secret: branch+value&more
}
""")
request(folder / 'override.bru', 'Folder override', 1, '/folder?keep=1')
public = root / 'Public'
public.mkdir()
(public / 'folder.bru').write_text('meta {\n  name: Public\n  seq: 2\n}\n\nauth {\n  mode: none\n}\n')
request(public / 'public.bru', 'Public request', 1, '/public')

# Change only the endpoint. Keep the pinned variables and Chai tests verbatim.
for key, target in [('header', '/header'), ('query', '/query?keep=1')]:
    filename = f'dynamic-{key}-key.bru'
    source = (upstream / filename).read_bytes()
    original = b'http://localhost:8081/ping'
    if source.count(original) != 1:
        raise ValueError('Unexpected pinned API key fixture')
    (root / filename).write_bytes(source.replace(original, (host + target).encode('ascii')))
request(root / 'root.bru', 'Collection default', 3, '/root?keep=1')
(tmp / 'auth-ready').write_text(host)
server.serve_forever()
