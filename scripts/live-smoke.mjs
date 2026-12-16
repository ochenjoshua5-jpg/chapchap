#!/usr/bin/env node
// REST integration smoke. Blob deletion is not granted to authenticated users
// (migration 008); require an administrative key rather than leave test data.
import {createHash, randomUUID} from 'node:crypto'

const env = process.env
const required = [
  'SUPABASE_URL',
  'SUPABASE_ANON_KEY',
  'EMAIL_A',
  'PASSWORD_A',
  'EMAIL_B',
  'PASSWORD_B',
  'SUPABASE_SERVICE_ROLE_KEY',
]
const missing = required.filter(k => !env[k])
if (missing.length) {
  console.error(
    `FAIL preflight status=0 code=CONFIG: missing ${missing.join(', ')} (the service role key is required solely to clean up blobs, which authenticated users cannot delete)`,
  )
  process.exit(1)
}
const base = env.SUPABASE_URL.replace(/\/$/, '')
let failed = false
const cleanups = []
async function call(
  label,
  path,
  {
    token,
    method = 'GET',
    body,
    prefer,
    key = env.SUPABASE_ANON_KEY,
    check,
  } = {},
) {
  let status = 0,
    data,
    code = '-'
  try {
    const res = await fetch(`${base}${path}`, {
      method,
      headers: {
        apikey: key,
        Authorization: `Bearer ${token || key}`,
        ...(body === undefined ? {} : {'Content-Type': 'application/json'}),
        ...(prefer ? {Prefer: prefer} : {}),
      },
      ...(body === undefined ? {} : {body: JSON.stringify(body)}),
    })
    status = res.status
    const text = await res.text()
    try {
      data = text ? JSON.parse(text) : null
    } catch {
      data = text
    }
    code = data?.code || '-'
    if (!res.ok || (check && !check(data)))
      throw new Error(data?.message || 'unexpected response')
    console.log(`PASS ${label} status=${status} code=${code}`)
    return data
  } catch (error) {
    failed = true
    console.error(
      `FAIL ${label} status=${status} code=${code}: ${error.message}`,
    )
    throw error
  }
}
const rest = '/rest/v1/'
const eq = value => encodeURIComponent(value)
const del = (label, path, token, key) =>
  call(label, rest + path, {method: 'DELETE', token, key})
