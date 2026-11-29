// Changes the server hasn't confirmed are also kept on this device (localStorage), so closing or reloading the page, or the
// phone dropping it, doesn't lose them: the next visit merges them in and saves them (see useAutosave and merge.js).
// One record per store per open page: { at, base, sent: [{ seq, data }] (saves with no answer yet), mine }, where base,
// each data and mine hold only the parts that differ between them (merge.js trim), not the whole store.
const prefix = (store) => `unsaved:${store}:`

function box() {
  try {
    return globalThis.localStorage ?? null
  } catch {
    return null // (blocked by the browser's settings)
  }
}

// false when it couldn't be kept (no storage, or full): the change is then only in the open page
export function keep(store, page, record, storage = box()) {
  try {
    if (!storage) return false
    storage.setItem(prefix(store) + page, JSON.stringify({ at: Date.now(), ...record }))
    return true
  } catch {
    return false
  }
}

export const keyOf = (store, page) => prefix(store) + page

export function forget(keys, storage = box()) {
  try {
    for (const key of keys) storage?.removeItem(key)
  } catch {
    /* nothing to be done */
  }
}

// what the server last had from a page: the unanswered save it turns out to have received (upTo: the latest it took from
// that page), else the data the page started from
export const confirmedBase = ({ base, sent = [] }, upTo) => sent.find((s) => s.seq === upTo)?.data ?? base

// what is waiting for a store, newest first (so where two disagree, the newest wins the merge)
export function waiting(store, storage = box()) {
  const found = []
  try {
    for (let i = 0; i < (storage?.length ?? 0); i++) {
      const key = storage.key(i)
      if (!key.startsWith(prefix(store))) continue
      try {
        const record = JSON.parse(storage.getItem(key))
        if (record?.mine !== undefined && record.base !== undefined) found.push({ ...record, key, page: key.slice(prefix(store).length) })
      } catch {
        /* unreadable: leave it */
      }
    }
  } catch {
    return []
  }
  return found.sort((a, b) => b.at - a.at)
}
