import {fireEvent, render, screen} from '@testing-library/react-native'

import {type SavedFeedSourceInfo} from '#/state/queries/feed'
import {HomeScreen} from './Home'

type MockLinguiMessage = string | {message?: string}
type MockFeedPageProps = {
  testID?: string
  feedInfo?: {uri: string}
}

/*
 * Signed-out Home.
 *
 * Two behaviours are pinned here:
 *
 * 1. No authenticated feed is mounted. The engine serves feeds from a session,
 *    so a signed-out feed could only render an error - and before this change it
 *    rendered a white screen (`TypeError: Cannot read properties of undefined
 *    (reading 'uri')`) and then a raw 501 ("This operation is not
 *    implemented").
 * 2. The sign-in pane takes its place, and its buttons drive the existing
 *    logged-out auth flow.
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
jest.mock('react-native-worklets', () => ({
  scheduleOnRN: (fn: () => void) => fn(),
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

const mockRequestSwitchToAccount = jest.fn()
jest.mock('#/state/shell/logged-out', () => ({
  useLoggedOutViewControls: () => ({
    setShowLoggedOut: jest.fn(),
    requestSwitchToAccount: mockRequestSwitchToAccount,
    clearRequestedAccount: jest.fn(),
  }),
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
jest.mock('@lingui/react', () => {
  const getMessageText = (message: MockLinguiMessage) =>
    typeof message === 'string' ? message : (message.message ?? '')

  return {
    // The macro turns <Trans> into @lingui/react's Trans - with the source text
    // in `message` and no children - so the stub has to exist and render it.
    Trans: ({
      children,
      message,
      id,
    }: {
      children?: React.ReactNode
      message?: string
      id?: string
    }) => children ?? message ?? id ?? null,
    useLingui: () => ({
      i18n: {
        locale: 'en',
        activate: jest.fn(),
        _: getMessageText,
      },
      _: getMessageText,
    }),
  }
})

jest.mock('#/view/com/home/HomeHeader', () => ({HomeHeader: () => null}))

// ALF typography renders through an ESM-only native component package.
jest.mock('@bsky.app/react-native-uitextview', () => {
  const {createElement} = jest.requireActual<typeof import('react')>('react')
  const {Text} =
    jest.requireActual<typeof import('react-native')>('react-native')
  return {
    UITextView: (props: React.ComponentProps<typeof Text>) =>
      createElement(Text, props, props.children),
    RNUITextViewChildNativeComponent: () => null,
  }
})

// Brand assets pull expo-image, which this jest environment does not provide.
jest.mock('#/view/icons/Logo', () => ({
  Logo: () => null,
}))
jest.mock('#/view/icons/Logotype', () => ({Logotype: () => null}))

jest.mock('#/view/com/pager/Pager', () => {
  const {createElement} = jest.requireActual<typeof import('react')>('react')
  return {
    Pager: ({children}: {children: React.ReactNode}) =>
      createElement('View', null, children),
  }
})

jest.mock('#/view/com/util/MainScrollProvider', () => {
  const {createElement} = jest.requireActual<typeof import('react')>('react')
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
  const {createElement} = jest.requireActual<typeof import('react')>('react')
  const Screen = ({children}: {children: React.ReactNode}) =>
    createElement('View', null, children)
  const Center = ({children}: {children: React.ReactNode}) =>
    createElement('View', null, children)
  return {Screen, Center}
})

const mockFeedPageProps: MockFeedPageProps[] = []
jest.mock('#/view/com/feeds/FeedPage', () => {
  const {createElement} = jest.requireActual<typeof import('react')>('react')
  return {
    FeedPage: (props: MockFeedPageProps) => {
      mockFeedPageProps.push(props)
      // Mirrors the real component: an undefined info throws here.
      // The real FeedPage dereferences feedInfo; reaching it signed out at all
      // is the bug this test is guarding against.
      if (!props.feedInfo) {
        throw new Error('FeedPage rendered without feedInfo')
      }
      return createElement('View', {
        testID: `feedPage:${props.testID}:${props.feedInfo.uri}`,
      })
    },
  }
})

const props = {
  route: {name: 'Home', params: {}},
  navigation: {navigate: jest.fn()},
} as unknown as React.ComponentProps<typeof HomeScreen>

describe('HomeScreen, signed out', () => {
  beforeEach(() => {
    mockFeedPageProps.length = 0
    mockPinnedFeedInfos = []
    mockRequestSwitchToAccount.mockReset()
  })

  it('mounts no feed at all', () => {
    render(<HomeScreen {...props} />)

    expect(mockFeedPageProps).toHaveLength(0)
  })

  it('shows the sign-in pane instead', () => {
    const {getByTestId} = render(<HomeScreen {...props} />)

    expect(getByTestId('signedOutFeedPane')).toBeTruthy()
    expect(screen.getByText(/Sign in to see your feed/)).toBeTruthy()
  })

  it('routes Sign in and Create account through the logged-out auth flow', () => {
    const {getByTestId} = render(<HomeScreen {...props} />)

    fireEvent.press(getByTestId('signedOutFeedPaneSignIn'))
    expect(mockRequestSwitchToAccount).toHaveBeenCalledWith({
      requestedAccount: 'existing',
    })

    fireEvent.press(getByTestId('signedOutFeedPaneCreateAccount'))
    expect(mockRequestSwitchToAccount).toHaveBeenCalledWith({
      requestedAccount: 'new',
    })
  })
})
