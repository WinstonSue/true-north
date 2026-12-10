/** Current itinerary and child records displayed beside a conversation. */
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots'
import type { TravelTripDetail } from '@deepseek-ai/dsh-true-north-travel/types'
import type { TrueNorthEntityTarget, TrueNorthWorkbenchRecord } from '@deepseek-ai/dsh-true-north-ui/client/navigation'

/**
 * Present a committed itinerary record in the workbench.
 * @param trip - Owning itinerary from the exact location resolver.
 * @param target - The requested itinerary or child resource.
 * @param t - Travel locale.
 * @returns The exact record's visible fields, or absence if the child cannot be found.
 */
export function travelWorkbenchRecord(trip: TravelTripDetail, target: TrueNorthEntityTarget,
  t: PropsLocale<'trueNorthTravel'>['t']): TrueNorthWorkbenchRecord | null {
  const facts: { label: string; value: string | number }[] = []
  const add = (label: string, value: string | number | undefined) => {
    if (value !== undefined && value !== '') facts.push({ label, value })
  }
  const find = <T extends { id: string }>(rows: readonly T[]) => rows.find(row => row.id === String(target.id))
  if (target.collection === 'trips') {
    add(t('origin'), trip.origin); add(t('destination'), trip.destination)
    add(t('startAt'), trip.startAt); add(t('endAt'), trip.endAt)
    add(t('status'), t(trip.status)); add(t('notes'), trip.notes)
    return { title: trip.title, facts }
  }
  add(t('trip'), trip.title)
  switch (target.collection) {
    case 'legs': {
      const row = find(trip.legs)
      if (!row) return null
      add(t('departAt'), row.departAt); add(t('arriveAt'), row.arriveAt)
      add(t('mode'), t(row.mode)); add(t('status'), t(row.status))
      return { title: `${row.origin} → ${row.destination}`, facts }
    }
    case 'activities': {
      const row = find(trip.activities)
      if (!row) return null
      add(t('startAt'), row.startAt); add(t('endAt'), row.endAt); add(t('location'), row.location)
      add(t('kind'), t(row.kind)); add(t('status'), t(row.status)); add(t('descriptionField'), row.description)
      return { title: row.title, facts }
    }
    case 'purchases': {
      const row = find(trip.purchases)
      if (!row) return null
      add(t('provider'), row.provider); add(t('confirmationNo'), row.confirmationNo)
      add(t('amount'), row.amount); add(t('currency'), row.currency)
      add(t('procurementStatus'), t(row.procurementStatus)); add(t('paymentStatus'), t(row.paymentStatus))
      add(t('notes'), row.notes)
      return { title: row.title, facts }
    }
    case 'actions': {
      const row = find(trip.actions)
      if (!row) return null
      add(t('dueAt'), row.dueAt); add(t('status'), t(row.status)); add(t('descriptionField'), row.description)
      return { title: row.title, facts }
    }
    default: return null
  }
}
