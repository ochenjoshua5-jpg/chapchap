import {type BlobRef, type Client, getBlobCidString, type l} from '@atproto/lex'
import {
  AtUri,
  type DidString,
  toDatetimeString,
  type UriString,
} from '@atproto/syntax'
import {useQuery, useQueryClient} from '@tanstack/react-query'

import {uploadBlob} from '#/lib/api'
import {LINK_FAVICON_PROXY} from '#/lib/constants'
import {blobToDataUri} from '#/lib/media/util'
import {isNetworkError} from '#/lib/strings/errors'
import {isRecordNotFoundError} from '#/lib/xrpc-error'
import {logger} from '#/logger'
import {useModerationOpts} from '#/state/preferences/moderation-opts'
import {STALE} from '#/state/queries'
import {createQueryKey} from '#/state/queries/util'
import {usePdsClient} from '#/state/session'
import {useAgeAssurance} from '#/ageAssurance'
import {app} from '#/lexicons'
import {
  filterModeratedLinkViews,
  linksFromProfileView,
  linksFromRecords,
} from './record'
import {type ProfileLink} from './types'

/**
 * Someone's links from their profile view, minus any that labels hide for
 * this viewer. Empty until moderation settings load, so a hidden link never
 * flashes in.
 */
export function useProfileViewLinks(
  profile: app.bsky.actor.defs.ProfileViewDetailed,
): ProfileLink[] {
  const moderationOpts = useModerationOpts()
  if (!moderationOpts) return []
  return linksFromProfileView(
    filterModeratedLinkViews(profile.links, moderationOpts),
  )
}

/**
 * Whether the current account can add or edit its links. Age-restricted
 * accounts, like those in Safe mode, still see links but can't add them.
 */
export function useCanEditProfileLinks() {
  const aa = useAgeAssurance()
  return !aa.flags.isAgeRestricted
}

type StrongRef = {uri: l.AtUriString; cid: l.CidString}

async function deleteProfileLinkRecords(
  pdsClient: Client,
  did: DidString,
  refs: StrongRef[],
  message: string,
) {
  const results = await Promise.allSettled(
    refs.map(ref =>
      pdsClient.delete(app.bsky.actor.link, {
        repo: did,
        rkey: new AtUri(ref.uri).rkey,
      }),
    ),
  )
  for (const result of results) {
    if (result.status === 'rejected' && !isNetworkError(result.reason)) {
      logger.error(message, {safeMessage: result.reason})
    }
  }
}

async function cleanupUnreferencedProfileLinkRecords(
  pdsClient: Client,
  did: DidString,
  refs: StrongRef[],
) {
  if (!refs.length) return

  let currentRefs: StrongRef[]
  try {
    const profile = await pdsClient.get(app.bsky.actor.profile, {repo: did})
    currentRefs = profile.value.links ?? []
  } catch (e) {
    if (isRecordNotFoundError(e)) {
      currentRefs = []
    } else {
      logger.debug('Unable to verify profile link references before cleanup', {
        safeMessage: e,
      })
      return
    }
  }

  const referenced = new Set(currentRefs.map(ref => ref.uri))
  await deleteProfileLinkRecords(
    pdsClient,
    did,
    refs.filter(ref => !referenced.has(ref.uri)),
    'Failed to clean up unreferenced profile link records',
  )
}

const ownProfileLinksQueryKeyRoot = 'ownProfileLinks'
const ownProfileLinksQueryKey = (did: string) =>
  createQueryKey(ownProfileLinksQueryKeyRoot, {did})

/**
 * The owner's links read from their own repo, for editing. Profile views only
 * carry icon URLs, and saving a link back needs its icon blob.
 */
export function useOwnProfileLinksQuery(did: DidString, {enabled = true} = {}) {
  const pdsClient = usePdsClient()
  return useQuery({
    queryKey: ownProfileLinksQueryKey(did),
    enabled,
    staleTime: STALE.MINUTES.ONE,
    queryFn: async (): Promise<ProfileLink[]> => {
      let refs: StrongRef[] | undefined
      try {
        const res = await pdsClient.get(app.bsky.actor.profile, {repo: did})
        refs = res.value.links
      } catch (e) {
        if (isRecordNotFoundError(e)) return []
        throw e
      }
      const records = await Promise.all(
        (refs ?? []).map(async ref => {
          try {
            const res = await pdsClient.get(app.bsky.actor.link, {
              repo: did,
              rkey: new AtUri(ref.uri).rkey,
            })
            return {uri: res.uri, cid: res.cid as string, value: res.value}
          } catch (e) {
            // the profile can point at a record that was since deleted
            if (isRecordNotFoundError(e)) return undefined
            throw e
          }
        }),
      )
      return linksFromRecords(
        refs,
        records.filter(record => record !== undefined),
      )
    },
  })
}

function sameIcon(a: BlobRef | undefined, b: BlobRef | undefined) {
  return (a && getBlobCidString(a)) === (b && getBlobCidString(b))
}

/**
 * Writes link records so they match `links`: unchanged links keep their
 * record, edited and new links get a fresh record, and removed links are
 * deleted after the profile stops referencing them.
 */