try {
  const a = await call('sign in A', '/auth/v1/token?grant_type=password', {
    method: 'POST',
    body: {email: env.EMAIL_A, password: env.PASSWORD_A},
    check: x => !!x?.access_token && !!x?.user?.id,
  })
  const b = await call('sign in B', '/auth/v1/token?grant_type=password', {
    method: 'POST',
    body: {email: env.EMAIL_B, password: env.PASSWORD_B},
    check: x => !!x?.access_token && !!x?.user?.id,
  })
  if (a.user.id === b.user.id) throw new Error('Test accounts must differ')
  const token = a.access_token,
    aid = a.user.id,
    bid = b.user.id
  const pa = (
    await call(
      'read A profile',
      `${rest}chapchap_profiles?select=id,avatar_path,banner_path&id=eq.${eq(aid)}`,
      {token, check: x => x?.length === 1},
    )
  )[0]
  const pb = (
    await call(
      'getProfile B',
      `${rest}chapchap_profiles?select=*&id=eq.${eq(bid)}`,
      {token, check: x => x?.length === 1},
    )
  )[0]
  await call(
    'resolveHandle B',
    `${rest}chapchap_profiles?select=id,handle&handle=eq.${eq(pb.handle)}`,
    {token, check: x => x?.length === 1 && x[0].id === bid},
  )
  const existing = await call(
    'check existing follow',
    `${rest}chapchap_follows?select=follower_id&follower_id=eq.${eq(aid)}&followed_id=eq.${eq(bid)}`,
    {token},
  )
  if (existing.length)
    throw new Error(
      'A already follows B; refusing to alter an existing relationship',
    )
  // Unique PNG prevents accidentally deleting a pre-existing shared upload.
  const png = Buffer.concat([
    Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/a9sAAAAASUVORK5CYII=',
      'base64',
    ),
    Buffer.from(randomUUID()),
  ])
  const hash = createHash('sha256').update(png).digest('hex')
  const path = `${aid}/${hash}.png`
  cleanups.push(() =>
    del(
      'cleanup blob (service role)',
      `chapchap_blobs?path=eq.${eq(path)}`,
      env.SUPABASE_SERVICE_ROLE_KEY,
      env.SUPABASE_SERVICE_ROLE_KEY,
    ),
  )
  await call('upload PNG', `${rest}chapchap_blobs?on_conflict=path`, {
    method: 'POST',
    token,
    prefer: 'resolution=ignore-duplicates',
    body: [
      {
        owner_id: aid,
        content_type: 'image/png',
        size: png.length,
        path,
        bytes: '\\x' + png.toString('hex'),
      },
    ],
  })
  await call(
    'owner can read unpublished image',
    `${rest}chapchap_blobs?select=path&path=eq.${eq(path)}`,
    {token, check: rows => rows.length === 1},
  )
  await call(
    'other account cannot read unpublished image',
    `${rest}chapchap_blobs?select=path&path=eq.${eq(path)}`,
    {token: b.access_token, check: rows => rows.length === 0},
  )
  cleanups.push(() =>
    call('restore profile', `${rest}chapchap_profiles?id=eq.${eq(aid)}`, {
      method: 'PATCH',
      token,
      body: {avatar_path: pa.avatar_path, banner_path: pa.banner_path},
    }),
  )
  await call(
    'set avatar and banner',
    `${rest}chapchap_profiles?id=eq.${eq(aid)}`,
    {method: 'PATCH', token, body: {avatar_path: path, banner_path: path}},
  )
  await call(
    'open A profile as B (avatar and banner)',
    `${rest}chapchap_profiles?select=id,avatar_path,banner_path&id=eq.${eq(aid)}`,
    {
      token: b.access_token,
      check: rows =>
        rows.length === 1 &&
        rows[0].avatar_path === path &&
        rows[0].banner_path === path,
    },
  )
  await call(
    'read A avatar and banner bytes as B',
    `${rest}chapchap_blobs?select=path,bytes&path=eq.${eq(path)}`,
    {
      token: b.access_token,
      check: rows =>
        rows.length === 1 && rows[0].bytes === '\\x' + png.toString('hex'),
    },
  )
  const replacement = Buffer.concat([png, Buffer.from(randomUUID())])
  const replacementPath = `${aid}/${createHash('sha256').update(replacement).digest('hex')}.png`
  cleanups.push(() =>
    del(
      'cleanup replacement avatar (service role)',
      `chapchap_blobs?path=eq.${eq(replacementPath)}`,
      env.SUPABASE_SERVICE_ROLE_KEY,
      env.SUPABASE_SERVICE_ROLE_KEY,
    ),
  )
  await call(
    'upload replacement avatar',
    `${rest}chapchap_blobs?on_conflict=path`,
    {
      method: 'POST',
      token,
      prefer: 'resolution=ignore-duplicates',
      body: [
        {
          owner_id: aid,
          content_type: 'image/png',
          size: replacement.length,
          path: replacementPath,
          bytes: '\\x' + replacement.toString('hex'),
        },
      ],
    },
  )
  await call('replace avatar', `${rest}chapchap_profiles?id=eq.${eq(aid)}`, {
    method: 'PATCH',
    token,
    body: {avatar_path: replacementPath},
  })
  await call(
    'verify replaced avatar and unchanged banner as B',
    `${rest}chapchap_profiles?select=avatar_path,banner_path&id=eq.${eq(aid)}`,
    {
      token: b.access_token,
      check: rows =>
        rows.length === 1 &&
        rows[0].avatar_path === replacementPath &&
        rows[0].banner_path === path,
    },
  )
  await call(
    'read replacement avatar bytes as B',
    `${rest}chapchap_blobs?select=bytes&path=eq.${eq(replacementPath)}`,
    {
      token: b.access_token,
      check: rows =>
        rows.length === 1 &&
        rows[0].bytes === '\\x' + replacement.toString('hex'),
    },
  )
  await call('profile counts for B', `${rest}rpc/chapchap_profile_counts`, {
    method: 'POST',
    token,
    body: {p_profile_ids: [bid]},
    check: rows => rows.length === 1 && rows[0].profile_id === bid,
  })
  await call(
    'open B author feed',
    `${rest}chapchap_posts?select=id,author_id&author_id=eq.${eq(bid)}&limit=20`,
    {token, check: Array.isArray},
  )
  const ids = [randomUUID(), randomUUID(), randomUUID()]
  const createPost = async (label, id, owner, auth, text, embed) => {
    cleanups.push(() =>
      del(`cleanup ${label}`, `chapchap_posts?id=eq.${eq(id)}`, auth),
    )
    const record = {
      $type: 'app.bsky.feed.post',
      text,
      createdAt: new Date().toISOString(),
      ...(embed ? {embed} : {}),
    }
    await call(label, `${rest}chapchap_posts?on_conflict=id`, {
      method: 'POST',
      token: auth,
      prefer: 'resolution=ignore-duplicates',
      body: [
        {
          id,
          author_id: owner,
          body: text,
          text,
          record,
          feed_topic: 'general',
          root_id: null,
          reply_to_id: null,
          quote_id: null,
          created_at: record.createdAt,
        },
      ],
    })
  }
  await createPost(
    'create text post',
    ids[0],
    aid,
    token,
    'ChapChap REST smoke text',
  )
  // Blob ref uses CIDv1 raw+sha256, as produced by the engine.
  const digest = Buffer.from(hash, 'hex')
  const cidBytes = Buffer.concat([Buffer.from([1, 0x55, 0x12, 0x20]), digest])
  const alphabet = 'abcdefghijklmnopqrstuvwxyz234567'
  let bits = 0,
    val = 0,
    cid = 'b'
  for (const byte of cidBytes) {
    val = (val << 8) | byte
    bits += 8
    while (bits >= 5) {
      bits -= 5
      cid += alphabet[(val >>> bits) & 31]
    }
  }
  if (bits) cid += alphabet[(val << (5 - bits)) & 31]
  await createPost(
    'create image post',
    ids[1],
    aid,
    token,
    'ChapChap REST smoke image',
    {
      $type: 'app.bsky.embed.images',
      images: [
        {
          alt: 'Smoke test',
          image: {
            $type: 'blob',
            ref: {$link: cid},
            mimeType: 'image/png',
            size: png.length,
          },
        },
      ],
    },
  )
  await createPost(
    'create B post',
    ids[2],
    bid,
    b.access_token,
    'ChapChap REST smoke target',
  )
  const follow = `chapchap_follows?follower_id=eq.${eq(aid)}&followed_id=eq.${eq(bid)}`
  cleanups.push(() => del('cleanup follow', follow, token))
  await call(
    'follow B',
    `${rest}chapchap_follows?on_conflict=follower_id,followed_id`,
    {
      method: 'POST',
      token,
      prefer: 'resolution=ignore-duplicates',
      body: [
        {
          follower_id: aid,
          followed_id: bid,
          created_at: new Date().toISOString(),
        },
      ],
    },
  )
  await del('unfollow B', follow, token)
  await call('verify unfollow', rest + follow, {
    token,
    check: x => x.length === 0,
  })
  const like = `chapchap_post_likes?actor_id=eq.${eq(aid)}&post_id=eq.${eq(ids[2])}`
  cleanups.push(() => del('cleanup like', like, token))
  await call(
    'like B post',
    `${rest}chapchap_post_likes?on_conflict=actor_id,post_id`,
    {
      method: 'POST',
      token,
      prefer: 'resolution=ignore-duplicates',
      body: [
        {actor_id: aid, post_id: ids[2], created_at: new Date().toISOString()},
      ],
    },
  )
  await del('unlike B post', like, token)
  await call('verify unlike', rest + like, {token, check: x => x.length === 0})
} catch (error) {
  if (!failed) {
    failed = true
    console.error(`FAIL precondition status=0 code=-: ${error.message}`)
  }
} finally {
  for (const cleanup of cleanups.reverse()) {
    try {
      await cleanup()
    } catch {}
  }
}
if (failed) process.exitCode = 1
