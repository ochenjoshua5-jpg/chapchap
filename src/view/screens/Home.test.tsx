import {View} from 'react-native'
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
 */

jest.mock('#/env', () => ({
  IS_NATIVE: true,
  IS_WEB: false,
}))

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
jest.mock('@react-navigation/native', () => ({
  useFocusEffect: () => {},
}))

jest.mock('#/view/com/home/HomeHeader', () => ({
  HomeHeader: () => null,
}))

jest.mock('#/view/com/pager/Pager', () => ({
  Pager: ({children}: {children: React.ReactNode}) => <View>{children}</View>,
}))

jest.mock('#/view/com/util/MainScrollProvider', () => ({
  HomeHeaderModeProvider: ({children}: {children: React.ReactNode}) => (
    <View>{children}</View>
  ),
  useHomeHeaderMode: () => ({set: jest.fn()}),
}))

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
  const {View: RNView} =
    jest.requireActual<typeof import('react-native')>('react-native')
  const Screen = ({children}: {children: React.ReactNode}) => (
    <RNView>{children}</RNView>
  )
  const Center = ({children}: {children: React.ReactNode}) => (
    <RNView>{children}</RNView>
  )
  return {Screen, Center}
})

const mockFeedPageProps: any[] = []
jest.mock('#/view/com/feeds/FeedPage', () => ({
  FeedPage: (props: any) => {
    mockFeedPageProps.push(props)
    // Mirrors the real component: an undefined info throws here.
    const uri = props.feedInfo.uri
    const contentMode = props.feedInfo.contentMode
    return <View testID={`feedPage:${props.testID}:${uri ?? 'none'}:${contentMode}`} />
  },
}))

const props = {
  route: {name: 'Home', params: {}},
  navigation: {navigate: jest.fn()},
} as unknown as React.ComponentProps<typeof HomeScreen>

describe('HomeScreen, signed out', () => {
  beforeEach(() => {
    mockFeedPageProps.length = 0
    mockPinnedFeedInfos = []
  })

  it('gives the Following page a complete feed info instead of crashing', () => {
    const {getByTestId} = render(<HomeScreen {...props} />)

    expect(getByTestId('feedPage:followingFeedPage:at://did:plc:invalid/app.bsky.feed.generator/whats-hot:undefined')).toBeTruthy()
    expect(mockFeedPageProps).toHaveLength(1)

    const feedInfo = mockFeedPageProps[0].feedInfo
    expect(feedInfo).toBeDefined()
    expect(typeof feedInfo.uri).toBe('string')
    expect(feedInfo.feedDescriptor).toBe('following')
  })

  it('still prefers the pinned Following info when preferences provide one', () => {
    mockPinnedFeedInfos = [
      {
        ...mockFeedPageProps[0]?.feedInfo,
        type: 'feed',
        displayName: 'Following',
        uri: 'at://did:plc:someone/app.bsky.feed.generator/following',
        feedDescriptor: 'following',
        route: {href: '/', name: 'Home', params: {}},
        cid: '',
        avatar: '',
        description: {text: ''},
        creatorDid: '',
        creatorHandle: '',
        likeCount: 0,
        likeUri: '',
        savedFeed: {id: 'pinned', type: 'timeline', value: 'following', pinned: true},
      } as unknown as SavedFeedSourceInfo,
    ]

    const {getByTestId} = render(<HomeScreen {...props} />)

    expect(
      getByTestId(
        'feedPage:followingFeedPage:at://did:plc:someone/app.bsky.feed.generator/following:undefined',
      ),
    ).toBeTruthy()
  })
})
