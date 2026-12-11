/** Register native ledger navigation, resources and confirmation fields. */
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar/client'
import type {} from '@deepseek-ai/dsh-client-ui-layout/client'
import type {} from '@deepseek-ai/dsh-client-resources/client'
import type {} from '@deepseek-ai/dsh-api-remotes/client'
import type {} from '@deepseek-ai/dsh-true-north-business-ui/client'
import type {} from '@deepseek-ai/dsh-true-north-workflow-ui/client'
import type {} from '@deepseek-ai/dsh-client-ui-tool/client'
import type {} from '@deepseek-ai/dsh-true-north-ui/client'
import type { TrueNorthEntityTarget } from '@deepseek-ai/dsh-true-north-ui/client/navigation'
import { createExpenseStore, expenseLocation } from './store.ts'
import { categoryLabel, money } from './format.ts'
import type { MainPanelId } from '@deepseek-ai/dsh-client-ui-layout/client'
import { ExpenseIcon, ExpensePage, ExpenseWorkbenchActions } from './ExpensePage.tsx'
import type { ExpenseActions } from './types.ts'
import { en, zh, type ExpenseLocaleKey } from './locales.ts'
import { expenseResourceProvider } from './resource.ts'
import { TransactionSuggestionEditor } from './SuggestionEditor.tsx'
import { ExpenseToolRow } from './ExpenseToolRow.tsx'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { BusinessKindId } from '@deepseek-ai/dsh-true-north-business/types'

declare module '@deepseek-ai/dsh-client-ui-slots' {
  interface LocaleNamespaceMap {
    /** Personal ledger and reviewed bill import controls. */ trueNorthExpense: ExpenseLocaleKey
  }
}

export const inject = ['slots', 'locale', 'resources', 'remote', 'remote.trueNorthExpense', 'trueNorthPlugins', 'trueNorthNavigation']

/**
 * Contribute ledger views and domain fields to native Client extension points.
 * @param ctx - Owner of localized resources and reversible slot registrations.
 */
export function apply(ctx: Context): void {
  ctx.inject(['trueNorthBusinessConfirmation', 'trueNorthWorkflowNavigation'], (scope) => {
    scope.effect(() => scope.trueNorthBusinessConfirmation.register(brandString<BusinessKindId>('expense.create-transaction'), (_proposal, signal, prepareHandoff) => {
      scope.trueNorthWorkflowNavigation.openPending(signal, prepareHandoff)
    }), 'expense: confirmed workflow continuation')
  })
  ctx.effect(() => ctx.locale.register('trueNorthExpense', { en, zh }), 'expense: dictionaries')
  ctx.effect(() => ctx.resources.register(expenseResourceProvider(ctx)), 'expense: resource')
  const t = ctx.locale.bind('trueNorthExpense')
  const panelId = 'true-north-expense' as MainPanelId
  const locale = {
    getSnapshot: () => ctx.locale.getSnapshot().active,
    subscribe: (listener: () => void) => ctx.locale.subscribe(listener),
  }
  const execute: ExpenseActions['execute'] = (command, id) => ctx.remote.trueNorthExpense.execute(command, id)
  const workbenchStore = createExpenseStore()
  ctx.slots.inject('trueNorth.workbench.recordActions', () => ctx.slots.register({
    name: 'trueNorth.workbench.recordActions', key: 'expense', locale: 'trueNorthExpense', store: workbenchStore,
    inject: () => ({ execute, hooks: { activeLanguage: locale } }),
  }, ExpenseWorkbenchActions))
  const store = createExpenseStore()
  ctx.slots.inject('main', function* () {
    yield ctx.slots.register(
      {
        name: 'main',
        key: panelId,
        locale: 'trueNorthExpense',
        store,
        inject: (): ExpenseActions => ({
          backToPlugins: () => { ctx.trueNorthPlugins.openDirectory(panelId) },
          execute,
          preview: input => ctx.remote.trueNorthExpense.previewBill(input),
          hooks: { activeLanguage: locale },
        }),
      },
      ExpensePage,
    )
    yield ctx.trueNorthPlugins.register({ panelId, order: 20,
      title: () => t('title'), description: () => t('description') }, ExpenseIcon)
    yield ctx.slots.inject('sidebar.panellist', () =>
      ctx.slots.register({ name: 'sidebar.panellist', id: panelId, order: 7, locale: 'trueNorthExpense', label: () => t('title') }, ExpenseIcon))
    const read = async (target: TrueNorthEntityTarget, signal: AbortSignal) => {
      const result = await ctx.remote.trueNorthExpense.snapshot({})
      signal.throwIfAborted()
      if (!result.ok) throw result.error
      const location = expenseLocation(result.value, target)
      return location ? { location, snapshot: result.value } : null
    }
    yield ctx.trueNorthNavigation.register('expense', panelId, async (target, signal) => {
      const record = await read(target, signal)
      return record ? () => { ctx.slots.rootActions(store).locate(record.location) } : null
    }, async (target, signal) => {
      const record = await read(target, signal)
      if (!record) return null
      const { location, snapshot } = record
      const row = snapshot[location.collection][location.index]
      if (!row) return null
      const category = categoryLabel(row.category, t)
      const amount = money(row.amount, row.currency, locale.getSnapshot())
      const facts = [{ label: t('amount'), value: amount }, { label: t('category'), value: category }]
      if ('transactionDateTime' in row) {
        facts.push({ label: t('type'), value: t(row.type) },
          { label: t('date'), value: new Date(row.transactionDateTime).toLocaleString(locale.getSnapshot()) })
        if (row.tags.length > 0) facts.push({ label: t('tags'), value: row.tags.join(', ') })
        return { title: row.description || category, facts }
      }
      facts.push({ label: t('period'), value: t(row.period) }, { label: t('startDate'), value: row.startDate })
      if (row.endDate) facts.push({ label: t('endDate'), value: row.endDate })
      return { title: category, facts }
    })
  })
  ctx.slots.inject('business.suggestion.editor', () =>
    ctx.slots.register(
      { name: 'business.suggestion.editor', key: 'expense.create-transaction', locale: 'trueNorthExpense' },
      TransactionSuggestionEditor,
    ),
  )
  ctx.slots.inject('tool.call.toolview', function* () {
    for (const key of ['read_expenses', 'suggest_transaction'])
      yield ctx.slots.register({ name: 'tool.call.toolview', key, locale: 'trueNorthExpense' }, ExpenseToolRow)
  })
}
