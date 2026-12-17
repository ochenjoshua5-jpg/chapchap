import {postRkeyForDraft} from './post-rkey'

describe('postRkeyForDraft', () => {
  it('returns a stable UUID for the same composer draft across retries', () => {
    const first = postRkeyForDraft('persisted-draft-post-123')
    const retry = postRkeyForDraft('persisted-draft-post-123')

    expect(first).toBe(retry)
    expect(first).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
    )
  })

  it('assigns a different stable key to a different draft post', () => {
    expect(postRkeyForDraft('draft-a')).not.toBe(postRkeyForDraft('draft-b'))
  })
})
