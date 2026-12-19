import {onAppStateChange} from '#/lib/appState'
import {isNetworkError, isRetryableHttpStatus} from '#/lib/strings/errors'
import {Logger} from '#/logger'
import * as env from '#/env'

type Event<M extends Record<string, any>> = {
  source: 'app'
  time: number
  event: keyof M
  payload: M[keyof M]
  metadata: Record<string, any>
}

const TRACKING_ENDPOINT = env.METRICS_API_HOST + '/t'
const logger = Logger.create(Logger.Context.Metric, {})

/**
 * The tracking endpoint is unreachable for plenty of users - offline, or
 * blocked by a content blocker. Without a backoff every flush keeps firing,
 * and browsers coalesce the throttled background timers into a burst of
 * failing requests as soon as the tab is refocused.
 */
const MIN_BACKOFF_MS = 30_000
const MAX_BACKOFF_MS = 5 * 60_000

export class MetricsClient<M extends Record<string, any>> {
  maxBatchSize = 100

  private started: boolean = false
  private queue: Event<M>[] = []
  private failedQueue: Event<M>[] = []
  private flushInterval: NodeJS.Timeout | null = null
  private backoffMs = 0
  private backoffUntil = 0
  private sending = false

  start() {
    if (this.started) return
    this.started = true
    this.flushInterval = setInterval(() => {
      this.flush()
    }, 10_000)
    onAppStateChange(state => {
      if (state === 'active') {
        this.retryFailedLogs()
      } else {
        /*
         * Later app-state listeners may enqueue final duration events. Include
         * them in this transition's flush without waiting for another timer.
         */
        queueMicrotask(() => this.flush())
      }
    })
  }

  track<E extends keyof M>(
    event: E,
    payload: M[E],
    metadata: Record<string, any> = {},
  ) {
    this.start()

    const e: Event<M> = {
      source: 'app',
      time: Date.now(),
      event,
      payload,
      metadata,
    }
    this.queue.push(e)

    logger.debug(`event: ${e.event as string}`, e)

    if (this.queue.length > this.maxBatchSize) {
      this.flush()
    }
  }

  flush() {
    if (!this.queue.length && !this.failedQueue.length) return
    if (Date.now() < this.backoffUntil) {
      // Endpoint is unreachable. Hold the most recent events so the queue
      // can't grow without bound while we wait for the backoff to expire.
      this.trim(this.queue)
      this.trim(this.failedQueue)
      return
    }
    if (this.sending) {
      this.trim(this.queue)
      return
    }
    const events = [
      ...this.failedQueue.splice(0, this.failedQueue.length),
      ...this.queue.splice(0, this.queue.length),
    ]
    void this.sendBatch(events)
  }

  private async sendBatch(events: Event<M>[]) {
    if (this.sending) {
      this.failedQueue.push(...events)
      this.trim(this.failedQueue)
      return
    }
    this.sending = true
    try {
      const body = JSON.stringify({events})
      let beaconAccepted = false
      if (
        env.IS_WEB &&
        typeof navigator !== 'undefined' &&
        typeof navigator.sendBeacon === 'function'
      ) {
        try {
          beaconAccepted = navigator.sendBeacon(
            TRACKING_ENDPOINT,
            new Blob([body], {type: 'application/json'}),
          )
        } catch (error) {
          logger.debug('Unable to queue metrics beacon; using fetch instead', {
            safeMessage: error,
          })
        }
      }

      // sendBeacon gives the browser a chance to finish delivery while a web
      // page is closing. If the browser refuses the queue (for example because
      // of its payload limit), try a keepalive fetch before retaining the batch.
      if (!beaconAccepted) {
        const res = await fetch(TRACKING_ENDPOINT, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
          },
          body,
          keepalive: true,
          credentials: 'omit',
        })

        if (!res.ok) {
          const error = await res.text().catch(() => 'Unknown error')
          if (!isRetryableHttpStatus(res.status)) {
            logger.error(`Failed to send metrics`, {
              safeMessage: `${res.status} ${error}`,
            })
            return
          }
          // Construct a network-like error so retryable HTTP statuses use the
          // same bounded backoff as transport failures.
          throw new Error(`${res.status} Failed to fetch — ${error}`)
        }
      }

      this.backoffMs = 0
      this.backoffUntil = 0
    } catch (e: any) {
      if (isNetworkError(e)) {
        this.backoffMs = Math.min(
          this.backoffMs === 0 ? MIN_BACKOFF_MS : this.backoffMs * 2,
          MAX_BACKOFF_MS,
        )
        this.backoffUntil = Date.now() + this.backoffMs
        this.failedQueue.push(...events)
        this.trim(this.failedQueue)
      } else {
        logger.error(`Failed to send metrics`, {
          safeMessage: e.toString(),
        })
      }
    } finally {
      this.sending = false
      if (
        Date.now() >= this.backoffUntil &&
        (this.queue.length > 0 || this.failedQueue.length > 0)
      ) {
        queueMicrotask(() => this.flush())
      }
    }
  }

  private retryFailedLogs() {
    if (!this.failedQueue.length) return
    this.flush()
  }

  /**
   * Drop the oldest events so a queue can't grow without bound while the
   * endpoint is unreachable.
   */
  private trim(queue: Event<M>[]) {
    if (queue.length > this.maxBatchSize) {
      queue.splice(0, queue.length - this.maxBatchSize)
    }
  }
}
