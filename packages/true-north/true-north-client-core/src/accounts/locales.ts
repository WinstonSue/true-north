/** Account-directory interface copy. */
export const en = {
  title: 'Accounts', description: 'Keep account identifiers and recovery notes on this device.',
  create: 'Add account', edit: 'Edit', remove: 'Delete', cancel: 'Cancel', save: 'Save', close: 'Close',
  search: 'Search platform or account', platform: 'Platform', account: 'Account', loginUrl: 'Sign-in URL', tags: 'Tags',
  allPlatforms: 'All platforms', allTags: 'All tags', updated: 'Updated', actions: 'Actions',
  empty: 'No accounts match these filters', loading: 'Loading accounts', retry: 'Retry',
  loadFailed: 'Could not load accounts. Try again.', saveFailed: 'Could not save this account. Your draft is retained.',
  actionFailed: 'Could not complete this action. Try again.',
  browserUnavailable: 'Could not open Browser. Try again from the workbench.',
  hint: 'Recovery hint', showHint: 'Show recovery hint', noHint: 'No recovery hint is saved',
  hintWarning: 'Recovery hints are encrypted locally on this device (AES-256-GCM). Do not enter a password, verification code or API key.',
  hintAcknowledgement: 'I confirm this note does not contain a password or other credential',
  confirmHint: 'Confirm the recovery-note notice before saving',
  tagsHelp: 'Separate tags with commas; up to 10 tags, 32 characters each',
  deleteTitle: 'Delete account?', deleteDescription: 'This entry will be removed from the account directory.',
  previous: 'Previous', next: 'Next', page: 'Page', total: 'Total',
  'accounts.error.input': 'Check the account fields', 'accounts.error.platform': 'Enter a platform name of up to 80 characters',
  'accounts.error.account': 'Enter an account identifier of up to 255 characters',
  'accounts.error.url': 'Enter an HTTP or HTTPS sign-in URL', 'accounts.error.tags': 'Use up to 10 tags of 32 characters each',
  'accounts.error.hint': 'Keep the recovery hint within 500 characters', 'accounts.error.forbidden': 'This directory does not accept passwords or credentials',
  'accounts.error.unknown': 'The account form contains an unsupported field', 'accounts.error.missing': 'This account no longer exists',
}

/** Chinese account-directory copy. */
export const zh: typeof en = {
  title: '账号管理', description: '在本机记录账号标识、登录入口和找回线索',
  create: '新建账号', edit: '编辑', remove: '删除', cancel: '取消', save: '保存', close: '关闭',
  search: '搜索平台或账号', platform: '平台', account: '账号标识', loginUrl: '登录网址', tags: '标签',
  allPlatforms: '全部平台', allTags: '全部标签', updated: '更新时间', actions: '操作',
  empty: '没有符合条件的账号', loading: '正在读取账号', retry: '重试',
  loadFailed: '账号读取失败，请重试', saveFailed: '保存失败，已保留当前填写内容', actionFailed: '操作未完成，请重试',
  browserUnavailable: '暂时无法打开浏览器，请从工作台重试',
  hint: '找回提示', showHint: '显示找回提示', noHint: '没有保存找回提示',
  hintWarning: '找回提示在本机使用 AES-256-GCM 加密保存。请勿填写密码、验证码或密钥',
  hintAcknowledgement: '我确认这段提示不含密码正文或其他凭据', confirmHint: '请先确认找回提示不含密码或其他凭据',
  tagsHelp: '用逗号分隔，最多 10 个标签，每个不超过 32 字',
  deleteTitle: '删除账号？', deleteDescription: '这条记录将从账号目录中移除',
  previous: '上一页', next: '下一页', page: '页', total: '共',
  'accounts.error.input': '请检查账号字段', 'accounts.error.platform': '请填写平台名称，最多 80 字',
  'accounts.error.account': '请填写账号标识，最多 255 字', 'accounts.error.url': '请填写 HTTP 或 HTTPS 登录网址',
  'accounts.error.tags': '最多填写 10 个标签，每个不超过 32 字', 'accounts.error.hint': '找回提示最多 500 字',
  'accounts.error.forbidden': '账号目录不接受密码或其他凭据', 'accounts.error.unknown': '账号表单包含不支持的字段',
  'accounts.error.missing': '这条账号记录已不存在',
}

/** Dictionary keys supplied to account-directory slots. */
export type AccountsLocaleKey = keyof typeof en

/** Whether a server diagnostic names one of this page's localized input failures.
 * @param value - Server-owned account diagnostic.
 * @returns whether the diagnostic can be resolved in the account dictionary.
 */
export function isAccountsLocaleKey(value: string): value is AccountsLocaleKey {
  return Object.hasOwn(en, value)
}
