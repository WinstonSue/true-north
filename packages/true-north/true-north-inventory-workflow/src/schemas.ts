/** Strict Workflow JSON fields remain separate from trusted native execution ownership. */
import { z } from 'zod'
import type { JsonSchemaObject } from '@deepseek-ai/dsh-true-north-workflow/types'

/**
 * Domain locale keys used by code-owned contribution metadata.
 * @param key - Inventory-owned dictionary key.
 * @returns qualified localized text key.
 */
export const title = (key: string): string => `trueNorthInventory.${key}`
/** Reviewed item fields accept the original title alias without manufacturing a default name. */
export const createInput = z
  .object({
    name: z.string().trim().min(1).optional(),
    title: z.string().trim().min(1).optional(),
    category: z.string().optional(),
    unit: z.string().optional(),
    minStock: z.number().nonnegative().optional(),
    targetStock: z.number().nonnegative().optional(),
    note: z.string().optional(),
    quantity: z.number().nonnegative().optional(),
    locationId: z.string().min(1).optional(),
    locationName: z.string().trim().min(1).optional(),
  })
  .strict()
  .refine(value => !!(value.name || value.title), 'An item name is required')
/** Complete stock fields; each action additionally requires its own quantity selection. */
export const movementInput = z
  .object({
    itemId: z.string().min(1),
    locationId: z.string().min(1).optional(),
    locationName: z.string().trim().min(1).optional(),
    quantity: z.number().positive().optional(),
    targetQuantity: z.number().nonnegative().optional(),
    expectedRevision: z
      .string()
      .regex(/^(?:0|[1-9]\d*)$/u)
      .optional(),
    note: z.string().optional(),
  })
  .strict()
/** A compensation selects the original committed resource rather than an editable quantity. */
export const inverseInput = z
  .object({ uri: z.string().min(1), expectedRevision: z.string().regex(/^[1-9]\d*$/u) })
  .strict()
/** Existing id selected for a read-only capability. */
export const readInput = z.object({ id: z.string().min(1) }).strict()
const string = (key: string) => ({ type: 'string', title: title(key) })
/** Shared original item JSON fields, also used by the confirmation workspace. */
export const itemSchema: JsonSchemaObject = {
  type: 'object',
  properties: {
    name: { ...string('name'), minLength: 1 },
    title: { ...string('name'), minLength: 1 },
    category: string('category'),
    unit: string('unit'),
    minStock: { type: 'number', minimum: 0, title: title('minStock') },
    targetStock: { type: 'number', minimum: 0, title: title('targetStock') },
    note: string('note'),
    quantity: { type: 'number', minimum: 0, title: title('initialQuantity') },
    locationId: string('location'),
    locationName: string('locationName'),
  },
  anyOf: [{ required: ['name'] }, { required: ['title'] }],
  additionalProperties: false,
}
/**
 * Describe the quantity fields required by one stock action.
 * @param adjust - Select stocktake target rather than a receipt/issue quantity.
 * @returns exact stock action JSON fields.
 */
export function movementSchema(adjust: boolean): JsonSchemaObject {
  return {
    type: 'object',
    properties: {
      itemId: { ...string('items'), minLength: 1 },
      locationId: string('location'),
      locationName: string('locationName'),
      quantity: { type: 'number', exclusiveMinimum: 0, title: title('quantity') },
      targetQuantity: { type: 'number', minimum: 0, title: title('targetQuantity') },
      expectedRevision: { type: 'string', pattern: '^(0|[1-9][0-9]*)$', title: title('workflowRevision') },
      note: string('note'),
    },
    required: ['itemId', adjust ? 'targetQuantity' : 'quantity'],
    additionalProperties: false,
  }
}
/** Fixed original-resource compensation fields; ownership never appears in authored input. */
export const inverseSchema: JsonSchemaObject = {
  type: 'object',
  properties: {
    uri: string('workflowResource'),
    expectedRevision: { type: 'string', pattern: '^[1-9][0-9]*$', title: title('workflowRevision') },
  },
  required: ['uri', 'expectedRevision'],
  additionalProperties: false,
}
/** Existing record identity used by read-only actions. */
export const readSchema: JsonSchemaObject = {
  type: 'object',
  properties: { id: string('workflowRecord') },
  required: ['id'],
  additionalProperties: false,
}
/** Item command results expose original identifiers and labels to downstream nodes. */
export const itemOutput: JsonSchemaObject = {
  type: 'object',
  properties: { id: string('workflowRecord'), name: string('name') },
  required: ['id', 'name'],
  additionalProperties: false,
}
/** Stock command results identify the immutable movement and resulting location balance. */
export const movementOutput: JsonSchemaObject = {
  type: 'object',
  properties: {
    id: string('workflowRecord'),
    itemId: string('items'),
    afterQty: { type: 'number', title: title('after') },
  },
  required: ['id', 'itemId', 'afterQty'],
  additionalProperties: false,
}
