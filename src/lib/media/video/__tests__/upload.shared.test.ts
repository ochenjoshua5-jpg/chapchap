import {type Client} from '@atproto/lex'
import {type I18n} from '@lingui/core'

import {UnsupportedFeatureError} from '#/lib/errors'
import {getVideoUploadLimits} from '../upload.shared'

describe('getVideoUploadLimits', () => {
  it('fails locally without asking the appview for a video service token', async () => {
    const call = jest.fn()
    const client = {call} as unknown as Client
    const i18n = {} as I18n

    await expect(getVideoUploadLimits(client, i18n)).rejects.toBeInstanceOf(
      UnsupportedFeatureError,
    )
    expect(call).not.toHaveBeenCalled()
  })
})
