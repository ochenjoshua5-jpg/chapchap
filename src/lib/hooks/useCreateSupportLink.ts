
import {SUPPORT_URL} from '#/lib/constants'

export enum SupportCode {
  AA_DID = 'AA_DID',
  AA_BIRTHDATE = 'AA_BIRTHDATE',
}

/** Returns the ChapChap support route. The legacy ticket code is accepted for API compatibility. */
export function useCreateSupportLink() {
  return (_params: {code: SupportCode; email?: string}) => SUPPORT_URL
}
