/** Test-only user decisions between two native turns; models cannot call this controller. */
import { createUserMessage } from '@deepseek-ai/dsh-llm'

export const name = 'business-decisions'
export const inject = ['trueNorthBusiness', 'trueNorthExpense']

/**
 * Confirm edited fields and dismiss an independent suggestion after the model finishes proposing.
 * @param {import('@deepseek-ai/cordis').Context} ctx - Scenario-owned native services.
 */
export function apply(ctx) {
  const handled = new Set()
  ctx.on('agent/turn-stopping', async ({ agent }) => {
    if (handled.has(agent.session.id)) return
    const view = ctx.trueNorthBusiness.view(agent.session)
    const receipt = view.proposals.call_expense_receipt
    const duplicate = view.proposals.call_expense_duplicate
    if (!receipt || !duplicate) throw new Error('The model must first create both actual suggestions')
    handled.add(agent.session.id)
    if ((await ctx.trueNorthExpense.snapshot({})).transactions.length !== 0)
      throw new Error('Proposing must leave the ledger unchanged')
    const missingCurrency = await ctx.trueNorthBusiness.confirm(agent, receipt, receipt.input)
    if (missingCurrency.status !== 'updated' || missingCurrency.proposal.phase !== 'draft'
      || missingCurrency.proposal.failure?.status !== 'rejected' || missingCurrency.proposal.failure.code !== 'currencyRequired')
      throw new Error('Confirmation must require an explicit currency')
    if ((await ctx.trueNorthExpense.snapshot({})).transactions.length !== 0)
      throw new Error('A rejected confirmation must not change the ledger')
    const edited = await ctx.trueNorthBusiness.saveDraft(agent, missingCurrency.proposal, { ...receipt.input, amount: 15.5, currency: 'USD' })
    if (edited.status !== 'updated') throw new Error('Expected a saved human edit')
    const applied = await ctx.trueNorthBusiness.confirm(agent, edited.proposal, edited.proposal.input)
    if (applied.status !== 'updated' || applied.proposal.phase !== 'applied') throw new Error('Expected a committed receipt')
    await ctx.trueNorthBusiness.confirm(agent, edited.proposal, edited.proposal.input)
    const dismissed = await ctx.trueNorthBusiness.dismiss(agent, duplicate)
    if (dismissed.status !== 'updated' || dismissed.proposal.phase !== 'dismissed') throw new Error('Expected a user dismissal')
    const ledger = await ctx.trueNorthExpense.snapshot({})
    if (ledger.transactions.length !== 1 || ledger.transactions[0]?.amount !== 15.5 || ledger.transactions[0]?.currency !== 'USD')
      throw new Error('Confirmed edits must commit exactly once')
    agent.followup(createUserMessage({ source: { kind: 'user' }, content: [{ type: 'text', text:
      'I confirmed the edited USD 15.50 receipt and dismissed the duplicate. Report their saved status without repeating either suggestion.' }] }))
  })
}
