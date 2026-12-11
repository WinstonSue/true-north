/** Copy for native proposal review and durable confirmation. */
export const en = {
  title: 'Suggestion', review: 'Review suggestion', draft: 'Awaiting confirmation', committing: 'Result unconfirmed',
  applied: 'Applied', dismissed: 'Dismissed', loading: 'Loading suggestion', missing: 'This suggestion is unavailable.',
  help: 'Review and edit the details. Business records change only when you confirm.',
  confirm: 'Confirm and apply', quickConfirm: 'Confirm', save: 'Save draft', dismiss: 'Dismiss', retry: 'Check this submission',
  unknown: 'The result is unconfirmed. Check this submission before making another change.',
  reviewPendingRetry: 'Check this review',
  reviewPendingUnknown: 'The review result is unconfirmed. Check this review before continuing.',
  reviewPendingWaiting: 'Waiting for the saved review to appear.',
  reviewPendingHelp: 'Review the remaining step before continuing this submission.',
  conflict: 'This suggestion changed. Your edits are retained. Load the latest version to review it again.',
  reload: 'Load latest version', unavailable: 'This action is unavailable. Check the conversation and execution policy.',
  invalid: 'Suggestion history could not be verified. Further changes are disabled.',
  noEditor: 'The editor for this suggestion is unavailable. Restore its business plugin to continue.',
  failed: 'The action could not be confirmed. Retry to check its result.',
  invalidFields: 'Check the required fields and quantities before confirming.',
  rejected: 'The change was not applied. Review the fields and try again.',
  stockConflict: 'The record changed before confirmation. Review the current record before trying again.',
  notFound: 'The selected record is unavailable. Review the selection before trying again.',
  receipt: 'Applied to', input: 'Reviewed details', openRecord: 'View saved record',
  recordMissing: 'This record could not be found.', recordUnavailable: 'Could not open this record in the workbench.',
} as const

/** Supported business review labels. */
export type BusinessLocaleKey = keyof typeof en

/** Chinese business review labels. */
export const zh: Record<BusinessLocaleKey, string> = {
  title: '建议', review: '审阅建议', draft: '等待确认', committing: '结果尚未确认', applied: '已应用', dismissed: '已忽略',
  loading: '正在加载建议', missing: '此建议不可用', help: '请核对并编辑详情，只有确认后才会修改业务记录',
  confirm: '确认并应用', quickConfirm: '确认', save: '保存草稿', dismiss: '忽略', retry: '核实本次提交',
  unknown: '提交结果尚未确认，请先核实本次提交，再进行其他修改',
  reviewPendingRetry: '核实本次审阅',
  reviewPendingUnknown: '审阅结果尚未确认，请先核实本次审阅，再继续提交',
  reviewPendingWaiting: '正在等待已保存的审阅结果显示',
  reviewPendingHelp: '请重新审阅剩余步骤后，再继续本次提交',
  conflict: '建议已发生变化，已保留你的编辑，请加载最新版本后重新核对', reload: '加载最新版本',
  unavailable: '此操作暂不可用，请检查对话与执行策略', invalid: '无法核实建议历史，已停用后续修改',
  noEditor: '此建议的编辑器不可用，请恢复相应业务插件后继续', failed: '无法确认操作结果，请重试核实',
  invalidFields: '请核对必填字段和数量后再确认',
  rejected: '变更未应用，请检查字段后重试', stockConflict: '记录在确认前已发生变化，请核对当前记录后重试',
  notFound: '所选记录已不可用，请核对选择后重试', receipt: '已应用至', input: '已审阅详情', openRecord: '查看已保存条目',
  recordMissing: '找不到该条目', recordUnavailable: '暂时无法在工作台打开此条目',
}
