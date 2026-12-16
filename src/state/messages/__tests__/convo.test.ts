import {type Client, XrpcResponseError} from '@atproto/lex'
import {afterEach, describe, expect, it, jest} from '@jest/globals'

import {Convo} from '#/state/messages/convo/agent'
import {HISTORY_PAGE_SIZE} from '#/state/messages/convo/const'
import {ConvoStatus} from '#/state/messages/convo/types'
import {type MessagesEventBus} from '#/state/messages/events/agent'
import {type MessagesEventBusEvent} from '#/state/messages/events/types'
import {chat} from '#/lexicons'

/*
 * The real modules pull in most of the app (Reanimated, GrowthBook, every
 * query), none of which these tests touch.
 */
jest.mock('#/state/cache/profile-shadow', () => ({
  isProfileShadowApplied: () => false,
  listenProfileShadowUpdate: () => () => {},
  mergeShadow: (a: object, b: object) => ({...a, ...b}),
}))
jest.mock('#/alf', () => ({platform: () => undefined}))

const SELF = 'did:plc:self'
const OTHER = 'did:plc:other'
const CONVO_ID = 'convo'

/** Revs compare as strings, so pad them to keep that in numeric order. */
function rev(n: number) {
  return n.toString().padStart(13, '0')
}

function message(n: number) {
  return {
    $type: 'chat.bsky.convo.defs#messageView',
    id: `m${n}`,
    rev: rev(n),
    text: `message ${n}`,
    sender: {did: n % 2 ? OTHER : SELF},
    sentAt: new Date(n * 1000).toISOString(),
  } as chat.bsky.convo.defs.MessageView
}

function reacted(m: chat.bsky.convo.defs.MessageView) {
  return {
    ...m,
    reactions: [
      {value: '👍', sender: {did: SELF}, createdAt: new Date().toISOString()},
    ],
  } as chat.bsky.convo.defs.MessageView
}

function deleted(m: chat.bsky.convo.defs.MessageView) {
  const {id, rev, sender, sentAt} = m
  return {
    $type: 'chat.bsky.convo.defs#deletedMessageView',
    id,
    rev,
    sender,
    sentAt,
  }
}

/** A log of the given type, e.g. `logCreateMessage`, about `message`. */
function log(type: string, n: number, message: object) {
  return {
    $type: `chat.bsky.convo.defs#${type}`,
    rev: rev(n),
    convoId: CONVO_ID,
    message,
  } as unknown as chat.bsky.convo.getLog.$OutputBody['logs'][number]
}

/** `["m{from}", ..., "m{to}"]` */
function ids(from: number, to: number) {
  return Array.from({length: to - from + 1}, (_, i) => `m${from + i}`)
}

/**
 * A chat service with one direct convo holding messages 1 to `latest`, paged
 * newest first like the real `getMessages`.
 */
function createFakeChatService({latest}: {latest: number}) {
  const convoView = {
    id: CONVO_ID,
    rev: rev(0),
    members: [
      {did: SELF, handle: 'self.test'},
      {did: OTHER, handle: 'other.test'},
    ],
    kind: {$type: 'chat.bsky.convo.defs#directConvo'},
    muted: false,
    unreadCount: 0,
    status: 'accepted',
  }
  /*
   * `historyHeld` holds pages of history, and `newestHeld` the newest page,
   * until `release`. Either way the page is read when the call is made.
   */
  const state = {latest, historyHeld: false, newestHeld: false}
  const heldPages: (() => void)[] = []

  const call = jest.fn(
    async (method: unknown, params: {cursor?: string; limit?: number}) => {
      if (method === chat.bsky.convo.getConvo) return {convo: convoView}
      if (method === chat.bsky.convo.getConvoMembers) {
        return {members: convoView.members}
      }
      if (method === chat.bsky.convo.getMessages) {
        const newest = params.cursor ? Number(params.cursor) - 1 : state.latest
        const oldest = Math.max(1, newest - params.limit! + 1)
        const messages = []
        for (let n = newest; n >= oldest; n--) messages.push(message(n))
        if (params.cursor ? state.historyHeld : state.newestHeld) {
          await new Promise<void>(resolve => heldPages.push(resolve))
        }
        return {messages, cursor: oldest > 1 ? rev(oldest) : undefined}
      }
      throw new Error('unexpected method')
    },
  )

  return {
    client: {call, assertDid: SELF} as unknown as Client,
    state,
    getMessagesCalls() {
      return call.mock.calls.filter(
        ([method]) => method === chat.bsky.convo.getMessages,
      )
    },
    release() {
      state.historyHeld = false
      state.newestHeld = false
      for (const release of heldPages.splice(0)) release()
    },
  }
}

