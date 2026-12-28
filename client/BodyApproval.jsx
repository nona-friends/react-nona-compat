import { useLayoutEffect, useRef, useState } from 'react'
import { checkEditorText } from './bru.js'

const { isAbsolute } = process.getBuiltinModule('node:path')

// A decision belongs to one already-resolved send. Never put it in the
// request, collection drafts, runner settings or environment.
export function useUploadApproval(cancelLabel = 'Cancel') {
  const current = useRef(null)
  const [pending, setPending] = useState(null)
  useLayoutEffect(() => () => current.current?.dismiss(), [])

  async function approveUpload({ method, url, hasQuery, files, signal }) {
    if (signal?.aborted || current.current || !Array.isArray(files) || !files.length) return false
    const target = new URL(url)
    if (!['http:', 'https:'].includes(target.protocol) || target.username || target.password) return false
    for (const file of files) {
      // Prevent extra lines and direction overrides from disguising a path.
      if (typeof file !== 'string' || !isAbsolute(file) || !file.isWellFormed() ||
          /[\x00-\x1f\x7f-\x9f\u061c\u200b-\u200f\u2028-\u202e\u2066-\u2069\ufeff]/.test(file)) return false
    }
    const paths = files.map((file, i) => (i + 1) + '. ' + file).join('\n')
    checkEditorText(paths, true)
    const endpoint = method + ' ' + target.origin + target.pathname + (hasQuery ? '  (query hidden)' : '')
    checkEditorText(endpoint, true)
    return new Promise(resolve => {
      function finish(approved, mounted = true) {
        if (current.current !== decision) return
        current.current = null
        signal?.removeEventListener('abort', abort)
        if (mounted) setPending(null)
        resolve(approved && !signal?.aborted)
      }
      function abort() { finish(false) }
      const decision = { endpoint, paths, count: files.length,
        accept: () => finish(true), cancel: abort, dismiss: () => finish(false, false) }
      current.current = decision
      signal?.addEventListener('abort', abort, { once: true })
      setPending(decision)
    })
  }

  const prompt = pending && <column>
    <text heading>Confirm file upload</text>
    <text>Check the destination and every file before sending.</text>
    <text hint>Destination server</text>
    <textarea readOnly aria-label="Destination server" height={84} value={pending.endpoint} />
    <text hint>Local files   /   {pending.count}</text>
    <textarea readOnly aria-label="Local files" height={250} value={pending.paths} />
    <text>This allows the client to read and upload these files once.</text>
    <row>
      <button onClick={pending.cancel}>{cancelLabel}</button>
      <button onClick={pending.accept}>Send files</button>
    </row>
  </column>
  return { approveUpload, prompt }
}
