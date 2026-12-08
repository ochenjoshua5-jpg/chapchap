import {Component, type ErrorInfo, type ReactNode} from 'react'
import {Platform, ScrollView, StyleSheet, Text, View} from 'react-native'
import * as SplashScreen from 'expo-splash-screen'

import {MissingConfigError} from '#/lib/supabaseConfig'

type Props = {
  children?: ReactNode
}

type State = {
  error: Error | null
}

/**
 * Last-resort boundary around the whole app tree.
 *
 * Without it, a synchronous error during the first render (for example a build
 * that shipped without the Supabase configuration) unmounts the tree while the
 * native splash screen is still up, because `expo-splash-screen`'s
 * `preventAutoHideAsync()` is only undone by the `<Splash>` component further
 * down. The result is an app that appears to hang on the splash screen forever
 * with no way to tell what went wrong.
 *
 * This boundary hides the native splash and renders the error instead, so a
 * broken build is diagnosable on device.
 */
export class StartupErrorBoundary extends Component<Props, State> {
  public state: State = {error: null}

  public static getDerivedStateFromError(error: Error): State {
    return {error}
  }

  public componentDidCatch(error: Error, errorInfo: ErrorInfo) {
    // Hide the native splash so the fallback below is actually visible.
    void SplashScreen.hideAsync().catch(() => {})
    // On web the splash is a static element in index.html that the app removes
    // once it mounts; if the tree never mounts it has to be removed here.
    const doc = (
      globalThis as {
        document?: {
          getElementById(id: string): {remove(): void} | null
        }
      }
    ).document
    doc?.getElementById('splash')?.remove()

    // `console.error` reaches logcat / Xcode logs, and Sentry when configured,
    // which matters most precisely when the app cannot start.
    console.error('ChapChap failed to start', error, errorInfo.componentStack)
  }

  public render() {
    const {error} = this.state
    if (!error) {
      return this.props.children
    }
    return <StartupErrorScreen error={error} />
  }
}

/**
 * Provider-free error screen: it renders above every context (theme, i18n,
 * query client), so it only uses plain React Native primitives.
 */
export function StartupErrorScreen({error}: {error: Error}) {
  const isMissingConfig = error instanceof MissingConfigError
  return (
    <View style={styles.root}>
      <ScrollView
        contentContainerStyle={styles.content}
        showsVerticalScrollIndicator>
        <View style={styles.badge}>
          <Text style={styles.badgeText}>!</Text>
        </View>
        <Text style={styles.title}>
          {isMissingConfig
            ? 'This build is missing its backend configuration'
            : 'ChapChap could not start'}
        </Text>
        <Text style={styles.message}>
          {isMissingConfig
            ? 'The app was compiled without the Supabase project values it needs to reach the ChapChap backend. No account can sign in until the build includes them, so the app stopped here instead of hanging on the splash screen.'
            : 'An unexpected error stopped the app while it was starting. The details below are also written to the device logs.'}
        </Text>

        {isMissingConfig && (
          <View style={styles.card}>
            <Text style={styles.cardLabel}>How to fix it</Text>
            <Text style={styles.cardText}>
              1. Copy .env.example to .env.local and set the two values below
              (see docs/supabase-setup.md).{'\n'}
              2. For GitHub Actions builds, add both names as repository
              secrets, then re-run “Build Android APK”.
            </Text>
          </View>
        )}

        <View style={styles.card}>
          <Text style={styles.cardLabel}>Details</Text>
          <Text selectable style={styles.cardText}>
            {error.message || String(error)}
          </Text>
        </View>

        {isMissingConfig && (
          <View style={styles.card}>
            <Text style={styles.cardLabel}>Required variables</Text>
            <Text selectable style={styles.cardCode}>
              EXPO_PUBLIC_SUPABASE_URL{'\n'}EXPO_PUBLIC_SUPABASE_ANON_KEY
            </Text>
          </View>
        )}
      </ScrollView>
    </View>
  )
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: '#0B1220',
  },
  content: {
    flexGrow: 1,
    justifyContent: 'center',
    paddingHorizontal: 24,
    paddingVertical: 48,
  },
  badge: {
    alignSelf: 'center',
    width: 48,
    height: 48,
    borderRadius: 24,
    backgroundColor: '#F04438',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 20,
  },
  badgeText: {
    color: '#FFFFFF',
    fontSize: 26,
    fontWeight: '700',
  },
  title: {
    color: '#FFFFFF',
    fontSize: 22,
    fontWeight: '700',
    textAlign: 'center',
    marginBottom: 12,
  },
  message: {
    color: '#C7D0DD',
    fontSize: 15,
    lineHeight: 22,
    textAlign: 'center',
    marginBottom: 24,
  },
  card: {
    backgroundColor: '#131C2E',
    borderRadius: 12,
    paddingHorizontal: 16,
    paddingVertical: 14,
    marginBottom: 12,
  },
  cardLabel: {
    color: '#8FA3BF',
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 1,
    textTransform: 'uppercase',
    marginBottom: 8,
  },
  cardText: {
    color: '#E4E9F2',
    fontSize: 14,
    lineHeight: 21,
  },
  cardCode: {
    color: '#E4E9F2',
    fontSize: 14,
    lineHeight: 22,
    fontFamily: Platform.select({ios: 'Menlo', default: 'monospace'}),
  },
})
