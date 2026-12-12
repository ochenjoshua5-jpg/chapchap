import {describe, expect, it} from '@jest/globals'

import {
  getChatInviteCodeFromUrl,
  isPossiblyAUrl,
  isTrustedUrl,
  linkRequiresWarning,
  parsePostAtUri,
  splitApexDomain,
} from '../../../src/lib/strings/url-helpers'

describe('linkRequiresWarning', () => {
  type Case = [string, string, boolean]

  const cases: Case[] = [
    ['http://example.com', 'http://example.com', false],
    ['http://example.com', 'example.com', false],
    ['http://example.com', 'example.com/page', false],
    ['http://example.com', '', true],
    ['http://example.com', 'other.com', true],
    ['http://example.com', 'http://other.com', true],
    ['http://example.com', 'some label', true],
    ['http://example.com', 'example.com more', true],
    ['http://example.com', 'http://example.co', true],
    ['http://example.co', 'http://example.com', true],
    ['http://example.com', 'example.co', true],
    ['http://example.co', 'example.com', true],
    ['http://site.pages.dev', 'http://site.page', true],
    ['http://site.page', 'http://site.pages.dev', true],
    ['http://site.pages.dev', 'site.page', true],
    ['http://site.page', 'site.pages.dev', true],
    ['http://site.pages.dev', 'http://site.pages', true],
    ['http://site.pages', 'http://site.pages.dev', true],
    ['http://site.pages.dev', 'site.pages', true],
    ['http://site.pages', 'site.pages.dev', true],
    // this deployment's own domain is trusted, so its links need no warning
    ['http://chapchap.app/profile/bob.test/post/3kbeuduu7m22v', 'my post', false],
    [
      'https://chapchap.app/profile/bob.test/post/3kbeuduu7m22v',
      'my post',
      false,
    ],
    ['http://chapchap.app/', 'chapchap', false],
    ['https://chapchap.app/', 'chapchap', false],
    [
      'http://chapchap.app/profile/bob.test/post/3kbeuduu7m22v',
      'http://chapchap.app/profile/bob.test/post/3kbeuduu7m22v',
      false,
    ],
    [
      'https://chapchap.app/profile/bob.test/post/3kbeuduu7m22v',
      'http://chapchap.app/profile/bob.test/post/3kbeuduu7m22v',
      false,
    ],
    [
      'http://chapchap.app/',
      'http://chapchap.app/profile/bob.test/post/3kbeuduu7m22v',
      false,
    ],
    [
      'https://chapchap.app/',
      'http://chapchap.app/profile/bob.test/post/3kbeuduu7m22v',
      false,
    ],
    // a trusted link whose text claims a different domain still warns
    [
      'http://chapchap.app/profile/bob.test/post/3kbeuduu7m22v',
      'https://google.com',
      true,
    ],
    [
      'https://chapchap.app/profile/bob.test/post/3kbeuduu7m22v',
      'https://google.com',
      true,
    ],
    ['http://chapchap.app/', 'https://google.com', true],
    ['https://chapchap.app/', 'https://google.com', true],

    // case insensitive
    ['https://Example.com', 'example.com', false],
    ['https://example.com', 'Example.com', false],

    // bad uri inputs, default to true
    ['', '', true],
    ['example.com', 'example.com', true],
    ['/profile', 'Username', false],
    ['#', 'Show More', false],
    ['https://docs.chapchap.app', 'https://docs.chapchap.app', false],
    [
      'https://chapchap.app/compose/intent?text=test',
      'Compose a post',
      false,
    ],
    // an external host is never treated as internal content
    ['https://bsky.app/compose/intent?text=test', 'Compose a post', true],
  ]

  it.each(cases)(
    'given input uri %p and text %p, returns %p',
    (uri, text, expected) => {
      const output = linkRequiresWarning(uri, text)
      expect(output).toEqual(expected)
    },
  )
})

describe('isPossiblyAUrl', () => {
  type Case = [string, boolean]
  const cases: Case[] = [
    ['', false],
    ['text', false],
    ['some text', false],
    ['some text', false],
    ['some domain.com', false],
    ['domain.com', true],
    [' domain.com', true],
    ['domain.com ', true],
    [' domain.com ', true],
    ['http://domain.com', true],
    [' http://domain.com', true],
    ['http://domain.com ', true],
    [' http://domain.com ', true],
    ['https://domain.com', true],
    [' https://domain.com', true],
    ['https://domain.com ', true],
    [' https://domain.com ', true],
    ['http://domain.com/foo', true],
    ['http://domain.com stuff', true],
  ]

  it.each(cases)('given input uri %p, returns %p', (str, expected) => {
    const output = isPossiblyAUrl(str)
    expect(output).toEqual(expected)
  })
})

