import {ChapChapLoginForm} from './ChapChapLoginForm'

type LoginFormProps = {
  error: string
  serviceUrl: string
  serviceDescription: unknown
  initialHandle: string
  setError: (value: string) => void
  setServiceUrl: (value: string) => void
  onPressRetryConnect: () => void
  onPressBack: () => void
  onPressForgotPassword: () => void
  onAttemptSuccess: () => void
  onAttemptFailed: () => void
  onPressCreateAccount: () => void
}

/** Sign-in is Supabase-only; provider/PDS login flows are intentionally gone. */
export function LoginForm({
  onPressBack,
  onAttemptSuccess,
  initialMode,
  mode,
  onAuthModeChange,
}: LoginFormProps & {
  initialMode?: 'signin' | 'signup' | 'guest'
  mode?: 'signin' | 'signup' | 'guest' | 'reset'
  onAuthModeChange?: (mode: 'signin' | 'signup' | 'guest' | 'reset') => void
}) {
  return (
    <ChapChapLoginForm
      onPressBack={onPressBack}
      onAuthSuccess={onAttemptSuccess}
      initialMode={initialMode}
      mode={mode}
      onModeChange={onAuthModeChange}
    />
  )
}