export function useWriteProfileLinks() {
  const pdsClient = usePdsClient()
  return async (
    did: DidString,
    links: ProfileLink[],
    existing: ProfileLink[],
  ): Promise<{
    refs: StrongRef[]
    deleteRemoved: () => Promise<void>
    cleanupUnreferenced: () => Promise<void>
  }> => {
    const existingByUri = new Map(
      existing.flatMap(link => (link.uri ? [[link.uri, link]] : [])),
    )
    const writes = await Promise.allSettled(
      links.map(async (link): Promise<{ref: StrongRef; created: boolean}> => {
        const before = link.uri ? existingByUri.get(link.uri) : undefined
        if (
          before?.uri &&
          before.cid &&
          before.url === link.url &&
          before.title === link.title &&
          sameIcon(before.icon, link.icon)
        ) {
          return {
            ref: {
              uri: before.uri as l.AtUriString,
              cid: before.cid,
            },
            created: false,
          }
        }

        const record = {
          url: link.url as UriString,
          title: link.title,
          icon: link.icon,
          createdAt: toDatetimeString(new Date()),
        }
        /*
         * Keep the profile's old ref valid until its profile record is swapped.
         * Rewriting the same rkey first would change the CID while the old
         * profile still points at it.
         */
        const res = await pdsClient.create(app.bsky.actor.link, record, {
          repo: did,
        })
        return {ref: {uri: res.uri, cid: res.cid}, created: true}
      }),
    )
    const successfulWrites = writes.filter(
      (
        result,
      ): result is PromiseFulfilledResult<{
        ref: StrongRef
        created: boolean
      }> => result.status === 'fulfilled',
    )
    const failedWrite = writes.find(
      (result): result is PromiseRejectedResult => result.status === 'rejected',
    )
    if (failedWrite) {
      const partialRefs = successfulWrites
        .filter(result => result.value.created)
        .map(result => result.value.ref)
      await deleteProfileLinkRecords(
        pdsClient,
        did,
        partialRefs,
        'Failed to clean up partially written profile links',
      )
      throw failedWrite.reason
    }

    const refs = successfulWrites.map(result => result.value.ref)
    const createdRefs = successfulWrites
      .filter(result => result.value.created)
      .map(result => result.value.ref)
    const kept = new Set(refs.map(ref => ref.uri as string))
    const removed = existing.filter(link => link.uri && !kept.has(link.uri))
    const deleteRemoved = () =>
      deleteProfileLinkRecords(
        pdsClient,
        did,
        removed.map(link => ({
          uri: link.uri as l.AtUriString,
          cid: link.cid as l.CidString,
        })),
        'Failed to delete profile link records',
      )
    const cleanupUnreferenced = () =>
      cleanupUnreferencedProfileLinkRecords(pdsClient, did, createdRefs)

    return {refs, deleteRemoved, cleanupUnreferenced}
  }
}

/**
 * Keeps the owner's editor in step after a save, so reopening it doesn't show
 * the old links while the query refetches.
 */
export function useSetOwnProfileLinksCache() {
  const queryClient = useQueryClient()
  return (did: string, links: ProfileLink[], refs: StrongRef[]) => {
    queryClient.setQueryData<ProfileLink[]>(
      ownProfileLinksQueryKey(did),
      links.map((link, i) => ({...link, uri: refs[i].uri, cid: refs[i].cid})),
    )
  }
}

const FAVICON_TIMEOUT = 8e3

/**
 * Fetches a site's favicon through cardyb and uploads it to the user's PDS,
 * like a link card thumbnail. Storing the blob on the record means it's
 * scanned like any other profile image, instead of hotlinked. Resolves to
 * undefined when the site has no usable icon; the pill falls back to a globe.
 *
 * Also resolves to a data URI of the icon: the CDN can't serve the blob until
 * the profile is saved and a record points at it, so the editor shows this
 * instead.
 *
 * Always asks for the site's current icon, skipping cardyb's and the HTTP
 * cache, so re-adding a link picks up a favicon the site has since changed.
 */
export function useUploadLinkIcon() {
  const pdsClient = usePdsClient()
  return async (
    url: string,
  ): Promise<{icon: BlobRef; previewUrl: string} | undefined> => {
    const controller = new AbortController()
    const timeout = setTimeout(() => controller.abort(), FAVICON_TIMEOUT)
    let icon: Blob
    try {
      const res = await fetch(
        `${LINK_FAVICON_PROXY()}${encodeURIComponent(url)}&fresh=true`,
        {signal: controller.signal, cache: 'no-store'},
      )
      if (!res.ok || res.headers.get('content-type') !== 'image/png') {
        return undefined
      }
      icon = await res.blob()
    } catch {
      // no icon is a normal outcome, e.g. a slow site
      return undefined
    } finally {
      clearTimeout(timeout)
    }
    try {
      const [{blob}, previewUrl] = await Promise.all([
        uploadBlob(pdsClient, icon, 'image/png'),
        blobToDataUri(icon),
      ])
      return {icon: blob, previewUrl}
    } catch (e) {
      if (!isNetworkError(e)) {
        logger.error('Failed to upload profile link icon', {safeMessage: e})
      }
      return undefined
    }
  }
}
