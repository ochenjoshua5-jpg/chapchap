import {render, screen} from '@testing-library/react-native'
import {ProfileHeaderModeration} from './ProfileHeaderModeration'

jest.mock('#/components/moderation/ProfileHeaderAlerts', () => {
  const {Text} = require('react-native')
  return {
    ProfileHeaderAlerts: () => <Text>other profile moderation alert</Text>,
  }
})

it('renders no account label pill for an own profile with labels', () => {
  const {toJSON} = render(
    <ProfileHeaderModeration
      profile={{did: 'did:plc:test', labels: [{val: 'school'}]} as never}
      moderation={{} as never}
      isMe
      style={{}}
    />,
  )
  expect(toJSON()).toBeNull()
  expect(screen.queryByText(/account labels?/i)).toBeNull()
})

it('retains moderation alerts on other profiles', () => {
  render(
    <ProfileHeaderModeration
      profile={{} as never}
      moderation={{} as never}
      isMe={false}
      style={{}}
    />,
  )
  expect(screen.getByText('other profile moderation alert')).toBeTruthy()
})