function createFakeEventBus() {
  const handlers = new Set<(event: MessagesEventBusEvent) => void>()
  return {
    bus: {
      on(handler: (event: MessagesEventBusEvent) => void) {
        handlers.add(handler)
        return () => {
          handlers.delete(handler)
        }
      },
      requestPollInterval: () => () => {},
      getLatestRev: () => undefined,
    } as unknown as MessagesEventBus,
    emit(event: MessagesEventBusEvent) {
      for (const handler of handlers) handler(event)
    },
  }
}

async function flush() {
  for (let i = 0; i < 5; i++) {
    await new Promise(resolve => setTimeout(resolve, 0))
  }
}

async function createConvo({latest = 10}: {latest?: number} = {}) {
  const service = createFakeChatService({latest})
  const events = createFakeEventBus()
  const convo = new Convo({
    convoId: CONVO_ID,
    chatClient: service.client,
    events: events.bus,
  })
  const statuses: ConvoStatus[] = []
  convo.subscribe(() => statuses.push(convo.getSnapshot().status))
  await flush()
  return {convo, service, events, statuses}
}

function findMessage(convo: Convo, id: string) {
  const state = convo.getSnapshot()
  if (!('items' in state)) return
  for (const item of state.items) {
    if (item.type === 'message' && item.message.id === id) return item.message
  }
}

function messageIds(convo: Convo) {
  const state = convo.getSnapshot()
  if (!('items' in state)) return []
  return state.items.flatMap(item =>
    item.type === 'message' ? [item.message.id] : [],
  )
}

