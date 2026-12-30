# 知止 TrueNorth 设计原则

> 存放路径：`.agents/project/design-principles.md`
> 维护约束：保持 5～12 条高信噪比原则；已由 `oxlint`、`jscpd`、`verify-package-dependencies`、`verify-client-ui-i18n` 与 `docs/defensive-patterns/` 细粒度规则检查的内容通过指针引用，不在此重复罗列。

## 权威文档指针

- `AGENTS.md`（`CLAUDE.md` 同源）— 仓库总规、分支流转、Cordis/类型/测试/文风约束与命令入口
- `dsh-upstream.json` — 锁定上游 DeepSeek Harness（`dsh-v0.2.2-rc.2`）提交与 `localPatchAreas` 隔离边界
- `docs/architecture.md`、`docs/capability-seams.md` — Cordis 万物皆插件架构、能力缝（Capability Seams）与 Session 代际日志
- `docs/defensive-patterns/README.md` — 全仓库评审防错清单（通用、包面、远程 API、客户端组件、会话/投影）
- `packages/AGENTS.md`、`docs/development.md`、`docs/testing.md`、`benchmarks/AGENTS.md` — 包导出契约、双 Host/Client 编译器视图、反 Mock 测试观与性能门禁
- `packages/true-north/true-north-app/README.md`、`packages/true-north/true-north-business/README.md`、`packages/true-north/true-north-workflow/README.md`、`packages/true-north/true-north-automation/README.md`、`packages/true-north/true-north-expense/README.md`、`packages/true-north/true-north-accounts/README.md` — 知止产品组合、人工确认幂等写、工作流补偿、自动化与财务/账号隐私规则
- `docs/upgrade-guide/v0.2.2-rc.2/true-north-distribution/guide.md`、`SAFETY.md` — `TrueNorthDSH` 数据隔离、Schema 代际兼容与安全非担保边界

## 项目硬约束（不可违背）

- **本地优先、零强制登录与敏感信息零泄露** `[Confirmed]`（`README.md`、`packages/true-north/true-north-accounts/README.md`、`packages/true-north/true-north-automation/README.md`、`docs/defensive-patterns/general.md`）：无账号、无模型 Key 时全部本地个人事务页面必须可用；账号恢复提示绝不进入摘要、搜索、写入回执或对话，输入层拒绝密码/Token；Webhook URL 仅存于凭据存储；子进程环境剥离 `*KEY*`/`*SECRET*`/`*TOKEN*`/`*PASSWORD*` 并使用 `0700`/`0600` 私有临时目录。
- **严守上游 DSH 隔离与 `TrueNorthDSH` 数据边界** `[Confirmed]`（`dsh-upstream.json`、`packages/true-north/true-north-app/README.md`、`docs/upgrade-guide/v0.2.2-rc.2/true-north-distribution/guide.md`）：产品层叠加在锁定上游 DSH 之上，凡 `packages/true-north/` 之外的本地补丁必须登记在 `dsh-upstream.json`；绝不复用或自动导入旧版 True North 或官方 DSH 数据目录，也不允许旧版本二进制打开新 Schema 代际。
- **已提交 Session 代际不可变，Model-visible ⟺ Logged** `[Confirmed]`（`AGENTS.md`、`docs/architecture.md`、`docs/defensive-patterns/conversation-and-session.md`）：凡模型请求可见的上下文都必须可从持久化 Session 日志重建；已发布格式代际（`session.vN.jsonl[.zstd]`）绝不覆写、重命名或删除，迁移只在旁侧创建新代际文件。
- **同进程单 SQLite 驱动与共享 WAL 锁** `[Confirmed]`（`packages/true-north/true-north-app/README.md`）：知止在线备份与保留策略必须与业务域共享同一套 `sqlite3` 库及 `ctx.trueNorthSqliteLock`，严禁同进程混用第二套 SQLite 驱动导致活动 WAL 被解除链接、重启丢提交。

