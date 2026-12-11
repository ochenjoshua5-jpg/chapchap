import {useCallback} from 'react'
import {View} from 'react-native'
import {Trans, useLingui} from '@lingui/react/macro'
import {useNavigation} from '@react-navigation/native'
import {
  type CommonNavigatorParams,
  type NavigationProp,
} from '#/lib/routes/types'

import {
  SectionHeading,
  usePeopleEmptyCopy,
  useSchoolPeopleQuery,
  useSuggestedFollowsQuery,
} from '#/state/queries/chapchap-people'
import {createFollowingFeedSourceInfo} from '#/state/queries/feed'
import {useSession} from '#/state/session'
import {atoms as a, useTheme} from '#/alf'
import {ErrorBoundary} from '#/view/com/util/ErrorBoundary'
import * as Layout from '#/components/Layout'
import {Text} from '#/components/Typography'
import {FeedFeedbackProvider, useFeedFeedback} from '#/features/feedFeedback'
import {PostFeed} from '#/view/com/posts/PostFeed'
import {ProfileCardWithFollowBtn} from '#/view/com/profile/ProfileCard'
import {
  HomeHeaderModeProvider,
  MainScrollProvider,
} from '#/view/com/util/MainScrollProvider'

/**
 * Explore, on this backend.
 *
 * Upstream Explore is a Discover search surface: topic chips, "Your interests",
 * trending posts, suggested feeds and starter packs. None of that has data here
 * (`app.bsky.unspecced.getTrendingTopics` and friends return 501), so this
 * screen is built only from what the ChapChap engine serves:
 *
 *  1. people at my school I do not follow yet, with a follow button,
 *  2. the school feed (the same timeline Home shows, scrolled from the top),
 *  3. the search box at the top of the tab, which searches people in my school.
 *
 * Nothing here renders a placeholder for a feature that is not built.
 */
export function ChapChapExplore({headerHeight}: {headerHeight: number}) {
  return (
    <ErrorBoundary>
      <ChapChapExploreFeed headerHeight={headerHeight} />
    </ErrorBoundary>
  )
}

function ChapChapExploreFeed({headerHeight}: {headerHeight: number}) {
  const {hasSession} = useSession()
  const feedInfo = createFollowingFeedSourceInfo()
  const feedFeedback = useFeedFeedback(feedInfo, hasSession, 'feed')

  return (
    <HomeHeaderModeProvider>
      <MainScrollProvider>
        <FeedFeedbackProvider value={feedFeedback}>
          <PostFeed
            testID="chapchapExploreFeed"
            feed="following"
            enabled={hasSession}
            renderEmptyState={EmptySchoolFeed}
            headerOffset={headerHeight}
            ListHeaderComponent={() => <ExploreHeader />}
          />
        </FeedFeedbackProvider>
      </MainScrollProvider>
    </HomeHeaderModeProvider>
  )
}

function ExploreHeader() {
  const t = useTheme()
  const {suggestions, isLoading, isError} = useSuggestedFollowsQuery()
  const muted = [a.text_md, t.atoms.text_contrast_medium]

  return (
    <View>
      <SectionHeading>
        <Trans>People to follow</Trans>
      </SectionHeading>
      {isLoading ? (
        <View style={[a.px_xl, a.py_lg]}>
          <Text style={muted}>
            <Trans>Looking for people at your school…</Trans>
          </Text>
        </View>
      ) : isError ? (
        <View style={[a.px_xl, a.py_lg]}>
          <Text style={muted}>
            <Trans>Could not load people right now. Pull to refresh.</Trans>
          </Text>
        </View>
      ) : suggestions.length === 0 ? (
        <View style={[a.px_xl, a.py_lg]}>
          <Text style={muted}>
            <Trans>You already follow everyone at your school.</Trans>
          </Text>
        </View>
      ) : (
        suggestions
          .slice(0, 5)
          .map((profile, i) => (
            <ProfileCardWithFollowBtn
              key={profile.did}
              profile={profile}
              logContext="ProfileCard"
              position={i}
            />
          ))
      )}
      <View style={[a.px_xl, a.pt_2xl]}>
        <Text style={[a.text_xl, a.font_bold, a.pb_sm, t.atoms.text]}>
          <Trans>Latest at your school</Trans>
        </Text>
      </View>
    </View>
  )
}

function EmptySchoolFeed() {
  const t = useTheme()
  return (
    <View style={[a.px_xl, a.py_4xl, a.align_center, a.gap_md]}>
      <Text style={[a.text_lg, a.font_bold, a.text_center, t.atoms.text]}>
        <Trans>No posts yet</Trans>
      </Text>
      <Text style={[a.text_md, a.text_center, t.atoms.text_contrast_medium]}>
        <Trans>
          Nobody at your school has posted yet. Be the first — tap the compose
          button.
        </Trans>
      </Text>
    </View>
  )
}

/**
 * What the Search tab shows once there is a query.
 *
 * Searching posts is not part of the core loop and the engine does not serve
 * `app.bsky.feed.searchPosts`, so the tab searches people in my school instead
 * of falling through to an error screen.
 */
export function ChapChapPeopleSearch({
  query,
  headerHeight,
}: {
  query: string
  headerHeight: number
}) {
  const t = useTheme()
  const navigation = useNavigation<NavigationProp<CommonNavigatorParams>>()
  const {noResults} = usePeopleEmptyCopy()
  const {data, isLoading, isError} = useSchoolPeopleQuery(query)
  const actors = data?.actors ?? []
  const muted = [a.text_md, t.atoms.text_contrast_medium]

  const onPressProfile = useCallback(
    (did: string) => {
      navigation.navigate('Profile', {name: did})
    },
    [navigation],
  )

  return (
    <Layout.Content>
      {isLoading ? (
        <View style={[a.px_xl, a.py_2xl]}>
          <Text style={muted}>
            <Trans>Searching your school…</Trans>
          </Text>
        </View>
      ) : isError ? (
        <View style={[a.px_xl, a.py_2xl]}>
          <Text style={muted}>
            <Trans>
              Search is not reachable right now. Try again in a moment.
            </Trans>
          </Text>
        </View>
      ) : actors.length === 0 ? (
        <View style={[a.px_xl, a.py_4xl, a.align_center]}>
          <Text
            style={[a.text_md, a.text_center, t.atoms.text_contrast_medium]}>
            {noResults()}
          </Text>
        </View>
      ) : (
        <View style={{paddingTop: headerHeight}}>
          {actors.map((profile, i) => (
            <ProfileCardWithFollowBtn
              key={profile.did}
              profile={profile}
              logContext="ProfileCard"
              position={i}
              onPress={() => onPressProfile(profile.did)}
            />
          ))}
        </View>
      )}
    </Layout.Content>
  )
}

/** Search tab for signed-out visitors: no session means no school to search. */
export function GuestSearchNotice() {
  const t = useTheme()
  return (
    <Layout.Center>
      <View style={[a.px_xl, a.py_4xl, a.align_center, a.gap_md]}>
        <Text style={[a.text_lg, a.font_bold, a.text_center, t.atoms.text]}>
          <Trans>Sign in to find people</Trans>
        </Text>
        <Text style={[a.text_md, a.text_center, t.atoms.text_contrast_medium]}>
          <Trans>
            Search shows people at your school, so it needs an account.
          </Trans>
        </Text>
      </View>
    </Layout.Center>
  )
}
