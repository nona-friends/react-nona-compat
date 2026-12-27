"""Exercise the GTK editor and runner over loopback, checking actual HTTP bytes."""
from email.parser import BytesParser
from email.policy import default
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path
import json
import signal
import sys
import tempfile
import uuid

tmp = Path(sys.argv[1])
folder = tempfile.TemporaryDirectory(prefix='bruno-data-', dir='/tmp')
signal.signal(signal.SIGTERM, lambda *_: sys.exit(0))
root = Path(folder.name)
forms = root / 'Forms'
forms.mkdir(parents=True)
a = bytes(range(256)) + b'\r\n\x00'
b = b'\x00\xff\n' + uuid.uuid4().bytes + b'\x00'
(root / 'a.bin').write_bytes(a)
(root / 'b.bin').write_bytes(b)
(root / 'bruno.json').write_text(json.dumps(dict(name='File transfers', version='1', type='collection')))
sequence = ['Post', 'Binary', 'Fields', 'XML', 'SPARQL', 'Post']
seen = 0
boundaries = set()


def verify_form(mime, body):
    envelope = b'Content-Type: ' + mime.encode('ascii') + b'\r\nMIME-Version: 1.0\r\n\r\n'
    form = BytesParser(policy=default).parsebytes(envelope + body)
    assert form.get_content_type() == 'multipart/form-data'
    boundary = form.get_boundary()
    assert boundary and boundary not in boundaries
    boundaries.add(boundary)
    assert body.endswith(b'--' + boundary.encode() + b'--\r\n')
    assert not form.defects
    fields = []
    for part in form.iter_parts():
        assert not part.defects and part.get_content_disposition() == 'form-data'
        fields.append((part.get_param('name', header='Content-Disposition'), part.get_filename(),
                       part.get_content_type(), part.get_payload(decode=True)))
    assert fields == [
        ('tag', None, 'text/plain', b'changed'),
        ('tag', None, 'text/plain', 'Казань 🐝'.encode()),
        ('documents', 'a.bin', 'application/octet-stream', a),
        ('documents', 'b.bin', 'application/octet-stream', b),
    ]


def verify(name, mime, body):
    if name == 'Post':
        assert 'tag: changed' in (forms / 'Post.bru').read_text()
        verify_form(mime, body)
    elif name == 'Binary':
        assert mime == 'application/octet-stream' and body == b
    elif name == 'Fields':
        assert mime == 'application/x-www-form-urlencoded'
        assert body == b'tags=frontend&tags=a+b%2B%26&empty=&name=Caf%C3%A9'
    elif name == 'XML':
        assert mime == 'application/xml' and body == '<echo>Казань 🐝</echo>'.encode()
    else:
        assert mime == 'application/sparql-query'
        assert body == b'SELECT ?s WHERE { ?s ?p ?o } LIMIT 1'


class Uploads(BaseHTTPRequestHandler):
    def do_POST(self):
        global seen
        try:
            name = sequence[seen]
            assert self.path == '/' + name and not self.headers.get('Authorization')
            size = int(self.headers['Content-Length'])
            assert 0 < size < 32768
            body = self.rfile.read(size)
            assert len(body) == size
            verify(name, self.headers['Content-Type'], body)
            seen += 1
            proof = uuid.uuid4().hex
            (tmp / ('upload-' + str(seen))).write_text(proof)
            print('PASS upload', seen, name, len(body), 'bytes')
            reply = proof.encode()
            self.send_response(200)
            self.send_header('Content-Type', 'text/plain')
            self.send_header('Content-Length', str(len(reply)))
            self.end_headers()
            self.wfile.write(reply)
        except Exception:
            (tmp / 'failed').write_text('Unexpected upload or wire data')
            self.send_error(400)
            raise


server = HTTPServer(('127.0.0.1', 0), Uploads)
host = 'http://127.0.0.1:' + str(server.server_port)
(root / 'collection.bru').write_text('vars:pre-request {\n  city: Казань 🐝\n}\n', encoding='utf-8')


def request(index, mode, block, lines):
    name = sequence[index - 1]
    rows = [f'meta {{', '  name: ' + name, '  type: http', '  seq: ' + str(index), '}', '',
            'post {', '  url: ' + host + '/' + name, '  body: ' + mode, '  auth: none', '}', '',
            'body:' + block + ' {', *['  ' + line for line in lines], '}', '']
    (forms / (name + '.bru')).write_text('\n'.join(rows), encoding='utf-8')


request(1, 'multipartForm', 'multipart-form', [
    'tag: initial', 'tag: {{city}} @contentType(text/plain)',
    'documents: @file(a.bin|b.bin) @contentType(application/octet-stream)',
    '~ignored: @file(missing.bin)'
])
request(2, 'file', 'file', ['file: @file(a.bin) @contentType(application/octet-stream)'])
request(3, 'formUrlEncoded', 'form-urlencoded', [
    'tags: frontend', 'tags: a b+&', 'empty: ', 'name: Café', '~skip: {{unset}}'
])
request(4, 'xml', 'xml', ['<echo>{{city}}</echo>'])
request(5, 'sparql', 'sparql', ['SELECT ?s WHERE { ?s ?p ?o } LIMIT 1'])
(tmp / 'upload-dir').write_text(str(root.resolve()))
(tmp / 'upload-ready').write_text(host)
server.serve_forever()
