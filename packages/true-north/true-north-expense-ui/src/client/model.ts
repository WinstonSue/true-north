/** Retained ledger view and versioned user drafts. */
import type {
  BudgetPeriod,
  CurrencyAssignment,
  ExpenseBudget,
  ExpenseCommandId,
  ExpenseTransaction,
  TransactionType,
} from '@deepseek-ai/dsh-true-north-expense/types'

/** User-selected ledger collection or summary. */
export type ExpenseView = 'transactions' | 'budgets' | 'overview'
/** A draft retains the resource version explicitly reviewed by the user. */
export type ExpenseEditor =
  | {
    kind: 'transaction'
    commandId: ExpenseCommandId
    entry?: ExpenseTransaction
    type: TransactionType
    amount: string
    currency: string
    category: string
    description: string
    tags: string
    date: string
  }
  | {
    kind: 'budget'
    commandId: ExpenseCommandId
    entry?: ExpenseBudget
    amount: string
    currency: string
    category: string
    period: BudgetPeriod
    startDate: string
    endDate: string
  }
  | { kind: 'deleteTransaction'; commandId: ExpenseCommandId; entry: ExpenseTransaction }
  | { kind: 'deleteBudget'; commandId: ExpenseCommandId; entry: ExpenseBudget }
  | { kind: 'currency'; commandId: ExpenseCommandId; input: CurrencyAssignment }
