#!/usr/bin/env node
/**
 * Fails if a deferred entry point is rendered without its surface gate.
 *
 * The rule this enforces is the one in `src/lib/chapchap-surfaces.ts`: while
 * `CHAPCHAP_DEFERRED_FEATURES_OFF` is on (the default in every build profile),
 * no screen may render a control that opens a surface this backend cannot serve.
 * A gate that is missing does not look like a bug in review - the button is one
 * line among twenty and it renders fine - it looks like an empty screen or a
 * toast when a user taps it.
 *
 * Each rule names the marker that identifies the surface's entry point and the
 * surface name it must be guarded by. A render site passes when
 * `isChapchapSurfaceEnabled('<surface>')` appears within the same JSX expression
 * (the enclosing braces), so both idioms are accepted:
 *
 *   {isChapchapSurfaceEnabled('drafts') && <DraftsButton />}
 *   {cond && isChapchapSurfaceEnabled('drafts') && <DraftsButton />}
 *
 * Files that define the gate itself, or that render the not-found state, are
 * exempt: that is `chapchap-surfaces.ts` and `UnsupportedFeature.tsx`.
 *
 * Usage:  node scripts/check-chapchap-surface-gates.mjs
 * Exits 1 listing every unguarded render site.
 */

import {readdirSync, readFileSync, statSync} from 'node:fs'
import {dirname, join, relative, resolve} from 'node:path'
import {fileURLToPath} from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const sourceRoot = join(root, 'src')
const extensions = new Set(['.ts', '.tsx'])

/** The files that are allowed to know about a surface without gating it. */
const EXEMPT = new Set([
  // The registry and the not-found screen are the gate itself.
  'src/lib/chapchap-surfaces.ts',
  'src/components/UnsupportedFeature.tsx',
])

/** Paths whose *whole* purpose is a deferred surface, so their internals are fine. */
const EXEMPT_PREFIXES = [
  // Generated Lingui catalogs: every UI string appears here, wrapped in JSON.
  'src/locale/locales/',
  // The drafts feature folder. Nothing outside it may render its entry points,
  // and inside it a "Save draft?" string is the feature itself, not a leak.
  'src/view/com/composer/drafts/',
  // The bookmark feature's internals: the render sites that matter are the post
  // action row and the drawer, both of which are checked.
  'src/components/PostControls/BookmarkButton.tsx',
  'src/components/PostControls/PostMenu/',
  'src/components/PostControls/ShareMenu/',
  'src/screens/Bookmarks.tsx',
  'src/state/queries/bookmarks/',
]

/**
 * One rule per entry point the task named.
 *
 * `marker` is matched as a regex against a single source line. `surface` is the
 * name `isChapchapSurfaceEnabled` must be called with. `note` explains what
 * breaks when the gate is missing, which is what a reviewer needs to judge a
 * false positive.
 */
const RULES = [
  {
    id: 'bookmark-button',
    marker: /<BookmarkButton\b/,
    surface: 'bookmarks',
    note: 'saves nothing - there is no bookmark record in the engine',
  },
  {
    id: 'bookmark-menu-item',
    /*
     * Only a *rendered* menu item counts. The hook, the button component and the
     * `memo(...)` definition are internals of the feature; what matters is the
     * `<BookmarksMenuItem` that a user can actually press.
     */
    marker: /<BookmarksMenuItem\b|<BookmarkButton\b/,
    surface: 'bookmarks',
    note: 'saves nothing - there is no bookmark record in the engine',
  },
  {
    id: 'drafts-button',
    marker: /<DraftsButton\b/,
    surface: 'drafts',
    note: 'lists drafts that cannot be loaded from the engine',
  },
  {
    id: 'save-draft-sheet',
    // The sheet's *title* is the render marker. `handleSaveDraft` is a callback
    // name that also appears in the button's own plumbing, which is exempt.
    marker: /<Trans>Save draft\?<\/Trans>|<Trans>Save changes\?<\/Trans>/,
    surface: 'drafts',
    note: 'offers a save the engine cannot honour',
  },
  {
    id: 'following-show-replies',
    marker: /name="show-replies"/,
    onlyIn: ['src/screens/Settings/FollowingFeedPreferences.tsx'],
    surface: 'followingFeedPreferences',
    note: 'changes a preference the school timeline does not apply',
  },
  {
    id: 'following-show-reposts',
    marker: /name="show-reposts"/,
    onlyIn: ['src/screens/Settings/FollowingFeedPreferences.tsx'],
    surface: 'followingFeedPreferences',
    note: 'changes a preference the school timeline does not apply',
  },
  {
    id: 'following-show-quotes',
    marker: /name="show-quotes"/,
    onlyIn: ['src/screens/Settings/FollowingFeedPreferences.tsx'],
    surface: 'followingFeedQuotePosts',
    note: 'changes a quote-post preference the school timeline does not apply',
  },
  {
    id: 'following-merge-saved-feeds',
    marker: /name="merge-feed"/,
    onlyIn: ['src/screens/Settings/FollowingFeedPreferences.tsx'],
    surface: 'followingFeedMerge',
    note: 'shows unsupported saved-feed samples in the Following feed',
  },
  {
    id: 'profile-videos-tab',
    marker: /showVideosTab\s*=/,
    onlyIn: ['src/view/screens/Profile.tsx'],
    surface: 'video',
    note: 'opens an empty Videos tab for a feed this build does not have',
  },
  {
    id: 'profile-feeds-tab',
    // Only the profile screen owns this tab; starter packs have their own local
    // `showFeedsTab` for a different list, which is not the marketplace.
    marker: /showFeedsTab\s*=/,
    onlyIn: ['src/view/screens/Profile.tsx'],
    surface: 'feeds',
    note: 'opens an empty Feeds tab for a marketplace this build does not have',
  },
  {
    id: 'profile-starter-packs-tab',
    marker: /showStarterPacksTab\s*=/,
    onlyIn: ['src/view/screens/Profile.tsx'],
    surface: 'starterPacks',
    note: 'opens an empty Starter Packs tab',
  },
  {
    id: 'profile-lists-tab',
    marker: /showListsTab\s*=/,
    onlyIn: ['src/view/screens/Profile.tsx'],
    surface: 'lists',
    note: 'opens an empty Lists tab',
  },
  {
    id: 'profile-search-posts',
    marker: /profileHeaderDropdownSearchBtn/,
    surface: 'postSearch',
    note: 'opens search for posts, which is not implemented',
  },
  {
    id: 'profile-account-mute',
    marker: /profileHeaderDropdownMuteBtn/,
    surface: 'muteActions',
    note: 'writes mute state unsupported by this backend',
  },
  {
    id: 'post-account-mute',
    marker: /postDropdownMuteBtn/,
    surface: 'muteActions',
    note: 'writes mute state unsupported by this backend',
  },
  {
    id: 'post-thread-mute',
    marker: /postDropdownMuteThreadBtn/,
    surface: 'muteActions',
    note: 'writes thread mute state unsupported by this backend',
  },
  {
    id: 'post-pin-action',
    marker: /testID="pinPostBtn"/,
    surface: 'profileExtras',
    note: 'writes a profile pin unsupported by this backend',
  },
  {
    id: 'discover-custom-feeds',
    marker: /Discover new custom feeds/,
    surface: 'feeds',
    note: 'opens the feed marketplace, which is hidden',
  },
  {
    id: 'home-feeds-tab',
    marker: /l`Feeds ✨`|Feeds ✨/,
    surface: 'feeds',
    note: 'opens the feed marketplace, which is hidden',
  },
]

