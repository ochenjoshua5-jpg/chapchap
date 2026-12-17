import {Linking, Platform, Pressable, View} from 'react-native'
import {setStringAsync} from 'expo-clipboard'
import {Paths} from 'expo-file-system'
import {Image} from 'expo-image'
import {msg} from '@lingui/core/macro'
import {useLingui} from '@lingui/react'
import {Trans} from '@lingui/react/macro'
import {type NativeStackScreenProps} from '@react-navigation/native-stack'
import {useMutation} from '@tanstack/react-query'

import {
  BUILD_CHANNEL,
  BUILD_COMMIT_SHORT,
  BUILD_DATE_LABEL,
} from '#/lib/buildInfo'
import {STATUS_PAGE_URL} from '#/lib/constants'
import {purgeCompressedVideos} from '#/lib/media/video/cleanup'
import {type CommonNavigatorParams} from '#/lib/routes/types'
import {purgeTemporaryImageFiles} from '#/state/gallery'
import * as SettingsList from '#/screens/Settings/components/SettingsList'
import {atoms as a, useTheme} from '#/alf'
import {Atom_Stroke2_Corner0_Rounded as AtomIcon} from '#/components/icons/Atom'
import {BroomSparkle_Stroke2_Corner2_Rounded as BroomSparkleIcon} from '#/components/icons/BroomSparkle'
import {Bubbles_Stroke2_Corner2_Rounded as BubblesIcon} from '#/components/icons/Bubble'
import {CodeLines_Stroke2_Corner2_Rounded as CodeLinesIcon} from '#/components/icons/CodeLines'
import {Globe_Stroke2_Corner0_Rounded as GlobeIcon} from '#/components/icons/Globe'
import {Newspaper_Stroke2_Corner2_Rounded as NewspaperIcon} from '#/components/icons/Newspaper'
import {Wrench_Stroke2_Corner2_Rounded as WrenchIcon} from '#/components/icons/Wrench'
import * as Layout from '#/components/Layout'
import {Loader} from '#/components/Loader'
import * as Prompt from '#/components/Prompt'
import {SendErrorReportDialog} from '#/components/SendErrorReportDialog'
import * as Toast from '#/components/Toast'
import {Text} from '#/components/Typography'
import {getDeviceId} from '#/analytics/identifiers'
import * as env from '#/env'
import {IS_ANDROID, IS_IOS, IS_NATIVE} from '#/env'
import {useDemoMode} from '#/storage/hooks/demo-mode'
import {useDevMode} from '#/storage/hooks/dev-mode'
import {OTAInfo} from './components/OTAInfo'

const OCHEN_GROUP_WEBSITE_URL = 'https://ochengroupofcompanies.com'

