// A one-day CA and two independent gRPC/TLS endpoints on the same IP.
// Only the first certificate is valid for that IP. No system roots change.
import grpc from '@grpc/grpc-js'
import loader from '@grpc/proto-loader'
import reflection from '@grpc/reflection'
import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { appendFileSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

process.umask(0o077)
const tmp = resolve(process.argv[2])
const host = '127.0.0.1'
const path = name => join(tmp, 'grpc-tls-' + name)
const schema = fileURLToPath(new URL('./grpc-service.proto', import.meta.url))
const definitions = loader.loadSync(schema, { longs: String })
const id = '9007199254740993'
const answer = 'secure reply ' + randomUUID()

function check(ok, detail) {
  if (ok) return
  writeFileSync(join(tmp, 'failed'), 'gRPC TLS fixture: ' + detail)
  throw new Error(detail)
}

function mark(name, data = 'ok') {
  writeFileSync(path(name), data)
  console.log('PASS gRPC TLS', name)
}

function credentials() {
  const cwd = mkdtempSync('/tmp/bruno-grpcs-')
  const openssl = (...args) => execFileSync('openssl', args, { cwd, timeout: 10000, stdio: 'ignore' })
  const read = file => readFileSync(join(cwd, file))
  const key = ['-newkey', 'ec', '-pkeyopt', 'ec_paramgen_curve:prime256v1', '-nodes', '-sha256']
  try {
    openssl('req', '-new', '-x509', ...key, '-days', '1', '-subj', '/CN=Bruno temporary gRPC CA',
      '-keyout', 'ca.key', '-out', 'ca.pem', '-addext', 'basicConstraints=critical,CA:TRUE,pathlen:0',
      '-addext', 'keyUsage=critical,keyCertSign,cRLSign', '-addext', 'subjectKeyIdentifier=hash')
    writeFileSync(path('ca.pem'), read('ca.pem'))
    return [host, '127.0.0.2'].map((address, index) => {
      openssl('req', '-new', ...key, '-subj', '/CN=Bruno loopback gRPC',
        '-keyout', 'peer.key', '-out', 'peer.csr')
      writeFileSync(join(cwd, 'peer.ext'), 'basicConstraints=critical,CA:FALSE\n' +
        'keyUsage=critical,digitalSignature\nextendedKeyUsage=serverAuth\nsubjectAltName=IP:' + address + '\n')
      openssl('x509', '-req', '-in', 'peer.csr', '-CA', 'ca.pem', '-CAkey', 'ca.key',
        '-set_serial', String(index + 1), '-days', '1', '-sha256', '-extfile', 'peer.ext', '-out', 'peer.pem')
      openssl('verify', '-CAfile', 'ca.pem', '-purpose', 'sslserver', '-verify_ip', address, 'peer.pem')
      return grpc.ServerCredentials.createSsl(null, [{ private_key: read('peer.key'), cert_chain: read('peer.pem') }])
    })
  } finally {
    // Credentials are already in memory. Only the public CA leaves this directory.
    rmSync(cwd, { recursive: true, force: true })
  }
}

async function listen(cert, valid) {
  const server = new grpc.Server()
  const allowed = () => valid && existsSync(path('allow')) && !existsSync(path('wrong-ip'))
  server.addService(grpc.loadPackageDefinition(definitions).demo.Ledger.service, {
    Echo(call, reply) {
      check(allowed() && !existsSync(path('echo')), 'Unexpected RPC')
      check(call.metadata.get('x-grpc-test').join() === 'native', 'Unexpected request metadata')
      check(call.request.text === 'alpha' && call.request.id === id, 'Unexpected protobuf message')
      mark('echo', answer)
      reply(null, { text: answer, id })
    }
  })
  new reflection.ReflectionService(definitions).addToServer(server)
  const port = await new Promise((ok, fail) => {
    server.bindAsync(host + ':0', cert, (error, port) => error ? fail(error) : ok(port))
  })

  // Observe grpc-js 1.14.7's actual Http2SecureServer. No client-side
  // failure, DNS error or refusal to connect can substitute for a TLS alert.
  const [listener] = server.http2Servers.keys()
  check(listener?.address().port === port, 'Missing gRPC TLS listener')
  listener.on('tlsClientError', error => {
    const name = valid ? 'untrusted' : 'mismatch'
    check(valid ? !existsSync(path('allow')) : existsSync(path('wrong-ip')), 'Unexpected TLS failure')
    check(/ALERT_(BAD_CERTIFICATE|UNKNOWN_CA|CERTIFICATE_UNKNOWN)$/.test(error.code),
      'Expected a certificate alert, got ' + error.code)
    mark(name, error.code)
  })
  listener.on('secureConnection', socket => {
    check(allowed() && socket.encrypted && socket.alpnProtocol === 'h2', 'Unexpected TLS session')
  })
  listener.prependListener('stream', (stream, headers) => {
    check(allowed() && stream.session.socket.encrypted, 'HTTP/2 reached an unverified endpoint')
    const method = headers[':path']
    appendFileSync(path('streams'), method + '\n')
    if (method.startsWith('/grpc.reflection.')) mark('reflection', method)
  })

  const request = ['meta {', '  name: Secure Echo', '  type: grpc', '  seq: 1', '}', '',
    'grpc {', '  url: grpcs://' + host + ':' + port, '  method: /demo.Ledger/Echo',
    '  body: grpc', '  auth: none', '  methodType: unary', '}', '',
    'metadata {', '  x-grpc-test: native', '}', '',
    'body:grpc {', '  name: message 1', "  content: '''",
    '    ' + JSON.stringify({ text: 'alpha', id }), "  '''", '}', '']
  writeFileSync(path(valid ? 'secure.bru' : 'mismatch.bru'), request.join('\n'))
}

const [correct, mismatch] = credentials()
await listen(correct, true)
await listen(mismatch, false)
mark('ready')
