import {setupI18n} from '@lingui/core'
import {I18nProvider} from '@lingui/react'
import {render, screen} from '@testing-library/react-native'
import {type TextProps} from 'react-native'

import {CommunityGuidelinesScreen} from './CommunityGuidelines'
import {PrivacyPolicyScreen} from './PrivacyPolicy'
import {TermsOfServiceScreen} from './TermsOfService'

const i18n = setupI18n({locale: 'en', messages: {en: {}}})

jest.mock('#/env/common', () => ({
  CONTACT_EMAIL: 'CONTACT_EMAIL_NOT_CONFIGURED',
  CONTACT_EMAIL_IS_PLACEHOLDER: true,
}))
jest.mock('#/alf', () => ({
  atoms: new Proxy({}, {get: () => ({})}),
}))
jest.mock('#/lib/hooks/usePalette', () => ({
  usePalette: () => ({view: {}, text: {}, link: {}}),
}))
jest.mock('#/lib/styles', () => ({
  s: {hContentRegion: {}, p20: {}, footerSpacer: {}},
}))
jest.mock('#/components/Layout', () => ({
  Screen: ({children}: {children?: React.ReactNode}) =>
    jest
      .requireActual('react')
      .createElement(jest.requireActual('react-native').View, null, children),
}))
jest.mock('#/view/com/util/text/Text', () => ({
  Text: ({children, ...props}: TextProps & {type?: string}) =>
    jest
      .requireActual('react')
      .createElement(jest.requireActual('react-native').Text, props, children),
}))
jest.mock('#/view/com/util/Views', () => ({
  ScrollView: ({children}: {children?: React.ReactNode}) =>
    jest
      .requireActual('react')
      .createElement(jest.requireActual('react-native').View, null, children),
}))
jest.mock('#/view/com/util/ViewHeader', () => ({
  ViewHeader: ({title}: {title: string}) =>
    jest
      .requireActual('react')
      .createElement(jest.requireActual('react-native').Text, null, title),
}))

function renderScreen(screenComponent: React.ComponentType<any>) {
  const Screen = screenComponent
  return render(
    <I18nProvider i18n={i18n}>
      <Screen />
    </I18nProvider>,
  )
}

describe('in-app draft legal pages', () => {
  it.each([
    [
      PrivacyPolicyScreen,
      'Privacy Policy',
      'email address and school information',
    ],
    [TermsOfServiceScreen, 'Terms of Service', 'keep your sign-in details'],
    [
      CommunityGuidelinesScreen,
      'Community Guidelines',
      'Treat pupils and staff',
    ],
  ])('renders the draft notice and content for %s', (Page, title, body) => {
    renderScreen(Page)

    expect(screen.getByText(title)).toBeTruthy()
    expect(
      screen.getByText(
        'DRAFT - to be reviewed by the school and a lawyer before launch',
      ),
    ).toBeTruthy()
    expect(screen.getByText(new RegExp(body, 'i'))).toBeTruthy()
    expect(
      screen.getByText('Contact email: CONTACT_EMAIL_NOT_CONFIGURED'),
    ).toBeTruthy()
    expect(
      screen.getByText(/PLACEHOLDER ONLY: Set EXPO_PUBLIC_CONTACT_EMAIL/i),
    ).toBeTruthy()
  })
})
