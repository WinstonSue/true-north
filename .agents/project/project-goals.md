# 知止 TrueNorth 项目目标与成功标准

> 存放路径：`.agents/project/project-goals.md`
> 维护约束：标注每项依据状态（`[Confirmed]` / `[Inferred]` / `[TBD]`）。禁止编造未存在的检查命令。

## 权威文档指针

- `README.md` / `README.zh.md` — 产品定位与本地快速运行说明
- `docs/testing.md` — 全套测试分层（单测、100% 覆盖、无 Key 录制快照、渲染器性能、E2E）与反 Mock 原则
- `benchmarks/AGENTS.md`、`BENCHMARK.md` — 性能基线与热路径门禁
- `docs/product-roadmap.md` — 后续演进候选方向（撤销偏好、恢复迁移、OS Keychain、SQLite 统一等）
- `packages/true-north/true-north-app/README.md` — 桌面产品组合、远程配对与备份验收边界

## 北极星（North Star）

- **服务对象与核心价值**：服务重视数据自主权的个人用户，提供一个无需强制登录或模型密钥即可开箱使用的本地优先个人事务桌面工作台（成长、账目、物品、资料库、出行、账号元数据、工作流与自动化），并在开启 AI 与自动化时，通过“提案—人工确认—幂等提交—可验证备份”安全放大个人执行力。`[Confirmed]`

## 整体目标（Overall Goals）

| 编号 | 目标 | 成功判定（指标或端到端行为） | 目标值 / 通过条件 | 当前基线 | 校验方式 / 命令 | 状态 |
|---|---|---|---|---|---|---|
| G1 | 零登录可用的本地个人事务闭环 | 全部个人事务域（成长/账目/物品/资料/出行/账号）在无账号、无 Key 状态下完整增删改查，在线备份可恢复且零 WAL 损坏 | `check:product` 与 `test:product` 全绿；桌面主流程与备份恢复无回归 | `main` 持续受 `check:product` / `check:ci` 守卫 | `pnpm run check:product`、`pnpm run test:product` | `[Confirmed]` |
| G2 | 安全可控的 AI 提案、工作流与自动化 | AI 工具仅提案，人工确认后按 `BusinessCommandId` 幂等落盘，工作流逆命令与版本冲突保护生效，编程任务经 CodeNote 清晰委派 | 业务/工作流/自动化单测 + 录制会话快照通过；未知结果与权限拒绝路径均有直接实测 | 已覆盖单元与录制快照测试 | `pnpm run test:product`、`pnpm run test:snapshot` | `[Confirmed]` |
| G3 | 桌面端响应流畅且会话可回溯 | 桌面外壳内置主运行时单实例启动、长会话增量渲染不卡顿、多端远程访问隔离安全 | `test:desktop-renderer`、`test:desktop-renderer:built`、`test:desktop-renderer:perf` 与 `check:ci:bench` 通过 | 渲染器压力/性能与基准门禁已接入 CI | `pnpm run test:desktop-renderer:built`、`pnpm run test:desktop-renderer:perf`、`pnpm run check:ci:bench` | `[Confirmed]` |
| G4 | DSH 底座洁净可升级、双语文档与架构守卫不漂移 | 插件依赖策略、双编译面、100% 覆盖、重复率、i18n 与文档预算全通过，`dsh-upstream.json` 补丁边界受控 | `check:ci:static`、`check:ci:unit`、`check:ci:coverage`、`check:ci:artifacts`、`docs:check` 全绿 | 全量 CI 门禁链路完备 | `pnpm run check:ci`（或按需 `pnpm run check:all`） | `[Confirmed]` |

## 子系统目标与因果链（Subsystem Goals）

