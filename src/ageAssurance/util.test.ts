import {
  AGE_ASSURANCE_ENABLED,
  FALLBACK_REGION_CONFIG,
  NO_RESTRICTIONS_AGE_ASSURANCE_CONFIG,
} from '#/ageAssurance/const'
import {
  computeAgeAssuranceFlags,
  getAgeAssuranceRegionConfigForGeolocation,
} from '#/ageAssurance/util'
import {AgeAssuranceAccess, AgeAssuranceStatus} from '#/ageAssurance/types'
import {app} from '#/lexicons'

jest.mock('#/ageAssurance/data')

/*
 * Platform scoping is applied locally in `util.ts` (the SDK region matcher
 * takes no platform filter). The jest preset is `jest-expo/ios`, so
 * `AGE_ASSURANCE_PLATFORM` resolves to `ios` in these tests.
 */
describe('disabled age assurance', () => {
  it('provides a schema-valid empty configuration', () => {
    expect(
      app.bsky.ageassurance.defs.config.$validate(
        NO_RESTRICTIONS_AGE_ASSURANCE_CONFIG,
      ),
    ).toEqual(NO_RESTRICTIONS_AGE_ASSURANCE_CONFIG)
  })

  if (!AGE_ASSURANCE_ENABLED) {
    it('does not age-restrict content while keeping ChapChap chat disabled', () => {
      const flags = computeAgeAssuranceFlags({
        state: {
          status: AgeAssuranceStatus.Blocked,
          access: AgeAssuranceAccess.None,
        },
        regionConfig: FALLBACK_REGION_CONFIG,
        metadata: {declaredAge: 12, birthdate: undefined},
      })

      expect(flags).toMatchObject({
        isAgeRestricted: false,
        adultContentDisabled: false,
        chatDisabled: true,
        groupChatDisabled: true,
        hasDeclaredAge: true,
        isDeclaredUnderAdultAge: false,
        isOverRegionMinAccessAge: true,
        isOverAppMinAccessAge: true,
      })
    })
  }
})

describe('getAgeAssuranceRegionConfigForGeolocation', () => {
  const region = (
    countryCode: string,
    regionCode?: string,
    platforms?: app.bsky.ageassurance.defs.ConfigRegion['platforms'],
  ): app.bsky.ageassurance.defs.ConfigRegion => ({
    countryCode,
    regionCode,
    platforms,
    minAccessAge: 13,
    rules: [],
  })

  it('skips regions for other platforms and continues matching', () => {
    const web = region('US', undefined, ['web'])
    const ios = region('US', undefined, ['ios'])

    expect(
      getAgeAssuranceRegionConfigForGeolocation(
        {regions: [web, ios]},
        {countryCode: 'US', regionCode: undefined},
      ),
    ).toBe(ios)
  })

  it('matches a region-specific config before a later country config', () => {
    const texas = region('US', 'TX')
    const us = region('US')

    expect(
      getAgeAssuranceRegionConfigForGeolocation(
        {regions: [texas, us]},
        {countryCode: 'US', regionCode: 'TX'},
      ),
    ).toBe(texas)
  })
})
