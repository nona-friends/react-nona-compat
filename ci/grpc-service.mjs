// The desktop is the client. Only this independent, loopback-only test
// service uses grpc-js, its own protobuf codec and the reflection server.
import grpc from '@grpc/grpc-js'
import loader from '@grpc/proto-loader'
import reflection from '@grpc/reflection'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const tmp = resolve(process.argv[2])
const schema = fileURLToPath(new URL('./grpc-service.proto', import.meta.url))
const upstream = resolve('client/upstream')
const helloSchema = join(upstream, 'packages/bruno-tests/src/grpc/hello.proto')
const helloRequests = join(upstream, 'e2e/tests/grpc/make-request/fixtures/collection')
const opts = { keepCase: true, longs: String, enums: String, defaults: true, oneofs: true }
const definitions = loader.loadSync(schema, opts)
const hello = existsSync(helloSchema) ? loader.loadSync(helloSchema, opts) : null
const server = new grpc.Server()
const id = '9007199254740993' // Cannot round-trip as a JavaScript Number.

function mark(name, value = 'ok') {
  writeFileSync(join(tmp, 'grpc-' + name), value)
  console.log('PASS gRPC', name)
}

function check(condition, problem) {
  if (condition) return
  writeFileSync(join(tmp, 'failed'), 'gRPC fixture: ' + problem)
  throw new Error(problem)
}

function metadata(name, value) {
  const result = new grpc.Metadata()
  result.set(name, value)
  return result
}
const accepted = () => metadata('x-result', 'accepted')

function begin(call) {
  const values = call.metadata.get('x-grpc-test')
  check(values.length === 1 && values[0] === 'native', 'Missing or repeated request metadata')
  check(!call.metadata.get('x-disabled').length, 'Disabled metadata was sent')
  call.sendMetadata(metadata('x-reply', 'ledger'))
}

function verify(message, text) {
  check(message?.id === id, 'int64 value changed on the wire')
  check(message.text === text, 'Incorrect request data or stream order')
}

function incoming(call, bidi, finish) {
  begin(call)
  const rows = []
  call.on('data', message => {
    check(rows.length < 2, 'Unexpected third message')
    verify(message, rows.length === 0 ? 'alpha' : 'beta')
    rows.push(message.text)
    if (bidi) {
      call.write({ text: 'chat ' + message.text, id: message.id })
      mark(rows.length === 1 ? 'chat-first' : 'chat-second')
    } else if (rows.length === 1) mark('collect-first')
  })
  call.on('end', () => {
    check(rows.length === 2, 'Expected two messages before half-close')
    finish(rows)
  })
}

server.addService(grpc.loadPackageDefinition(definitions).demo.Ledger.service, {
  Echo(call, reply) {
    begin(call)
    const { text } = call.request
    check(['alpha', 'wait', 'error', 'long'].includes(text), 'Unknown Echo action')
    verify(call.request, text)
    if (text === 'long') {
      const trailers = accepted()
      trailers.set('x-api-key', 'hidden-fixture-value')
      reply(null, { text: 'start ' + 'alpha '.repeat(11000) + 'end-marker', id }, trailers)
      return mark('long')
    }
    if (text === 'error') {
      reply({ code: grpc.status.INVALID_ARGUMENT, details: 'Rejected by ledger' }, null,
        metadata('x-result', 'rejected'))
      return mark('error')
    }
    if (text === 'wait') {
      const timer = setTimeout(() => check(false, 'Client did not cancel the delayed RPC'), 20000)
      call.once('cancelled', () => {
        clearTimeout(timer)
        check(existsSync(join(tmp, 'grpc-cancel-now')), 'Delayed RPC disconnected before Cancel')
        mark('cancelled')
      })
      return mark('waiting')
    }
    reply(null, { text: 'echo ' + text, id: call.request.id }, accepted())
    mark('echo')
  },
  Watch(call) {
    begin(call)
    verify(call.request, 'alpha')
    call.write({ text: 'watch first', id: call.request.id })
    mark('first')
    const until = Date.now() + 20000
    const timer = setInterval(() => {
      check(!call.cancelled && Date.now() < until, 'Missing acknowledgement for first Watch response')
      if (!existsSync(join(tmp, 'grpc-next'))) return
      clearInterval(timer)
      call.write({ text: 'watch second', id: call.request.id })
      call.end(accepted())
      mark('watch')
    }, 40)
  },
  Collect(call, reply) {
    incoming(call, false, rows => {
      reply(null, { text: 'collected ' + rows.join(' '), id }, accepted())
      mark('collect')
    })
  },
  Chat(call) {
    incoming(call, true, () => {
      call.end(accepted())
      mark('chat')
    })
  }
})

