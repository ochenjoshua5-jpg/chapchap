// Direct-chat RPC contract tests. These run against a fresh PGlite database via
// scripts/supabase-verify.mjs, with every migration already applied.
import assert from 'node:assert/strict'
import {readFile, readdir} from 'node:fs/promises'

const {PGlite} = await import(
  process.env.PGLITE_MODULE || '@electric-sql/pglite'
)
const db = new PGlite()

await db.exec(`
  create role anon; create role authenticated; create schema auth;
  create table auth.users (
    id uuid primary key,
    email text,
    raw_user_meta_data jsonb not null default '{}'::jsonb,
    email_confirmed_at timestamptz,
    created_at timestamptz not null default now()
  );
  create function auth.uid() returns uuid language sql stable as $$
    select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid
  $$;
  grant usage on schema auth to anon, authenticated;
  grant execute on function auth.uid() to anon, authenticated;
`)

for (const file of (await readdir('supabase/migrations'))
  .filter(file => file.endsWith('.sql'))
  .sort()) {
  await db.exec(await readFile(`supabase/migrations/${file}`, 'utf8'))
}

const alice = '11111111-1111-4111-8111-111111111111'
const bob = '22222222-2222-4222-8222-222222222222'
const charlie = '33333333-3333-4333-8333-333333333333'
const school = (
  await db.query('select id from public.chapchap_schools limit 1')
).rows[0]?.id
assert.ok(school, 'migration seed should create at least one school')
await db.query(
  'insert into auth.users(id, email) values ($1, $2), ($3, $4), ($5, $6)',
  [
    alice,
    'alice@example.test',
    bob,
    'bob@example.test',
    charlie,
    'charlie@example.test',
  ],
)
await db.query(
  `insert into public.chapchap_profiles (id, school_id, handle)
   values
     ($1, $4, 'alice.naalyass.ug'),
     ($2, $4, 'bob.naalyass.ug'),
     ($3, $4, 'charlie.naalyass.ug')`,
  [alice, bob, charlie, school],
)

async function asUser(userId, sql, params = []) {
  await db.exec('set role authenticated')
  await db.query("select set_config('request.jwt.claim.sub', $1, false)", [
    userId,
  ])
  try {
    return await db.query(sql, params)
  } finally {
    await db.exec('reset role')
    await db.query("select set_config('request.jwt.claim.sub', '', false)")
  }
}

