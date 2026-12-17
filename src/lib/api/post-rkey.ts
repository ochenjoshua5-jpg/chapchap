import {sha256} from 'js-sha256'

/**
 * Derive a UUID record key from the persistent ID of one composer post draft.
 * This makes create retries idempotent, including after a draft is restored.
 */
export function postRkeyForDraft(draftId: string): string {
  const hex = sha256.create().update(draftId).hex().slice(0, 32).split('')
  hex[12] = '5'
  hex[16] = ((Number.parseInt(hex[16], 16) & 0x3) | 0x8).toString(16)
  const value = hex.join('')
  return `${value.slice(0, 8)}-${value.slice(8, 12)}-${value.slice(12, 16)}-${value.slice(16, 20)}-${value.slice(20)}`
}
