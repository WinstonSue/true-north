---
description: "说明 Harness checkout 与桌面应用的模型上下文，同时保留已识别的早期会话提示词。"
kind: "package-reference"
---

# @deepseek-ai/dsh-harness-dev-context

[English](README.md) | 中文

## 概述

本插件告诉智能体 Harness 实现 checkout 的位置，以及“this app”等指代与桌面应用的关系。固定提示词说明与运行时上下文中的当前 checkout 路径和 `dsh-app://app` 来源分开。包含已识别早期带值段落的会话会逐字保留这些段落。

## 目录

- [使用此包](#use-this-package)
- [理解实现](#understand-the-implementation)
- [进一步探索](#further-exploration)
- [模型体验](#model-experience)
- [已知限制与延期工作](#known-limitations-and-deferred-work)
- [开发备注](#dev-note)

-----

<a id="use-this-package"></a>
## 使用此包

当智能体需要检查或扩展运行中的 Harness checkout 时，将 `@deepseek-ai/dsh-harness-dev-context` 挂载为开发上下文条目。它不接受配置，需要 `systemPrompt` 和 `sessionProjections`，不读取监听地址或 Web 应用服务。不希望请求携带此开发上下文时，省略或禁用该条目。

### 模型得到什么

两个系统提示词章节区分实现 checkout 与工作目录，并说明当前界面是桌面应用。两行运行时上下文给出本包上方四层目录的安装根，以及固定的桌面来源。客户端插件和渲染资源的开发说明指向桌面启动器；Host 变化需要重新构建并重启。

### 早期版本的会话

当最新的非空系统提示词包含已识别的早期段落，且其中嵌有 checkout 路径或 Web URL 时，该章节保留已准入的完整段落，包括旧值。运行时上下文仍报告当前 checkout 与桌面来源。已识别固定措辞之外的文本使用当前说明。

-----

<a id="understand-the-implementation"></a>
## 理解实现

<details>
<summary>实现细节——点击展开</summary>

[`插件入口`](src/index.ts)先注册仅供 Host 使用的 `harnessDevLegacyPrompt` 会话投影，再贡献提示词章节和运行时上下文。投影保留已提交非空 `system/message` 记录中的已识别段落。章节提供方通过 `AssembleContext.agent` 读取当前会话的投影状态；没有智能体的组装使用当前说明。释放插件时移除所有注册。

持久化章节名 `app:web-surface` 继续作为桌面定位和早期会话匹配的键，不表示存在 HTTP 页面或独立 Web 应用。

</details>

-----

<a id="further-exploration"></a>
## 进一步探索

- [会话投影](../../../docs/subsystems/session-projection.zh.md)——按会话恢复的状态。
- [系统提示词](../../../docs/subsystems/system-prompt.zh.md)——章节与运行时上下文快照。
- [桌面应用](../../../apps/desktop/README.zh.md)——渲染资源与 Host 开发。

-----

<a id="model-experience"></a>
## 模型体验

### Harness checkout 与桌面应用

#### 模型看到什么

两个固定系统提示词段落和两行运行时上下文。包含已识别早期带值段落的会话使用其已准入文本，替代下方对应的提示词段落。

##### 系统提示词段落

```markdown
The runtime context names the DeepSeek Harness implementation checkout. The checkout location and current working directory are separate values and may differ; never infer the working directory from the checkout path. Use pwd to determine the current working directory. Use this checkout only to inspect or extend DSH itself.

You are interacting with the user through the DeepSeek Harness desktop application. When the user refers to "this page", "this GUI", or "this app" without naming another target, they mean this application. The desktop provides no implicit DOM or screenshot context. Use pnpm run dev:desktop from this checkout to rebuild client plugins and renderer assets during development. Rebuild and restart the desktop application after Host changes.
```

##### 运行时上下文行

```markdown
Current DeepSeek Harness implementation checkout: "<installation root>".

Current DeepSeek Harness desktop GUI origin: "dsh-app://app".
```

#### Token 影响

本插件贡献两个提示词段落，以及每份运行时上下文快照中的两行文本。checkout 与桌面来源不变时不增加新快照；checkout 改变时追加更新后的快照。

#### KV Cache 影响

当前提示词说明独立于 checkout 路径和监听端口。checkout 改变时追加运行时上下文，不替换该提示词前缀。已识别早期段落保留已准入的字节；其他说明变化遵循正常系统提示词更新行为。

## 已知限制与延期工作

<a id="known-limitations-and-deferred-work"></a>

- **仅匹配已识别段落**——兼容匹配覆盖固定的早期带值措辞，不覆盖任意历史提示词。其他提示词变化在不支持历史内更新的路由上仍可能替换已记录的系统提示词。
- **早期值保留**——早期段落保留已准入的 checkout 路径或 Web URL；仅运行时上下文标识当前值。
- **可选运行时上下文**——禁用可选运行时上下文的角色设定可能保留指向 checkout 值的章节，而其请求不包含该值。完整角色设定也可替换这些章节。
- **桌面定位**——固定应用来源为 `dsh-app://app`；在其他应用中挂载本插件仍会贡献桌面专用说明。

<a id="dev-note"></a>
### 开发备注

<details>
<summary>维护者的工作上下文——点击展开</summary>

无。

</details>
