import { createHash } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { upstreamRead } from './upstream-read.mjs'

const revision = '67a5b488e918d35f7d44c8660b4c15dd63bf6510'
const base = 'https://raw.githubusercontent.com/usebruno/bruno/' + revision + '/'
const target = new URL('./upstream/', import.meta.url)
const sseParser = 'packages/bruno-electron/src/utils/sse-event-parser.js'
const files = {
  'e2e/tests/response/timeline-headers/fixtures/collections/bru/bruno.json':
    '70f7334a002c3177de0ad9f1d8b405573c768e334dc44a4f71cd8e07662fca57',
  'e2e/tests/response/timeline-headers/fixtures/collections/bru/collection.bru':
    '3b84e4193f23c52571c9ac0c92c01c2a7633eb7caf1740244008110556a110b2',
  'e2e/tests/response/timeline-headers/fixtures/collections/bru/folder-1/folder.bru':
    '691be276d6fd6ff4a76ae9f8012b110d14545283f181adcab382713e67bfb563',
  'e2e/tests/response/timeline-headers/fixtures/collections/bru/folder-1/folder-2/folder.bru':
    '16b821b5d7ee5451d2ec0fc1c547e41b7c0828111cf04efdc37867f062aa2e59',
  'e2e/tests/response/timeline-headers/fixtures/collections/bru/folder-1/folder-2/get-headers.bru':
    '8fa62c9e26f120eacf1d77b5076534c750e4f9ee880fac68c6ea1dfb6d03158c',
  'packages/bruno-common/src/headers/default-headers.ts':
    '0695b9e1fa06d517e2d4acb5dda43951938a8d8ab30b695362877c106f83ab95',
  'e2e/tests/auth/apikey/fixtures/collections/apikey-auth-mode-test/dynamic-header-key.bru':
    'e9fe7471878844b380a7233e553e895c5199ce590da7e98f8b2b5728b44d5d53',
  'e2e/tests/auth/apikey/fixtures/collections/apikey-auth-mode-test/dynamic-query-key.bru':
    '218da44ec16e6409f7c6fe70bc87bcff5e215c282010b14787f735c11150d143',
  'e2e/tests/grpc/make-request/fixtures/collection/HelloService/BidiHello.bru':
    'c7f13437792b95943c8883808938f8ff18d97e3d303c231ddd0860368ae7a55f',
  'e2e/tests/grpc/make-request/fixtures/collection/HelloService/LotOfGreetings.bru':
    '0a0f06115ecbd41556e0c9b3d363467cad7c28d54ce40629d8b70f097a7357f4',
  'e2e/tests/grpc/make-request/fixtures/collection/HelloService/LotOfReplies.bru':
    'f4135cbb09c33dc0c03edab7e80246efdbd291170daef57edd449e06ebaf5f1f',
  'e2e/tests/grpc/make-request/fixtures/collection/HelloService/MissingMethod.bru':
    '5c87d028a608dbc491d51cd6d3def8de918c8b0ef19164c54ab1db7928669768',
  'e2e/tests/grpc/make-request/fixtures/collection/HelloService/SayHello.bru':
    '02280420fb2d70d5921158094215ad6768c4845ba8118271ef204492f661010e',
  'e2e/tests/grpc/make-request/fixtures/collection/HelloService/folder.bru':
    '1b497ac5a6d5a80213c31b13a4202a65c6042795eeeb4e997f00f17fd954757c',
  'e2e/tests/grpc/make-request/fixtures/collection/collection.bru':
    'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
  'e2e/tests/grpc/make-request/fixtures/collection/environments/Env.bru':
    'b6e58e7624c4099ebf43edd58616e24863dbef9c6ae88eaa13a58521f2b6f732',
  'e2e/tests/grpc/metadata/fixtures/collection/sayHello.bru':
    '3e16df314777d5fbfc1de60d486fdcbf6ef73498657b17da0bfa04bbc3a39c59',
  'e2e/tests/grpc/method-search/fixtures/grpc-collection/SayHello.bru':
    '825847caf966167823980034714e8370629d4ae5f4523d21d6b623a0a7b641ec',
  'packages/bruno-tests/src/grpc/hello.proto':
    '101e0a3e91782d445b7c631f717172b0faa2f169059dfb269fead1edbdaa35d8',
  'e2e/tests/grpc/make-request/fixtures/collection/bruno.json':
    '44ce7088d603144cd2388f287db0b54d38f1ee291b8c2dc6300ad8d1e5cd0ff1',
  'e2e/tests/ssl/client-certs/tests/collection-client-certs-enabled-bru/fixtures/collection/grpc-request.bru':
    '8bfeed45c7e4b71cdcddd3201388841f7208cffc9d9cd9da84bd9df038e71cc6',
  'e2e/tests/websockets/fixtures/collection/ws-test-request-with-headers.bru':
    'fe9235b8c6fed22bd65cf16e2bf6afb06bbd08dce673ea3a2052bb2d66a773f0',
  'e2e/tests/websockets/fixtures/collection/ws-test-request-with-subproto.bru':
    '48712f1ca2ad8af2f74137160dd794b4ab6475002a643f9850b3a4cdd4d69996',
  'e2e/tests/websockets/fixtures/collection/ws-test-request-with-query.bru':
    'a64f2dcfcaa0d9a60028510dd6f57f256ac93503269d379ff8f4fc51cc59386f',
  'e2e/tests/websockets/multi-message-bru/fixtures/collection/ws-multi-msg.bru':
    'a2d0c053ec7acce94f74b7804a2b746f7e49e2d51af483a8346914e8509181bf',
  'e2e/tests/websockets/variable-interpolation/fixtures/collection/ws-interpolation-test.bru':
    'b7fc1f885f8a2d4b25dda9394b0efd04d17ba90598fdc67c75e33e9adc89bb3e',
  [sseParser]: 'a3279d410be805c1d5f9000a2c6a0235feb35960a3a230ae000716350dcf0405',
  'packages/bruno-tests/collection/echo/echo xml raw.bru': '9356b219a838b78afa6000ede915e78d6dd0c0b0a76c693490471a139cb761b8',
  'packages/bruno-tests/collection/file-binary/binary-upload-octet-stream.bru': '7645c9f07196df912edc715c7d7e50e30e4b66f42bdf726698eff0d20b7b9eab',
  'packages/bruno-tests/collection/file.txt': 'ddf1d7c7f9889618e0066558caa2ab5d0a691ce4cb73fcdd6543e0e1d386d61f',
  'packages/bruno-tests/collection/url-serialization/Duplicate Keys.bru': '2cf6cac6d7d4c2d67d12cff3da4187354b5fab9a8b9cb9a77648fdb154ae1fdd',
  'e2e/tests/request/multipart-form/fixtures/collection/chip-tooltip.bru': '9c4099732f7b97423e227f40c06644db1e31dda2515372b5c01a9fdf66b4259c',
  'e2e/tests/import/test-data/sample-postman.json': '8cb25b51131770af4116e7c61ede372361e78715749d317bb051f602200db739',
  'e2e/tests/import/postman/fixtures/postman-v21.json': '86c0b3c578213a9ec35242f5d8902d9289d357cfe1f91497e669470db76e96a2',
  'e2e/tests/import/postman/fixtures/postman-v20.json': 'b4e1096997a73551145198e2124ff43e9fd7d00e006871285ee2b469c7e68ba1',
  'e2e/tests/environments/create-environment/fixtures/bruno-collection.json': '0b47424f91a2a45fab887cb10fdb1cc0ae698437f26f2b90efee7aec2805f989',
  'packages/bruno-js/src/test.js': 'b864abc2a5ea9a04dda438959edc66cf5b93860578b251e3fb99becf633e3eed',
  'packages/bruno-tests/collection/scripting/api/bru/setVar.bru': '21270b03352ed67a0bfc57c7a5dc737f033db4edfbbfda6d81f25dac1bc491c5',
  'packages/bruno-tests/collection/scripting/api/bru/getVar.bru': '94625304cb0880cb60aa95119429671a6fa431929dfa30040b7b9bc32d10d06c',
  'packages/bruno-tests/collection/scripting/api/req/setHeader.bru': '950280f1ebce6c2a2a14d5d55f37f63cc5108763e3e6129022aa55b12a8ba932',
  'packages/bruno-tests/collection/scripting/api/req/getMethod.bru': '01f4b474089365b2b9bddf35cef81906a9d9d24567ca412f6ddce4fc4996f146',
  'packages/bruno-tests/collection/scripting/api/res/getStatus.bru': '0c794957b3cd4ba6c413d6721ec376f237ed27adf9e6c0efb5672576a6a8755b',
  'packages/bruno-tests/collection/graphql/mutation.bru': '2b7924c6e18e83da86a84883f4c94f0f758fe5c959d848e7e1bca78d9701ac9d',
  'packages/bruno-tests/collection/graphql/spacex.bru': '79adfb0397bf66509f90486c11671e74fd62cb61bb11956c52b79e89500b26e7',
  'packages/bruno-app/src/utils/graphql/queryBuilder.js': '8b110cf1740bfdbed71cb33a76bfa25094512f8f9afe6529a06fea73fea60f21',
  'packages/bruno-common/src/tags/index.ts': 'e54cf5e289d4f285f56a6ec07602906e54659bb171e23d727c1eaa171b08db81',
  'license.md': '8891070a847e5047bf77d38d88d7dfbab1beab41e37c802b9f5b23f2bbb9c7be',
  'packages/bruno-app/src/components/ResponsePane/Timeline/TimelineItem/Common/Headers/index.js':
    'e8a14df69eee7805b61867feddae52d71332c4125646601984f095a71a1e855c',
  'packages/bruno-app/src/hooks/useExpandedRows/index.js':
    '1f1cd4c689b97074a6cb008177f657a08b48cfc08af4bcf44896421af2a2f819',
  'packages/bruno-app/src/utils/common/bulkKeyValueUtils.js':
    'e5b2cf695da88743aad55731d93c6b894f7a3f1a9caa24eda8183fb8cc7e7f2e',
  'packages/bruno-app/src/utils/timeline/index.js':
    '18e94317f7f216b4bfd0451f5453270630a672e997e4b0afb535f6d70dd7bc04',
  'e2e/tests/request/body-scroll/fixtures/collection/headers-many.bru':
    '4947c3d43fd258ad840294113f80ed79d8b7585a8763a48398a92424dcaeb3c3'
}

const digest = bytes => createHash('sha256').update(bytes).digest('hex')
for (const [path, expected] of Object.entries(files)) {
  const file = new URL(path, target)
  const cached = await readFile(file).catch(error => {
    if (error.code !== 'ENOENT') throw error
  })
  if (cached && digest(cached) === expected) continue

  const bytes = await upstreamRead(base + path)
  if (digest(bytes) !== expected) throw new Error('Bruno SHA-256 mismatch for ' + path)
  await mkdir(new URL('.', file), { recursive: true })
  await writeFile(file, bytes)
}
// The repository defaults to ESM. Keep the upstream parser byte-for-byte
// intact and use the CommonJS extension for both Node and the native bundle.
const parser = await readFile(new URL(sseParser, target))
if (digest(parser) !== files[sseParser]) throw new Error('Bruno SSE parser changed after verification')
await writeFile(new URL(sseParser.replace(/\.js$/, '.cjs'), target), parser)
console.log('Verified Bruno ' + revision + ' (' + Object.keys(files).length + ' files)')
