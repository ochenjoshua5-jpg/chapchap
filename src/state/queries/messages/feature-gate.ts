import {CHAPCHAP_DEFERRED_FEATURES_OFF} from '#/env'

/**
 * Chat queries stay dormant while the ChapChap build has no chat backend.
 */
export const MESSAGES_ENABLED = !CHAPCHAP_DEFERRED_FEATURES_OFF
