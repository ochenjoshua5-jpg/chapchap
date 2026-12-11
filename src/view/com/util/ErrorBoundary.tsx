import {Component, type ErrorInfo, type ReactNode} from 'react'
import {type StyleProp, type ViewStyle} from 'react-native'
import {msg} from '@lingui/core/macro'
import {useLingui} from '@lingui/react'

import {logger} from '#/logger'
import {type Metadata} from '#/logger/types'
import {ErrorScreen} from './error/ErrorScreen'
import {CenteredView} from './Views'

interface Props {
  children?: ReactNode
  renderError?: (error: unknown) => ReactNode
  getErrorMetadata?: (error: Error) => Metadata
  style?: StyleProp<ViewStyle>
}

interface State {
  hasError: boolean
  error: unknown
}

export class ErrorBoundary extends Component<Props, State> {
  public state: State = {
    hasError: false,
    error: undefined,
  }

  public static getDerivedStateFromError(error: unknown): State {
    return {hasError: true, error}
  }

  public componentDidCatch(error: Error, errorInfo: ErrorInfo) {
    logger.error(error, {
      errorInfo,
      ...this.props.getErrorMetadata?.(error),
    })
  }

  public render() {
    if (this.state.hasError) {
      if (this.props.renderError) {
        return this.props.renderError(this.state.error)
      }

      return (
        <CenteredView style={[{height: '100%', flex: 1}, this.props.style]}>
          <TranslatedErrorScreen
            details={formatErrorDetails(this.state.error)}
          />
        </CenteredView>
      )
    }

    return this.props.children
  }
}

/**
 * `error.toString()` alone ("TypeError: Cannot read properties of undefined")
 * does not say where the failure happened. Include the first stack frames so
 * the screen itself is reportable without a debugger attached. Kept short
 * because it is rendered as a text block.
 */
function formatErrorDetails(error: unknown): string {
  const message = String(error)
  const stack =
    error !== null &&
    typeof error === 'object' &&
    'stack' in error &&
    typeof error.stack === 'string'
      ? error.stack
      : ''
  if (!stack) return message
  // Drop the duplicated first line of the stack (message + location).
  const frames = stack.startsWith(message)
    ? stack.slice(message.length).trim()
    : stack.trim()
  const trimmed = frames.split('\n').slice(0, 12).join('\n')
  return `${message}\n\n${trimmed}`.slice(0, 1500)
}

function TranslatedErrorScreen({details}: {details?: string}) {
  const {_} = useLingui()

  return (
    <ErrorScreen
      title={_(msg`Oh no!`)}
      message={_(
        msg`There was an unexpected issue in the application. Please let us know if this happened to you!`,
      )}
      details={details}
    />
  )
}
