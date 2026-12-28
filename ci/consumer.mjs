import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

// Use a separate project outside this checkout so missing files or dependencies
// cannot be supplied by the renderer's source tree.
const dir = mkdtempSync(join(tmpdir(), 'react-nona-'))
const { name, version } = JSON.parse(readFileSync('package.json'))
mkdirSync('out', { recursive: true })
const archive = name + '-' + version + '.tgz'
const npm = (...args) => execFileSync(process.execPath, [process.env.npm_execpath, ...args], {
  stdio: 'inherit', cwd: dir, windowsHide: true
})

try {
  npm('pack', '--ignore-scripts', '--silent', resolve('.'))
  writeFileSync(join(dir, 'package.json'), JSON.stringify({ name: 'consumer', type: 'module', private: true }))
  npm('install', '--no-audit', '--no-fund', '--ignore-scripts', './' + archive, 'react@19.0.0')
  const installed = join(dir, 'node_modules', name)
  const project = createRequire(join(dir, 'package.json'))
  const renderer = createRequire(join(installed, 'package.json'))
  assert.equal(project.resolve('react'), renderer.resolve('react'))
  assert.equal(project('react/package.json').version, '19.0.0')
  const readme = readFileSync(join(installed, 'README.md'), 'utf8').replaceAll('\r', '')
  const example = readme
    .split('```jsx\n')[1].split('```')[0]
  writeFileSync(join(dir, 'entry.jsx'), example)
  assert.ok(example.includes("title: 'Clicks'"))
  writeFileSync(join(dir, 'smoke.jsx'), example.replace("title: 'Clicks'", "trace: true, title: 'Clicks'"))
  writeFileSync(join(dir, 'bytes.js'), `
    import { Buffer } from 'node:buffer'
    const { createHash } = require('crypto')
    if (createHash('sha256').update(Buffer.from('abc')).digest('hex') !==
      'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad') throw Error('Bad module binding')
  `)
  writeFileSync(join(dir, 'build.mjs'), `
    import { bundle } from 'react-nona-compat/build'
    await bundle('entry.jsx', 'app.js')
    await bundle('smoke.jsx', 'smoke.js')
    await bundle('bytes.js', 'bytes-bundled.js', {}, { builtins: ['buffer', 'crypto'] })
  `)
  execFileSync(process.execPath, ['build.mjs'], { stdio: 'inherit', cwd: dir, windowsHide: true })
  execFileSync(process.execPath, ['bytes-bundled.js'], { stdio: 'inherit', cwd: dir, windowsHide: true })
  if (!readFileSync(join(dir, 'app.js'), 'utf8').includes('nona:gui')) throw new Error('Missing native entry')
  copyFileSync(join(dir, 'smoke.js'), resolve('out', 'consumer.js'))
  copyFileSync(join(dir, archive), resolve('out', archive))
  const digest = createHash('sha256').update(readFileSync(join(dir, archive))).digest('hex')
  writeFileSync(resolve('out', archive + '.sha256'), digest + '  ' + archive + '\n')
  console.log('PASS clean install and README build', archive)
} finally {
  rmSync(dir, { recursive: true, force: true })
}
