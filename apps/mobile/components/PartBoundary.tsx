/**
 * An error boundary around one part of a screen: what goes wrong in it (a row that cannot be read, for example) takes
 * that part away and nothing else. components/ErrorBoundary.tsx is the one for the whole app.
 */
import React, { Component, type ComponentType, type ReactNode } from 'react'
import { logError } from '../lib/logger'

interface Props {
  /** The name under which the error is logged. */
  scope: string
  /** What stands in the place of the part while it is failed. Nothing when left out. */
  fallback?: ReactNode
  /**
   * Mounted only while the part is failed, and calls `retry` when it is worth another try. Call it for something that
   * happened only, never because it was mounted: the part would fail and mount it again without end.
   */
  Watch?: ComponentType<{ retry: () => void }>
  /** A failed part is tried again when this changes. */
  resetKey?: unknown
  children: ReactNode
}

/** Where an error was thrown, without its message, which can quote a title or a name. */
function withoutWords(error: unknown): Error {
  const safe = new Error(`A part could not be shown (${error instanceof Error ? error.name : typeof error})`)
  safe.stack = error instanceof Error ? error.stack?.split('\n').filter((line) => /^\s*at /.test(line)).join('\n') : undefined
  return safe
}

export class PartBoundary extends Component<Props, { failed: boolean }> {
  state = { failed: false }

  static getDerivedStateFromError() {
    return { failed: true }
  }

  componentDidCatch(error: unknown) {
    logError(this.props.scope, withoutWords(error))
  }

  componentDidUpdate(previous: Props) {
    if (this.state.failed && previous.resetKey !== this.props.resetKey) this.retry()
  }

  retry = () => this.setState({ failed: false })

  render() {
    const { fallback = null, Watch, children } = this.props
    if (!this.state.failed) return children
    return (
      <>
        {Watch ? <Watch retry={this.retry} /> : null}
        {fallback}
      </>
    )
  }
}
