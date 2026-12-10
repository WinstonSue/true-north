# Agent Note: Desktop 原生浏览器页面

Status: implemented

[English](2026-12-01-native-desktop-browser-views.md) | 中文

## Problem

Desktop Browser 页面需要在 Sidebar 舞台改变位置或可见性时保留表单、滚动位置和 Chromium history。页面生命周期必须属于 tab occurrence，而不是 DOM 挂载。原生页面还需要与菜单、对话框、浮动面板和布局手势明确协调，因为 DOM 层叠无法覆盖原生 View。

网站账号属于应用级浏览状态。要求每个项目单独登录、退出应用后丢弃登录，与选定的共享持久浏览行为不符。

## Decision

Desktop 主进程为每个已批准的浏览器租约创建一个隐藏的 `WebContentsView`。导航观察、权限、原生输入和销毁由该租约持有。渲染侧接收有序导航快照，只发送固定的导航、呈现、截图和 reader 操作，不能传入脚本、Electron 对象、分区或原生 target 标识。应用主窗口不启用 webview 标签。

所有页面共用应用自身 user-data 目录中的 `persist:embedded-browser` Session。Cookie 有效期仍由站点决定。关闭页面不会清除网站存储。应用和 Platform 认证使用单独的 Session。已有临时分区不会复制到持久账号。已保存 tab 的地址、标题和显式恢复行为保持不变。

Browser 持有的协调器属于 Client 插件的窗口生命周期。它测量所有已挂载舞台，并观察明确的浮层和手势标记。每个呈现批次包含 revision、原生页面矩形、可见性、遮挡、交互阻断、顺序和活动租约。主进程校验 owner 与租约，使用 owner 的 zoom factor 换算 CSS 像素，将矩形限制在内容区域，并从同一份呈现事实更新读取准入。几何更新不依赖遮挡状态发生变化。

请求遮挡截图前先隐藏原生页面。截图只是在内存中保留的不可交互占位，不控制可见性。租约、URL、epoch 和请求代次检查会丢弃过期回包。截图失败时保留有效旧图或舞台背景。隐藏获焦页面时将焦点交回 owner；恢复显示不请求焦点。更高优先级的 Platform 与更新 View 保持在 Browser 页面之上，并阻断其输入和 reader。

Sidebar 保留现有的 body 与 Session-reference 所有权。舞台卸载只撤销呈现。occurrence 取消、插件结束或 owner 结束时，停止准入，取消读取和截图，移除输入路由，排空 reader，移除原生 View 并关闭其 WebContents，等待原生销毁完成。已接收的视频下载保留独立的应用级生命周期和网站 Session。

原生快捷键通过既有 `frameName` 传输字段中的租约定位可见 Browser 舞台。快捷键包不导入 Browser 类型，保留依赖方向。主进程检查真实原生焦点；preload 与 Client 拒绝已卸载、已隐藏的舞台和过期快捷键 revision。

运行时的 Chromium User-Agent 移除应用和 Electron 产品标记，保留实际平台与内核版本。这与原生载体的选择相互独立。Session 权限、下载、HTTP 认证提示、特权 scheme 和应用 Host 请求保留原有限制；通过检查且没有 POST body 的 HTTP(S) popup 请求会打开新的 Sidebar tab。

只有已认证的应用主窗口顶层 frame 可以申请租约。主进程固定原生页面偏好：保留 sandbox、context isolation 与 Web security，禁用 Node 集成、guest preload、嵌套 webview、插件、不安全内容、对话框与拖拽导航。网站 Session 不注册应用协议，也不继承已认证的 Host 转发。原生页面管理不提供自动化 provider 或调试端点；未来自动化需要已认证且限定 target 范围的 broker。

本决策替代[保活 webview 记录](../../archived/feature/2026-09-20-desktop-browser-webview.md)中的载体与存储选择。[Sidebar 保活决策](2026-09-20-sidebar-retained-tab-layout.zh.md)继续负责稳定 tab 布局和 Session reference。

## Alternatives considered

**保留 DOM webview。** 稳定祖先可以避免断连，但页面所有权与创建仍然依赖嵌入标签。原生所有权可以明确控制创建、焦点和销毁，同时保留相同的 Sidebar 舞台模型。

**所有 tab 复用一个原生页面。** 导航会替换其他 tab 的页面内存与 history。共享网站存储不代表共享页面实例。

**保留临时或项目专属会话。** 这些策略要求重复登录，或在项目间使用独立的网站账号。选定的产品行为是应用内共用一个持久网站账号，并明确放弃项目隔离。

**将原生页面置于 DOM 浮层之上。** CSS z-index 无法把菜单放到原生子 View 之上。隐藏相交页面并渲染截图，可以保留既有菜单、对话框和浮动行为，而无需把它们迁移到另一套原生渲染系统。

**原样复制旧单舞台控制器。** 一个活动 tab、矩形和遮挡标志无法表达多个停靠或浮动页面。按租约呈现并由窗口持有观察器，可以在多个独立页面间共享浮层观察。

## Consequences

除原生页面生命周期外，应用还负责几何同步与截图失效。浮层 owner 在实际面板上发布稳定标记；布局 owner 标记活动手势和回弹动画。观察器、窗口监听器和 callback 均有明确 disposer。正确性不依赖固定延时重试或永久逐帧循环。

隐藏页面保留内存，也可能继续网络活动。目前没有空闲淘汰策略。退出网站登录会影响所有项目；尚未过期的持久登录可以跨应用重启保留。网站权限和原生 popup 支持属于独立能力。

原生 View 的对齐、焦点、遮挡和存储保留需要真实 Electron 验证。bridge 或 iframe 的单元观察不能证明这些结果。升级步骤见 [Desktop Browser 会话指南](../../../../docs/upgrade-guide/v0.2.2-rc.2/desktop-browser-session/guide.zh.md)。
