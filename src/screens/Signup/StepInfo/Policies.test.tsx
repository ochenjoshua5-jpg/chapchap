import {setupI18n} from '@lingui/core'
import {I18nProvider} from '@lingui/react'
import {render, screen} from '@testing-library/react-native'

import {Policies} from './Policies'

const i18n = setupI18n({locale: 'en', messages: {en: {}}})

jest.mock('#/alf', () => ({
  atoms: new Proxy({}, {get: () => ({})}),
  useTheme: () => ({atoms: {text_contrast_medium: {}}}),
}))
jest.mock('#/components/Link', () => ({
  InlineLinkText: ({to, children}: {to: string; children: React.ReactNode}) =>
    jest
      .requireActual('react')
      .createElement(
        jest.requireActual('react-native').View,
        {testID: `legal-link-${to}`},
        children,
      ),
}))
jest.mock('#/components/Typography', () => ({
  Text: ({children}: {children?: React.ReactNode}) =>
    jest
      .requireActual('react')
      .createElement(jest.requireActual('react-native').Text, null, children),
}))

it('links all draft legal pages from sign-up without external policy metadata', () => {
  render(
    <I18nProvider i18n={i18n}>
      <Policies />
    </I18nProvider>,
  )

  expect(screen.getByTestId('legal-link-/support/tos')).toBeTruthy()
  expect(screen.getByTestId('legal-link-/support/privacy')).toBeTruthy()
  expect(
    screen.getByTestId('legal-link-/support/community-guidelines'),
  ).toBeTruthy()
  expect(screen.getByText(/Read the draft/)).toBeTruthy()
})