function* walk(dir) {
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry)
    if (statSync(full).isDirectory()) {
      if (entry === 'node_modules' || entry.startsWith('.')) continue
      yield* walk(full)
    } else if (extensions.has(full.slice(full.lastIndexOf('.')))) {
      yield full
    }
  }
}

/**
 * The JSX expression that contains `index`: walk outward to the nearest
 * `{` ... `}` pair on the same element. This is deliberately textual - a real
 * parse would be better but the repo has no TSX parser on the lint path, and the
 * gate always sits in the same expression as the element it guards.
 */
function enclosingExpression(source, index) {
  let depth = 0
  let start = -1
  // Walk backwards to the opening brace of the enclosing JSX expression.
  for (let i = index; i >= 0; i--) {
    const ch = source[i]
    if (ch === '}') depth++
    else if (ch === '{') {
      if (depth === 0) {
        start = i
        break
      }
      depth--
    }
  }
  if (start < 0) return ''
  depth = 0
  for (let i = start; i < source.length; i++) {
    const ch = source[i]
    if (ch === '{') depth++
    else if (ch === '}') {
      depth--
      if (depth === 0) return source.slice(start, i + 1)
    }
  }
  return source.slice(start)
}

const problems = []

for (const file of walk(sourceRoot)) {
  const rel = relative(root, file).split('\\').join('/')
  if (EXEMPT.has(rel)) continue
  if (EXEMPT_PREFIXES.some(prefix => rel.startsWith(prefix))) continue
  if (rel.includes('.test.') || rel.includes('__tests__')) continue

  const source = readFileSync(file, 'utf8')
  const lines = source.split('\n')

  for (const rule of RULES) {
    if (rule.onlyIn && !rule.onlyIn.includes(rel)) continue
    for (let i = 0; i < lines.length; i++) {
      if (!rule.marker.test(lines[i])) continue
      /*
       * A render site is gated if the call appears:
       *   - on the line itself, or
       *   - in the JSX expression around it (`{gate && <Button/>}`), or
       *   - in the block that owns it (`if (gate) { return ... }`), which is
       *     how the home header builds its tab list.
       */
      const gate = new RegExp(
        `isChapchapSurfaceEnabled\\(\\s*'${rule.surface}'\\s*\\)`,
      )
      const lineIsGated = gate.test(lines[i])
      const offset = lines.slice(0, i).reduce((n, l) => n + l.length + 1, 0)
      const expressionGated = gate.test(enclosingExpression(source, offset))
      // The nearest `if (` ... `{` block before this line, up to 8 lines back.
      const blockGated = gate.test(
        lines.slice(Math.max(0, i - 8), i).join('\n'),
      )

      if (!lineIsGated && !expressionGated && !blockGated) {
        problems.push({
          file: rel,
          line: i + 1,
          rule: rule.id,
          surface: rule.surface,
          note: rule.note,
          text: lines[i].trim().slice(0, 100),
        })
      }
    }
  }
}

if (problems.length) {
  console.error(
    `\n${problems.length} deferred entry point(s) rendered without a surface gate:\n`,
  )
  for (const p of problems) {
    console.error(`  ${p.file}:${p.line}  [${p.surface}]  ${p.rule}`)
    console.error(`    ${p.text}`)
    console.error(`    why it matters: ${p.note}`)
    console.error(
      `    fix: wrap it in {isChapchapSurfaceEnabled('${p.surface}') && ...}\n`,
    )
  }
  console.error(
    'See src/lib/chapchap-surfaces.ts for the list of deferred surfaces.\n',
  )
  process.exit(1)
}

console.log(
  `check-chapchap-surface-gates: ok (${RULES.length} rules, no unguarded entry points)`,
)
