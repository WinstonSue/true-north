# Agent Note: 由一个 dsh 启动应用 profile

Status: implemented

[English](2026-08-22-single-dsh-application-launcher.md) | 中文

## Problem

DeepSeek Harness 应用进程需要由同一个机制负责组合、插件解析、环境发现、关闭和用户自定义。带完整 `cordis.yml` 的专用应用 bin 会在 profile 启动之外形成第二套生命周期：安装到 profile 的插件无法到达它，行为会与 `dsh-base` 偏离，SDK 调用方还需要学习任意进程 argv，而不是产品的组合模型。

此前 Python SDK 通过四个平台 wheel 包分发原生可执行文件。其打包进程使用同一 profile 启动器，同时保留封闭的 VFS 依赖树、原生伴随文件与 installed-wheel 证据。

## Decision

### 启动范围

所有受支持的 Node 应用都通过 `dsh` CLI 与一个具名 profile 启动。随附自动化 profile 为 `acp`，可通过 `dsh --profile acp` 或 `dsh acp` 选择；Electron 用同一 runner 启动其保留的 `desktop` profile。`plugin` 表示管理命令；同名 profile 必须用 `--profile plugin` 选择。

Vendor CLI、仅用于构建和测试的可执行文件、进程内直接挂载插件都不属于应用启动清单。包应用 bin 或直接启动包入口的根 demo 都不是可接受的扩展点。

### Profile 应用

`@deepseek-ai/dsh-acp-app` 在 `@deepseek-ai/dsh-base` 之上组合仅用于自动化的 ACP 服务器、应用帮助与 stdio 生命周期。profile 共享 base 的模型、工具、持久化、settings、credentials、策略和环境服务。Desktop 在同一 base 之上组合自己的应用组合包。

HMR 由 YAML 行配置。Base 启用配置监视；ACP 禁用它。自定义 profile 可以覆盖该行。模块替换必须显式选择受监视源码根并具有经过验证的生命周期；替换 stdio 服务器或其 Agent、持久化、工具依赖会破坏待处理协议请求。

ACP 将 stdout 保留给协议帧，显示帮助时不启动 transport，并通过有界根节点 dispose 处理 stdin EOF 与信号。完整 profile 的模型可见工具和持久化默认值来自 `dsh-base`，包括其[默认编辑器选择](../../../../packages/bundle/base/README.zh.md)。可运行快照负责固定组装后的应用输出。

### 已退役的 SDK 启动集成

[SDK 与 headless 移除](../simplification/2026-12-01-remove-sdk-headless-entrypoints.zh.md)退役了公开 SDK 适配器与 Python 运行时 wheel。其启动设计解析同版本 `dsh` CLI 模块，在 spawn 前把相对 CLI、patch、home 和 cwd 路径转为绝对路径，并限制初始化时长，在诊断中标明所选 profile。任意 command/argv 只用于内部 fake-runtime 测试；profile 与有序 patch 负责应用组合。

原嵌套 SDK 后端要求显式绝对 home，避免通过操作系统 home 发现个人 profile、插件、凭据或 Session。DSH 专用 ACP 子进程示例仍使用隔离 home；ACP 后端继续适用于非 DSH agent。普通 CLI 直接使用显式 `DSH_HOME`，否则使用操作系统 home。

已退役 Python 载体曾在封闭原生运行时中暂存同一 profile launcher。[历史打包决策](../../archived/architecture/2026-07-10-single-file-executable-sdk-runtime-distribution.md)保留 wheel 与伴随文件的理由。当前原生子进程分派继续归[containment 提供方](../../../../packages/subprocess/subprocess-local/README.zh.md)所有，不构成应用启动别名。

### 强制校验

`verify-application-entrypoints` 扫描应用／包 manifest、可执行源码和根 demo 脚本。允许清单对 `dsh` 产品 bin、排除的 vendor 范围、测试支持进行分类。未分类的 shebang、新包 bin 或绕过 `apps/cli/src/bin.ts` 的 demo wrapper 都会使 hygiene 与 primary／static CI 聚合失败。

## 既有决策与取代关系

[CLI 参考](../../../../apps/cli/reference/README.zh.md)说明每个 profile 的命令简写；本 Note 继续负责应用组合与生命周期的所有权。

本决策取代 [profile 插件组合包](2026-08-05-profile-plugin-bundles.zh.md)、[TypeScript SDK 客户端与 SDK subagent 后端](../../archived/feature/2026-07-27-typescript-sdk-and-sdk-subagent-backend.md)、[移除 SDK 项目工具链](../../archived/simplification/2026-08-11-remove-sdk-project-toolchain.md)和[单文件 Python SDK 运行时分发](../../archived/architecture/2026-07-10-single-file-executable-sdk-runtime-distribution.md)中的应用启动与包名事实。Profile 分层仍然有效；归档 Note 保留历史客户端／协议与原生打包理由。

