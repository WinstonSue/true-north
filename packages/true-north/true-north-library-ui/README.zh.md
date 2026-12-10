---
description: "通过内置资料库页面整理书签与采集文稿，审阅明确编辑及批量选择，保留结果不确定的提交以便原样重试，并在确认前编辑 AI 书签建议。"
kind: package-reference
---

# @deepseek-ai/dsh-true-north-library-ui

[English](README.md) | 中文

## 概述

通过内置资料库页面整理书签与采集文稿，审阅明确编辑及批量选择，保留结果不确定的提交以便原样重试，并在确认前编辑 AI 书签建议。

## 目录

- [使用本包](#use-this-package)
- [理解实现](#understand-the-implementation)
- [进一步探索](#further-exploration)
- [模型体验](#model-experience)
- [已知限制与待办工作](#known-limitations-and-deferred-work)
- [开发备注](#dev-note)

-----

<a id="use-this-package"></a>
## 使用本包

True North 客户端组合将此浏览器插件与 Library Remote API、业务确认界面一同挂载。从侧栏“插件”打开资料库，可搜索元数据、按类型或包含后代的文件夹筛选、添加仅含网址的书签、移动所选版本，以及阅读可用 Markdown 文稿。“打开网页”会在工作台浏览器的新标签页打开来源网址。文稿的本地打开与文件定位由 Host 能力决定。

从会话打开资料库记录时，工作台显示该记录的当前详情。选择“编辑”可修改书签、文件标题或文件夹。工作台单独保留审阅草稿，保存后刷新记录。

页面在进入、刷新及窗口重新获得焦点时发现受管理目录中的 Markdown。补录失败会单独显示，不会覆盖已审阅或结果不确定的命令。

选择**视频**筛选已采集的 MP4。通过**播放视频**在默认播放器中打开本地视频，也可以在文件管理器中定位文件。移除视频条目会保留文件。

此插件没有配置字段。所有产品文案由中英文词典提供。共享确认工作台复用相同的书签字段编辑器，只有外层确认操作会采纳建议。

-----

<a id="understand-the-implementation"></a>
## 理解实现

<details>
<summary>实现内部细节 — 点击展开</summary>

资源链接先核对当前条目，再定位其文件夹或类型并高亮对应行。定位会保留尚未明确结果的表单和命令。关联本地文稿时，页面读取已登记选项并保留书签和文稿的审阅版本。

框架资源通过流传递已提交元数据。渲染器所属存储在主入口重新挂载后仍保留已审阅版本和准确的待定命令。响应不确定时，已提交值保持不变，直到重试明确结果。冲突后必须显式重新加载才能再次决策。删除文件夹与移除文稿会在提交前说明物理文件保留规则。

Markdown 阅读器通过原生文稿 API 显示校验通过的本地图片，并在正文旁报告图片读取、解码和限额问题。切换或关闭文稿会取消读取并释放其 Blob URL；内容变化后需要重新加载整篇文稿。

</details>

-----

<a id="further-exploration"></a>
## 进一步探索

- [Library 存储](../true-north-library/README.zh.md)
- [业务确认](../true-north-business/README.zh.md)
- [业务 Workflow](../true-north-workflow/README.zh.md)

-----

<a id="model-experience"></a>
## 模型体验

无，本包不注册 Agent 工具、提示词、Skill 或 Session 事件。

#### KV Cache 影响

无。

## 已知限制与待办工作

<a id="known-limitations-and-deferred-work"></a>

- 草稿可在同一客户端运行期间跨主入口重新挂载保留，但不会在客户端进程退出后持久保存。
- 页面提交仅含网址的书签。已登录提取与采集控件由浏览器集成负责。
- Markdown 预览受配置的字节数限制。提供服务的 Host 不支持本地应用时，无法进行本地打开。

<a id="dev-note"></a>
### 开发备注

<details>
<summary>维护者工作上下文 — 点击展开</summary>

无。

</details>
