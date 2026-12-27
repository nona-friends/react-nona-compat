import { execFileSync } from 'node:child_process'
import { copyFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

// Use a separate project outside this checkout so missing files or dependencies
// cannot be supplied by the renderer's source tree.
const dir = mkdtempSync(join(tmpdir(), 'react-nona-'))
const { name, version } = JSON.parse(readFileSync('package.json'))
const archive = name + '-' + version + '.tgz'
const npm = (...args) => execFileSync(process.execPath, [process.env.npm_execpath, ...args], {
  stdio: 'inherit', cwd: dir, windowsHide: true
})

try {
  npm('pack', '--ignore-scripts', '--silent', resolve('.'))
  writeFileSync(join(dir, 'package.json'), JSON.stringify({ name: 'consumer', type: 'module', private: true }))
  npm('install', '--no-audit', '--no-fund', '--ignore-scripts', './' + archive)
  const example = readFileSync('README.md', 'utf8').replaceAll('\r', '')
    .split('```jsx\n')[1].split('```')[0]
  writeFileSync(join(dir, 'entry.jsx'), example)
  writeFileSync(join(dir, 'build.mjs'), `
    import { bundle } from 'react-nona-compat/build'
    await bundle('entry.jsx', 'app.js')
  `)
  execFileSync(process.execPath, ['build.mjs'], { stdio: 'inherit', cwd: dir, windowsHide: true })
  if (!readFileSync(join(dir, 'app.js'), 'utf8').includes('nona:gui')) throw new Error('Missing native entry')
  copyFileSync(join(dir, archive), resolve('out', archive))
  console.log('PASS clean install and README build', archive)
} finally {
  rmSync(dir, { recursive: true, force: true })
}
