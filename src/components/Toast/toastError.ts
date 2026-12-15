import {safeErrorMessage} from '#/lib/strings/errors'
import {logger} from '#/logger'
import * as Toast from '#/components/Toast'

/** Log diagnostics separately from the human-readable toast. */
export function toastError(error: unknown) {
  logger.warn('Action failed', {
    errorType: error instanceof Error ? error.name : typeof error,
  })
  Toast.show(safeErrorMessage(error), {type: 'error'})
}