describe('splitApexDomain', () => {
  type Case = [string, string, string]
  const cases: Case[] = [
    ['', '', ''],
    ['example.com', '', 'example.com'],
    ['foo.example.com', 'foo.', 'example.com'],
    ['foo.bar.example.com', 'foo.bar.', 'example.com'],
    ['example.co.uk', '', 'example.co.uk'],
    ['foo.example.co.uk', 'foo.', 'example.co.uk'],
    ['example.nonsense', '', 'example.nonsense'],
    ['foo.example.nonsense', '', 'foo.example.nonsense'],
    ['foo.bar.example.nonsense', '', 'foo.bar.example.nonsense'],
    ['example.com.example.com', 'example.com.', 'example.com'],
  ]

  it.each(cases)(
    'given input uri %p, returns %p,%p',
    (str, expected1, expected2) => {
      const output = splitApexDomain(str)
      expect(output[0]).toEqual(expected1)
      expect(output[1]).toEqual(expected2)
    },
  )
})

/*
 * "Trusted" means "served by this deployment". The upstream Bluesky hosts this
 * table used to accept are third-party destinations here, so they are expected
 * to be untrusted like any other external domain.
 */
describe('isTrustedUrl', () => {
  const cases = [
    ['#', true],
    ['#profile', true],
    ['/', true],
    ['/profile', true],
    ['/profile/', true],
    ['/profile/bob.test', true],
    ['https://chapchap.app', true],
    ['https://chapchap.app/', true],
    ['https://chapchap.app/profile/bob.test', true],
    ['https://www.chapchap.app', true],
    ['https://www.chapchap.app/', true],
    ['http://chapchap.app', true],
    ['http://www.chapchap.app', true],
    ['https://google.com', false],
    ['https://docs.google.com', false],
    ['https://google.com/#', false],
    ['https://bsky.app', false],
    ['https://bsky.social', false],
    ['https://blueskyweb.zendesk.com', false],
    ['https://chapchapappzendesk.com', false],
  ]

  it.each(cases)('given input uri %p, returns %p', (str, expected) => {
    const output = isTrustedUrl(str)
    expect(output).toEqual(expected)
  })
})

describe('getChatInviteCodeFromUrl', () => {
  type Case = [string, string | undefined]

  const cases: Case[] = [
    ['https://chapchap.app/chat/abcdefg', 'abcdefg'],
    ['https://chapchap.app/chat/abcdefghij', 'abcdefghij'],
    // http is not recognized as a chapchap.app url
    ['http://chapchap.app/chat/abcdefg', undefined],
    ['https://chapchap.app/chat/abcdefg?utm=foo', 'abcdefg'],
    ['https://chapchap.app/chat/abcdefg#section', 'abcdefg'],
    ['/chat/abcdefg', 'abcdefg'],
    ['/chat/abcdefg?utm=foo', 'abcdefg'],
    ['/chat/abcdefg#section', 'abcdefg'],

    // too short
    ['https://chapchap.app/chat/abcdef', undefined],
    ['/chat/abcdef', undefined],
    // too long
    ['https://chapchap.app/chat/abcdefghijk', undefined],
    ['/chat/abcdefghijk', undefined],
    // invalid characters
    ['https://chapchap.app/chat/abc-def', undefined],
    ['/chat/abc def', undefined],
    // trailing path
    ['https://chapchap.app/chat/abcdefg/extra', undefined],
    ['/chat/abcdefg/extra', undefined],
    // wrong path
    ['https://chapchap.app/profile/abcdefg', undefined],
    ['https://chapchap.app/chat', undefined],
    // wrong host
    ['https://example.com/chat/abcdefg', undefined],
    // not a url, not a path
    ['chat/abcdefg', undefined],
    ['abcdefg', undefined],
    ['', undefined],
    // malformed url
    ['https://[invalid/chat/abcdefg', undefined],
  ]

  it.each(cases)('given input %p, returns %p', (input, expected) => {
    expect(getChatInviteCodeFromUrl(input)).toEqual(expected)
  })
})

describe('parsePostAtUri', () => {
  type Case = [string | null | undefined, string | undefined]

  const cases: Case[] = [
    [
      'at://did:plc:abc123/app.bsky.feed.post/3kabc',
      'at://did:plc:abc123/app.bsky.feed.post/3kabc',
    ],
    // Handle authorities are kept for the post fetch to resolve
    [
      'at://alice.bsky.social/app.bsky.feed.post/3kabc',
      'at://alice.bsky.social/app.bsky.feed.post/3kabc',
    ],
    [null, undefined],
    [undefined, undefined],
    ['', undefined],
    ['at://did:plc:abc123', undefined],
    ['at://did:plc:abc123/app.bsky.feed.post', undefined],
    ['at://did:plc:abc123/app.bsky.feed.generator/hot', undefined],
    ['https://bsky.app/profile/alice/post/3kabc', undefined],
    ['not a uri', undefined],
  ]

  it.each(cases)('given input %p, returns %p', (input, expected) => {
    expect(parsePostAtUri(input)).toEqual(expected)
  })
})
