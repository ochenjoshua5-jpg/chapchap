import {tools} from '#/lexicons'
import {initialState, reducer} from './state'

const nciiOption = {
  title: 'Non-consensual intimate imagery',
  reason: tools.ozone.report.defs.reasonSexualNCII.value,
}

const otherOption = {
  title: 'Unlabeled adult content',
  reason: tools.ozone.report.defs.reasonSexualUnlabeled.value,
}

describe('report dialog reason flow', () => {
  it('advances NCII reasons directly to in-app submission', () => {
    const state = reducer(initialState, {
      type: 'selectOption',
      option: nciiOption,
    })
    expect(state.activeStepIndex1).toBe(3)
    expect(state.ncii).toBe(true)
  })

  it('advances other reasons to submission without labeler selection', () => {
    const state = reducer(initialState, {
      type: 'selectOption',
      option: otherOption,
    })
    expect(state.activeStepIndex1).toBe(3)
    expect(state.ncii).toBe(false)
  })

  it('clears reason and NCII guidance when changed', () => {
    const selected = reducer(initialState, {
      type: 'selectOption',
      option: nciiOption,
    })
    expect(reducer(selected, {type: 'clearOption'}).ncii).toBeUndefined()
    expect(reducer(selected, {type: 'clearCategory'}).ncii).toBeUndefined()
  })
})
