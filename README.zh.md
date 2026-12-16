# True North（知止）

[English](README.md) | 中文

知止是管理目标、任务、收支、物资、收藏资料、行程与本机账号元信息的个人事务桌面应用。从[桌面开发](apps/desktop/README.zh.md#develop)、[业务模块](packages/true-north/README.zh.md)和[发行版与数据目录指南](docs/upgrade-guide/v0.2.2-rc.2/true-north-distribution/guide.zh.md)开始。本地业务页面无需模型凭据；AI 使用原生 provider 设置。

本发行版固定使用 [dsh-upstream.json](dsh-upstream.json) 中记录的 DeepSeek Harness 版本；该文件也列出本地补丁负责人所在模块，供选择性升级时核对。DeepSeek Harness（`dsh`）是由 [DeepSeek AI](https://deepseek.com) 开发的开源 agent harness（智能体框架）。

它构建于**一切皆插件**的架构之上，由 [Cordis](https://github.com/cordiverse/cordis) 驱动，其设计参见论文 [_A Programming Paradigm for Spatiotemporal Composability_](https://arxiv.org/abs/2608.25512)。

上游文档：[DeepSeek Harness](https://deepseek-harness.github.io/deepseek-harness/)。

## 主线更新 · 2026-12-16

- 启动后直接进入工作区。本地功能无需登录，使用 AI 时再配置模型。
- 成长页可按目标查看任务和专注时长，设置截止前提醒。应用建议前可逐项核对。
- 资产页按币种管理账户余额，支持转账、对账和账单导入复核。统计分析可按账户、币种和日期筛选月度收支与消费分类。
- 自动化集中管理定时任务、工作流和运行记录。待处理事项可在收件箱查看，本地备份可在设置中管理。

**升级前**请关闭旧版并备份数据目录。新版使用独立的 `TrueNorthDSH` 目录，旧版数据保留在原处，不会自动导入。旧程序无法打开升级后的账本和工作流数据库，回退时需使用升级前的备份。详见[升级指南](docs/upgrade-guide/v0.2.2-rc.2/true-north-distribution/guide.zh.md)。

## 开发者预览

DeepSeek Harness 处于 _开发者预览_ 阶段，正在快速迭代。**未来将出现破坏兼容性的变更。**

运行本项目前，请阅读[安全说明](SAFETY.zh.md)。

<a id="run"></a>
## 运行

从当前 checkout 启动知止桌面应用：

```sh
pnpm install
pnpm dev
```

`pnpm dev` 会构建运行时、启动 Electron，并在开发期间重建界面资源。完成完整构建后，`pnpm start` 可启动已有产物。本地业务页面无需模型凭据。[桌面开发指南](apps/desktop/README.zh.md#develop)介绍隔离的开发数据和模型设置。

[ACP](packages/acp/README.zh.md)继续用于自动化，[CLI](apps/cli/README.zh.md)负责 profile 启动和插件管理。

## 支持与上游项目

- 后续待评估事项见[知止产品路线图](docs/product-roadmap.zh.md)。
- 知止产品问题与建议请提交至 [WinstonSue/true-north](https://github.com/WinstonSue/true-north/issues)。
- 上游运行时文档：[DeepSeek Harness](https://deepseek-harness.github.io/deepseek-harness/)。

## 参与贡献

参见 [CONTRIBUTING.md](CONTRIBUTING.zh.md)。

## 开发

请先阅读[开发指南](docs/development.zh.md)与[架构文档](docs/architecture.zh.md)。

`make help` 列出桌面启动和构建命令。[开发指南](docs/development.zh.md#application-commands)说明其构建与监听行为。

安装用户级 `remote-test` CLI 并在 `~/.config/remote-test/config.json` 注册当前 checkout 后，`pnpm test:remote -- path/to/spec.ts` 会在冻结的源码副本中运行所选单元测试。省略文件筛选则运行单元测试套件。`remote-test run product` 运行知止业务测试。配置的执行器会在副本内创建快照提交、安装依赖并完成构建，再运行测试。`remote-test logs TASK_ID` 读取运行日志。

面向 agent：请遵循 [AGENTS.md](AGENTS.md)。

## 引用

```bibtex
@misc{deepseek-harness2026,
  title={DeepSeek Harness: Everything is a Plugin},
  author={DeepSeek-AI},
  year={2026},
  publisher={GitHub},
  howpublished={\url{https://github.com/deepseek-ai/deepseek-harness}},
}
```

## 许可证

[MIT](LICENSE) 适用于 Harness 与 True North 各包。捆绑组件保留各自条款，包括[产品自有专有画布组件](THIRD_PARTY_NOTICES.md#product-owned-canvas-components)。

第三方依赖及其许可证见 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)。
