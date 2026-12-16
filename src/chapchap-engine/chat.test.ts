jest.unmock('multiformats/cid')
jest.unmock('multiformats/hashes/hasher')

import {chat} from '#/lexicons'

import {didForUser} from './auth'
import {ChapChapSession} from './ChapChapSession'

const SUPABASE_URL = 'https://proj.supabase.co'
const ANON = 'anon'
const TOKEN = 'user-token'
const USER_ID = '11111111-1111-4111-8111-111111111111'
const OTHER_ID = '33333333-3333-4333-8333-333333333333'
const SCHOOL_ID = '22222222-2222-4222-8222-222222222222'
const CONVO_ID = '44444444-4444-4444-8444-444444444444'
const MESSAGE_ID = '55555555-5555-4555-8555-555555555555'
const CREATED_AT = '2026-12-10T12:00:00.000Z'

const profiles = [
  {
    id: USER_ID,
    school_id: SCHOOL_ID,
    handle: 'alice.naalyass.ug',
    display_name: 'Alice',
    role: 'student',
    verified: false,
    created_at: '2026-12-01T00:00:00.000Z',
  },
  {
    id: OTHER_ID,
    school_id: SCHOOL_ID,
    handle: 'bob.naalyass.ug',
    display_name: 'Bob',
    role: 'student',
    verified: false,
    created_at: '2026-12-02T00:00:00.000Z',
  },
]

function json(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {'Content-Type': 'application/json'},
  })
}

function idsFromFilter(value: string | null): Set<string> | undefined {
  if (!value?.startsWith('in.(') || !value.endsWith(')')) return undefined
  const ids = value.slice(4, -1)
  return new Set(ids ? ids.split(',') : [])
}

