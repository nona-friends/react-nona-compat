// A row keeps its original group index even after sorting, filtering and
// paging. The file revision and that index identify the exact removal.
export function historyRows(requests, entries) {
  const byPath = new Map(requests.map(request => [request.path, request]))
  return entries.map(entry => {
    const request = byPath.get(entry.path)
    const { response } = entry
    const { recordedAt, requestShape } = response
    const time = recordedAt === undefined ? 'Time unavailable' :
      new Date(recordedAt).toISOString().slice(0, 19).replace('T', ' ') + ' UTC'
    const outcome = response.status >= 400 || response.checks.some(c => !c.passed)
    const label = response.method + '   ' + response.status
    const search = [request.relative, request.name, response.method, String(response.status),
      time, requestShape?.bodyType, response.text].join('\n').toLowerCase()
    return { ...entry, request, time, label, failed: outcome, search }
  })
}

export const pageSize = 4

// Preserve the current session's order for sends completed within the
// same millisecond. Saved replies are re-read from disk, so their filtered
// header values may differ from the original in-memory response.
export function reconcileHistory(previous, current, saved) {
  const remaining = saved.slice()
  const ordered = []
  let selected
  for (const response of previous) {
    let next = response
    if (!response.temporary) {
      const i = remaining.findIndex(item => item.recordedAt === response.recordedAt &&
        item.method === response.method && item.status === response.status &&
        item.elapsed === response.elapsed && item.text === response.text)
      if (i < 0) continue
      next = remaining.splice(i, 1)[0]
    }
    if (response === previous[current]) selected = next
    ordered.push(next)
  }
  const entries = ordered.concat(remaining)
    .sort((a, b) => (b.recordedAt ?? -1) - (a.recordedAt ?? -1)).slice(0, 5)
  return { entries, index: entries.length ? Math.max(0, entries.indexOf(selected)) : -1 }
}

export function filterHistory(rows, query, failed, selected) {
  const needle = query.trim().toLowerCase()
  const matches = rows.filter(row => (!failed || row.failed) && row.search.includes(needle))
  const index = Math.max(0, Math.min(matches.length - 1, selected))
  const offset = index - index % pageSize
  const page = matches.slice(offset, offset + pageSize)
  const summary = matches.length ? (offset + 1) + '–' + (offset + page.length) + ' of ' + matches.length
    : rows.length ? 'No matching replies' : 'No saved replies'
  return { matches, index, offset, page, summary }
}
