import {containsObscenity} from './obscenity'

describe('containsObscenity', () => {
  it('detects English obscenity', () => {
    expect(containsObscenity('That is fucking rude')).toBe(true)
  })

  it('allows ordinary text', () => {
    expect(containsObscenity('A classroom discussion about geography')).toBe(
      false,
    )
  })
})
