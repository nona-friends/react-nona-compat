import { bundle } from './src/build.mjs'
import { copyFile, mkdir, writeFile } from 'node:fs/promises'
import { build } from 'esbuild'
import { socketOptions } from './client/ws-build.mjs'

// Only this bundle goes into QuickJS. The Nona client never evaluates JS source.
await mkdir('out', { recursive: true })
await copyFile('client/upstream/packages/bruno-js/src/test.js', 'out/bruno-test.cjs')
await build({ entryPoints: ['client/sandbox.js'], bundle: true, format: 'iife',
  globalName: 'Bruno', footer: { js: 'Bruno.run;' }, outfile: 'out/sandbox.js' })

for (const [entry, output] of [['probe.js', 'probe'], ['native.js', 'client']]) {
  const result = await bundle(entry, 'out/' + output + '.js', {
    '@tabler/icons': './client/icons.jsx',
    string_decoder: './client/string-decoder.js',
    ws: './client/ws-codec.js'
  }, socketOptions)
  await writeFile('out/' + output + '.json', JSON.stringify(result.metafile, null, 2))
}
