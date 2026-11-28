// the connection to /api/events (see server/events.js), passing on what it says: { store, version } for each save, and
// { store: '*' } whenever it opens (the first time too: something may have been saved between loading and connecting; after
// a drop it reconnects by itself, and says it again)
export function listen(tell) {
  const source = new EventSource('/api/events')
  source.addEventListener('change', (e) => {
    try {
      tell(JSON.parse(e.data))
    } catch {
      /* not ours */
    }
  })
  source.addEventListener('open', () => tell({ store: '*' }))
  return source
}
