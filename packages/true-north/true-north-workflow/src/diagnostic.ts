/** Shared diagnostic redaction for workflow records and model-facing inspection. */
import type { JsonValue } from '@deepseek-ai/dsh-util-values'

/**
 * Remove sensitive field names and bound nested diagnostic text and arrays.
 * @param value - Lossless JSON owned by a workflow provider or persisted record.
 * @param limits - Validated deployment limits; the input remains unchanged.
 * @returns a detached diagnostic value with sensitive fields omitted.
 */
export function redactWorkflowDiagnostic(
  value: JsonValue,
  limits: { diagnosticTextChars: number; diagnosticArrayItems: number },
): JsonValue {
  if (typeof value === 'string')
    return value.length > limits.diagnosticTextChars ? value.slice(0, limits.diagnosticTextChars) + '…' : value
  if (Array.isArray(value))
    return value.slice(0, limits.diagnosticArrayItems).map(item => redactWorkflowDiagnostic(item, limits))
  if (value && typeof value === 'object')
    return Object.fromEntries(
      Object.entries(value)
        .filter(([key]) => !/(secret|token|password|card|cvv|credential)/i.test(key))
        .map(([key, item]) => [key, redactWorkflowDiagnostic(item, limits)]),
    )
  return value
}