| 编号 | 子系统 | 局部目标与口径 | 支撑整体目标及因果机制 | 代理失真信号（什么现象说明该指标选错了） | 校验方式 |
|---|---|---|---|---|---|
| S1 | 知止个人域与业务确认核（`packages/true-north/true-north-{business,accounts,expense,inventory,growth,library,travel}*`） | 提案/确认分离、原子幂等回执、分币种精度、账号恢复提示零泄露、同驱动 WAL 备份 | 支撑 G1/G2：确保 AI 与人工共存下账本与个人数据既不错记也不外泄 | 靠重度 Mock 刷满 100% 覆盖率，却跳过真实 Loader 装配（如 default export 丢 `inject`）或用第二套 SQLite 驱动触发重启丢 WAL | `pnpm run check:product`、`pnpm run test:product` |
| S2 | 持久化工作流与自动化（`true-north-workflow*`、`true-north-automation*`、`true-north-codenote`） | 冻结图版本、写步骤逆命令、冲突暂停与 CodeNote 委派隔离 | 支撑 G2：长周期规则与跨工具协作可中断、可对账、可回退 | 把“Agent 本轮回复结束”误算作操作完成，或吞掉 CodeNote 远端失败态伪装成功 | `pnpm run test:product`、`pnpm run test:expected` |
| S3 | 桌面外壳、渲染器与会话投影（`apps/desktop*`、`packages/session`、`packages/client`） | 单实例 profile 锁、Projection 唯一读路径、长会话增量渲染性能、多语种零硬编码 | 支撑 G3：保证日常桌面打开即用、长会话流畅不崩 | `check:ci:bench` 绿灯但未覆盖本次刚改的新热路径；或削弱依赖策略/文档预算上限来绕过红灯 | `pnpm run test:desktop-renderer:built`、`pnpm run verify-client-ui-i18n`、`pnpm run check:ci:bench` |
| S4 | DSH 插件底座与文档体系（`vendor/*`、`packages/core/*`、`docs/`、`dsh-upstream.json`） | 严格包依赖图、双编译面、最小补丁面、事实单源与中英成对文档 | 支撑 G4：防止产品分支把上游底座改散架而锁死升级通道 | 往 `agent-loop`/`packages/api` 塞知止特判让需求快速落地，却埋下下次 DSH 升级冲突炸弹 | `pnpm run verify-package-dependencies`、`pnpm run constraints`、`pnpm run docs:check` |

## 护栏（Guardrails — 不可突破红线）

- **数据隔离与确认红线** `[Confirmed]`（`AGENTS.md`、`packages/true-north/true-north-app/README.md`）：严禁两个 Host 同时挂载同一数据目录；严禁自动确认业务写入或在结果不明时跳过人工确认；严禁自动导入旧版 True North 或官方 DSH 库；严禁账号模块存储明文密码/Token。
- **隔离桌面测试红线** `[Confirmed]`（`AGENTS.md`）：桌面 UI 自动化绝不在宿主机工作桌面跑，必须使用 `scripts/vm-test.sh` 或隔离 VM 执行器（`--desktop`）。
- **底座与门禁诚信红线** `[Confirmed]`（`AGENTS.md`、`docs/defensive-patterns/package-surface.md`、`docs/testing.md`）：严禁通过放宽 `PACKAGE_DEPENDENCY_POLICY`、规范化器或文档预算上限绕过失败；严禁硬编码未国际化 UI 文本；严禁未经要求擅自执行 `dsh-translate-docs`；严守 `main`/`test` 分支流转。

## 非目标（Non-goals — 当前阶段明确不做）

- 不在知止个人自动化内直接执行或编排代码 Agent（项目级编码任务经由 CodeNote 委派给 T3）（`packages/true-north/true-north-app/README.md`、`packages/true-north/true-north-automation/README.md`）`[Confirmed]`。
- 知止桌面端不开启上游 DSH Creator、插件市场/管理器、官方 DeepSeek 账号界面、遥测日志上传或强制上游更新（`packages/true-north/true-north-app/README.md`）`[Confirmed]`。
- 不把 DSH/沙箱宣称为运行不可信恶意代码的唯一安全边界（`SAFETY.md`）`[Confirmed]`。
- 不绕开 `dsh` profile 私建独立包 bin 或演示启动器，不把生产 Host 变成 HTML 服务器（`AGENTS.md`、`docs/architecture.md`）`[Confirmed]`。

## 验收与回归门禁

- **日常知止产品改动快检**：`pnpm run check:product && pnpm run test:product`
- **静态与构建门禁**：`pnpm run typecheck && pnpm run lint && pnpm run constraints && pnpm run verify-package-dependencies && pnpm run verify-client-ui-i18n && pnpm run build:check`
- **完整 CI 分层门禁**：`pnpm run check:ci`（覆盖 `check:ci:static`、`check:ci:unit`、`check:ci:coverage`、`check:ci:snapshot`、`check:ci:artifacts`、`check:ci:consumers`、`check:ci:bench`）与 `pnpm run docs:check`。
- **桌面渲染器与隔离 GUI 验收**：`pnpm run test:desktop-renderer:built`、`pnpm run test:desktop-renderer:perf`，以及隔离桌面下通过 `scripts/vm-test.sh` 执行桌面交互验收。`[Confirmed]`
