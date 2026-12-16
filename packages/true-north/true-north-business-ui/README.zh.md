---
description: "在对话旁分别审阅每条业务建议，编辑并保存草稿后再明确应用。结果未知的提交会锁定已审阅内容以便安全重试，外部版本变化时保留未保存编辑，直到用户选择重新加载。"
kind: package-reference
---

# @deepseek-ai/dsh-true-north-business-ui

[English](README.md) | 中文

## 概述

在对话旁分别审阅每条业务建议，编辑并保存草稿后再明确应用。结果未知的提交会锁定已审阅内容以便安全重试，外部版本变化时保留未保存编辑，直到用户选择重新加载。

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

建议确认面板按建议类型的业务域使用主题色，未知业务域使用蓝灰色。

True North 组合挂载共享审阅面板，领域界面插件通过带键编辑器插槽提供字段。缺少编辑器时无法确认，对话卡片和右侧面板读取同一份原生会话投影。

建议应用后，可通过**查看已保存条目**在工作台打开凭据指向的确切条目。建议保留在原标签内，条目已删除时也可返回查看建议。

建议应用后跳转到工作流审阅页时，提交建议的停靠侧栏收起，原标签仍可打开。在窄窗口重新打开后，可以滚动查看完整结果。

领域可在已提交的业务字段保持锁定时，提供剩余步骤的重新审阅。确认本次审阅不会执行命令。结果不确定的审阅会保留准确提交内容供核实；会话视图显示已保存的审阅版本前，原确认操作不可用。

-----

<a id="understand-the-implementation"></a>
## 理解实现

<details>
<summary>Implementation internals — click to expand</summary>

对话节点定义为每条建议保留独立标识，并发布同一轮的标识用于可见卡片。侧栏表单仅在本地保留用户未保存的编辑和准确的未确认提交，持久化阶段与凭据仍由会话投影提供。组件接收回调和框架数据，不直接访问服务。

可选的 `SuggestionEditorOwner.reviewPending(input)` 回调按当前展示的待确认版本提交。共享审阅组件负责错误反馈与准确重试。成功确认后清除先前草稿及结果不确定的确认字段；表单等待该确认版本显示后，才允许继续。领域编辑器应观察建议的新版本，不能把回调完成视为审阅成功。

Client 领域通过 `trueNorthBusinessConfirmation.register(kind, continuation)` 注册可选的确认后导航。共享确认操作在原生远程调用前取得导航准入，再核对返回建议的标识、类型及已应用状态。审阅界面移除时会同步中止其生命周期。未知、拒绝、过时或已被后续导航取代的结果不会触发跳转，观察已应用投影也不会启动承接。重复回复仅在当前审阅实例中保留最近处理的命令。消费者在每次提交导航前检查收到的 signal。回调失败会独立记录，不改变已确定的业务结果；来源注销与提供方关闭先中止准入，并等待已接纳调用结束后才释放服务。

</details>

-----

<a id="further-exploration"></a>
## 进一步探索

- [应用组合](../true-north-app/README.zh.md)
- [物资服务](../true-north-inventory/README.zh.md)
- [原生物资页面](../true-north-inventory-ui/README.zh.md)

-----

<a id="model-experience"></a>
## 模型体验

无，原生建议卡片和审阅表单不注册模型输入。

#### KV Cache 影响

无。

## 已知限制与待办工作

<a id="known-limitations-and-deferred-work"></a>

- 用户确认建议前，领域插件必须注册自己的编辑器。命令结果未知时，无法忽略建议或编辑已提交的业务字段。领域支持的后续审阅只能更新其校验器允许的剩余步骤。

<a id="dev-note"></a>
### 开发备注

<details>
<summary>Working context for maintainers — click to expand</summary>

无。

</details>
