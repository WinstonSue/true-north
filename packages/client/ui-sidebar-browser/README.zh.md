---
description: "右侧 Sidebar 浏览器 tab：在 sandbox 中访问 HTTP(S) 页面，包括 loopback 服务。"
kind: "package-reference"
---

# @deepseek-ai/dsh-client-ui-sidebar-browser

[English](README.md) | 中文

## 概述

在独立的右侧 Sidebar tab 中浏览 HTTP(S) 页面，包括 loopback 服务。Web 使用 iframe 和应用维护的 history；Desktop 使用 Electron `WebContentsView`、原生导航 history 和保活页面。Desktop 的网站登录在项目间共享，并按站点有效期规则跨应用重启保留。本包不会向被访问内容注入 Electron 或 Node 能力。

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

Browser 在 Web profile 中默认禁用，在 Desktop 中默认启用。Web 用户可通过 profile patch 启用随附条目。可以从右侧 Sidebar guide 打开 **浏览器**并输入 HTTP(S) URL。Chat 的[链接偏好](../ui-chat/README.zh.md)选择**应用内侧边栏**时，HTTP(S) 链接会在此打开。不带 scheme 的主机名会补全为 HTTPS。公共目标与 loopback 目标使用相同的默认 sandbox。每次 guide 操作或委托到此的消息链接操作都会创建一个新的 Browser tab。

### 何时选择

当 Web 页面需要保留在当前 Session 旁时，选择 Browser。本地文件使用 [Document Preview](../ui-sidebar-documentpreview/README.zh.md)；站点拒绝 iframe 嵌入或需要本包不授予的浏览器 capability 时，使用明确的外部浏览器操作。

### 最小配置

本包没有插件配置字段。Web profile 通过其 profile patch 启用随附条目：

```yaml
- id: ui-sidebar-browser
  disabled: false
```

Client 插件可以调用 `ctx.sidebarRight.openTab('browser', { params: { url } })` 打开 tab。可选 URL 会在导航前接受与地址栏输入相同的校验。

命令 `browser.new` 在焦点停靠分栏打开独立浏览器页，替换开始页并保留已有内容页。从聊天区或浮动内容页触发时，使用活动停靠分栏。桌面默认键在 macOS 上为 Cmd+T，在 Windows 上为 Ctrl+T；Windows 和 macOS Web 使用[快捷键服务的平台默认值](../shortcuts/README.zh.md)；Linux Web 默认不绑定此命令。开始页按钮使用蓝色地球图标，并在按钮内显示有效快捷键，不额外弹出重复提示。

工具栏提供后退、前进、刷新、前往和在系统浏览器中打开。Web 还提供逐 tab sandbox 开关；关闭它是临时选择，并会显示灰字、琥珀色底的警告。Desktop 显示观察到的页面标题。重启后，Browser 展示保存的标题和 URL；只有点击恢复或刷新才打开该地址。

-----

