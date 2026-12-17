const {IOSConfig} = require('expo/config-plugins')

const createAppConfig = require('../../app.config')

const originalBuildEnvironment = process.env.EXPO_PUBLIC_ENV
const originalAppBaseUrl = process.env.EXPO_PUBLIC_APP_BASE_URL

afterEach(() => {
  if (originalBuildEnvironment === undefined) {
    delete process.env.EXPO_PUBLIC_ENV
  } else {
    process.env.EXPO_PUBLIC_ENV = originalBuildEnvironment
  }
  if (originalAppBaseUrl === undefined) {
    delete process.env.EXPO_PUBLIC_APP_BASE_URL
  } else {
    process.env.EXPO_PUBLIC_APP_BASE_URL = originalAppBaseUrl
  }
})

it('normalizes the configured app origin for the native app and App Clip', () => {
  process.env.EXPO_PUBLIC_APP_BASE_URL = 'https://school.example/app/path'

  const config = createAppConfig({name: 'ChapChap', slug: 'chapchap'}).expo

  expect(config.ios.infoPlist.ChapChapAppBaseURL).toBe('https://school.example')
})

it.each([
  ['local development', undefined],
  ['development', 'development'],
  ['end-to-end testing', 'e2e'],
  ['TestFlight', 'testflight'],
  ['production', 'production'],
])(
  'supports tablets and sets parent device families for %s',
  (_name, environment) => {
    if (environment === undefined) {
      delete process.env.EXPO_PUBLIC_ENV
    } else {
      process.env.EXPO_PUBLIC_ENV = environment
    }

    const config = createAppConfig({name: 'Bluesky', slug: 'bluesky'}).expo

    expect(config.ios.supportsTablet).toBe(true)
    expect(
      IOSConfig.DeviceFamily.formatDeviceFamilies(
        IOSConfig.DeviceFamily.getDeviceFamilies(config),
      ),
    ).toBe('"1,2"')
    expect(config.ios.infoPlist.UISupportedInterfaceOrientations).toEqual([
      'UIInterfaceOrientationPortrait',
    ])
    expect(
      config.ios.infoPlist['UISupportedInterfaceOrientations~ipad'],
    ).toEqual([
      'UIInterfaceOrientationPortrait',
      'UIInterfaceOrientationPortraitUpsideDown',
      'UIInterfaceOrientationLandscapeLeft',
      'UIInterfaceOrientationLandscapeRight',
    ])
  },
)
