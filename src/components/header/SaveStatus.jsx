import './SaveStatus.css'
import { CheckCircleFilled, ExclamationCircleFilled, SyncOutlined } from '@ant-design/icons'

const TEXT = { saving: 'Saving…', saved: 'Saved', error: 'Not saved yet, retrying', rejected: "Couldn't save a change", conflict: 'Updated elsewhere' }
const ICON = { saving: <SyncOutlined spin />, saved: <CheckCircleFilled />, error: <ExclamationCircleFilled />, rejected: <ExclamationCircleFilled />, conflict: <SyncOutlined /> }

// autosave feedback. "Not saved yet": the server can't be reached (the change is kept on this device and sent when it can).
// "Updated elsewhere": the same thing was changed on another device first, so that version was kept
export default function SaveStatus({ state }) {
  return (
    <span className={`save-state ${state}`} role="status" aria-live="polite">
      {ICON[state]}
      {TEXT[state] ?? ''}
    </span>
  )
}
