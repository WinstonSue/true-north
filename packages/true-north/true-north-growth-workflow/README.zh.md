---
description: "通过原生 Workflow 创建、编辑、完成及删除已审阅待办。明确审阅后，可连同实例及习惯效果一起撤销已提交操作。将 Workflow 关联到成长资源，并在重启后恢复已提交领域事实。"
kind: package-reference
---

# @deepseek-ai/dsh-true-north-growth-workflow

[English](README.md) | 中文

## 概述

通过原生 Workflow 创建、编辑、完成及删除已审阅待办。明确审阅后，可连同实例及习惯效果一起撤销已提交操作。将 Workflow 关联到成长资源，并在重启后恢复已提交领域事实。

## 目录

- [使用本包](#use-this-package)
- [了解实现](#understand-the-implementation)
- [延伸阅读](#further-exploration)
- [模型体验](#model-experience)
- [已知限制与后续工作](#known-limitations-and-deferred-work)
- [开发备注](#dev-note)

-----

<a id="use-this-package"></a>
## 使用本包

与 Growth 及原生 Workflow 一起挂载。省略计划日期时，`timeZone` 默认为 `Asia/Shanghai`，并通过不可变的原生接纳时刻固定该默认值。持续事件投递的 `retryDelayMs` 默认为 1000 毫秒。

-----

<a id="understand-the-implementation"></a>
## 了解实现

<details>
<summary>实现细节——点击展开</summary>

提供方使用原生命令键将写入交给 Growth。返回的凭据标识保留在原节点输出中，在补偿冲突重试时定位精确原操作。读取当前结果不会虚构逆操作凭据。投递器保留事实标识、领域归属、原生尝试因果及计划关联，仅在 Workflow 完成持久化接收后确认。

补偿使用原节点凭据校验每条受影响记录的版本。次级效果发生变化时拒绝整个逆操作；已对外投递的通知保留独立的确认归属。卸载时先停止观察，再等待已接纳的投递与确认结束。

</details>

-----

<a id="further-exploration"></a>
## 延伸阅读

- [成长领域](../true-north-growth/README.zh.md)
- [业务确认](../true-north-business/README.zh.md)
- [Workflow 执行](../true-north-workflow/README.zh.md)

-----

<a id="model-experience"></a>
## 模型体验

### 工具与结果

#### 模型看到的内容

本插件不贡献模型工具或提示词段落；`growth.createTodo` 属于原生 Workflow 能力元数据。原生 Workflow 负责规划、用户审阅及冲突决策，Growth 负责实际业务修改。

#### Token 影响

插件本身不增加工具定义或提示词输入。

#### KV Cache 影响

插件不改变模型请求前缀。

## 已知限制与后续工作

<a id="known-limitations-and-deferred-work"></a>

- 新投递需要 Growth 和 Workflow 提供方处于可用状态。未确认事实在提供方卸载及重试期间仍会持久保留。

<a id="dev-note"></a>
### 开发备注

<details>
<summary>维护者工作上下文——点击展开</summary>

无。

</details>
