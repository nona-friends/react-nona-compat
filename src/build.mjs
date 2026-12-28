import { build } from 'esbuild'

// Resolve only explicitly requested built-ins. The native executable has
// no Node.js module loader at runtime. Bare npm imports still use esbuild.
function nativeBuiltins(names) {
  return {
    name: 'nona-builtins',
    setup(build) {
      build.onResolve({ filter: /^(node:)?[a-z_]+$/ }, ({ path }) => {
        const name = path.replace(/^node:/, '')
        if (names.includes(name)) return { path: name, namespace: 'nona-builtin' }
      })
      build.onLoad({ filter: /.*/, namespace: 'nona-builtin' }, ({ path }) => ({
        contents: 'module.exports = process.getBuiltinModule(' + JSON.stringify('node:' + path) + ')'
      }))
    }
  }
}

export async function bundle(entry, outfile, alias = {}, { builtins = [], inject = [], define } = {}) {
  return build({
    entryPoints: [entry], outfile, alias,
    bundle: true, format: 'iife', platform: 'neutral', mainFields: ['module', 'main'],
    jsx: 'automatic', loader: { '.js': 'jsx', '.bru': 'text' },
    plugins: builtins.length ? [nativeBuiltins(builtins)] : [], inject,
    define: { ...define, 'process.env.NODE_ENV': '"production"' },
    target: 'es2020', metafile: true
  })
}
