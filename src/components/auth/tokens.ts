/**
 * The auth screens' spacing scale, defined once.
 *
 * Every number here comes from the 4/8/12/16/20/24/32/40/48 rhythm: phone
 * screens get 24px of horizontal breathing room, fields sit 20px apart, a
 * label sits 8px above its input and a hint 8px below it, and sections are
 * separated by 32px. Anything that renders on the sign-in, sign-up, guest or
 * password screens should read its numbers from here rather than inventing
 * them, so the four screens cannot drift apart.
 *
 * The ALF atoms that already carry these values are used directly in the
 * components (`a.px_2xl` is 24, `a.gap_xl` is 20, `a.mb_sm` is 8, `a.pb_4xl` is
 * 32); this file holds the ones the atom scale does not express - control
 * heights, corner radii, type sizes and the max content width.
 */
export const authTokens = {
  /** 24px on phones. Content never touches the screen edge. */
  screenPaddingX: 24,
  /** 16px above the title. */
  screenPaddingTop: 16,
  /** 32px of air below the last action. */
  screenPaddingBottom: 32,
  /** Tablets and desktop centre the form instead of stretching it. */
  maxContentWidth: 480,

  /** Title block to first field. */
  titleToFields: 28,
  /** Between two fields. */
  fieldGap: 20,
  /** Label to its input. */
  labelGap: 8,
  /** Input to hint or error. */
  hintGap: 8,
  /** Between sections (form, divider, secondary actions). */
  sectionGap: 32,

  /** Inputs, selects and buttons share one height and one radius. */
  controlHeight: 52,
  controlRadius: 12,
  /** Horizontal padding inside a control. */
  controlPaddingX: 16,

  /** WCAG/Material minimum touch target. */
  minTouchTarget: 44,

  title: {fontSize: 30, lineHeight: 36, fontWeight: '700' as const},
  subtitle: {fontSize: 16, lineHeight: 24},
  label: {fontSize: 14, lineHeight: 20, fontWeight: '500' as const},
  hint: {fontSize: 13, lineHeight: 18},
  body: {fontSize: 16, lineHeight: 24},
  button: {fontSize: 16, lineHeight: 20, fontWeight: '600' as const},
} as const
