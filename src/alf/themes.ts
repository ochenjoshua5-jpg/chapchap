import {
  createTheme,
  DEFAULT_PALETTE,
  DEFAULT_SUBDUED_PALETTE,
  invertPalette,
} from '@bsky.app/alf'

/*
 * A few values in the stock palettes miss WCAG AA for small text, and they are
 * all on the first-run screens:
 *
 * - `contrast_500` paints post-action counts and timestamps — 4.32:1 on white
 *   and 4.38:1 on the dark surface, so a like count was below AA at 13px;
 * - the dark palettes' `primary_500` is the primary button fill, and white on
 *   #0F73FF is 4.27:1, under AA for the label on every Sign in / Create account
 *   button in dark mode.
 *
 * The upstream dark and dim palettes are inversions of the light ones, so the
 * fix is applied after the inversion rather than by editing the light scale.
 * The moves are deliberately small so the design still reads the same; each
 * lands just past 4.5:1 with headroom (5.0:1, 5.1:1 and 4.9:1 respectively,
 * measured in the browser at 390px).
 */
const LIGHT_PALETTE = {...DEFAULT_PALETTE, contrast_500: '#5C7090'}

/** Whatever the light scale offers, mirrored for the dark themes. */
const inverted = (palette: typeof DEFAULT_PALETTE) => ({
  ...invertPalette(palette),
  contrast_500: '#7A8FAD',
  primary_500: '#0D6BE8',
})

const DEFAULT_THEMES = {
  light: createTheme({
    scheme: 'light',
    name: 'light',
    palette: LIGHT_PALETTE,
  }),
  dark: createTheme({
    scheme: 'dark',
    name: 'dark',
    palette: inverted(DEFAULT_PALETTE),
    options: {shadowOpacity: 0.4},
  }),
  dim: createTheme({
    scheme: 'dark',
    name: 'dim',
    palette: inverted(DEFAULT_SUBDUED_PALETTE),
    options: {shadowOpacity: 0.4},
  }),
}

export const themes = {
  lightPalette: DEFAULT_THEMES.light.palette,
  darkPalette: DEFAULT_THEMES.dark.palette,
  dimPalette: DEFAULT_THEMES.dim.palette,
  light: DEFAULT_THEMES.light,
  dark: DEFAULT_THEMES.dark,
  dim: DEFAULT_THEMES.dim,
}

/**
 * @deprecated use ALF and access palette from `useTheme()`
 */
export const lightPalette = DEFAULT_THEMES.light.palette
/**
 * @deprecated use ALF and access palette from `useTheme()`
 */
export const darkPalette = DEFAULT_THEMES.dark.palette
/**
 * @deprecated use ALF and access palette from `useTheme()`
 */
export const dimPalette = DEFAULT_THEMES.dim.palette
/**
 * @deprecated use ALF and access theme from `useTheme()`
 */
export const light = DEFAULT_THEMES.light
/**
 * @deprecated use ALF and access theme from `useTheme()`
 */
export const dark = DEFAULT_THEMES.dark
/**
 * @deprecated use ALF and access theme from `useTheme()`
 */
export const dim = DEFAULT_THEMES.dim
