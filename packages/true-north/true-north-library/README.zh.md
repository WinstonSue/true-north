---
description: "用嵌套文件夹整理书签和本地 Markdown 文稿，保留人工审阅的元数据、识别过期编辑，并在采集中断后重试，避免重复文件或记录。"
kind: package-reference
---

# @deepseek-ai/dsh-true-north-library

[English](README.md) | 中文

## 概述

用嵌套文件夹整理书签和本地 Markdown 文稿，保留人工审阅的元数据、识别过期编辑，并在采集中断后重试，避免重复文件或记录。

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

True North 组合通过独立的绝对路径 `databasePath` 与 `documentsPath` 挂载此服务。仅保存网址时会保留已有书签信息。文件夹筛选包含其子文件夹，删除文件夹会将内容移至未分类。批量操作在写入前检查每个所选版本，移除文稿会保留磁盘文件。

`maxBatchItems` 默认为 10000，`maxDocumentBytes` 为 5242880，`maxCaptureBytes` 为 20971520，`maxCaptureAssets` 为 100。Markdown 单独受字节数限制，采集总限额包含解码后的图片。`nativeOpen` 默认采用 Host 平台能力，也可禁用本地打开。[配置目录](../../../docs/config-catalog.zh.md#deepseek-aidsh-true-north-library)定义所有可用字段。

-----

<a id="understand-the-implementation"></a>
## 理解实现

<details>
<summary>实现内部细节 — 点击展开</summary>

一个服务实例拥有 SQLite，串行处理操作，并同时提交记录、重试凭据和源事件。采集先准备持久化意图、本地图片及 Markdown，扫描会在中断后补录已准备的文件。成功操作的重试会保留已有文件和本地编辑。卸载时先停止流、等待已接收工作结束，再关闭存储。

Desktop Host 核对已审阅视频的大小和摘要，在 `documentsPath` 下同时发布完整 MP4 和导入意图。发布后，SQLite 提交视频记录和回执。启动时会恢复完整且已经确认的导入，并保留删除标记的效力。`maxVideoBytes` 单独限制完整视频的大小，默认为 2147483648。

扫描会递归发现手工加入的 `.md` 文件，且不跟随符号链接。每个规范路径只登记一次，已删除标识也保留；文件变化不会覆盖人工审阅的标题或文件夹。缺失文件仍然可见，损坏采集会明确报告并隔离。打开和定位仅接受已存文稿标识，并将文件限定在 `documentsPath` 内。

书签可通过显式命令关联已登记文稿或解除关联。关联同时检查书签与所选文稿版本，不接受任意文件路径。仅保存网址及普通元数据编辑会保留现有关联，已关联书签可直接预览、打开或定位文稿。

文稿图片读取要求当前记录版本及本次打开的 Markdown 内容哈希。服务仅返回正文实际引用且位于该文章目录内的相对路径位图；采集图片还须符合持久化资产声明和 SHA。符号链接、路径越界、不支持的媒体及超限文件均返回明确失败。响应服从现有采集字节数和图片数量限制，并明确报告省略数量。

`./extraction` 入口为知乎问题、回答及日报提供专用规则。其他 HTTP(S) 网页会尝试从文章、主内容区或页面正文只读提取内容。已知的知乎登录网址在读取 DOM 前返回阻止状态。浏览器所属方提供只读求值，通用采集的登录会话仅用于获取与来源同源的图片。JPEG、PNG、WebP、GIF 与 AVIF 必须同时符合 MIME 标识、文件签名、规范 base64 和提取结果中的图片网址。未取得的图片保留远端引用。浏览器读取方通过相同入口的 `isLibraryCaptureImage` 共享无需 Node 的字节签名检查。

</details>

-----

<a id="further-exploration"></a>
## 进一步探索

- [资料库页面](../true-north-library-ui/README.zh.md)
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

- 服务使用全新的产品数据库，不导入旧 True North 数据库，并拒绝不支持的 SQLite 结构版本。
- 提取不提供通用网站回退。已登录的浏览器访问与图片下载由浏览器所属方负责，服务本身不发网络请求。
- 删除元数据会保留物理文件。规范路径决定文稿身份，因此手工移动后的 Markdown 文件视为另一篇文稿。

<a id="dev-note"></a>
### 开发备注

<details>
<summary>维护者工作上下文 — 点击展开</summary>

无。

</details>
