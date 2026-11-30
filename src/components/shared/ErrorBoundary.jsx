import { Component } from 'react'
import Panel from './Panel.jsx'
import './ErrorBoundary.css'

// If anything fails while the page is being drawn, React takes all of it down: this says so, with a way back, instead of
// leaving a blank page. (React reports the error itself in the console.)
export default class ErrorBoundary extends Component {
  state = { failed: false }

  static getDerivedStateFromError() {
    return { failed: true }
  }

  render() {
    if (!this.state.failed) return this.props.children
    return (
      <main role="alert" className="error-screen">
        <Panel title="Something went wrong">
          <p>This page couldn’t be shown. Reload it to try again; what has already been saved is not affected.</p>
          <button type="button" className="btn btn-primary" onClick={() => location.reload()}>Reload</button>
        </Panel>
      </main>
    )
  }
}
