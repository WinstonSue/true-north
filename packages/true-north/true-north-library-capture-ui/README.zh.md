---
description: "审阅选中桌面 Browser 的冻结采集快照，确认后将完整文章和受限图片保存到 Library。"
kind: package-reference
---

# @deepseek-ai/dsh-true-north-library-capture-ui

[English](README.md) | 中文

## 概述

审阅选中桌面 Browser 的冻结采集快照，确认后将完整文章和受限图片保存到 Library。

## 目录

- [使用本包](#use-this-package)
- [了解实现](#understand-the-implementation)
- [延伸阅读](#further-exploration)
- [模型体验](#model-experience)
- [已知限制与延期工作](#known-limitations-and-deferred-work)
- [开发备注](#dev-note)

-----

<a id="use-this-package"></a>
## 使用本包

在选中的浏览器工具栏选择**收藏网页**，将当前网页的标题和网址保存到资料库。已收藏的网址保留原有记录。结果未知时，**重试上一次收藏**会原样提交上一次请求，切换标签页后也可重试。

使用选中桌面 Browser 工具栏中的 Library 采集操作。该操作通过 Browser 现有登录会话读取当前网页中的文章，然后打开唯一审阅页。需要登录或无可读正文的页面会显示提示。确认审阅内容后保存文稿。

审阅页展示冻结的来源 URL、采集时间、完整文章内容、已采集图片数量，以及每个失败图片的 URL 和原因。失败图片保留远端引用。确认保存后，系统才向 Library 提交审阅过的文稿和成功图片。关闭或切换 Browser 不会替换该冻结快照。

保存结果未知时，系统保留完全相同的命令标识和提交内容。重试发送同一个请求，离开再打开审阅页也保持不变。结果明确前禁用丢弃。打开已保存的 Library 文稿后，可从工具栏采集下一页。打开失败时，可在审阅页重试打开已保存的文稿。

在选中的桌面 Browser 播放视频，选择**采集视频**。审阅页显示后台进度，校验完成后显示时长和文件大小。填写标题、选择文件夹并确认保存。开始下载后可以暂停播放或离开原网页，也可以在审阅页取消下载或丢弃未保存的文件。

-----

<a id="understand-the-implementation"></a>
## 了解实现

<details>
<summary>实现细节——点击展开</summary>

原生根 store 随唯一主区域审阅页注册，然后才注册工具栏消费者。已提交保存请求的生命周期独立于 Browser occurrence。卸载时先移除工具栏消费者，再释放根注册。

Desktop 注册固定 Library reader。Browser 负责 guest 授权、选中可见状态准入、文档代次和隔离执行。reader 通过同一 guest 会话获取提取识别出的图片，逐跳校验重定向及真实图片签名，并应用当前 Library 的字节和数量限制。通用采集的跨源图片保留为远端引用。凭据始终保留在 Chromium 中。

</details>

-----

<a id="further-exploration"></a>
## 延伸阅读

- [Browser](../../client/ui-sidebar-browser/README.zh.md) — 原生 reader 所有权和取消行为。
- [Library](../true-north-library/README.zh.md) — 支持的提取规则及文稿持久化。

-----

<a id="model-experience"></a>
## 模型体验

无，因为采集和确认均为用户显式操作，不注册 Agent 工具、提示词或 Session 事件。

#### KV Cache 影响

无。

## 已知限制与延期工作

<a id="known-limitations-and-deferred-work"></a>

- 采集需要原生桌面 reader。Web iframe 页面及未提供该 reader 的桌面版本无法暴露文档内容。
- 切换选中项、重载页面或释放 guest 会取消待定的文章提取和视频来源识别。已冻结的文章审阅和已开始的视频下载保持可用。
- 审阅状态和保存结果未知状态在当前 renderer 中跨面板重挂载保留。应用重启不会恢复未保存的审阅快照；已提交的 Library 文稿保持持久化。
- 超出限制、传输失败或未通过 MIME/签名校验的图片保留远端引用。审阅页会在确认前报告这些失败。
- 视频采集支持未加密且有完整时长的 MP4，以及已合轨的 MPEG-TS 或 fMP4 HLS。HLS 需要匹配的完整清单和连续时间轴。直播、加密媒体、DASH、独立音轨和 iframe 播放暂不支持。无法确认来源时，可以重载并开始播放后重试。

<a id="dev-note"></a>
### 开发备注

<details>
<summary>维护者工作上下文——点击展开</summary>

仍需在真实 Electron 中验收选中 guest 的认证读取、隔离提取及窄窗口交互。定向源码测试和包编译不能证明这些平台运行结果。

</details>
