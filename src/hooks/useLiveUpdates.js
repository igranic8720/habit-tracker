import { useEffect } from 'react'
import { listen } from '../lib/live.js'

// Live updates (see server/events.js): one connection to /api/events for all the tabs in a browser, held by a shared worker
// (lib/live.worker.js); where there are no shared workers, each tab holds its own while it is on screen. Each message names a store that was just
// saved somewhere (another device, another tab); it is passed on as a window event, 'data-change' { store, version }, and
// the hooks holding that store reload it (useAutosave, useCalendarRange).
// Whenever the connection opens, and when the app comes back to the screen, every store is checked ({ store: '*' }), since
// messages sent in the meantime were missed.
export const DATA_CHANGE = 'data-change'
const tell = (detail) => window.dispatchEvent(new CustomEvent(DATA_CHANGE, { detail }))

// a connection of this tab's own, closed while it is hidden: background tabs then can't use up the few a browser allows
function whileShown() {
  if (typeof EventSource === 'undefined') return () => {}
  let source = null
  const close = () => {
    source?.close()
    source = null
  }
  const check = () => {
    if (document.visibilityState === 'hidden') close()
    else source ??= listen(tell)
  }
  check()
  document.addEventListener('visibilitychange', check)
  return () => {
    document.removeEventListener('visibilitychange', check)
    close()
  }
}

// starts listening; returns how to stop
function connect() {
  if (typeof SharedWorker === 'undefined') return whileShown()
  const { port } = new SharedWorker(new URL('../lib/live.worker.js', import.meta.url), { type: 'module' })
  port.onmessage = (e) => tell(e.data)
  const join = () => port.postMessage('join')
  const leave = () => port.postMessage('leave')
  join()
  window.addEventListener('pagehide', leave)
  window.addEventListener('pageshow', join) // (back from the back/forward cache)
  return () => {
    window.removeEventListener('pagehide', leave)
    window.removeEventListener('pageshow', join)
    leave()
    port.close()
  }
}

export function useLiveUpdates() {
  useEffect(() => {
    const stop = connect()
    const back = () => document.visibilityState === 'visible' && tell({ store: '*' })
    document.addEventListener('visibilitychange', back)
    return () => {
      stop()
      document.removeEventListener('visibilitychange', back)
    }
  }, [])
}
