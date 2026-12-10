/** Validated, editable inventory suggestion fields. */
import { z } from 'zod'

const quantity = z.number().finite().nonnegative()
const location = {
  locationId: z.string().trim().min(1).optional(),
  locationName: z.string().trim().min(1).optional(),
}

/** Physical item proposal; initial quantity is optional. */
export const itemInput = z.object({
  title: z.string().trim().min(1), category: z.string().optional(), unit: z.string().optional(),
  minStock: quantity.optional(), targetStock: quantity.optional(), quantity: quantity.optional(),
  ...location, note: z.string().optional(),
}).strict().refine(value => !(value.locationId && value.locationName), { message: 'Choose a location id or a location name, not both.' }).transform(value => ({
  title: value.title,
  ...(value.category === undefined ? {} : { category: value.category }),
  ...(value.unit === undefined ? {} : { unit: value.unit }),
  ...(value.minStock === undefined ? {} : { minStock: value.minStock }),
  ...(value.targetStock === undefined ? {} : { targetStock: value.targetStock }),
  ...(value.quantity === undefined ? {} : { quantity: value.quantity }),
  ...(value.locationId === undefined ? {} : { locationId: value.locationId }),
  ...(value.locationName === undefined ? {} : { locationName: value.locationName }),
  ...(value.note === undefined ? {} : { note: value.note }),
}))

/** Stock change includes the balance revision reviewed by the user. */
export const movementInput = z.object({
  itemId: z.string().trim().min(1), type: z.enum(['inbound', 'outbound', 'adjust']),
  quantity: quantity.positive().optional(), targetQuantity: quantity.optional(), ...location,
  note: z.string().optional(), expectedRevision: z.number().int().nonnegative(),
}).strict().superRefine((value, context) => {
  if (value.locationId && value.locationName) context.addIssue({ code: 'custom', message: 'Choose a location id or a location name, not both.' })
  if (value.type === 'adjust' ? value.targetQuantity === undefined || value.quantity !== undefined
    : value.quantity === undefined || value.targetQuantity !== undefined) {
    context.addIssue({ code: 'custom', message: 'Use quantity for inbound/outbound or targetQuantity for adjust.' })
  }
}).transform(value => ({
  itemId: value.itemId, type: value.type, expectedRevision: value.expectedRevision,
  ...(value.quantity === undefined ? {} : { quantity: value.quantity }),
  ...(value.targetQuantity === undefined ? {} : { targetQuantity: value.targetQuantity }),
  ...(value.locationId === undefined ? {} : { locationId: value.locationId }),
  ...(value.locationName === undefined ? {} : { locationName: value.locationName }),
  ...(value.note === undefined ? {} : { note: value.note }),
}))
