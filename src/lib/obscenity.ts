import {
  englishDataset,
  englishRecommendedTransformers,
  RegExpMatcher,
} from 'obscenity'

const matcher = new RegExpMatcher({
  ...englishDataset.build(),
  ...englishRecommendedTransformers,
})

/** Client-side early warning; the database trigger remains authoritative. */
export function containsObscenity(text: string): boolean {
  return matcher.hasMatch(text)
}