describe(`#/state/messages/convo`, () => {
  describe(`init`, () => {
    it.todo(`fails if sender and recipients aren't found`)
    it.todo(`cannot re-initialize from a non-unintialized state`)
    it.todo(`can re-initialize from a failed state`)
  })

  describe(`resume`, () => {
    it.todo(`restores previous state if resume fails`)
  })

  describe(`suspend`, () => {
    it.todo(`cannot be interacted with when suspended`)
    it.todo(`polling is stopped when suspended`)
  })

  describe(`read states`, () => {
    it.todo(`should mark messages as read as they come in`)
  })

  describe(`history fetching`, () => {
    it.todo(`fetches initial chat history`)
    it.todo(`fetches additional chat history`)
    it.todo(`handles history fetch failure`)
    it.todo(`does not insert deleted messages`)
  })

  describe(`sending messages`, () => {
    it('keeps a network failure pending when another message is queued', async () => {
      const {convo, service} = await createConvo()
      const call = jest.spyOn(service.client, 'call')
      call.mockClear()
      call.mockRejectedValueOnce(new TypeError('Failed to fetch'))
      convo.sendMessage({text: 'first'})
      await flush()
      convo.sendMessage({text: 'second'})
      await flush()
      expect(call).toHaveBeenCalledTimes(1)
      const pending = convo
        .getItems()
        .filter(item => item.type === 'pending-message')
      expect(pending).toHaveLength(2)
      expect(pending.every(item => item.failed && item.retry)).toBe(true)
    })

    it('keeps a single message queued when its acknowledgement has no id', async () => {
      const {convo, service} = await createConvo()
      jest.spyOn(service.client, 'call').mockResolvedValueOnce({} as any)
      convo.sendMessage({text: 'uncertain'})
      await flush()
      const pending = convo
        .getItems()
        .filter(item => item.type === 'pending-message')
      expect(pending).toHaveLength(1)
      expect(pending[0].failed && !pending[0].retry).toBe(true)
    })

    it('uses the same client id for the original send and its batch retry', async () => {
      const {convo, service} = await createConvo()
      const call = jest.spyOn(service.client, 'call')
      call.mockClear()
      call.mockRejectedValueOnce(new TypeError('Failed to fetch'))
      convo.sendMessage({text: 'first'})
      await flush()
      call.mockResolvedValueOnce({items: [message(11)]} as any)
      await convo.batchRetryPendingMessages()
      const first = call.mock.calls[0][1] as unknown as {
        clientMessageId?: string
      }
      const retry = call.mock.calls[1][1] as unknown as {
        items: {clientMessageId?: string}[]
      }
      expect(first.clientMessageId).toMatch(/^[0-9a-f-]{36}$/)
      expect(retry.items[0].clientMessageId).toBe(first.clientMessageId)
    })

    it('retries at most 100 queued messages before continuing the queue', async () => {
      const {convo, service} = await createConvo()
      const call = jest.spyOn(service.client, 'call')
      call.mockClear()
      call.mockRejectedValueOnce(new TypeError('Failed to fetch'))
      convo.sendMessage({text: 'first'})
      await flush()
      for (let i = 1; i < 101; i++) convo.sendMessage({text: `message ${i}`})
      call.mockResolvedValueOnce({
        items: Array.from({length: 100}, (_, i) => message(1000 + i)),
      } as any)
      call.mockResolvedValueOnce(message(1100) as any)
      await convo.batchRetryPendingMessages()
      await flush()
      const batch = call.mock.calls.find(
        ([method]) => method === chat.bsky.convo.sendMessageBatch,
      )
      expect((batch?.[1] as {items: unknown[]}).items).toHaveLength(100)
      expect(
        convo.getItems().filter(item => item.type === 'pending-message'),
      ).toHaveLength(0)
    })

    it('does not discard queued messages after an incomplete batch response', async () => {
      const {convo, service} = await createConvo()
      const call = jest.spyOn(service.client, 'call')
      call.mockClear()
      call.mockRejectedValueOnce(new TypeError('Failed to fetch'))
      convo.sendMessage({text: 'first'})
      await flush()
      convo.sendMessage({text: 'second'})
      call.mockResolvedValueOnce({items: [message(11)]} as any)
      await convo.batchRetryPendingMessages()
      const pending = convo
        .getItems()
        .filter(item => item.type === 'pending-message')
      expect(pending).toHaveLength(2)
      expect(pending.every(item => item.failed && !item.retry)).toBe(true)
    })

    it('does not retry a permanent rejection on reconnect', async () => {
      const {convo, service} = await createConvo()
      const call = jest.spyOn(service.client, 'call')
      call.mockClear()
      jest
        .spyOn(convo as unknown as {resync: () => Promise<void>}, 'resync')
        .mockResolvedValue(undefined)
      call.mockRejectedValueOnce(
        new XrpcResponseError(
          chat.bsky.convo.sendMessage as unknown as ConstructorParameters<
            typeof XrpcResponseError
          >[0],
          new Response(null, {status: 403}),
          {
            encoding: 'application/json',
            body: {error: 'Forbidden', message: 'denied'},
          },
        ),
      )
      convo.sendMessage({text: 'first'})
      await flush()
      convo.onFirehoseConnect()
      await flush()
      expect(call).toHaveBeenCalledTimes(1)
      const pending = convo
        .getItems()
        .find(item => item.type === 'pending-message')
      expect(pending?.type === 'pending-message' && pending.failed).toBe(true)
    })

    it('serializes a retry with newly queued messages', async () => {
      const {convo, service} = await createConvo()
      const call = jest.spyOn(service.client, 'call')
      call.mockClear()
      jest
        .spyOn(convo as unknown as {resync: () => Promise<void>}, 'resync')
        .mockResolvedValue(undefined)
      let release!: (value: any) => void
      call.mockRejectedValueOnce(new TypeError('Failed to fetch'))
      call.mockImplementationOnce(
        () =>
          new Promise(resolve => {
            release = resolve
          }),
      )
      call.mockResolvedValueOnce(message(12) as any)
      convo.sendMessage({text: 'first'})
      await flush()
      const pending = convo
        .getItems()
        .find(item => item.type === 'pending-message')
      if (pending?.type !== 'pending-message' || !pending.retry)
        throw new Error('missing retry')
      pending.retry()
      await flush()
      convo.sendMessage({text: 'second'})
      await flush()
      expect(call).toHaveBeenCalledTimes(2)
      release({items: [message(11)]})
      await flush()
      expect(call).toHaveBeenCalledTimes(3)
      expect(
        convo.getItems().filter(item => item.type === 'pending-message'),
      ).toHaveLength(0)
    })

    it.todo(`optimistically adds sending messages`)
    it.todo(`sends messages in order`)
    it.todo(`failed message send fails all sending messages`)
    it.todo(`can retry all failed messages via retry ConvoItem`)
    it.todo(
      `successfully sent messages are re-ordered, if needed, by events received from server`,
    )
    it.todo(`pending messages are cleaned up from state after firehose event`)
  })

  describe(`deleting messages`, () => {
    it.todo(`messages are optimistically deleted from the chat`)
    it.todo(`messages are confirmed deleted via events from the server`)
    it.todo(`deleted messages are cleaned up from state after firehose event`)
  })

  describe(`log handling`, () => {
    it.todo(`updates rev to latest message received`)
    it.todo(`only handles log events for this convoId`)
    it.todo(`does not insert deleted messages`)
  })

  describe(`item ordering`, () => {
    it.todo(`pending items are first, and in order`)
    it.todo(`new message items are next, and in order`)
    it.todo(`past message items are next, and in order`)
  })

  describe(`resuming`, () => {
    afterEach(() => {
      jest.restoreAllMocks()
    })

    it(`keeps its messages however long it was in the background`, async () => {
      const {convo, service, statuses} = await createConvo()
      expect(messageIds(convo)).toEqual(ids(1, 10))

      convo.background()
      const aDayLater = Date.now() + 24 * 60 * 60e3
      jest.spyOn(Date, 'now').mockReturnValue(aDayLater)
      statuses.length = 0
      convo.resume()
      await flush()

      expect(statuses).not.toContain(ConvoStatus.Initializing)
      expect(convo.getSnapshot().status).toBe(ConvoStatus.Ready)
      expect(messageIds(convo)).toEqual(ids(1, 10))
      expect(service.getMessagesCalls()).toHaveLength(1)
    })
  })

  describe(`gaps in the log`, () => {
    it(`swaps in the newest messages without unloading the list`, async () => {
      const {convo, service, events, statuses} = await createConvo()

      // a message that arrived live, before the gap
      service.state.latest = 11
      events.emit({
        type: 'logs',
        logs: [log('logCreateMessage', 11, message(11))],
      })
      expect(messageIds(convo)).toEqual(ids(1, 11))

      // then the bus fell too far behind to replay the log
      const latest = 11 + HISTORY_PAGE_SIZE * 3
      service.state.latest = latest
      statuses.length = 0
      events.emit({type: 'gap'})
      await flush()

      expect(statuses.length).toBeGreaterThan(0)
      expect(new Set(statuses)).toEqual(new Set([ConvoStatus.Ready]))
      expect(messageIds(convo)).toEqual(
        ids(latest - HISTORY_PAGE_SIZE + 1, latest),
      )

      // and pages back from the new messages
      await convo.fetchMessageHistory()
      expect(messageIds(convo)).toEqual(
        ids(latest - HISTORY_PAGE_SIZE * 2 + 1, latest),
      )
    })

    it(`drops a page of history that was in flight during the gap`, async () => {
      const {convo, service, events} = await createConvo({latest: 100})
      expect(messageIds(convo)).toEqual(ids(100 - HISTORY_PAGE_SIZE + 1, 100))

      service.state.historyHeld = true
      const staleFetch = convo.fetchMessageHistory()
      await flush()

      service.state.latest = 1000
      events.emit({type: 'gap'})
      await flush()
      const newest = ids(1000 - HISTORY_PAGE_SIZE + 1, 1000)
      expect(messageIds(convo)).toEqual(newest)

      service.release()
      await staleFetch
      expect(messageIds(convo)).toEqual(newest)

      // the stale fetch doesn't block paging back from the new messages
      await convo.fetchMessageHistory()
      expect(messageIds(convo)).toEqual(
        ids(1000 - HISTORY_PAGE_SIZE * 2 + 1, 1000),
      )
    })

    it(`fetches again when another gap arrives while it fetches`, async () => {
      const {convo, service, events} = await createConvo()

      service.state.newestHeld = true
      service.state.latest = 500
      events.emit({type: 'gap'})
      await flush()

      // the page above was read before this second gap
      service.state.latest = 1000
      events.emit({type: 'gap'})
      await flush()

      service.release()
      await flush()

      expect(messageIds(convo)).toEqual(ids(1000 - HISTORY_PAGE_SIZE + 1, 1000))
      // the first page, then one per gap
      expect(service.getMessagesCalls()).toHaveLength(3)
    })

    it(`keeps reactions and deletions that arrive while it fetches`, async () => {
      const {convo, service, events} = await createConvo()
      expect(messageIds(convo)).toEqual(ids(1, 10))

      // the newest page will hold 1 to 20, as they were before the logs below
      service.state.newestHeld = true
      service.state.latest = 20
      events.emit({type: 'gap'})
      await flush()

      events.emit({
        type: 'logs',
        logs: [
          // loaded already
          log('logAddReaction', 21, reacted(message(10))),
          log('logDeleteMessage', 22, deleted(message(9))),
          // not loaded yet, but on the page
          log('logAddReaction', 23, reacted(message(15))),
        ],
      })
      service.release()
      await flush()

      expect(messageIds(convo)).toEqual([...ids(1, 8), ...ids(10, 20)])
      expect(findMessage(convo, 'm10')?.reactions).toHaveLength(1)
      expect(findMessage(convo, 'm15')?.reactions).toHaveLength(1)
    })
  })
})
