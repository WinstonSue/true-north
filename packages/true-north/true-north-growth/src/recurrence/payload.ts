import { RepeatEndMode } from './repeat-end.ts'
import { RepeatMode } from './repeat.ts'

/**
 * A repeat configuration is persisted and forwarded by consumers, but its
 * structure is owned and validated exclusively by the Growth recurrence parser.
 */
export type RepeatConfigPayload = unknown

/** Serialized recurrence mode and termination fields awaiting parser validation. */
export type RepeatSettingPayload = {
  repeatMode: RepeatMode
  repeatConfig?: RepeatConfigPayload
  repeatEndMode: RepeatEndMode
  repeatTimes?: number
  repeatEndDate?: string
}

/** Serialized recurrence fields with a required calendar start date. */
export type RepeatPayload = RepeatSettingPayload & {
  repeatStartDate: string
}

/** Recurrence presentation fields with optional start date and cursor statistics. */
export type RepeatVo = RepeatSettingPayload & {
  repeatStartDate?: string
  currentDate?: string
  repeatedTimes?: number
}

/** Recurrence creation fields with an explicit start date and initial cursor date. */
export type CreateRepeatVo = RepeatSettingPayload & {
  repeatStartDate: string
  currentDate: string
}

/** Recurrence updates with termination fields and optional mode, configuration and start date. */
export type UpdateRepeatVo = Omit<RepeatSettingPayload, 'repeatMode' | 'repeatConfig'> & {
  repeatMode?: RepeatMode
  repeatConfig?: RepeatConfigPayload
  repeatStartDate?: string
}
