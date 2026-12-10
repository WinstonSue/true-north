/** Locale-owned native capture review and uncertain-save outcomes. */
export const en = {
  bookmark: 'Bookmark page', bookmarkSaving: 'Saving bookmark', bookmarkRetry: 'Retry previous bookmark save',
  bookmarkSaved: 'The page was bookmarked.', bookmarkExisting: 'The page is already bookmarked.',
  bookmarkUnknown: 'The bookmark result is unknown. Retry the previous save from the Browser toolbar.',
  bookmarkRefused: 'Library could not bookmark this page. Check its address and title.',
  capture: 'Capture to Library', review: 'Review capture', stop: 'Stop capture', reading: 'Reading selected page',
  title: 'Review Library capture', source: 'Captured source', frozen: 'This is a captured snapshot. The Browser may now show another document.',
  empty: 'Capture a web page from the selected Browser to review it here.',
  images: 'Images saved offline: {count}', failures: 'Images kept as remote references: {count}',
  bytes: 'Complete capture: {count} bytes', content: 'Captured Markdown',
  save: 'Confirm and save', retry: 'Retry unchanged save', discard: 'Discard capture', library: 'Open Library',
  saved: 'The document was saved.', openSaved: 'Open saved document',
  unknown: 'The save result is unknown. Keep this snapshot and retry the unchanged request.',
  failed: 'The page could not be captured. Retry from the selected Browser.',
  limitsFailed: 'Library limits could not be read. Retry without changing the selected page.',
  inactive: 'Select a visible native Browser page before capturing.',
  unsupported: 'This page has no supported Library extraction rule.',
  blocked: 'This page requires login or refused access. Complete it in Browser before capturing again.',
  noContent: 'The capture contains no readable article. Return to Browser and retry after it finishes loading.',
  limit: 'The complete capture exceeds Library limits. No document was saved.',
  invalid: 'The captured document was refused. Discard it and capture the page again.',
  navigation: 'The saved document could not be opened. Its save receipt is retained; try opening it again.',
  'unsupported-url': 'Unsupported image URL', 'cross-origin': 'Image hosted on another origin',
  redirect: 'Image redirect refused', http: 'Image request failed',
  mime: 'Resource is not an image', 'invalid-image': 'Image bytes were refused',
  'byte-limit': 'Image exceeds the remaining byte budget', 'count-limit': 'Image count limit reached', network: 'Image could not be read',
  captureVideo: 'Capture video', reviewVideo: 'Review video capture', videoReading: 'Identifying the video',
  videoDownloading: 'Downloading the complete video', videoVerifying: 'Checking the video',
  videoProgress: '{size} downloaded', videoTitle: 'Video title', videoFolder: 'Save in folder', videoUnfiled: 'Unfiled',
  videoDuration: 'Duration {duration}', videoSize: 'File size {size}', videoCancel: 'Cancel download',
  videoEmpty: 'Play a video in Browser and select Capture video.', videoSaved: 'The video was saved.',
  videoOpenSaved: 'Find video in Library', videoSaveUnknown: 'The save result is unknown. Retry the same save.',
  videoFolderMissing: 'This folder no longer exists. Select another folder and save again.',
  videoSaveRejected: 'The Library refused this save. Check the title and folder, then retry.',
  videoNoPlayer: 'Play a video in the selected Browser page and try again.',
  videoAmbiguous: 'Several possible videos were found. Play one video and try again.',
  videoEncrypted: 'This video is encrypted and cannot be captured.',
  videoLive: 'Capture requires a complete on-demand video.',
  videoUnsupported: 'This video uses a format or player that capture does not support.',
  videoSourceUnavailable: 'The video source could not be identified. Reload the page, play the video, and try again.',
  videoAuth: 'The media server refused access. Sign in to the site again in Browser and retry.',
  videoNetwork: 'The video source could not be read. Check your connection and try again.',
  videoIncomplete: 'The full video could not be verified. Try playing it again before capturing.',
  videoLimit: 'This video exceeded the capture size or time limit.',
  videoStorage: 'Video capture could not use local storage. Check available disk space and retry.',
  videoUnavailable: 'Video capture is unavailable. Reopen Browser and try again.',
  videoNavigation: 'The video was saved. Try finding it in Library again.',
} as const
/** Shared capture dictionary keys. */
export type CaptureLocaleKey = keyof typeof en
/** Chinese capture labels paired with English keys. */
export const zh: Record<CaptureLocaleKey, string> = {
  bookmark: '收藏网页', bookmarkSaving: '正在收藏网页', bookmarkRetry: '重试上一次收藏',
  bookmarkSaved: '网页已收藏', bookmarkExisting: '网页已收藏过',
  bookmarkUnknown: '收藏结果未知，可从浏览器工具栏重试上一次收藏',
  bookmarkRefused: '无法收藏此网页，请检查网址和标题',
  capture: '采集到 Library', review: '审阅采集内容', stop: '停止采集', reading: '正在读取选中页面',
  title: '审阅 Library 采集内容', source: '采集来源', frozen: '这是已冻结的采集快照，Browser 当前可能已显示其他文档',
  empty: '请从选中的浏览器标签页采集网页，再在此审阅',
  images: '已取得离线图片：{count}', failures: '保留远端引用的图片：{count}',
  bytes: '完整采集：{count} 字节', content: '采集的 Markdown',
  save: '确认并保存', retry: '原样重试保存', discard: '放弃采集内容', library: '打开 Library',
  saved: '文稿已保存', openSaved: '打开已保存文稿',
  unknown: '保存结果未知，请保留此快照并原样重试请求',
  failed: '暂时无法采集此页面，请从选中的 Browser 重试',
  limitsFailed: '暂时无法读取 Library 限额，请保持选中页面后重试',
  inactive: '请先选中可见的原生 Browser 页面再采集',
  unsupported: '此页面没有支持的 Library 提取规则',
  blocked: '此页面需要登录或拒绝访问，请先在 Browser 完成处理再重新采集',
  noContent: '采集内容中没有可读正文，请返回 Browser，等待页面加载后重试',
  limit: '完整采集内容超过了 Library 限额，未保存文稿',
  invalid: '采集文档被拒绝，请放弃此快照并重新采集',
  navigation: '暂时无法打开已保存文稿，保存凭据仍保留，请重试打开',
  'unsupported-url': '图片网址不受支持', 'cross-origin': '图片来自其他站点',
  redirect: '图片跳转被拒绝', http: '图片请求失败',
  mime: '资源不是图片', 'invalid-image': '图片字节被拒绝',
  'byte-limit': '图片超过剩余字节限额', 'count-limit': '已达到图片数量限额', network: '暂时无法读取图片',
  captureVideo: '采集视频', reviewVideo: '审阅视频采集', videoReading: '正在识别视频',
  videoDownloading: '正在下载完整视频', videoVerifying: '正在校验视频',
  videoProgress: '已下载 {size}', videoTitle: '视频标题', videoFolder: '保存到文件夹', videoUnfiled: '未分类',
  videoDuration: '时长 {duration}', videoSize: '文件大小 {size}', videoCancel: '取消下载',
  videoEmpty: '在 Browser 中播放视频，再选择「采集视频」', videoSaved: '视频已保存',
  videoOpenSaved: '在资料库中定位视频', videoSaveUnknown: '保存结果未知，请原样重试保存',
  videoFolderMissing: '此文件夹已不存在，请选择其他文件夹后再保存',
  videoSaveRejected: '资料库拒绝了这次保存，请检查标题和文件夹后重试',
  videoNoPlayer: '请在当前 Browser 页面播放视频后重试',
  videoAmbiguous: '发现多个可能的视频来源，请只播放一个视频后重试',
  videoEncrypted: '此视频已加密，无法采集',
  videoLive: '仅支持有完整时长的点播视频',
  videoUnsupported: '此视频格式或播放器暂不支持采集',
  videoSourceUnavailable: '无法确认视频来源，请重载页面并重新播放后重试',
  videoAuth: '媒体服务器拒绝访问，请在 Browser 中重新登录网站后重试',
  videoNetwork: '无法读取视频来源，请检查网络后重试',
  videoIncomplete: '无法校验完整视频，请重新播放后再采集',
  videoLimit: '视频超过了采集大小或时间限制',
  videoStorage: '视频采集无法使用本地存储，请检查磁盘空间后重试',
  videoUnavailable: '视频采集暂不可用，请重新打开 Browser 后重试',
  videoNavigation: '视频已保存，请重试在资料库中定位',
}

