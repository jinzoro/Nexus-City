import { Component, type ErrorInfo, type ReactNode } from 'react'

/** Keeps a crashing panel from taking the whole city down with it. */
export class ErrorBoundary extends Component<{ children: ReactNode; onClose: () => void }, { failed: boolean }> {
  state = { failed: false }

  static getDerivedStateFromError() {
    return { failed: true }
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('Panel crashed', error, info.componentStack)
  }

  render() {
    if (!this.state.failed) return this.props.children
    return (
      <div className="panel-crash" role="alert">
        <strong>THIS TERMINAL CRASHED</strong>
        <p>The city is still running. Close this screen and carry on.</p>
        <button
          className="mini-btn mini-btn--primary"
          onClick={() => {
            this.props.onClose()
            this.setState({ failed: false })
          }}
        >
          CLOSE
        </button>
      </div>
    )
  }
}
