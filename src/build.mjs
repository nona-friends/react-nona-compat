import { build } from 'esbuild'

export async function bundle(entry, outfile, alias = {}) {
  return build({
    entryPoints: [entry], outfile, alias,
    bundle: true, format: 'iife', platform: 'neutral', mainFields: ['module', 'main'],
    jsx: 'automatic', loader: { '.js': 'jsx', '.bru': 'text' },
    define: { 'process.env.NODE_ENV': '"production"' },
    target: 'es2020', metafile: true
  })
}
