import {render} from '@testing-library/react-native'

import {type SavedFeedSourceInfo} from '#/state/queries/feed'
import {HomeScreen} from './Home'

/*
 * Regression test for the production white screen:
 *
 *   TypeError: Cannot read properties of undefined (reading 'uri')
 *   at FeedPage
 *
 * `usePinnedFeedsInfos` returns nothing when there is no session, but the
 * signed-out Home page still renders a Following page. Reading
 * `pinnedFeedInfos[0]` handed `FeedPage` an undefined info object and took the
 * whole app down for every signed-out visitor.
 *
 * The FeedPage stub below dereferences `feedInfo.uri` exactly like the real
 * component does, so passing undefined fails here instead of in production.
 *
 * Note: the mock factories use `React.createElement` rather than JSX - this
 * repo's babel config compiles JSX to an out-of-scope helper, which jest
 * rejects inside `jest.mock`.
 */

jest.mock('#/env', () => ({IS_NATIVE: true, IS_WEB: false}))

jest.mock('react-native-reanimated', () => ({
  __esModule: true,
  default: {},
  Reanimated3DefaultSpringConfig: {},
  withSpring: (value: unknown) => value,
}))
jest.mock('react-native-worklets', () => ({scheduleOnRN: (fn: () => void) => fn()}))

jest.mock('#/analytics', () => ({
  useAnalytics: () => ({features: {enabled: () => false}, metric: jest.fn()}),
}))

jest.mock('#/state/session', () => ({
  useSession: () => ({hasSession: false, currentAccount: undefined}),
}))

jest.mock('#/state/queries/preferences', () => ({
  usePreferencesQuery: () => ({
    data: {
      savedFeeds: [],
      feedViewPrefs: {lab_mergeFeedEnabled: false},
    },
  }),
}))

let mockPinnedFeedInfos: SavedFeedSourceInfo[] = []
jest.mock('#/state/queries/feed', () => ({
  usePinnedFeedsInfos: () => ({
    data: mockPinnedFeedInfos,
    isLoading: false,
  }),
}))

jest.mock('#/storage/hooks/demo-mode', () => ({
  useDemoMode: () => [false],
}))

jest.mock('#/state/shell/logged-out', () => ({
  useLoggedOutViewControls: () => ({setShowLoggedOut: jest.fn()}),
}))

jest.mock('#/state/shell/selected-feed', () => ({
  useSelectedFeed: () => undefined,
  useSetSelectedFeed: () => jest.fn(),
}))

jest.mock('#/lib/hooks/useSetTitle', () => ({useSetTitle: () => {}}))
jest.mock('#/lib/hooks/useOTAUpdates', () => ({useOTAUpdates: () => {}}))
jest.mock('#/lib/notifications/notifications', () => ({
  useRequestNotificationsPermission: () => jest.fn(),
}))
jest.mock('@react-navigation/native', () => ({useFocusEffect: () => {}}))

// The lingui babel macro rewrites `useLingui` from '@lingui/react/macro' to
// '@lingui/react', so that is the module to stub.
jest.mock('@lingui/react', () => ({
  useLingui: () => ({
    i18n: {
      locale: 'en',
      activate: jest.fn(),
      _: (message: any) =>
        typeof message === 'string' ? message : (message?.message ?? ''),
    },
    _: (message: any) =>
      typeof message === 'string' ? message : (message?.message ?? ''),
  }),
}))

jest.mock('#/view/com/home/HomeHeader', () => ({HomeHeader: () => null}))

jest.mock('#/view/com/pager/Pager', () => {
  const {createElement} =
    jest.requireActual<typeof import('react')>('react')
  return {
    Pager: ({children}: {children: React.ReactNode}) => createElement(
      'View',
      null,
      children,
    ),
  }
})

jest.mock('#/view/com/util/MainScrollProvider', () => {
  const {createElement} =
    jest.requireActual<typeof import('react')>('react')
  return {
    HomeHeaderModeProvider: ({children}: {children: React.ReactNode}) =>
      createElement('View', null, children),
    useHomeHeaderMode: () => ({set: jest.fn()}),
  }
})

jest.mock('#/view/com/posts/FollowingEmptyState', () => ({
  FollowingEmptyState: () => null,
}))
jest.mock('#/view/com/posts/CustomFeedEmptyState', () => ({
  CustomFeedEmptyState: () => null,
}))
jest.mock('#/view/com/posts/FollowingEndOfFeed', () => ({
  FollowingEndOfFeed: () => null,
}))
jest.mock('#/screens/Home/NoFeedsPinned', () => ({
  NoFeedsPinned: () => null,
}))

jest.mock('#/components/Layout', () => {
  const {createElement} =
    jest.requireActual<typeof import('react')>('react')
  const Screen = ({children}: {children: React.ReactNode}) =>
    createElement('View', null, children)
  const Center = ({children}: {children: React.ReactNode}) =>
    createElement('View', null, children)
  return {Screen, Center}
})

const mockFeedPageProps: any[] = []
jest.mock('#/view/com/feeds/FeedPage', () => {
  const {createElement} =
    jest.requireActual<typeof import('react')>('react')
  return {
    FeedPage: (props: any) => {
      mockFeedPageProps.push(props)
      // Mirrors the real component: an undefined info throws here.
      const uri = props.feedInfo.uri
      const contentMode = props.feedInfo.contentMode
      return createElement('View', {
        testID: `feedPage:${props.testID}:${uri}:${contentMode}`,
      })
    },
  }
})

const props = {
  route: {name: 'Home', params: {}},
  navigation: {navigate: jest.fn()},
} as unknown as React.ComponentProps<typeof HomeScreen>

function pinnedFollowingInfo(uri: string): SavedFeedSourceInfo {
  return {
    type: 'feed',
    displayName: 'Following',
    uri,
    feedDescriptor: 'following',
    route: {href: '/', name: 'Home', params: {}},
    cid: '',
    avatar: '',
    description: {text: ''} as any,
    creatorDid: '',
    creatorHandle: '',
    likeCount: 0,
    likeUri: '',
    savedFeed: {
      id: 'pinned',
      type: 'timeline',
      value: 'following',
      pinned: true,
    } as any,
  } as SavedFeedSourceInfo
}

describe('HomeScreen, signed out', () => {
  beforeEach(() => {
    mockFeedPageProps.length = 0
    mockPinnedFeedInfos = []
  })

  it('gives the Following page a complete feed info instead of crashing', () => {
    const {getByTestId} = render(<HomeScreen {...props} />)

    expect(mockFeedPageProps).toHaveLength(1)

    const {feedInfo} = mockFeedPageProps[0]
    expect(feedInfo).toBeDefined()
    expect(typeof feedInfo.uri).toBe('string')
    expect(feedInfo.feedDescriptor).toBe('following')

    expect(
      getByTestId(`feedPage:followingFeedPage:${feedInfo.uri}:undefined`),
    ).toBeTruthy()
  })

  it('still uses the pinned Following info when preferences provide one', () => {
    const uri = 'at://did:plc:someone/app.bsky.feed.generator/following'
    mockPinnedFeedInfos = [pinnedFollowingInfo(uri)]

    const {getByTestId} = render(<HomeScreen {...props} />)

    expect(getByTestId(`feedPage:followingFeedPage:${uri}:undefined`)).toBeTruthy()
  })
})