[ACP 仅自动化协议](../simplification/2026-07-23-acp-automation-only-protocol.zh.md)继续负责 ACP 协议格式与交互范围。[添加包实操手册](../../../../docs/cookbook/adding-a-package.zh.md)负责基于角色的包名。[独立 sdk-minimal profile](../../archived/architecture/2026-08-24-standalone-sdk-minimal-profile.md)部分取代本 Note 的 base 优先规则与完整配置树替代方案，同时保留本 Note 对 launcher 所有权的决策。移除决策负责当前产品可用性；本文继续负责 launcher 所有权。

## 考虑过的替代方案

**保留直启 bin，只声明推荐 profile。** 拒绝：只要受支持的可执行文件仍然绕过 profile，文档就无法让 profile 真正负责插件安装、环境加载、关闭和测试。

**保留转发兼容 bin。** 拒绝：转发可执行文件仍然形成另一个公开启动名称与兼容承诺。预发布仓库可以让调用方直接迁移到 profile。

**把调用方提供的完整 Cordis 树放到 profile wrapper 后面。** 拒绝：这只集中 argv，没有集中应用组合。完整 profile 使用 `dsh-base` 加轻量应用组合包，使共享策略只有一个归属。只有当显式清单本身属于产品行为时，才允许仓库自有且有版本的独立组合包，具体见 [sdk-minimal](../../archived/architecture/2026-08-24-standalone-sdk-minimal-profile.md)。

**在 TypeScript 构造函数中接受内联插件或完整 `cordis.yml`。** 拒绝：SDK 会因此成为另一个包安装器和应用组合器。具名 profile 与 patch 文件已通过统一解析模型提供持久与逐次启动自定义。

**只从 `PATH` 解析 `dsh`。** 拒绝：普通 Node 进程不一定继承项目本地 `.bin` 路径。同版本包依赖可以提供确定的运行时。

**在 `dsh-base` 中启用模块 HMR，再由不安全的 profile 逐一禁用。** 拒绝：共享 base 同样承载自定义 profile；默认启用会要求每个新应用都记得退出源码模块替换。base 默认禁用会让模块 HMR 成为显式的 profile 能力，同时保留 `patchReload: live` 配置监视。

**热重载协议 profile。** 拒绝：替换协议服务器或其依赖可能破坏待处理协议帧与 SDK 自有 agent。进程重启是 SDK 与 ACP 配置变更的采用边界。

**不做独立打包证明就把 Python 可执行文件迁移到 profile。** 拒绝：原生 VFS 闭包、四个平台 wheel 包、profile 资源、ripgrep 与 spawn-helper 伴随文件和干净安装行为都需要自己的迁移证据。

## 验证

- 源码与构建后 CLI 验收覆盖 ACP 的帮助、transport 启动、stdout 纯净性、EOF、信号、根节点 dispose，以及对移除 profile 的明确拒绝。
- 组合包配置测试钉住 `dsh-base` 默认禁用模块 HMR，随附模式覆盖层不含该策略；自定义 live profile 的 e2e 钉住启动器仅监视 fallback 提供的配置重载。
- 聚焦单元套件覆盖 profile 启动解析、初始化时限、SDK 重试、服务器就绪和嵌套隔离 home，并对变更后的运行时源码实现 100% 覆盖率。
- 免密钥 ACP 与 Desktop 场景固定当前应用输出和持久化日志；已退役 SDK fixture 保留为只读兼容输入。
- 真实 API 工作流把文件并行度限制为 4，因为一个 profile e2e 文件可能拥有多个完整 `dsh` 子进程树；工作流测试会钉住该资源上限。
- Python 套件同时测试 exe 与 node 载体；打包运行时场景、原生 macOS 可执行文件构建、两个 wheel 包以及干净 wheel 默认／MCP 冒烟测试会钉住 `deepseek-harness-sdk-runtime-*` 产物与 profile 启动。
- `verify-application-entrypoints` 包含包 bin、可执行源码、直启包的 demo wrapper 与未分类 demo 等非法 fixture（测试前置数据）。

## 影响

- 用户通过具名 profile 与有序 patch 更改应用的插件组合，使用与其他所有 dsh 应用相同的安装与解析模型。
- 自定义 profile 可以在不启用服务器模块 HMR 的情况下获得实时配置监视，只有显式覆盖配置项才会启用源码模块替换。
- ACP 与 Desktop 共享 base 应用的策略和工具；各自应用组合包负责传输和呈现。
- 增加 `@deepseek-ai/dsh` 会扩大 TypeScript 客户端的安装体积，换来确定的同版本运行时。
- 受信任用户 patch 可以增加写入 stdout 的插件并破坏自己的协议流；随附 profile 保证纯净，不为任意第三方组合提供保证。
- 已退役 Python 打包的验证保留为历史记录；受支持应用从 Desktop 或 ACP 启动。
