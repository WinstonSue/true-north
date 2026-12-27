---
description: "读取目标、任务及其层级和限制。在一次会话调用中准备多条可编辑拆解建议，再由用户独立采纳。待办提醒也只有明确确认后才成为业务记录。"
kind: package-reference
---

# @deepseek-ai/dsh-true-north-growth-agent

[English](README.md) | 中文

## 概述

读取目标、任务及其层级和限制。在一次会话调用中准备多条可编辑拆解建议，再由用户独立采纳。待办提醒也只有明确确认后才成为业务记录。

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

拆解习惯时提供与计划开始日一致的规则。每周任选若干天使用 weeklyGoal 和天数，固定星期使用 weekly 和星期列表。缺少频率时先询问用户。

与 Growth、原生工具、Session 投影及 Business 确认服务一起挂载。读取使用 `maxResults`（8）及 `maxOutputBytes`（16384）；完整页面、分页及省略标识共同受字节限制。拆解使用 `maxSuggestions`（8）、`maxSuggestionsPerKind`（2）及 `timeZone`（`Asia/Shanghai`）。

-----

待办的人工审阅（包括拆解所得待办）可包含可选 `workflow` 字段。原 Business 命令拥有待办回执，独立 Workflow 请求拥有流程关联。关联未完成时，原建议保持确认中且领域字段锁定。重新审阅必须验证已提交的领域回执、已确认的关联拒绝及新的关联请求标识，不会再次创建待办。没有流程字段的旧建议保持原有行为。

拆解优先生成有完成标准、归属于目标的任务。一次性事务和提醒使用待办。任务建议继承父级计划周期，初始不填写预计耗时。

直接创建任务时用 `suggest_growth_task` 指定已核对的父目标或任务。按 STAR 组织描述，写明背景、责任和预期结果，具体行动交给子项。简单待办的金额、数量写进标题，仅在有额外已知信息时填写备注。周期事务使用 `suggest_repeat_todo`，养成行为使用 `suggest_habit`。重复待办经确认后生成首条实例。

<a id="understand-the-implementation"></a>
## 了解实现

<details>
<summary>实现细节——点击展开</summary>

确认直接创建的目标或任务后，原会话自动发起一轮有记录的拆解建议。采纳子项后由用户手动发起下一次拆解。一次已记录调用按稳定条目键创建独立持久化的 Business 建议。每项保留共享分析及精确父级版本。用户确认后只通过领域事务创建该项，兄弟子项的创建不会改变父级版本。真实父级编辑需要重新审阅。`get_growth_goal` 和 `get_growth_task` 将业务层级与原生 Session 目标工具区分开。

省略日期时使用本次调用已记录的时间戳。私有 Host 投影只保留尚未完成的 Growth 调用，在结果或步骤、回合结束时释放，并在工具可用前恢复待处理状态。模型复用已结束的调用标识时采用新的时间戳；已有建议标识仍会拒绝变化后的输入。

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

`suggest_growth_goal` 可建议独立愿景或指定父级的目标。`suggest_habit` 可建议打卡周期，并可设置提醒、标签和关联的活跃目标。两者与待办建议共用可编辑的确认流程。成功建议表示等待确认，只有已应用的 Business 凭据才代表记录已创建。[记录的 schema](tests/growth-tools.expected.json) 固定原生模型可见定义。

#### Token 影响

请求加入九个稳定 schema。读取遵循完整响应字节限制，受限的分组结果标识各独立建议。确认更新保留在原生 Session 历史中。

#### KV Cache 影响

在给定限制下，定义保持稳定。调用、建议及审阅结果追加到原生历史。

## 已知限制与后续工作

<a id="known-limitations-and-deferred-work"></a>

- 目标可拆为目标、任务、待办或习惯；任务可拆为任务或待办。超大记录会明确省略并返回标识，可在成长页面查看。无法验证的早期请求指纹会拒绝复用，已有条目仍可独立编辑和确认。

<a id="dev-note"></a>
### 开发备注

<details>
<summary>维护者工作上下文——点击展开</summary>

无。

</details>
