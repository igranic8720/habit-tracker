// One live-update connection shared by every tab of the app in this browser. A browser allows only six or so connections to
// one server, so a connection per tab would leave later tabs unable to load or save.
// A tab sends 'join' to be told what the server says, and 'leave' when it goes away.
import { listen } from './live.js'

const tabs = new Set()
let source = null
const tell = (detail) => tabs.forEach((tab) => tab.postMessage(detail))

self.onconnect = (e) => {
  const tab = e.ports[0]
  tab.onmessage = ({ data }) => {
    if (data === 'leave') return tabs.delete(tab)
    tabs.add(tab)
    if (!source || source.readyState === EventSource.CLOSED) source = listen(tell)
    else if (source.readyState === EventSource.OPEN) tab.postMessage({ store: '*' }) // it missed the opening: check now
  }
}
