/** Retained ledger view and versioned user drafts. */
import type {
  BudgetPeriod,
  CurrencyAssignment,
  ExpenseBudget,
  ExpenseCommandId,
  ExpenseCommand,
  ExpenseTransaction,
  TransactionType,
} from '@deepseek-ai/dsh-true-north-expense/types'

/** User-selected ledger collection or summary. */
export type ExpenseView = 'assets' | 'accounts' | 'transactions' | 'budgets' | 'overview' | 'rules'
/** A draft retains the resource version explicitly reviewed by the user. */
export type ExpenseEditor =
  | {
    kind: 'transaction'
    currencyChosen?: boolean
    accountId?: ExpenseTransaction['accountId']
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
  | {
    kind: 'fund'
    currencies: (string | null)[]
    commandId: ExpenseCommandId
    input: Extract<ExpenseCommand, { kind: 'assignFund' }>
  }
  | { kind: 'currency'; commandId: ExpenseCommandId; input: CurrencyAssignment }
