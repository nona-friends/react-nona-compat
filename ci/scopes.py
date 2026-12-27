"""The native dialog edits actual BRU files. Accept only the expected values."""
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path
from secrets import token_hex
import json
import sys


tmp = Path(sys.argv[1])
folder = tmp / 'scope-collection' / 'Orders'
root = folder.parent
folder.mkdir(parents=True, mode=0o700)
(root / 'bruno.json').write_text(json.dumps(dict(name='Store API', version='1', type='collection')))
(root / 'collection.bru').write_text("""auth {
  mode: apikey
}

auth:apikey {
  key: X-Store
  value: {{store}}
  placement: header
}

vars:pre-request {
  store: initial
}

docs {
  Keep these notes.
}
""")

expected = [
    ('/orders', 'initial', None),
    ('/orders', 'revised', None),
    ('/orders', None, 'Bearer folder-value'),
    ('/catalog', 'revised', None),
    ('/orders', None, 'Bearer folder-value'),
]


class Handler(BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def do_GET(self):
        number = self.server.count + 1
        actual = (self.path, self.headers.get('X-Store'), self.headers.get('Authorization'))
        if number > len(expected) or actual != expected[number - 1] or (
                self.headers.get('X-Draft') != ('retained' if number in (2, 3) else 'initial')):
            (tmp / 'failed').write_text(f'Incorrect request {number}')
            self.close_connection = True
            return
        reply = token_hex(12).encode('ascii')
        self.send_response(200)
        self.send_header('Content-Type', 'text/plain')
        self.send_header('Content-Length', str(len(reply)))
        self.end_headers()
        self.wfile.write(reply)
        self.server.count = number
        (tmp / f'scope-{number}').write_bytes(reply)
        print('PASS scope request', number, flush=True)


server = HTTPServer(('127.0.0.1', 0), Handler)
server.count = 0
for directory, name in [(folder, 'orders'), (root, 'catalog')]:
    (directory / (name + '.bru')).write_text(f"""meta {{
  name: {name.title()}
  type: http
  seq: 1
}}

get {{
  url: http://127.0.0.1:{server.server_port}/{name}
  body: none
  auth: inherit
}}

headers {{
  X-Draft: initial
}}
""")
(tmp / 'scopes-ready').write_text('ready')
server.serve_forever()