function makeBackend() {
  const captured: {method: string; path: string; body?: any}[] = []
  const declarations = new Map<string, any>()
  const convos: any[] = [
    {
      id: CONVO_ID,
      school_id: SCHOOL_ID,
      member_a: USER_ID,
      member_b: OTHER_ID,
      rev: 1,
      last_message_id: null,
      created_at: CREATED_AT,
      updated_at: CREATED_AT,
    },
  ]
  const members: any[] = [
    {
      convo_id: CONVO_ID,
      user_id: USER_ID,
      status: 'accepted',
      muted: false,
      unread_count: 0,
      last_read_rev: 0,
      last_activity_rev: 1,
      left_at: null,
      joined_at: CREATED_AT,
    },
    {
      convo_id: CONVO_ID,
      user_id: OTHER_ID,
      status: 'accepted',
      muted: false,
      unread_count: 0,
      last_read_rev: 0,
      last_activity_rev: 1,
      left_at: null,
      joined_at: CREATED_AT,
    },
  ]
  const messages: any[] = []
  const blocks: any[] = []

  const fetch: typeof globalThis.fetch = async (input, init) => {
    const url = new URL(String(input))
    const path = url.pathname
    const method = (init?.method ?? 'GET').toUpperCase()
    const body = init?.body ? JSON.parse(String(init.body)) : undefined
    captured.push({method, path, body})

    if (path === '/auth/v1/user' && method === 'GET') {
      return json({id: USER_ID, email: 'alice@example.test'})
    }
    if (path === '/rest/v1/chapchap_profiles' && method === 'GET') {
      const id = url.searchParams.get('id')
      const idSet = idsFromFilter(id)
      const schoolIds = idsFromFilter(url.searchParams.get('school_id'))
      let rows = profiles
      if (id?.startsWith('eq.'))
        rows = rows.filter(row => row.id === id.slice(3))
      if (idSet) rows = rows.filter(row => idSet.has(row.id))
      if (schoolIds) rows = rows.filter(row => schoolIds.has(row.school_id))
      return json(rows)
    }
    if (path === '/rest/v1/chapchap_schools' && method === 'GET') {
      if (url.searchParams.has('network_id')) {
        return json([{id: SCHOOL_ID, name: 'Naalya SS'}])
      }
      if (url.searchParams.has('id')) return json([{network_id: 'net-1'}])
      return json([{id: SCHOOL_ID, name: 'Naalya SS', network_id: 'net-1'}])
    }
    if (path === '/rest/v1/chapchap_chat_declarations' && method === 'GET') {
      const userIds = idsFromFilter(url.searchParams.get('user_id'))
      const rows = Array.from(declarations, ([user_id, declaration]) => ({
        user_id,
        ...declaration,
      }))
      return json(userIds ? rows.filter(row => userIds.has(row.user_id)) : rows)
    }
    if (path === '/rest/v1/chapchap_blocks' && method === 'GET') {
      const blockerId = url.searchParams.get('blocker_id')
      const rows = blockerId?.startsWith('eq.')
        ? blocks.filter(row => row.blocker_id === blockerId.slice(3))
        : blocks
      return json(rows)
    }
    if (path === '/rest/v1/chapchap_chat_convos' && method === 'GET') {
      const id = url.searchParams.get('id')
      const ids = idsFromFilter(id)
      let rows = convos
      if (id?.startsWith('eq.'))
        rows = rows.filter(row => row.id === id.slice(3))
      if (ids) rows = rows.filter(row => ids.has(row.id))
      const memberA = url.searchParams.get('member_a')
      const memberB = url.searchParams.get('member_b')
      if (memberA?.startsWith('eq.'))
        rows = rows.filter(row => row.member_a === memberA.slice(3))
      if (memberB?.startsWith('eq.'))
        rows = rows.filter(row => row.member_b === memberB.slice(3))
      return json(rows)
    }
    if (path === '/rest/v1/chapchap_chat_members' && method === 'GET') {
      const convoId = url.searchParams.get('convo_id')
      const convoIds = idsFromFilter(convoId)
      let rows = members
      if (convoId?.startsWith('eq.'))
        rows = rows.filter(row => row.convo_id === convoId.slice(3))
      if (convoIds) rows = rows.filter(row => convoIds.has(row.convo_id))
      const userId = url.searchParams.get('user_id')
      if (userId?.startsWith('eq.'))
        rows = rows.filter(row => row.user_id === userId.slice(3))
      const status = url.searchParams.get('status')
      if (status?.startsWith('eq.'))
        rows = rows.filter(row => row.status === status.slice(3))
      if (url.searchParams.get('left_at') === 'is.null')
        rows = rows.filter(row => row.left_at === null)
      if (url.searchParams.get('unread_count') === 'gt.0')
        rows = rows.filter(row => row.unread_count > 0)
      return json(rows)
    }
    if (path === '/rest/v1/chapchap_chat_messages' && method === 'GET') {
      const id = url.searchParams.get('id')
      const ids = idsFromFilter(id)
      let rows = messages
      if (id?.startsWith('eq.'))
        rows = rows.filter(row => row.id === id.slice(3))
      if (ids) rows = rows.filter(row => ids.has(row.id))
      return json(rows)
    }
    if (path === '/rest/v1/chapchap_chat_message_hidden' && method === 'GET') {
      return json([])
    }
    if (path === '/rest/v1/chapchap_chat_reactions' && method === 'GET') {
      return json([])
    }
    if (path === '/rest/v1/chapchap_chat_logs' && method === 'GET') {
      return json([])
    }
    if (path === '/rest/v1/chapchap_blobs' && method === 'GET') {
      return json([])
    }
    if (path === '/rest/v1/chapchap_follows' && method === 'GET') {
      return json([])
    }
    if (
      path === '/rest/v1/rpc/chapchap_chat_start_direct' &&
      method === 'POST'
    ) {
      expect(body).toEqual({p_other: OTHER_ID})
      return json(CONVO_ID)
    }
    if (
      path === '/rest/v1/rpc/chapchap_chat_check_direct' &&
      method === 'POST'
    ) {
      return json('ok')
    }
    if (
      path === '/rest/v1/rpc/chapchap_chat_send_message' &&
      method === 'POST'
    ) {
      const message = body.p_message
      const sent = {
        id: MESSAGE_ID,
        convo_id: body.p_convo_id,
        sender_id: USER_ID,
        rev: 2,
        text: message.text,
        embed: message.embed ?? null,
        facets: message.facets ?? [],
        reply_to_id: message.replyTo?.messageId ?? null,
        sent_at: CREATED_AT,
      }
      messages.push(sent)
      convos[0].last_message_id = MESSAGE_ID
      return json([{message_id: MESSAGE_ID, rev: 2, sent_at: CREATED_AT}])
    }
    if (
      path === '/rest/v1/rpc/chapchap_chat_put_declaration' &&
      method === 'POST'
    ) {
      declarations.set(USER_ID, {
        allow_incoming: body.p_allow_incoming,
        allow_group_invites: body.p_allow_group_invites,
      })
      return json(null)
    }
    if (path === '/rest/v1/rpc/chapchap_block_actor' && method === 'POST') {
      blocks.push({
        blocker_id: USER_ID,
        blocked_id: body.p_target,
        rkey: body.p_rkey,
        created_at: body.p_created_at,
      })
      return json(null)
    }
    if (
      path === '/rest/v1/rpc/chapchap_chat_delete_declaration' &&
      method === 'POST'
    ) {
      declarations.delete(USER_ID)
      return json(null)
    }
    if (path === '/rest/v1/rpc/chapchap_profile_counts' && method === 'POST') {
      return json([])
    }
    return json({message: `Unexpected fake request: ${method} ${url}`}, 500)
  }

  return {fetch, captured, declarations, blocks}
}

