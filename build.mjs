import { bundle } from './src/build.mjs'
import { writeFile } from 'node:fs/promises'

for (const [entry, output] of [['probe.js', 'probe'], ['native.js', 'client']]) {
  const result = await bundle(entry, 'out/' + output + '.js', { '@tabler/icons': './client/icons.jsx' })
  await writeFile('out/' + output + '.json', JSON.stringify(result.metafile, null, 2))
}
