import AsyncStorage from '@react-native-async-storage/async-storage'
import {jwtDecode} from 'jwt-decode'

import {didForUser} from './auth'

const SESSION_KEY = '@chapchap/auth:session'

export type ChapchapSchool = {id: string; name: string; handle_suffix: string}
export type ChapchapSession = {
  accessToken: string
  refreshToken: string
  email: string
  handle: string
  did: string
  emailConfirmed: boolean
}

type AuthUser = {id: string; email?: string; email_confirmed_at?: string}
type AuthTokens = {
  access_token?: string
  refresh_token?: string
  user?: AuthUser
}

function config() {
  const url = process.env.EXPO_PUBLIC_SUPABASE_URL
  const anonKey = process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY
  if (!url || !anonKey) {
    throw new Error(
      'EXPO_PUBLIC_SUPABASE_URL and EXPO_PUBLIC_SUPABASE_ANON_KEY are required',
    )
  }
  const origin = new URL(url).origin
  return {origin, anonKey}
}

async function request<T>(
  path: string,
  init: RequestInit = {},
  token?: string,
): Promise<T> {
  const {origin, anonKey} = config()
  const headers = new Headers(init.headers)
  headers.set('apikey', anonKey)
  if (token) headers.set('Authorization', `Bearer ${token}`)
  else headers.set('Authorization', `Bearer ${anonKey}`)
  if (init.body && !headers.has('Content-Type'))
    headers.set('Content-Type', 'application/json')
  const res = await fetch(`${origin}${path}`, {...init, headers})
  if (!res.ok) {
    let message = `Supabase request failed (${res.status})`
    try {
      const body = await res.json()
      message = body?.msg || body?.error?.message || body?.message || message
    } catch {
      // ignore non-JSON error bodies
    }
    throw new Error(message)
  }
  if (res.status === 204) return undefined as T
  return (await res.json()) as T
}

export async function listSchools(): Promise<ChapchapSchool[]> {
  return request<ChapchapSchool[]>(
    '/rest/v1/chapchap_schools?select=id%2Cname%2Chandle_suffix&order=name.asc',
  )
}

function profilePath(id: string): string {
  return `/rest/v1/chapchap_profiles?select=id%2Chandle%2Cschool_id%2Crole&id=eq.${encodeURIComponent(id)}&limit=1`
}

function profileByHandlePath(handle: string): string {
  return `/rest/v1/chapchap_profiles?select=id%2Chandle%2Cschool_id%2Crole&handle=eq.${encodeURIComponent(handle)}&limit=1`
}

function requireTokens(result: AuthTokens): {accessToken: string; refreshToken: string} {
  if (!result.access_token || !result.refresh_token || !result.user?.id) {
    throw new Error('Malformed Supabase auth response')
  }
  return {accessToken: result.access_token, refreshToken: result.refresh_token}
}

function isTokenExpired(token: string): boolean {
  try {
    const payload = jwtDecode<{exp?: number}>(token)
    return !payload.exp || Date.now() >= payload.exp * 1000
  } catch {
    return true
  }
}

async function sessionFromTokens(
  accessToken: string,
  refreshToken: string,
): Promise<ChapchapSession> {
  const user = await request<AuthUser>('/auth/v1/user', {}, accessToken)
  if (!user?.id) throw new Error('Unable to load session profile')
  const profiles = await request<{id: string; handle: string}[]>(
    profilePath(user.id),
    {},
    accessToken,
  )
  const profile = profiles[0]
  if (!profile) throw new Error('Account is not enrolled in a school')
  return {
    accessToken,
    refreshToken,
    email: user.email ?? '',
    handle: profile.handle,
    did: didForUser(profile.id),
    emailConfirmed: Boolean(user.email_confirmed_at),
  }
}

export async function signUp(params: {
  email: string
  password: string
  schoolId: string
  username: string
  inviteCode: string
}): Promise<ChapchapSession> {
  const {anonKey} = config()
  // The school access code is validated server-side by the signup trigger;
  // the client never decides whether a code is valid.
  const result = await request<AuthTokens>('/auth/v1/signup', {
    method: 'POST',
    headers: {
      apikey: anonKey,
      Authorization: `Bearer ${anonKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      email: params.email,
      password: params.password,
      data: {
        chapchap_signup: 'v1',
        chapchap_school_id: params.schoolId,
        chapchap_username: params.username,
        chapchap_invite_code: params.inviteCode,
      },
    }),
  })
  if (!result.access_token || !result.refresh_token || !result.user?.id) {
    throw new Error(
      'Account creation failed; check your email for confirmation instructions',
    )
  }
  return sessionFromTokens(result.access_token, result.refresh_token)
}

export async function signIn(params: {
  email: string
  password: string
}): Promise<ChapchapSession> {
  const result = await request<AuthTokens>(
    '/auth/v1/token?grant_type=password',
    {
      method: 'POST',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({email: params.email, password: params.password}),
    },
  )
  const tokens = requireTokens(result)
  return sessionFromTokens(tokens.accessToken, tokens.refreshToken)
}

export async function refreshSession(
  refreshToken: string,
): Promise<ChapchapSession> {
  const result = await request<AuthTokens>(
    '/auth/v1/token?grant_type=refresh_token',
    {
      method: 'POST',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({refresh_token: refreshToken}),
    },
  )
  const tokens = requireTokens(result)
  return sessionFromTokens(tokens.accessToken, tokens.refreshToken)
}

export async function getSession(
  accessToken: string,
): Promise<ChapchapSession> {
  return sessionFromTokens(accessToken, '')
}

export async function signOut(accessToken: string): Promise<void> {
  await request(
    '/auth/v1/logout',
    {method: 'POST', headers: {'Content-Type': 'application/json'}},
    accessToken,
  )
}

export async function resolveHandle(
  handle: string,
  accessToken: string,
): Promise<string> {
  const profiles = await request<{id: string}[]>(
    profileByHandlePath(handle),
    {},
    accessToken,
  )
  if (!profiles[0]) throw new Error('Handle not found')
  return didForUser(profiles[0].id)
}

export async function fetchSamplePosts(accessToken: string, limit = 50) {
  return request<
    {id: string; author_id: string; body: string; created_at: string}[]
  >(
    `/rest/v1/chapchap_posts?select=id%2Cauthor_id%2Cbody%2Ccreated_at&order=created_at.desc&limit=${limit}`,
    {},
    accessToken,
  )
}

export async function storeSession(session: ChapchapSession): Promise<void> {
  await AsyncStorage.setItem(SESSION_KEY, JSON.stringify(session))
}

export async function loadSession(): Promise<ChapchapSession | null> {
  const raw = await AsyncStorage.getItem(SESSION_KEY)
  if (!raw) return null
  let parsed: ChapchapSession
  try {
    parsed = JSON.parse(raw)
  } catch {
    return null
  }
  if (!parsed.accessToken || !parsed.refreshToken) return null
  try {
    const session = isTokenExpired(parsed.accessToken)
      ? await refreshSession(parsed.refreshToken)
      : await sessionFromTokens(parsed.accessToken, parsed.refreshToken)
    await storeSession(session)
    return session
  } catch {
    await clearSession()
    return null
  }
}

export async function clearSession(): Promise<void> {
  await AsyncStorage.removeItem(SESSION_KEY)
}
