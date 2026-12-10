/** Application-owned schedule presentation settings shared with the browser. */
import schema from '@deepseek-ai/schemastery'

/** Presentation choices owned by the application composition. */
export interface Config {
  /** Register the default standalone sidebar entry. */
  sidebarEntry: boolean
  /** Name the reminder section when the application also presents non-message tasks. */
  taskTerminology: 'tasks' | 'instructions'
}
/** Default distributions retain their existing task launcher. */
export const Config: schema<Partial<Config>, Config> = schema.object({
  sidebarEntry: schema.boolean().default(true),
  taskTerminology: schema.union(['tasks', 'instructions']).default('tasks'),
})