// Match the pinned Bruno testbench's four hello.HelloService handlers.
// The five request files are copied verbatim. Only Env points to our port.
if (hello) {
  const greeting = message => 'hello ' + (message.greeting || 'world')
  server.addService(grpc.loadPackageDefinition(hello).hello.HelloService.service, {
    SayHello(call, done) {
      done(null, { reply: greeting(call.request) })
      mark('hello-SayHello')
    },
    LotsOfReplies(call) {
      for (let i = 1; i <= 10; i++) call.write({ reply: greeting(call.request) + ' #' + i })
      call.end()
      mark('hello-LotsOfReplies')
    },
    LotsOfGreetings(call, done) {
      const greetings = []
      call.on('data', message => greetings.push(message.greeting))
      call.on('end', () => {
        done(null, { reply: greeting({ greeting: greetings.join(', ') }) })
        mark('hello-LotsOfGreetings')
      })
    },
    BidiHello(call) {
      call.on('data', message => call.write({ reply: greeting(message) }))
      call.on('end', () => {
        call.end()
        mark('hello-BidiHello')
      })
    }
  })
}

// Observe the actual v1 and v1alpha requests. Delegate every response and
// all descriptor construction to @grpc/reflection.
new reflection.ReflectionService({ ...definitions, ...hello }).addToServer({
  addService(service, implementation) {
    server.addService(service, {
      ServerReflectionInfo(call) {
        call.on('data', request => {
          if (request.messageRequest === 'listServices') mark('reflection-list', call.getPath())
          if (request.fileContainingSymbol === 'demo.Ledger') mark('reflection', call.getPath())
          if (request.fileContainingSymbol === 'hello.HelloService') mark('hello-reflection', call.getPath())
        })
        implementation.ServerReflectionInfo(call)
      }
    })
  }
})

const port = await new Promise((ok, fail) => {
  server.bindAsync('127.0.0.1:0', grpc.ServerCredentials.createInsecure(),
    (error, port) => error ? fail(error) : ok(port))
})
const address = '127.0.0.1:' + port
const url = 'grpc://' + address

function collection(directory, name) {
  const root = join(tmp, directory)
  mkdirSync(root)
  writeFileSync(join(root, 'bruno.json'), JSON.stringify({ name, version: '1', type: 'collection' }))
  return root
}

function request(name, seq, mode, messages, standalone = false) {
  const lines = ['meta {', '  name: ' + name, '  type: grpc', '  seq: ' + seq, '}', '',
    'grpc {', '  url: ' + (standalone ? url : '{{host}}'), '  method: /demo.Ledger/' + name,
    '  body: grpc', '  auth: none', '  methodType: ' + mode, '}', '',
    'metadata {', '  x-grpc-test: ' + (standalone ? 'native' : '{{client}}'), '  ~x-disabled: never', '}', '']
  for (const [index, text] of messages.entries()) {
    lines.push('body:grpc {', '  name: message ' + (index + 1), "  content: '''",
      '    ' + JSON.stringify({ text, id }), "  '''", '}', '')
  }
  return lines.join('\n')
}

const root = collection('grpc-collection', 'Ledger')
writeFileSync(join(root, 'collection.bru'), 'vars:pre-request {\n  host: ' + url + '\n  client: native\n}\n')
writeFileSync(join(root, 'Echo.bru'), request('Echo', 1, 'unary', ['alpha', 'error', 'wait', 'long']))
writeFileSync(join(root, 'Watch.bru'), request('Watch', 2, 'server-streaming', ['alpha']))
writeFileSync(join(root, 'Collect.bru'), request('Collect', 3, 'client-streaming', ['alpha', 'beta']))
writeFileSync(join(root, 'Chat.bru'), request('Chat', 4, 'bidi-streaming', ['alpha', 'beta']))
writeFileSync(join(tmp, 'missing.bru'), request('Missing', 1, 'unary', ['alpha'], true))
mark('dir', root)
mark('proto', schema)

if (hello && existsSync(helloRequests)) {
  // The original bruno.json refers to unrelated schema files. Copy its
  // bytes, but never resolve those paths or give them to the proto loader.
  const folder = join(tmp, 'grpc-hello')
  mkdirSync(folder)
  for (const file of ['bruno.json', 'collection.bru']) writeFileSync(join(folder, file), readFileSync(join(helloRequests, file)))
  mkdirSync(join(folder, 'HelloService'))
  for (const name of ['folder', 'SayHello', 'LotOfReplies', 'LotOfGreetings', 'BidiHello', 'MissingMethod']) {
    const file = name + '.bru'
    writeFileSync(join(folder, 'HelloService', file), readFileSync(join(helloRequests, 'HelloService', file)))
  }
  mkdirSync(join(folder, 'environments'))
  const profile = readFileSync(join(helloRequests, 'environments', 'Env.bru'), 'utf8')
  check(profile.includes('grpc://localhost:50051'), 'Unexpected upstream gRPC environment')
  writeFileSync(join(folder, 'environments', 'Env.bru'), profile.replace('grpc://localhost:50051', url))
  mark('hello-proto', helloSchema)
  mark('hello-dir', folder)
}
mark('ready', address)