type Props = NativeStackScreenProps<CommonNavigatorParams, 'AboutSettings'>
export function AboutSettingsScreen({}: Props) {
  const t = useTheme()
  const {_, i18n} = useLingui()
  const [devModeEnabled, setDevModeEnabled] = useDevMode()
  const [demoModeEnabled, setDemoModeEnabled] = useDemoMode()
  const sendErrorReportControl = Prompt.usePromptControl()

  const {mutate: onClearImageCache, isPending: isClearingImageCache} =
    useMutation({
      mutationFn: async () => {
        const freeSpaceBefore = Paths.availableDiskSpace
        // full-resolution media-upload leftovers (picker/manipulator copies);
        // the only in-app way for iOS users to reclaim this space
        purgeTemporaryImageFiles()
        // compressed videos from earlier uploads, same reason
        purgeCompressedVideos()
        // expo-image's disk cache
        await Image.clearDiskCache()
        const freeSpaceAfter = Paths.availableDiskSpace
        const spaceDiff = freeSpaceBefore - freeSpaceAfter
        return spaceDiff * -1
      },
      onSuccess: sizeDiffBytes => {
        if (IS_ANDROID) {
          Toast.show(
            _(
              msg({
                message: `Image cache cleared, freed ${i18n.number(
                  Math.abs(sizeDiffBytes / 1024 / 1024),
                  {
                    notation: 'compact',
                    style: 'unit',
                    unit: 'megabyte',
                  },
                )}`,
                comment: `Android-only toast message which includes amount of space freed using localized number formatting`,
              }),
            ),
          )
        } else {
          Toast.show(_(msg`Image cache cleared`))
        }
      },
    })

  const onPressCompanyWebsite = () => {
    void Linking.openURL(OCHEN_GROUP_WEBSITE_URL).catch(() => {
      Toast.show(_(msg`Could not open the Ochen Group of Companies website.`), {
        type: 'error',
      })
    })
  }

  return (
    <Layout.Screen>
      <Layout.Header.Outer>
        <Layout.Header.BackButton />
        <Layout.Header.Content>
          <Layout.Header.TitleText>
            <Trans>About</Trans>
          </Layout.Header.TitleText>
        </Layout.Header.Content>
        <Layout.Header.Slot />
      </Layout.Header.Outer>
      <Layout.Content>
        <SettingsList.Container>
          <SettingsList.LinkItem
            to="/support/tos"
            label={_(msg`Terms of Service`)}>
            <SettingsList.ItemIcon icon={NewspaperIcon} />
            <SettingsList.ItemText>
              <Trans>Terms of Service</Trans>
            </SettingsList.ItemText>
          </SettingsList.LinkItem>
          <SettingsList.LinkItem
            to="/support/privacy"
            label={_(msg`Privacy Policy`)}>
            <SettingsList.ItemIcon icon={NewspaperIcon} />
            <SettingsList.ItemText>
              <Trans>Privacy Policy</Trans>
            </SettingsList.ItemText>
          </SettingsList.LinkItem>
          <SettingsList.LinkItem
            to="/support/community-guidelines"
            label={_(msg`Community Guidelines`)}>
            <SettingsList.ItemIcon icon={NewspaperIcon} />
            <SettingsList.ItemText>
              <Trans>Community Guidelines</Trans>
            </SettingsList.ItemText>
          </SettingsList.LinkItem>
          <SettingsList.LinkItem
            to={STATUS_PAGE_URL}
            label={_(msg`Status Page`)}>
            <SettingsList.ItemIcon icon={GlobeIcon} />
            <SettingsList.ItemText>
              <Trans>Status Page</Trans>
            </SettingsList.ItemText>
          </SettingsList.LinkItem>
          <SettingsList.Divider />
          <SettingsList.LinkItem to="/sys/log" label={_(msg`System log`)}>
            <SettingsList.ItemIcon icon={CodeLinesIcon} />
            <SettingsList.ItemText>
              <Trans>System log</Trans>
            </SettingsList.ItemText>
          </SettingsList.LinkItem>
          <SettingsList.PressableItem
            onPress={() => sendErrorReportControl.open()}
            label={_(msg`Send error report`)}>
            <SettingsList.ItemIcon icon={BubblesIcon} />
            <SettingsList.ItemText>
              <Trans>Send error report</Trans>
            </SettingsList.ItemText>
          </SettingsList.PressableItem>
          {IS_NATIVE && (
            <SettingsList.PressableItem
              onPress={() => onClearImageCache()}
              label={_(msg`Clear image cache`)}
              disabled={isClearingImageCache}>
              <SettingsList.ItemIcon icon={BroomSparkleIcon} />
              <SettingsList.ItemText>
                <Trans>Clear image cache</Trans>
              </SettingsList.ItemText>
              {isClearingImageCache && <SettingsList.ItemIcon icon={Loader} />}
            </SettingsList.PressableItem>
          )}
          <SettingsList.PressableItem
            label={_(msg`Version ${env.APP_VERSION}`)}
            accessibilityHint={_(msg`Copies build version to clipboard`)}
            onLongPress={() => {
              const newDevModeEnabled = !devModeEnabled
              setDevModeEnabled(newDevModeEnabled)
              Toast.show(
                newDevModeEnabled
                  ? _(
                      msg({
                        message: 'Developer mode enabled',
                        context: 'toast',
                      }),
                    )
                  : _(
                      msg({
                        message: 'Developer mode disabled',
                        context: 'toast',
                      }),
                    ),
              )
            }}
            onPress={() => {
              setStringAsync(
                `Build version: ${env.APP_VERSION}; Commit: ${BUILD_COMMIT_SHORT}; Channel: ${BUILD_CHANNEL}; Built: ${BUILD_DATE_LABEL ?? 'unknown'}; Bundle info: ${env.APP_METADATA}; Bundle date: ${env.BUNDLE_DATE}; Platform: ${Platform.OS}; Platform version: ${Platform.Version}; Device ID: ${getDeviceId() ?? 'N/A'}`,
              )
              Toast.show(_(msg`Copied build version to clipboard`))
            }}>
            <SettingsList.ItemIcon icon={WrenchIcon} />
            <SettingsList.ItemText>
              <Trans>Version {env.APP_VERSION}</Trans>
            </SettingsList.ItemText>
            <SettingsList.BadgeText>
              {BUILD_COMMIT_SHORT}
            </SettingsList.BadgeText>
          </SettingsList.PressableItem>
          {/*
            The build stamp: which commit and which hour this bundle was built
            from. It is the fastest way to tell a stale install from a fresh
            one, and it needs no network to answer.
          */}
          <View style={[a.px_lg, a.pb_md, a.gap_xs]}>
            <Text
              testID="buildStampCommit"
              style={[a.text_xs, t.atoms.text_contrast_low]}>
              {`Build ${BUILD_COMMIT_SHORT} · ${BUILD_CHANNEL}`}
            </Text>
            <Text
              testID="buildStampDate"
              style={[a.text_xs, t.atoms.text_contrast_low]}>
              {BUILD_DATE_LABEL
                ? `Built ${BUILD_DATE_LABEL}`
                : 'Built: date not stamped'}
            </Text>
          </View>
          {devModeEnabled && (
            <>
              <OTAInfo />
              {IS_IOS && (
                <SettingsList.PressableItem
                  onPress={() => {
                    const newDemoModeEnabled = !demoModeEnabled
                    setDemoModeEnabled(newDemoModeEnabled)
                    Toast.show(
                      'Demo mode ' +
                        (newDemoModeEnabled ? 'enabled' : 'disabled'),
                    )
                  }}
                  label={
                    demoModeEnabled ? 'Disable demo mode' : 'Enable demo mode'
                  }
                  disabled={isClearingImageCache}>
                  <SettingsList.ItemIcon icon={AtomIcon} />
                  <SettingsList.ItemText>
                    {demoModeEnabled ? 'Disable demo mode' : 'Enable demo mode'}
                  </SettingsList.ItemText>
                </SettingsList.PressableItem>
              )}
            </>
          )}
          <View style={[a.px_lg, a.py_md, a.gap_xs]}>
            <Text style={[a.text_sm, t.atoms.text_contrast_medium]}>
              Made by Ochen Joshua
            </Text>
            <Text style={[a.text_xs, t.atoms.text_contrast_low]}>
              Crafted with care and vision.
            </Text>
          </View>
          <SettingsList.Divider style={[a.mt_lg, a.mb_sm]} />
          <View
            testID="aboutCompanyAttribution"
            style={[a.w_full, a.px_lg, a.py_sm, a.gap_xs, a.align_center]}>
            <Text
              style={[
                a.w_full,
                a.text_xs,
                a.text_center,
                t.atoms.text_contrast_medium,
              ]}>
              <Trans>A product of</Trans>
            </Text>
            <Text
              style={[
                a.w_full,
                a.text_md,
                a.font_bold,
                a.text_center,
                t.atoms.text,
                {letterSpacing: 0.3},
              ]}>
              <Trans>OCHEN GROUP OF COMPANIES</Trans>
            </Text>
            <Text
              style={[
                a.w_full,
                a.text_sm,
                a.text_center,
                t.atoms.text_contrast_medium,
              ]}>
              <Trans>Beyond technology. Into possibility.</Trans>
            </Text>
            <Pressable
              testID="aboutCompanyWebsite"
              accessibilityRole="link"
              accessibilityLabel={_(
                msg`Visit the Ochen Group of Companies website`,
              )}
              accessibilityHint={_(
                msg`Opens the company website in your browser`,
              )}
              onPress={onPressCompanyWebsite}
              style={({pressed}) => [
                a.self_center,
                a.px_sm,
                a.py_2xs,
                {minHeight: 44, justifyContent: 'center'},
                pressed && {opacity: 0.65},
              ]}>
              <Text
                style={[
                  a.text_sm,
                  a.font_medium,
                  a.underline,
                  t.atoms.text_link,
                ]}>
                <Trans>ochengroupofcompanies.com</Trans>
              </Text>
            </Pressable>
          </View>
        </SettingsList.Container>
      </Layout.Content>
      <SendErrorReportDialog control={sendErrorReportControl} />
    </Layout.Screen>
  )
}