try {
  const check = async (sender, recipient) => {
    const result = await asUser(
      sender,
      'select public.chapchap_chat_check_direct($1) as reason',
      [recipient],
    )
    return result.rows[0].reason
  }

  // A missing declaration defaults to "following": the recipient must follow
  // the sender before the first direct convo can be created.
  assert.equal(await check(alice, bob), 'not_followed_by_sender')

  // A null declaration is invalid rather than leaking a database constraint error.
  await assert.rejects(
    asUser(bob, 'select public.chapchap_chat_put_declaration(null, null)'),
    /CHAPCHAP_CHAT_INVALID_REQUEST/,
  )

  // An explicit `all` declaration permits the new request without that follow.
  await asUser(bob, `select public.chapchap_chat_put_declaration('all', null)`)
  assert.equal(await check(alice, bob), 'ok')

  const created = await asUser(
    alice,
    'select public.chapchap_chat_start_direct($1) as convo_id',
    [bob],
  )
  const convoId = created.rows[0].convo_id
  assert.ok(convoId)
  const initialMembers = (
    await db.query(
      `select user_id, status from public.chapchap_chat_members
       where convo_id = $1 order by user_id`,
      [convoId],
    )
  ).rows
  assert.deepEqual(
    initialMembers.map(member => [member.user_id, member.status]),
    [
      [alice, 'accepted'],
      [bob, 'request'],
    ],
  )

  for (const member of [alice, bob]) {
    const visible = await asUser(
      member,
      'select count(*)::int as n from public.chapchap_chat_convos where id = $1',
      [convoId],
    )
    assert.equal(visible.rows[0].n, 1)
  }
  const hiddenFromNonMember = await asUser(
    charlie,
    'select count(*)::int as n from public.chapchap_chat_convos where id = $1',
    [convoId],
  )
  assert.equal(hiddenFromNonMember.rows[0].n, 0)
  await assert.rejects(
    asUser(
      charlie,
      `insert into public.chapchap_chat_messages (convo_id, sender_id, rev, text)
       values ($1, $2, 999, 'unauthorized')`,
      [convoId, charlie],
    ),
    /permission denied/,
  )

  await assert.rejects(
    asUser(
      bob,
      'select * from public.chapchap_chat_send_message($1, $2::jsonb)',
      [convoId, JSON.stringify({text: 42})],
    ),
    /CHAPCHAP_CHAT_INVALID_REQUEST/,
  )

  // Sending from the request inbox auto-accepts the conversation and delivers
  // one create-message event to each direct member.
  const sent = await asUser(
    bob,
    'select * from public.chapchap_chat_send_message($1, $2::jsonb)',
    [
      convoId,
      JSON.stringify({$type: 'chat.bsky.convo.defs#messageInput', text: 'Hi'}),
    ],
  )
  const messageId = sent.rows[0].message_id
  assert.ok(messageId)
  const accepted = (
    await db.query(
      `select user_id, status, unread_count from public.chapchap_chat_members
       where convo_id = $1 order by user_id`,
      [convoId],
    )
  ).rows
  assert.deepEqual(
    accepted.map(member => [member.user_id, member.status]),
    [
      [alice, 'accepted'],
      [bob, 'accepted'],
    ],
  )
  assert.equal(
    accepted.find(member => member.user_id === alice).unread_count,
    1,
  )
  const visibleMessages = await asUser(
    alice,
    'select id from public.chapchap_chat_messages where convo_id = $1',
    [convoId],
  )
  assert.deepEqual(
    visibleMessages.rows.map(row => row.id),
    [messageId],
  )
  const hiddenMessages = await asUser(
    charlie,
    'select id from public.chapchap_chat_messages where convo_id = $1',
    [convoId],
  )
  assert.equal(hiddenMessages.rows.length, 0)
  assert.equal(
    (
      await db.query(
        `select count(*)::int as n from public.chapchap_chat_logs
         where convo_id = $1 and event_type = 'create_message'`,
        [convoId],
      )
    ).rows[0].n,
    2,
  )
  const unreadBeforeMute = await asUser(
    alice,
    'select public.chapchap_chat_unread_counts() as counts',
  )
  assert.deepEqual(unreadBeforeMute.rows[0].counts, {
    unreadAcceptedConvos: 1,
    unreadRequestConvos: 0,
  })
  await asUser(alice, 'select public.chapchap_chat_set_muted($1, true)', [
    convoId,
  ])
  const unreadWhileMuted = await asUser(
    alice,
    'select public.chapchap_chat_unread_counts() as counts',
  )
  assert.deepEqual(unreadWhileMuted.rows[0].counts, {
    unreadAcceptedConvos: 0,
    unreadRequestConvos: 0,
  })
  await asUser(alice, 'select public.chapchap_chat_set_muted($1, false)', [
    convoId,
  ])
  await assert.rejects(
    asUser(alice, 'select public.chapchap_chat_set_muted($1, null)', [convoId]),
    /CHAPCHAP_CHAT_INVALID_REQUEST/,
  )

  // Blocks prevent new sends, hide the direct conversation from both members,
  // and a subsequent start restores the same conversation with fresh begin
  // events instead of making a duplicate.
  await assert.rejects(
    asUser(
      alice,
      'select public.chapchap_block_actor($1, $2, $3::timestamptz)',
      [bob, 'not-a-tid', '2026-12-10T12:00:00.000Z'],
    ),
    /CHAPCHAP_CHAT_INVALID_REQUEST/,
  )
  await asUser(
    alice,
    `select public.chapchap_block_actor($1, '3jzfcijpj2z2a', $2::timestamptz)`,
    [bob, '2026-12-10T12:00:00.000Z'],
  )
  const visibleBlocks = await asUser(
    alice,
    'select blocked_id from public.chapchap_blocks where blocker_id = $1',
    [alice],
  )
  assert.deepEqual(
    visibleBlocks.rows.map(row => row.blocked_id),
    [bob],
  )
  const hiddenBlock = await asUser(
    bob,
    'select blocked_id from public.chapchap_blocks where blocker_id = $1',
    [alice],
  )
  assert.equal(hiddenBlock.rows.length, 0)
  for (const member of [alice, bob]) {
    const hiddenConvo = await asUser(
      member,
      'select id from public.chapchap_chat_convos where id = $1',
      [convoId],
    )
    assert.equal(hiddenConvo.rows.length, 0)
  }
  assert.equal(await check(alice, bob), 'blocked_subject')
  assert.equal(await check(bob, alice), 'blocked_actor')
  await assert.rejects(
    asUser(alice, 'select public.chapchap_chat_start_direct($1)', [bob]),
    /CHAPCHAP_CHAT_BLOCKED_SUBJECT/,
  )
  await asUser(alice, "select public.chapchap_unblock_actor('3jzfcijpj2z2a')")
  const restored = await asUser(
    alice,
    'select public.chapchap_chat_start_direct($1) as convo_id',
    [bob],
  )
  assert.equal(restored.rows[0].convo_id, convoId)
  assert.equal(
    (
      await db.query(
        `select count(*)::int as n from public.chapchap_chat_logs
         where convo_id = $1 and event_type = 'begin'`,
        [convoId],
      )
    ).rows[0].n,
    4,
  )
  assert.equal(
    (
      await db.query(
        `select count(*)::int as n from public.chapchap_chat_members
         where convo_id = $1 and left_at is null`,
        [convoId],
      )
    ).rows[0].n,
    2,
  )

  // Batch retry is transactional: if one item is invalid, the preceding item
  // must roll back rather than being duplicated on the next retry.
  const beforeBatch = (
    await db.query(
      'select count(*)::int as n from public.chapchap_chat_messages where convo_id = $1',
      [convoId],
    )
  ).rows[0].n
  await assert.rejects(
    asUser(alice, 'select public.chapchap_chat_send_message_batch($1::jsonb)', [
      null,
    ]),
    /CHAPCHAP_CHAT_INVALID_REQUEST/,
  )
  await assert.rejects(
    asUser(alice, 'select public.chapchap_chat_send_message_batch($1::jsonb)', [
      JSON.stringify(Array.from({length: 101}, () => ({}))),
    ]),
    /CHAPCHAP_CHAT_INVALID_REQUEST/,
  )
  await assert.rejects(
    asUser(
      alice,
      'select public.chapchap_chat_send_message_batch($1::jsonb)',

      [
        JSON.stringify([
          {
            convoId,
            message: {text: 'would be rolled back'},
          },
          {
            convoId: '99999999-9999-4999-8999-999999999999',
            message: {text: 'invalid conversation'},
          },
        ]),
      ],
    ),
    /CHAPCHAP_CHAT_INVALID_CONVO/,
  )
  assert.equal(
    (
      await db.query(
        'select count(*)::int as n from public.chapchap_chat_messages where convo_id = $1',
        [convoId],
      )
    ).rows[0].n,
    beforeBatch,
  )

  const batch = await asUser(
    alice,
    'select public.chapchap_chat_send_message_batch($1::jsonb) as sent',
    [
      JSON.stringify([
        {convoId, message: {text: 'First retry'}},
        {convoId, message: {text: 'Second retry'}},
      ]),
    ],
  )
  assert.equal(batch.rows[0].sent.length, 2)
  assert.equal(
    (
      await db.query(
        'select count(*)::int as n from public.chapchap_chat_messages where convo_id = $1',
        [convoId],
      )
    ).rows[0].n,
    beforeBatch + 2,
  )

  // A lost HTTP acknowledgement followed by the same client key is one send.
  const retryKey = '8be32538-ec1f-4e5f-a624-feb2680f3a2b'
  const payload = JSON.stringify({text: 'exactly once'})
  const sendOnce = () =>
    asUser(
      alice,
      'select * from public.chapchap_chat_send_message_idempotent($1,$2::jsonb,$3::uuid)',
      [convoId, payload, retryKey],
    )
  const beforeRetry = (
    await db.query(
      'select count(*)::int as n from public.chapchap_chat_messages where convo_id=$1',
      [convoId],
    )
  ).rows[0].n
  const firstSend = (await sendOnce()).rows[0]
  const retrySend = (await sendOnce()).rows[0]
  assert.equal(retrySend.message_id, firstSend.message_id)
  assert.equal(
    (
      await db.query(
        'select count(*)::int as n from public.chapchap_chat_messages where convo_id=$1',
        [convoId],
      )
    ).rows[0].n,
    beforeRetry + 1,
  )
  await assert.rejects(
    asUser(
      alice,
      'select * from public.chapchap_chat_send_message_idempotent($1,$2::jsonb,$3::uuid)',
      [convoId, JSON.stringify({text: 'different'}), retryKey],
    ),
    /CHAPCHAP_CHAT_IDEMPOTENCY_CONFLICT/,
  )
  await assert.rejects(
    asUser(
      charlie,
      'select * from public.chapchap_chat_send_message_idempotent($1,$2::jsonb,$3::uuid)',
      [convoId, payload, retryKey],
    ),
    /CHAPCHAP_CHAT_INVALID_CONVO/,
  )

  const secondKey = '6d079fe9-530b-4f58-83dd-8b75199b3ad2'
  const retryItems = [
    {convoId, message: {text: 'exactly once'}, clientMessageId: retryKey},
    {convoId, message: {text: 'second'}, clientMessageId: secondKey},
  ]
  const retryBatch = () =>
    asUser(
      alice,
      'select public.chapchap_chat_send_message_batch_idempotent($1::jsonb) as sent',
      [JSON.stringify(retryItems)],
    )
  const firstBatch = (await retryBatch()).rows[0].sent
  const secondBatch = (await retryBatch()).rows[0].sent
  assert.equal(firstBatch[0].messageId, firstSend.message_id)
  assert.deepEqual(secondBatch, firstBatch)
  assert.equal(
    (
      await db.query(
        'select count(*)::int as n from public.chapchap_chat_messages where convo_id=$1',
        [convoId],
      )
    ).rows[0].n,
    beforeRetry + 2,
  )
  const badBatch = [
    {
      convoId,
      message: {text: 'must roll back'},
      clientMessageId: '00968c77-127d-42fc-b034-131d43518435',
    },
    {convoId, message: {text: 'changed'}, clientMessageId: retryKey},
  ]
  await assert.rejects(
    asUser(
      alice,
      'select public.chapchap_chat_send_message_batch_idempotent($1::jsonb)',
      [JSON.stringify(badBatch)],
    ),
    /CHAPCHAP_CHAT_IDEMPOTENCY_CONFLICT/,
  )
  assert.equal(
    (
      await db.query(
        'select count(*)::int as n from public.chapchap_chat_messages where convo_id=$1',
        [convoId],
      )
    ).rows[0].n,
    beforeRetry + 2,
  )
  await assert.rejects(
    asUser(alice, 'select * from public.chapchap_chat_send_receipts'),
    /permission denied/,
  )

  console.log(
    'PASS  direct chat RPCs: same-school request, block restore, atomic batch',
  )
} finally {
  await db.close()
}
