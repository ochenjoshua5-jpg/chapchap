import {logger} from '#/logger'

export async function resolveShortLink(shortLink: string) {
  const controller = new AbortController()
  const to = setTimeout(() => controller.abort(), 2e3)

  try {
    const supabaseUrl = process.env.EXPO_PUBLIC_SUPABASE_URL
    const anonKey = process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY
    if (!supabaseUrl || !anonKey) return shortLink
    const code = new URL(shortLink).pathname.replace(/^\/+/, '')
    const endpoint = new URL('/functions/v1/resolve-short-link', supabaseUrl)
    endpoint.searchParams.set('code', code)
    const res = await fetch(endpoint, {
      method: 'GET',
      headers: {
        Accept: 'application/json',
        apikey: anonKey,
        Authorization: `Bearer ${anonKey}`,
      },
      signal: controller.signal,
    })
    if (res.status !== 200) {
      logger.error('Failed to resolve short link', {status: res.status})
      return shortLink
    }
    const json = (await res.json()) as {url: string}
    return json.url
  } catch (e: unknown) {
    logger.error('Failed to resolve short link', {safeMessage: e})
    return shortLink
  } finally {
    clearTimeout(to)
  }
}