function makeSession(fetch: typeof globalThis.fetch) {
  process.env.EXPO_PUBLIC_SUPABASE_URL = SUPABASE_URL
  process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY = ANON
  return new ChapChapSession(
    {
      accessJwt: TOKEN,
      refreshJwt: 'refresh-token',
      did: didForUser(USER_ID) as any,
      handle: profiles[0].handle as any,
      email: 'alice@example.test',
      emailConfirmed: true,
      active: true,
    } as never,
    {fetch} as never,
  )
}

describe('ChapChap direct-chat XRPC', () => {
  it('starts a same-school direct conversation and returns chat profile views', async () => {
    const backend = makeBackend()
    const session = makeSession(backend.fetch)
    const targetDid = didForUser(OTHER_ID)
    const response = await session.fetchHandler(
      `/xrpc/chat.bsky.convo.getConvoForMembers?members=${encodeURIComponent(targetDid)}`,
    )

    expect(response.status).toBe(200)
    const result = await response.json()
    expect(result.convo.id).toBe(CONVO_ID)
    expect(result.convo.kind.$type).toBe('chat.bsky.convo.defs#directConvo')
    expect(result.convo.members.map((member: any) => member.did)).toEqual([
      didForUser(USER_ID),
      didForUser(OTHER_ID),
    ])
    expect(
      chat.bsky.convo.defs.convoView.$validate(result.convo),
    ).toMatchObject({id: CONVO_ID})
    expect(
      backend.captured.find(
        call => call.path === '/rest/v1/rpc/chapchap_chat_start_direct',
      )?.body,
    ).toEqual({p_other: OTHER_ID})
  })

  it('sends a direct message and returns a lexicon-valid message view', async () => {
    const backend = makeBackend()
    const session = makeSession(backend.fetch)
    const response = await session.fetchHandler(
      '/xrpc/chat.bsky.convo.sendMessage',
      {
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({convoId: CONVO_ID, message: {text: 'Hello'}}),
      },
    )

    expect(response.status).toBe(200)
    const result = await response.json()
    expect(result).toMatchObject({
      $type: 'chat.bsky.convo.defs#messageView',
      id: MESSAGE_ID,
      text: 'Hello',
      sender: {did: didForUser(USER_ID)},
      sentAt: CREATED_AT,
    })
    expect(chat.bsky.convo.defs.messageView.$validate(result)).toMatchObject({
      id: MESSAGE_ID,
    })
  })

  it('passes a stable idempotency key to the send RPC', async () => {
    const backend = makeBackend()
    const key = '8be32538-ec1f-4e5f-a624-feb2680f3a2b'
    const writes: any[] = []
    const fetch: typeof globalThis.fetch = async (input, init) => {
      if (
        new URL(String(input)).pathname ===
        '/rest/v1/rpc/chapchap_chat_send_message_idempotent'
      ) {
        writes.push(JSON.parse(String(init?.body)))
        return json([{message_id: MESSAGE_ID, rev: 2, sent_at: CREATED_AT}])
      }
      return backend.fetch(input, init)
    }
    const response = await makeSession(fetch).fetchHandler(
      '/xrpc/chat.bsky.convo.sendMessage',
      {
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({
          convoId: CONVO_ID,
          message: {text: 'Hello'},
          clientMessageId: key,
        }),
      },
    )
    expect(response.status).toBe(200)
    expect(writes).toHaveLength(1)
    expect(writes[0]).toMatchObject({
      p_convo_id: CONVO_ID,
      p_client_id: key,
      p_message: {text: 'Hello'},
    })
  })

  it('returns the committed message if the post-commit read-back fails', async () => {
    const backend = makeBackend()
    let committed = false
    const fetch: typeof globalThis.fetch = async (input, init) => {
      const path = new URL(String(input)).pathname
      if (path === '/rest/v1/chapchap_chat_messages' && committed) {
        return new Response(
          JSON.stringify({code: '42501', message: 'read denied'}),
          {status: 403},
        )
      }
      const response = await backend.fetch(input, init)
      if (path === '/rest/v1/rpc/chapchap_chat_send_message' && response.ok)
        committed = true
      return response
    }
    const session = makeSession(fetch)
    const response = await session.fetchHandler(
      '/xrpc/chat.bsky.convo.sendMessage',
      {
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({convoId: CONVO_ID, message: {text: 'Hello'}}),
      },
    )
    expect(committed).toBe(true)
    expect(response.status).toBe(200)
    const result = await response.json()
    expect(chat.bsky.convo.defs.messageView.$validate(result)).toMatchObject({
      id: MESSAGE_ID,
      text: 'Hello',
      sender: {did: didForUser(USER_ID)},
    })
  })

  it('returns every committed batch item when post-commit shaping fails', async () => {
    const backend = makeBackend()
    const second = '99999999-9999-4999-8999-999999999999'
    const fetch: typeof globalThis.fetch = async (input, init) => {
      const path = new URL(String(input)).pathname
      if (path === '/rest/v1/rpc/chapchap_chat_send_message_batch')
        return new Response(
          JSON.stringify([
            {
              convoId: CONVO_ID,
              messageId: MESSAGE_ID,
              rev: 2,
              sentAt: CREATED_AT,
            },
            {convoId: CONVO_ID, messageId: second, rev: 3, sentAt: CREATED_AT},
          ]),
          {status: 200},
        )
      if (path === '/rest/v1/chapchap_chat_messages')
        return new Response(
          JSON.stringify({code: '42501', message: 'read denied'}),
          {status: 403},
        )
      return backend.fetch(input, init)
    }
    const session = makeSession(fetch)
    const response = await session.fetchHandler(
      '/xrpc/chat.bsky.convo.sendMessageBatch',
      {
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({
          items: [
            {convoId: CONVO_ID, message: {text: 'one'}},
            {convoId: CONVO_ID, message: {text: 'two'}},
          ],
        }),
      },
    )
    expect(response.status).toBe(200)
    const {items} = await response.json()
    expect(items.map((v: any) => v.id)).toEqual([MESSAGE_ID, second])
    expect(items.map((v: any) => v.text)).toEqual(['one', 'two'])
    for (const item of items)
      expect(chat.bsky.convo.defs.messageView.$validate(item)).toBeTruthy()
  })

  it('stores chat declarations and surfaces them on profile and record reads', async () => {
    const backend = makeBackend()
    const session = makeSession(backend.fetch)
    const write = await session.fetchHandler(
      '/xrpc/com.atproto.repo.applyWrites',
      {
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({
          repo: didForUser(USER_ID),
          writes: [
            {
              $type: 'com.atproto.repo.applyWrites#create',
              collection: 'chat.bsky.actor.declaration',
              rkey: 'self',
              value: {
                $type: 'chat.bsky.actor.declaration',
                allowIncoming: 'all',
                allowGroupInvites: 'none',
              },
            },
          ],
        }),
      },
    )
    expect(write.status).toBe(200)

    const wrongRepo = await session.fetchHandler(
      '/xrpc/com.atproto.repo.applyWrites',
      {
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({repo: didForUser(OTHER_ID), writes: []}),
      },
    )
    expect(wrongRepo.status).toBe(400)
    await expect(wrongRepo.json()).resolves.toMatchObject({
      error: 'InvalidRequest',
    })

    const declaration = await session.fetchHandler(
      `/xrpc/com.atproto.repo.getRecord?repo=${encodeURIComponent(didForUser(USER_ID))}&collection=chat.bsky.actor.declaration&rkey=self`,
    )
    await expect(declaration.json()).resolves.toMatchObject({
      value: {
        $type: 'chat.bsky.actor.declaration',
        allowIncoming: 'all',
        allowGroupInvites: 'none',
      },
    })

    const profile = await session.fetchHandler(
      `/xrpc/app.bsky.actor.getProfile?actor=${encodeURIComponent(didForUser(USER_ID))}`,
    )
    await expect(profile.json()).resolves.toMatchObject({
      associated: {
        chat: {
          $type: 'app.bsky.actor.defs#profileAssociatedChat',
          allowIncoming: 'all',
          allowGroupInvites: 'none',
        },
      },
    })

    expect(
      backend.captured.find(
        call => call.path === '/rest/v1/rpc/chapchap_chat_put_declaration',
      )?.body,
    ).toEqual({p_allow_incoming: 'all', p_allow_group_invites: 'none'})
  })

  it('creates block records and lists them through getBlocks', async () => {
    const backend = makeBackend()
    const session = makeSession(backend.fetch)
    const response = await session.fetchHandler(
      '/xrpc/com.atproto.repo.createRecord',
      {
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({
          repo: didForUser(USER_ID),
          collection: 'app.bsky.graph.block',
          record: {
            $type: 'app.bsky.graph.block',
            subject: didForUser(OTHER_ID),
            createdAt: CREATED_AT,
          },
        }),
      },
    )

    expect(response.status).toBe(200)
    const created = await response.json()
    expect(created.uri).toMatch(
      new RegExp(`^at://${didForUser(USER_ID)}/app\\.bsky\\.graph\\.block/`),
    )
    const blockRkey = created.uri.split('/').pop()
    expect(backend.blocks).toContainEqual({
      blocker_id: USER_ID,
      blocked_id: OTHER_ID,
      rkey: blockRkey,
      created_at: CREATED_AT,
    })

    const listed = await session.fetchHandler(
      '/xrpc/app.bsky.graph.getBlocks?limit=1',
    )
    expect(listed.status).toBe(200)
    await expect(listed.json()).resolves.toMatchObject({
      blocks: [{did: didForUser(OTHER_ID), handle: profiles[1].handle}],
    })
  })

  it('keeps group creation unavailable while exposing direct-chat status', async () => {
    const backend = makeBackend()
    const session = makeSession(backend.fetch)
    const status = await session.fetchHandler('/xrpc/chat.bsky.actor.getStatus')
    await expect(status.json()).resolves.toEqual({
      chatDisabled: false,
      canCreateGroups: false,
      groupMemberLimit: 0,
    })

    const group = await session.fetchHandler(
      '/xrpc/chat.bsky.group.createGroup',
    )
    expect(group.status).toBe(501)
    expect((await group.json()).error).toBe('MethodNotImplemented')
  })
})