## 原则清单

### P1：AI 只提案、人类确认、域内原子幂等提交 `[Confirmed]`

- **适用情境**：设计个人事务域（账目、库存、成长、资料库、出行、工作流、自动化）的 AI 工具、确认流、失败重试或自动化完成条件时。
- **核心判断**：面向个人事务的 AI 工具只产出结构化提案（`propose`/`proposeItem`）；真实写入必须经人类显式确认，先持久化稳定 `BusinessCommandId` 再由业务域将业务变更与幂等回执在同一事务内原子提交；中断或结果未知时只允许安全重试或显式对账，绝不静默丢弃或误判完成；Agent 单轮回复结束绝不等同于自动化任务完成。
- **判别测试**：如果在确认执行中途崩溃或超时，重放这次命令会不会双记一笔账？AI 能否绕过人类确认直接改写用户数据？
- **原因**：个人财务、物品与计划属于高信任资产，必须把 AI 的建议力与确定性落盘权限彻底隔离（`packages/true-north/true-north-business/README.md`、`packages/true-north/true-north-automation/README.md`）。
- **失效边界 / 反例**：纯只读查询与检索工具无需人工确认；已发布的定时/事件规则仅在其显式批准的策略边界内运行，且涉及写操作仍须走既定确认或可逆补偿契约。

### P2：万物皆 Cordis 插件，沿能力缝扩展而非侵入通用基础设施 `[Confirmed]`

- **适用情境**：新增产品功能、跨包协作、修改 `agent-loop`/`packages/api` 或调整聊天消息渲染组件时。
- **核心判断**：新能力必须以 Cordis 插件、可 HMR 释放的 `ctx.effect()`/`ctx.on()`、完整能力缝（Service Definition + Provider + Consumer）或槽位挂载；严禁往 `agent-loop`、`packages/api`、`ChatNodeList`、`AssistantMarkdown` 或通用布局层塞业务特判分支。
- **判别测试**：如果把某个知止业务包（如 `true-north-travel`）从配置里拔掉，通用对话引擎、API 网关和基础渲染层是否需要改一行代码？如果需要，就破坏了插件边界。
- **原因**：既保持插件热插拔的洁净度，也让未来选择性升级上游 DSH 成为可能（`AGENTS.md`、`docs/architecture.md`、`dsh-upstream.json`）。
- **失效边界 / 反例**：确属通用底座缺陷或所有产品共需的新能力缝，先在通用层抽象出业务无关的 Seam 并在 `dsh-upstream.json` 记录。

### P3：投影是 Session 唯一读取路径，所有共享状态必有明确生命周期宿主 `[Confirmed]`

- **适用情境**：读取会话历史、缓存派生视图、设计服务实例或编写 React/客户端状态时。
- **核心判断**：客户端读取 Session 一律走已注册的 `dsh-session-projection` 单元，缓存未命中也绝不冷读原始日志；禁止新增模块级全局 `active`/`current` 单例或散落缓存，共享态必须挂在具备显式销毁与静默等待（quiescence）的生命周期服务上；正确性绝不依赖 `setTimeout`/`queueMicrotask`/`useEffect` 时序巧合。
- **判别测试**：同时启动两个独立 Host/Session 实例或触发 HMR 重载时，旧状态会不会串味或泄漏？有没有代码绕开 Projection 直接翻原始 jsonl？
- **原因**：杜绝长会话内存漂移、竞态 flaky bug 和多实例污染（`packages/AGENTS.md`、`docs/defensive-patterns/{general,client-components,conversation-and-session}.md`）。
- **失效边界 / 反例**：离线迁移工具或诊断 CLI 显式读取历史归档文件时，不属于运行期客户端读路径。

### P4：严守 Host/Client 双编译面、源码/产物双平面与 Loader 安全导出 `[Confirmed]`

