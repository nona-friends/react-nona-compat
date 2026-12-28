"""One private CA, two loopback WSS peers and three ordered GTK connections."""
import base64
import hashlib
import os
import select
import socket
import ssl
import subprocess
import sys
from http.client import parse_headers
from pathlib import Path
from tempfile import TemporaryDirectory

tmp = Path(sys.argv[1])
host = '127.0.0.1'
os.umask(0o077)


def require(condition, reason):
    if not condition:
        raise AssertionError(reason)


def receipt(name):
    print('PASS WSS', name)
    (tmp / ('ws-' + name)).write_text('ok')


def certificates():
    # Nothing below the temporary directory, including CA and leaf private
    # keys, is needed after SSLContext has loaded each server key pair.
    with TemporaryDirectory(dir='/tmp', prefix='bruno-wss-') as directory:
        def openssl(*args):
            subprocess.run(['openssl', *args], cwd=directory, check=True, timeout=10,
                           stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)

        key = ['-newkey', 'ec', '-pkeyopt', 'ec_paramgen_curve:prime256v1', '-nodes', '-sha256']
        openssl('req', '-new', '-x509', *key, '-days', '1', '-subj', '/CN=Bruno GTK temporary CA',
                '-keyout', 'ca.key', '-out', 'ca.pem', '-addext', 'basicConstraints=critical,CA:TRUE,pathlen:0',
                '-addext', 'keyUsage=critical,keyCertSign,cRLSign', '-addext', 'subjectKeyIdentifier=hash')
        root = Path(directory)
        (tmp / 'ws-ca.pem').write_bytes((root / 'ca.pem').read_bytes())
        contexts = []
        for serial, address in enumerate((host, '127.0.0.2'), 1):
            openssl('req', '-new', *key, '-subj', '/CN=Bruno GTK peer',
                    '-keyout', 'peer.key', '-out', 'peer.csr')
            (root / 'peer.ext').write_text('basicConstraints=critical,CA:FALSE\n'
                                           'keyUsage=critical,digitalSignature\nextendedKeyUsage=serverAuth\n'
                                           f'subjectAltName=IP:{address}\n')
            openssl('x509', '-req', '-in', 'peer.csr', '-CA', 'ca.pem', '-CAkey', 'ca.key',
                    '-set_serial', str(serial), '-days', '1', '-sha256', '-extfile', 'peer.ext', '-out', 'peer.pem')
            openssl('verify', '-CAfile', 'ca.pem', '-purpose', 'sslserver', '-verify_ip', address, 'peer.pem')
            context = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
            context.minimum_version = ssl.TLSVersion.TLSv1_3
            context.num_tickets = 0
            context.load_cert_chain(root / 'peer.pem', root / 'peer.key')
            contexts.append(context)
        return contexts


def listen(name):
    server = socket.create_server((host, 0))
    url = f'wss://{host}:{server.getsockname()[1]}/secure'
    rows = ['meta {', '  name: ' + name, '  type: ws', '  seq: 1', '}', '',
            'ws {', '  url: ' + url, '  body: ws', '  auth: none', '}', '']
    (tmp / (name + '.bru')).write_text('\n'.join(rows))
    return server


def reject(server, context, alert, marker):
    # Nona 0.38 sends the certificate verification alert before client
    # Finished. A mere TCP connection failure cannot satisfy this check.
    with server.accept()[0] as raw:
        raw.settimeout(15)
        try:
            with context.wrap_socket(raw, server_side=True):
                raise AssertionError('Unexpectedly completed TLS handshake')
        except ssl.SSLError as error:
            require((error.reason or '').endswith(alert), 'Unexpected TLS alert: ' + str(error.reason))
    receipt(marker)


def upgrade(server, context):
    with server.accept()[0] as raw:
        raw.settimeout(20)
        with context.wrap_socket(raw, server_side=True) as peer, peer.makefile('rb') as stream:
            require(stream.readline(4096) == b'GET /secure HTTP/1.1\r\n', 'Wrong upgrade request')
            headers = parse_headers(stream)
            require(headers.get('Upgrade', '').lower() == 'websocket' and
                    headers.get('Connection', '').lower() == 'upgrade' and
                    headers.get_all('Sec-WebSocket-Version') == ['13'], 'Bad upgrade headers')
            key = headers.get('Sec-WebSocket-Key', '').encode('ascii')
            require(len(base64.b64decode(key, validate=True)) == 16, 'Invalid WebSocket key')
            accept = base64.b64encode(hashlib.sha1(key + b'258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest())
            peer.sendall(b'HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n'
                         b'Sec-WebSocket-Accept: ' + accept + b'\r\n\r\n')
            peer.sendall(b'\x81\x0csecure hello')
            require(stream.read(2) == b'\x88\x82', 'Expected masked Close with status only')
            mask = stream.read(4)
            data = stream.read(2)
            require(len(mask) == 4 and bytes(a ^ b for a, b in zip(mask, data)) == b'\x03\xe8',
                    'Expected Close 1000')
            peer.sendall(b'\x88\x02\x03\xe8')
            receipt('secure-close')


try:
    correct, mismatch = certificates()
    with listen('secure') as secure, listen('wrong-name') as wrong:
        receipt('tls-ready')
        reject(secure, correct, 'ALERT_UNKNOWN_CA', 'untrusted')
        upgrade(secure, correct)
        reject(wrong, mismatch, 'ALERT_BAD_CERTIFICATE', 'mismatch')
        select.select([secure, wrong], [], [])
        raise AssertionError('Unexpected WSS retry')
except Exception as error:
    (tmp / 'failed').write_text('WSS fixture failed: ' + str(error))
    raise
