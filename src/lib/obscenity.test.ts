import {containsObscenity} from './obscenity'

describe('containsObscenity', () => {
  it('resolves the CommonJS matcher export used by the optimized web bundle', () => {
    const obscenity = jest.requireActual('obscenity') as {
      RegExpMatcher?: unknown
      englishDataset?: unknown
      englishRecommendedTransformers?: unknown
    }

    expect(typeof obscenity.RegExpMatcher).toBe('function')
    expect(obscenity.englishDataset).toBeDefined()
    expect(obscenity.englishRecommendedTransformers).toBeDefined()
  })

  it('detects English obscenity', () => {
    expect(containsObscenity('That is fucking rude')).toBe(true)
  })

  it('allows ordinary text', () => {
    expect(containsObscenity('A classroom discussion about geography')).toBe(
      false,
    )
  })
})