- **适用情境**：新建插件包、调整 `package.json` 导出、修改 `tsconfig` 或编写集成测试与脚本时。
- **核心判断**：Host 与 Client 因各自声明合并不同的 Cordis `Context`，必须维持独立 TS 聚合视图（`tsconfig.host.json`/`tsconfig.client.json`）；函数式插件只具名导出 `name`/`inject`/`Config`/`apply` 且**严禁同时 default export**（会静默丢 `inject`），服务类插件才 default export 类，可选依赖一律走 `ctx.get()`；静态检查跑源码平面，构建冒烟/基准/子进程跑已构建 `lib/` 平面。
- **判别测试**：通过真实 Loader + `cordis.yml` 加载该插件时，`inject` 声明的服务是否真的生效，而不是被 default export 吞掉？
- **原因**：来自仓库 0001 事故复盘——单测直接 import 函数不会暴露 Loader 丢 `inject` 的致命差异（`AGENTS.md`、`docs/development.md`、`docs/testing.md`）。
- **失效边界 / 反例**：纯工具库（非 Cordis 插件）不受函数插件导出形态限制，但仍须遵守无 top-level `await` 与包依赖策略。

### P5：权限校验落在执行器、正交结果独立表达、验证穿过真实入口 `[Confirmed]`

- **适用情境**：实现权限拦截、工具调用返回结构、测试策略或热点路径优化时。
- **核心判断**：绝不把“提示词没写/Schema 藏了/UI 隐了”当成安全执行——必须在真正执行器里硬拒绝并直接测拒绝路径；正交状态（如 `timedOut`/`signal`/`exitCode`、未知 vs 失败）独立字段表达，绝不折叠进 `null`/`undefined`；优先通过真实组合（Loader、`lib/` 入口、无 Key 录制会话快照与 `benchmarks/`）验证，不靠重度 Mock 刷覆盖率。
- **判别测试**：绕开 UI 与提示词直接调执行器，非法操作还会被拦住吗？如果把单测里的 mock 全去掉改走真实装配，测试还过吗？
- **原因**：防住“100% 覆盖率全绿但真实启动即挂”和“UI 隐藏当鉴权”的典型工程陷阱（`packages/AGENTS.md`、`docs/defensive-patterns/general.md`、`docs/testing.md`）。
- **失效边界 / 反例**：针对真实外部模型 API 的费用型 E2E（`test:e2e`）按需在隔离条件下跑，日常回归用无 Key 录制快照（`test:snapshot`）保障确定性。

### P6：财务与工作流精确保守——不自动换汇、补偿必有逆命令与版本守卫 `[Confirmed]`

- **适用情境**：修改记账/预算（`true-north-expense`）或发布业务工作流（`true-north-workflow`）时。
- **核心判断**：多币种绝不自动换汇，始终分币种汇总，账单解析金额与日期由服务端拍板；工作流中凡含写操作的步骤在草拟/发布前必须注册对应逆命令，执行补偿必须人工显式确认并在资源版本冲突时暂停，且绝不宣称能撤回已发出的外部副作用。
- **判别测试**：一笔多币种账单或带外部通知的工作流失败回滚时，系统是否保持精确分币种口径，并在资源已被人工改过时诚实停下而非强行回写？
- **原因**：财务口径失真与失控自动补偿比“停下来问人”的代价高得多（`packages/true-north/true-north-expense/README.md`、`packages/true-north/true-north-workflow/README.md`）。
- **失效边界 / 反例**：纯展示层的参考折算视图若未来由用户显式要求，也必须清晰标注参考汇率来源并绝不写回原币种账本。

## 变更记录

| 日期 | 变更 | 触发原因 |
|---|---|---|
| 2026-12-30 | 基于 `AGENTS.md`、`docs/architecture.md`、`docs/defensive-patterns/` 与 `packages/true-north/` 各域说明初始化初版项目原则 | 接入全局 `design-principles` Skill 冷启动 |
