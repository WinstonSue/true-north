/** Native ledger user actions and framework-owned locale observation. */
import type { HostObservable } from '@deepseek-ai/dsh-client-ui-slots'
import type { RemoteResult } from '@deepseek-ai/dsh-typert-protocol'
import type { BillPreviewRequest, BillPreview, ExpenseCommand, ExpenseCommandId, ExpenseCommandResult } from '@deepseek-ai/dsh-true-north-expense/types'

/** User actions injected by the ledger's owning Client plugin. */
export interface ExpenseActions {
  /** Return to the built-in plugin directory without applying a command. */
  backToPlugins: () => void
  execute: (command: ExpenseCommand, id: ExpenseCommandId) => Promise<RemoteResult<ExpenseCommandResult>>
  preview: (input: BillPreviewRequest) => Promise<RemoteResult<BillPreview>>
  hooks: { activeLanguage: HostObservable<string> }
}
