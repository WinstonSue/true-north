/** Test-only app driver over the real Loader and product-owned databases. */
import { boot } from '@deepseek-ai/dsh-app-boot'
import { brandString } from '@deepseek-ai/dsh-brand'
import type {} from '@deepseek-ai/dsh-true-north-accounts'
import type {} from '@deepseek-ai/dsh-true-north-inventory'
import type { InventoryCommandId } from '@deepseek-ai/dsh-true-north-inventory/types'
import type {} from '@deepseek-ai/dsh-true-north-expense'
import type { ExpenseCommandId } from '@deepseek-ai/dsh-true-north-expense/types'

const config = process.argv[2]
const stage = process.argv[3]
if (!config || (stage !== 'seed' && stage !== 'read')) throw new Error('Business fixture requires config path and seed/read stage')
const ctx = await boot('true-north-business-fixture', config)
try {
  if (stage === 'seed') await ctx.trueNorthAccounts.create({ platform: 'Fixture', account: 'local@example.invalid', passwordHint: 'PRIVATE_FIXTURE_HINT' })
  const receipt = await ctx.trueNorthInventory.execute({ kind: 'createItem', input: { name: 'Fixture stock', quantity: 3 } }, brandString<InventoryCommandId>('fixture-create-item'))
  const accounts = await ctx.trueNorthAccounts.list({})
  const detail = accounts.list[0] ? await ctx.trueNorthAccounts.detail(accounts.list[0].id) : undefined
  const inventory = await ctx.trueNorthInventory.snapshot()
  const expenseReceipt = await ctx.trueNorthExpense.execute({ kind: 'createTransaction', input: {
    type: 'expense', amount: 12.3, currency: 'CNY', category: 'dining', description: 'Fixture lunch', transactionDateTime: '2026-10-01T12:00:00+08:00',
  } }, brandString<ExpenseCommandId>('fixture-create-transaction'))
  const expense = await ctx.trueNorthExpense.snapshot({})
  console.log(`TRUE_NORTH_BUSINESS:${JSON.stringify({
    stage, status: receipt.status, accountCount: accounts.total,
    summariesContainHint: JSON.stringify(accounts).includes('PRIVATE_FIXTURE_HINT'),
    explicitHintAvailable: detail?.passwordHint === 'PRIVATE_FIXTURE_HINT',
    items: inventory.items.length, movements: inventory.movements.length, quantity: inventory.items[0]?.totalQuantity,
    transactions: expense.transactions.length, expenseStatus: expenseReceipt.status, totalExpense: expense.totals[0]?.expense,
  })}`)
} finally {
  await ctx.fiber.dispose()
}
