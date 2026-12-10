/** Locale-owned inbox controls and delivery-independent read feedback. */
export const en = {
  growth: 'Growth', expense: 'Expenses',
  title: 'Inbox', description: 'Reminders and monthly statements from your apps.', unreadCount: '{count} unread',
  empty: 'Your inbox is empty.', loading: 'Loading notifications', unavailable: 'The inbox could not be loaded. Retry to reconnect.',
  retry: 'Retry', markRead: 'Mark read', markAllRead: 'Mark all read', read: 'Read', unread: 'Unread', ignore: 'Ignore',
  ignoreTitle: 'Ignore this notification?', ignoreHelp: 'Mark it read and mute future updates with the same source key.',
  cancel: 'Cancel', close: 'Close', open: 'Open', openFailed: 'The destination is unavailable. Open its app and try again.',
  saveFailed: 'The update could not be confirmed. Retry the unchanged action.', previous: 'Previous', next: 'Next', pageCount: '{start}–{end} of {total}',
} as const
/** All product-facing inbox text has an English and Chinese dictionary entry. */
export type NotificationLocaleKey = keyof typeof en
/** Chinese inbox controls use the same typed key set. */
export const zh: Record<NotificationLocaleKey, string> = {
  growth: '成长', expense: '记账',
  title: '收件箱', description: '查看各应用的提醒与月度账单', unreadCount: '{count} 条未读',
  empty: '收件箱暂无通知', loading: '正在加载通知', unavailable: '收件箱加载失败，请重试连接',
  retry: '重试', markRead: '标为已读', markAllRead: '全部已读', read: '已读', unread: '未读', ignore: '忽略',
  ignoreTitle: '忽略这条通知？', ignoreHelp: '将其标为已读，并静音同一来源标识的后续更新',
  cancel: '取消', close: '关闭', open: '打开', openFailed: '目标暂不可用，请打开对应应用后重试',
  saveFailed: '尚未确认更新结果，请重试原操作', previous: '上一页', next: '下一页', pageCount: '第 {start}–{end} 条，共 {total} 条',
}
