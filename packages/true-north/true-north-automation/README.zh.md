---
description: "保存个人事务自动化规则，保留问题与复查预约，并在重启后继续观察原生或 CodeNote 执行。"
kind: package-reference
---

# @deepseek-ai/dsh-true-north-automation

[English](README.md) | 中文

## 概述

通过手动请求、定时及业务事件运行已授权的个人事务规则。重启后保留未完成操作、业务问题及复查预约。个人事务使用内置助手或已发布的业务工作流，项目请求经由 CodeNote。Agent 一轮结束本身不代表业务操作完成。

## 目录

- [使用本包](#use-this-package)
- [了解实现](#understand-the-implementation)
- [延伸阅读](#further-exploration)
- [模型体验](#model-experience)
- [已知限制与延后工作](#known-limitations-and-deferred-work)
- [开发备注](#dev-note)

-----

<a id="use-this-package"></a>
## 使用本包

先挂载 `session-projection`，再通过绝对路径 `databasePath` 将本服务挂载到产品独立的数据目录。在[配置目录](../../../docs/config-catalog.zh.md#deepseek-aidsh-true-north-automation)设置存储与观察限制。服务打开独立 SQLite 数据库，凭据仍由现有凭据服务保存。

用户使用稳定请求标识保存或启用规则。每项操作固定所选规则的版本、动作、结果 schema 及允许的子规则。规则修改影响后续接纳。业务规则在启用前需要已提交事件源，排除启用时来源游标及之前的事实；历史补跑必须明确请求。相同请求或来源事件标识的内容变化会被拒绝。

同一规则版本及事项的事件会合入待执行操作。执行开始后，新事件形成独立工作。操作保留全部触发事件，输入字段使用待执行期间最新的材料。原生快照包含全部未完成操作与开放问题，以及有界的近期已结束记录。之后即使事项材料变化，精确重试仍返回原请求回执。

执行提供方确认持久接纳，并保留原引用。短查询核对已有引用，没有引用的未知提交保持未决。查询得到的完成回执与其他自动化结果使用相同的配置字节上限。移除提供方会中止并排空已接纳的调用；卸载后的迟到查询不能完成操作。服务退出保留外部执行。

助手回执可以提出业务问题或安排带稳定键的复查，而不完成操作。回答绑定问题版本，并且只计一次。等待保留来源关系并释放执行，继续时仍归属原逻辑操作。最终输出必须满足固定的结果 schema。派生事件只能使用规则允许的类型及继承的子规则权限，默认深度上限为八。超限事件保留为可见的阻塞操作。存在问题时不会重复等待复查。

取消会关闭未回答问题及待执行复查。未启动的工作立即结束；已接纳的执行保持 `cancel_pending`，直到确认中断。取消与补偿不会撤销已提交的业务变更，原生工作流确认保留自身权限。

手动复查预约仅接纳未启动工作或修改已经等待的复查，不会重启执行中、已取消、阻塞或结果未知的工作。助手结果上报必须匹配当前 Session 及已接纳的自动化尝试；运行时上下文和业务回执保留该权限，用户引导或其他唤醒会结束它。

通知连接保存凭据引用。钉钉、企业微信、Slack 与 Discord 的完整 Webhook URL 应保存到凭据中，不能写入连接 endpoint。飞书接受 HTTPS API origin。可选的 HTTP 事件入口及限定问题范围的限时答复链接使用现有 Web 服务，路由必须明确配置。

-----

<a id="understand-the-implementation"></a>
## 了解实现

<details>
<summary>实现细节——点击展开</summary>

单个服务拥有串行化 SQLite 事务、精确输入回执及操作恢复。路由、结果接纳、问题、复查及派生事件在本地提交后才唤醒观察者。网络与 Agent 执行在写事务外进行，独立执行提供方通过生命周期作用域注册。工作流事实使用独立读取游标，不消费其他领域的 outbox；每个规则版本保留自己的来源启用位置。

工作流事件源即使没有变化通知，也会按 `pollIntervalMs` 轮询。接纳失败时保留原游标以供精确重试；卸载取消后续轮询，并等待当前接纳结束。

固定大小的 Host Session 投影保留最后接纳的自动化输入和当前轮次的权限。助手适配器与结果工具通过本服务读取它。关闭时保留可用的投影读取器，等待已接纳执行结束，再关闭 SQLite。

结构化错误在工具及远程 API 间保留可供程序识别的自动化错误码。存储标识损坏会停止后续数据库变更。操作记录分别表达执行状态、业务等待及未知效果。

业务事件接纳、问题等待、预约复查与来源关系参考 [agent-autoloop 的固定版本](https://github.com/KKKKhazix/agent-autoloop/tree/9e424ebbcefd36fd0c723e41d6319c5768f97c28)。[来源声明](NOTICE.agent-autoloop)列明已核对的文件，[完整 MIT 许可](LICENSE.agent-autoloop)保留 Copyright (c) 2026 数字生命卡兹克。本包适配这些业务机制，执行仍由原生服务与 CodeNote 负责，不包含 Autoloop 的独立宿主、Worker 或外部 Agent 执行平台。

</details>

-----

<a id="further-exploration"></a>
## 延伸阅读

- [应用组合](../true-north-app/README.zh.md) — 产品接线
- [业务工作流](../true-north-workflow/README.zh.md) — 发布版本与原生确认
- [业务收件箱](../true-north-notifications/README.zh.md) — 已读与静音状态
- [定时任务](../../schedule/schedule/README.zh.md) — 时间计算与持久接纳

-----

<a id="model-experience"></a>
## 模型体验

### 规则发现与任务请求

#### 模型能看到什么

生成的[自动化工具](../../../docs/tool-catalog.zh.md#deepseek-aidsh-true-north-automation)通过 `read_automation_rules` 提供已启用规则的标识、标题及动作类别；`nextOffset` 继续读取有界页面，`omittedIds` 标识超大记录。`run_automation` 选择个人规则，`submit_project_task` 选择 CodeNote 项目规则，`read_automation_operation` 读取已保存进度。提交返回确认持久接纳的操作标识、状态及引用，业务完成是另一个事实。

#### Token 影响

稳定工具定义加入请求。规则与操作页面共享完整应答字节预算，返回记录保留在会话历史中，直到压缩。

#### KV 缓存影响

工具定义保留稳定前缀。规则数据、请求与观察到的进度通过调用和结果追加，不替换该前缀。

### 操作限定的结果材料

#### 模型能看到什么

原生自动化 Session 接收所属操作的任务指令、事件材料与已记录回答。`submit_automation_result` 携带结果类别、摘要、输出、问题、通知、复查及已授权派生事件。仅当前 Session 已接纳的尝试可以提交，普通会话不能完成自动化操作。业务问题保留自身确认权限，完整会话仍由执行所有者保存。

##### 任务提示

```markdown
This is personal-affairs automation. Project coding requests go through CodeNote. Submit the complete result with submit_automation_result; a finished turn alone does not complete this operation.
```

#### Token 影响

继续执行时加入当前操作材料与已记录回答。结构化结果保留在 Session 中；未上报的执行用量保持未知，本服务不估算 token 或费用。

#### KV 缓存影响

操作输入与后续材料追加到原生会话。事件材料和回答变化时，稳定任务提示及工具定义仍可复用。

## 已知限制与延后工作

<a id="known-limitations-and-deferred-work"></a>

- 内置助手、工作流、定时及外部目标需要相应产品服务。核心服务不安装缺失的执行器，也不管理 Agent 进程。
- 项目执行依赖 CodeNote 的持久请求及观察协议。本包不直接连接 T3，也不拥有仓库交付策略。
- 没有确定执行引用的未知提交，需要向原执行所有者核实。不会盲目换用其他启动方式或自动创建替代操作。
- HTTP 回调与真实外部通知投递需要已配置凭据及可连接的服务，独立核心测试不能证明这些部署条件已经满足。

<a id="dev-note"></a>
### 开发备注

<details>
<summary>维护者上下文——点击展开</summary>

无。

</details>