启用[全局工作台](../ui-sidebar-right/README.zh.md#the-expand-button)后，浏览器及其网页实例由窗口持有。切换主页面、切换会话和收起工作台时，网页保持加载。关闭窗口时结束该标签的浏览历史。

<a id="understand-the-implementation"></a>
## 了解实现

<details>
<summary>实现细节——点击展开</summary>

### 协议策略

地址解析器接受 HTTP 与 HTTPS，包括 loopback 目标。`file:` URL、脚本/data/blob 输入、内嵌凭据、DSH 应用自身 origin 和畸形地址会被拒绝。本地文件由 Document Preview 负责渲染。

### Iframe 载体

Web 默认使用 `sandbox="allow-scripts allow-forms allow-same-origin allow-popups allow-popups-to-escape-sandbox"`。frame 没有直接的下载或顶层导航 flag。popup 会脱离 sandbox；在 Web 中，逃逸的 popup 会保留 opener，并可以导航顶层应用。被访问的 origin 可以使用自身 Cookie 与 Web storage，但跨域目标无法读取 DSH DOM、storage 或 API 响应。iframe 不发送 referrer，也不添加包自有的 Permissions Policy，因此浏览器默认策略与用户授权生效。toolbar 可以为当前 tab occurrence 移除 sandbox；该选择不持久化。未受 sandbox 约束的页面可以按浏览器 activation 规则导航顶层应用，并使用下载、模态对话框和输入锁定。本包不代理或探测远程页面。

Web 记录 toolbar 提交和 typed tab 打开。导航状态机把每个受控 revision 的第一次 iframe load 视为已知，把后续 load 视为页面已经变化到不可读取 URL 的证据。进入 unknown 状态后，地址会显示标记，后退、前进和外部打开会禁用，刷新则返回最后一个受控 URL。body 重挂载时会重新加载应用最后已知的 URL，并且仅在尚无受控目标时使用可选初始 URL。不产生 iframe load 的 History API 与 fragment 变化仍不可见。iframe `error` event 会显示临时加载失败 notice，直到下一个受控加载，但不会改变 URL history。

### 原生 reader

Desktop 主进程通过可撤销注册提供固定 reader 实现。插件以稳定条目 id 向根作用域的 `sidebar.browser.toolbar.action` 列表添加操作。移除 Browser 声明时会撤销工具栏消费者。工具栏在选中的可见文档加载完成后提供观察到的网址和标题。原生读取接受已注册的 reader 标识和 JSON 输入。Web iframe 载体不提供原生 reader。隐藏保活 body 会立即取消其读取作用域，guest 继续保留。

主进程在异步操作前后校验窗口 owner、批准的 lease、已挂载主 guest 和文档代次。重载同一 URL 也会改变代次。可信提取代码在专用 isolated world 中运行，并在读取替换后的文档前拒绝执行。reader 可以通过该 guest 会话进行受限图片 GET；Cookie 和任意响应内容不会进入 Client 协议。移除 reader 会停止准入、取消并等待在途读取清理。

### Controller

每个 tab 的 `BrowserController` 负责地址校验、命令和显式恢复。`BrowserFrame` 提供与载体无关的导航状态；iframe 提供方维护自身 history，Desktop 提供方接收有序的主进程导航观察。`BrowserPresentation` 挂载内容舞台。Slot injection 提供 `useBrowserState` 和普通 callback，React body 不接收 provider 对象或 observable。

`browser/` 负责工具栏、标签页控制器和导航持久化。`iframe/` 与 `electron/` 各自负责导航和 DOM 呈现，页面接口集中在 `contract/`。Client 的 `apply.ts` 将两种实现接到标签页控制器，并提供共用的初始状态、地址校验和原生导航检查点回调。

Desktop 主进程创建隐藏的 `WebContentsView` 页面，校验其租约，并执行导航和权限策略。所有 Browser 页面共用持久化的 `persist:embedded-browser` 会话，与应用主页面和 Platform 会话分离。该会话使用当前运行时的 Chromium User-Agent，保留实际操作系统与 Chromium 版本，并移除应用和 Electron 产品标记。preload 暴露限定范围的导航、呈现、截图和 reader 操作。共享声明通过标准 `/types` 出口配合 `import type` 引入；Host 与 Client 使用独立 tsconfig 编译。Desktop Browser tab 保留 Sidebar body；重新挂载舞台只改变呈现，不销毁页面。

窗口级协调器测量 Browser 舞台，并观察带标记的浮层、浮动顺序和布局手势。窗口缩放时，协调器保留可视区域宽高的小数部分，避免误隐藏紧贴窗口边缘的网页。主进程将 CSS 矩形换算为原生内容坐标，并将有序呈现批次与读取准入一起更新。遮挡或布局手势会立即隐藏原生页面；DOM 舞台用内存截图占位，直到页面可以重新显示。截图回包会校验租约、URL 和文档 epoch。隐藏页面保留表单、滚动位置和 history；关闭 tab 时排空 reader 并销毁原生页面，但不清除共享的网站存储。

页面刷新快捷键调用工具栏使用的同一重载操作。其 Tooltip 和 ARIA 组合随有效绑定更新。工具栏操作提示位于 Browser 舞台上方，优先放在控件上方，其次放在控件旁边。提示避开所有 Browser 舞台，原生网页在悬停或键盘聚焦时保持可见。Desktop 校验原生页面焦点，并通过匹配的可见 Browser 舞台和租约路由有效快捷键。Web 保留浏览器专用组合。

</details>

-----

<a id="further-exploration"></a>
## 延伸阅读

- [右侧 Sidebar](../../../docs/subsystems/sidebar-right.zh.md)——tab composition、导航与生命周期。
- [Document Preview](../ui-sidebar-documentpreview/README.zh.md)——本地源码、Markdown、图片、HTML 与 PDF 渲染。
- [Sidebar Browser 决策](../../../.agents/notes/implemented/feature/2026-09-16-sidebar-browser.zh.md)——iframe 行为与 controller 所有权。
- [Desktop Browser 决策](../../../.agents/notes/implemented/architecture/2026-12-01-native-desktop-browser-views.zh.md)——原生页面所有权、呈现与持久网站会话。

-----

<a id="model-experience"></a>
## 模型体验

无。Browser tab 是用户侧呈现状态，不注册工具、prompt section 或 Session event。

#### KV Cache 影响

无；浏览内容不进入模型请求。

## 已知限制与延期工作

<a id="known-limitations-and-deferred-work"></a>

隔离策略有意放弃部分浏览器兼容性：

- 很多站点拒绝 iframe 嵌入，或需要默认 sandbox 不向 frame 授予的下载与顶层导航。HTTPS 应用还可能按 mixed-content 策略阻止公共 HTTP 页面。关闭 sandbox 会用自身限制换取兼容性，但不会绕过 mixed-content 或 private-network 策略。未受 sandbox 约束的 frame 可以按浏览器 activation 规则导航顶层应用，并使用下载、模态对话框和输入锁定。该模式不会按 Browser tab 隔离被访问 origin 的 Cookie，也无法阻止 iframe 内页面自行选择后续 URL。
- 在 Web 中，逃逸出 sandbox 的 popup 会保留 opener，并可以通过该链导航顶层应用。Desktop 会单独处理 popup 创建。
- 后续 iframe load 能表明发生了导航，但无法给出新的跨域 URL。History API 与 fragment 变化可能仍不可见；状态变成 unknown 后，Web 的后退与前进不可用。
- 出于安全原因，浏览器会隐藏很多 iframe 失败：DNS、TLS、mixed-content、CSP 与 `X-Frame-Options` 失败可能触发 `load`，也可能不提供可操作 event，而不是触发 `error`。加载失败 notice 只能作为 best-effort 提示。
- 只要 tab 仍在 Sidebar 布局中，保存的标题和 URL 就会跨刷新与插件卸载保留。关闭 tab 会删除其检查点。重启恢复不恢复页面内存、未保存的表单或 Chromium history 栈。
- 本地文件会被拒绝，并继续由 Document Preview 负责。
- Desktop 项目共用网站账号；退出网站登录会影响所有项目。网站自身的有效期规则仍然生效。遮挡或布局手势期间显示的截图不可交互。guest 权限、下载与原生 popup 均被拒绝；通过检查的 HTTP(S) popup 请求会打开 Sidebar tab。Host 地址过滤不是通用私网或 DNS-rebinding 防火墙。

<a id="dev-note"></a>
### 开发备注

<details>
<summary>维护者工作上下文——点击展开</summary>

无。

</details>
