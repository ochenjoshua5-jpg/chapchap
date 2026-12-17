import {OTHER_REPORT_REASONS} from '#/components/moderation/ReportDialog/const'
import {
  type ReportCategoryConfig,
  type ReportOption,
} from '#/components/moderation/ReportDialog/utils/useReportOptions'
import {tools} from '#/lexicons'

export type ReportState = {
  selectedCategory?: ReportCategoryConfig
  selectedOption?: ReportOption
  details?: string
  detailsOpen: boolean
  activeStepIndex1: number
  error?: string
  /** Marker used to show additional in-app guidance for intimate-image reports. */
  ncii?: boolean
}

export type ReportAction =
  | {
      type: 'selectCategory'
      option: ReportCategoryConfig
      otherOption: ReportOption
    }
  | {type: 'clearCategory'}
  | {type: 'selectOption'; option: ReportOption}
  | {type: 'clearOption'}
  | {type: 'setDetails'; details: string}
  | {type: 'setError'; error: string}
  | {type: 'clearError'}
  | {type: 'showDetails'}

export const initialState: ReportState = {
  selectedCategory: undefined,
  selectedOption: undefined,
  details: undefined,
  detailsOpen: false,
  activeStepIndex1: 1,
}

export function reducer(state: ReportState, action: ReportAction): ReportState {
  switch (action.type) {
    case 'selectCategory':
      return {
        ...state,
        selectedCategory: action.option,
        activeStepIndex1: action.option.key === 'other' ? 3 : 2,
        selectedOption:
          action.option.key === 'other' ? action.otherOption : undefined,
      }
    case 'clearCategory':
      return {
        ...state,
        selectedCategory: undefined,
        selectedOption: undefined,
        activeStepIndex1: 1,
        detailsOpen: false,
        ncii: undefined,
      }
    case 'selectOption':
      return {
        ...state,
        selectedOption: action.option,
        // Reporting stays entirely in-app, including intimate-image reports.
        activeStepIndex1: 3,
        detailsOpen: OTHER_REPORT_REASONS.has(action.option.reason),
        ncii:
          action.option.reason ===
          tools.ozone.report.defs.reasonSexualNCII.value,
      }
    case 'clearOption':
      return {
        ...state,
        selectedOption: undefined,
        activeStepIndex1: 2,
        detailsOpen: false,
        ncii: undefined,
      }
    case 'setDetails':
      return {...state, details: action.details}
    case 'setError':
      return {...state, error: action.error}
    case 'clearError':
      return {...state, error: undefined}
    case 'showDetails':
      return {...state, detailsOpen: true}
  }
}
