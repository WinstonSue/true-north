/** Imported template defaults are localized for display without rewriting stored user text. */
import type * as W from '@deepseek-ai/dsh-true-north-workflow/types'
import type { WorkflowActions } from './types.ts'

/**
 * Resolve unchanged template defaults; explicit user edits remain literal text.
 * @param definition - Stored definition or the current unsaved title and description.
 * @param templates - Currently registered template metadata.
 * @param label - Active-language label resolver supplied by the owning client plugin.
 * @returns display text only; the definition and pending draft remain unchanged.
 */
export function definitionText(
  definition: Pick<W.WorkflowDefinition, 'title' | 'description' | 'sourceTemplateKey'>,
  templates: W.WorkflowCatalogSnapshot['templates'],
  label: WorkflowActions['label'],
): { title: string; description: string } {
  const template = definition.sourceTemplateKey ? templates[definition.sourceTemplateKey] : undefined
  return {
    title: template?.nameKey === definition.title ? label(template.nameKey, definition.title) : definition.title,
    description:
      template?.descriptionKey === definition.description
        ? label(template.descriptionKey, definition.description)
        : definition.description,
  }
}
