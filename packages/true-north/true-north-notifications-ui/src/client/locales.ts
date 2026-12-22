/** Locale-owned inbox controls and delivery-independent read feedback. */
export const en = {
  phone:'Calendar and notifications', local:'Local connection', trust:'Use a trusted private network. Enabling creates a local root certificate. Trust applies across your iPhone. Stopping revokes both connections. Remove the profile on your phone afterwards.',
  certificate:'AirDrop the public certificate from Downloads. Compare its SHA-256 fingerprint before installing. In Settings → General → About → Certificate Trust Settings, trust only this certificate.',
  export:'Restore public certificate in Downloads',enable:'Enable local access',stop:'Stop and revoke access',status:'Refresh', phoneError:'Check the local network, credentials and port, then refresh.',
  subscription:'Apple Calendar',subscriptionHelp:'Scan or copy the private subscription link on this network. Generating a new link invalidates the previous one. Keep the link private.',
  calendar:'Generate new link',revoke:'Revoke link',copy:'Copy link',copied:'Link copied',push:'iPhone notifications',
  guide:'Scan with Safari and add to Home Screen. Open from there, enter the code within five minutes, allow notifications, then refresh here and confirm.',
  pending:'Confirm only if you just requested pairing on your phone. This replaces the previous phone.',paired:'iPhone paired',pair:'Pair iPhone',confirm:'Confirm pairing',test:'Send test',unlink:'Unpair',sent:'Push service accepted the test. Check your phone.',
  pushError:'Delivery was interrupted. Check permissions and pair again if needed.',routing:'Choose which notifications reach your phone. Set reminder times in each app.',duplicate:'Calendar alerts may duplicate to-do notifications.',
  task:'Tasks',todo:'To-dos',habit:'Habits',automation:'Automation',workflow:'Workflows',other:'Other',
  growth: 'Growth', expense: 'Assets',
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
  phone:'日历与通知',local:'局域网连接',trust:'请在可信的私人网络中使用。启用后会生成本地根证书，信任范围覆盖整台 iPhone。停用会撤销订阅和配对，请随后在手机上移除描述文件。',
  certificate:'从下载目录隔空投送公开证书，核对 SHA-256 指纹后安装。前往 iPhone 设置 → 通用 → 关于本机 → 证书信任设置，仅信任刚核对的证书。',
  export:'重新导出公开证书到下载目录',enable:'启用局域网访问',stop:'停用并撤销访问',status:'刷新',phoneError:'操作未确认，请检查局域网、凭据和端口后刷新。',
  subscription:'苹果日历',subscriptionHelp:'在同一局域网内扫码或复制订阅链接。生成新链接会使旧链接失效，请勿分享私人链接。',calendar:'生成新链接',revoke:'撤销链接',copy:'复制链接',copied:'链接已复制',
  push:'iPhone 通知',guide:'用 Safari 扫码并添加到主屏幕。从主屏幕打开，在五分钟内输入配对码并允许通知，然后在这里刷新并确认。',
  pending:'请只确认本人刚刚发起的配对。确认后将替换之前的手机。',paired:'已配对 iPhone',pair:'配对 iPhone',confirm:'确认配对',test:'发送测试通知',unlink:'解除配对',sent:'推送服务已接收测试请求，请查看手机。',
  pushError:'投递中断，请检查通知权限，必要时重新配对。',routing:'选择哪些通知推送到手机。具体提醒时间请在各功能内设置。',duplicate:'待办推送可能与苹果日历提醒重复。',
  task:'任务',todo:'待办',habit:'习惯',automation:'自动化',workflow:'工作流',other:'其他',
  growth: '成长', expense: '资产',
  title: '收件箱', description: '查看各应用的提醒与月度账单', unreadCount: '{count} 条未读',
  empty: '收件箱暂无通知', loading: '正在加载通知', unavailable: '收件箱加载失败，请重试连接',
  retry: '重试', markRead: '标为已读', markAllRead: '全部已读', read: '已读', unread: '未读', ignore: '忽略',
  ignoreTitle: '忽略这条通知？', ignoreHelp: '将其标为已读，并静音同一来源标识的后续更新',
  cancel: '取消', close: '关闭', open: '打开', openFailed: '目标暂不可用，请打开对应应用后重试',
  saveFailed: '尚未确认更新结果，请重试原操作', previous: '上一页', next: '下一页', pageCount: '第 {start}–{end} 条，共 {total} 条',
}
