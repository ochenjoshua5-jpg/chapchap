import {i18n} from '@lingui/core'

import {UnsupportedFeatureError} from '#/lib/errors'

import {assertPostSupported, type ThreadDraftLike} from './post-support'

// The guard produces translated messages, so Lingui needs a locale.
beforeAll(() => {
  i18n.activate('en')
})

function thread(
  overrides: Partial<ThreadDraftLike['posts'][number]['embed']> = {},
) {
  return {
    posts: [
      {
        embed: {
          quote: undefined,
          link: undefined,
          media: undefined,
          ...overrides,
        },
      },
    ],
    threadgate: [{type: 'everybody'}],
    postgate: {},
  } as ThreadDraftLike
}

describe('assertPostSupported', () => {
  it('allows plain text, replies and multi-post threads', () => {
    expect(() => assertPostSupported(thread())).not.toThrow()
    expect(() =>
      assertPostSupported({
        posts: [{embed: {}}, {embed: {}}, {embed: {}}],
        threadgate: [{type: 'everybody'}],
        postgate: {embeddingRules: [], detachedEmbeddingUris: []},
      }),
    ).not.toThrow()
  })

  it('allows a plain external link, which writes no embed', () => {
    expect(() =>
      assertPostSupported(thread({link: {uri: 'https://example.com/story'}})),
    ).not.toThrow()
  })

  it('rejects images and GIFs', () => {
    for (const type of ['images', 'gallery', 'gif']) {
      expect(() => assertPostSupported(thread({media: {type}}))).toThrow(
        UnsupportedFeatureError,
      )
      expect(() => assertPostSupported(thread({media: {type}}))).toThrow(
        /Images and GIFs/,
      )
    }
  })

  it('rejects video', () => {
    expect(() => assertPostSupported(thread({media: {type: 'video'}}))).toThrow(
      /Video isn't supported yet/,
    )
  })

  it('rejects quote posts', () => {
    expect(() =>
      assertPostSupported(thread({quote: {type: 'link', uri: 'at://x/y/z'}})),
    ).toThrow(/Quote posts/)
  })

  it('rejects links that would embed an unsupported record', () => {
    expect(() =>
      assertPostSupported(
        thread({link: {uri: 'at://did:plc:abc/app.bsky.feed.generator/x'}}),
      ),
    ).toThrow(/feeds, lists and starter packs/)
  })

  it('rejects non-default reply settings', () => {
    const t = thread()
    expect(() =>
      assertPostSupported({...t, threadgate: [{type: 'following'}]}),
    ).toThrow(/Reply settings/)
  })

  it('rejects postgate embed controls', () => {
    const t = thread()
    expect(() =>
      assertPostSupported({
        ...t,
        postgate: {
          embeddingRules: [{$type: 'app.bsky.feed.postgate#disableRule'}],
        },
      }),
    ).toThrow(/Embed controls/)
  })

  it('throws the typed error the composer shows', () => {
    try {
      assertPostSupported(thread({media: {type: 'images'}}))
      throw new Error('expected a throw')
    } catch (err) {
      expect(err).toBeInstanceOf(UnsupportedFeatureError)
      expect((err as UnsupportedFeatureError).feature).toBe('images')
    }
  })
})