/**
 * Route capture failures to localized recovery notices.
 * @param code - Worker failure identity.
 * @returns Notice describing the user's next action.
 */
export function videoFailureMessage(code: string): CaptureLocaleKey {
  switch (code) {
    case 'LIBRARY_VIDEO_NO_PLAYER': return 'videoNoPlayer'
    case 'LIBRARY_VIDEO_AMBIGUOUS': return 'videoAmbiguous'
    case 'LIBRARY_VIDEO_ENCRYPTED': return 'videoEncrypted'
    case 'LIBRARY_VIDEO_LIVE': return 'videoLive'
    case 'LIBRARY_VIDEO_UNSUPPORTED': return 'videoUnsupported'
    case 'LIBRARY_VIDEO_SOURCE_UNAVAILABLE': return 'videoSourceUnavailable'
    case 'LIBRARY_VIDEO_AUTH': return 'videoAuth'
    case 'LIBRARY_VIDEO_NETWORK': return 'videoNetwork'
    case 'LIBRARY_VIDEO_INCOMPLETE': return 'videoIncomplete'
    case 'LIBRARY_VIDEO_LIMIT': return 'videoLimit'
    case 'LIBRARY_VIDEO_STORAGE': return 'videoStorage'
    default: return 'videoUnavailable'
  }
}
