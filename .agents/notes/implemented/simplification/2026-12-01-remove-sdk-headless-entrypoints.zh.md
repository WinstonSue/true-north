# Agent Note: 桌面与 ACP 应用入口

Status: implemented

[English](2026-12-01-remove-sdk-headless-entrypoints.md) | 中文

## Problem

桌面产品需要归属明确的应用生命周期和由 ACP 提供的自动化。维护额外 SDK 协议、语言客户端、单文件运行时发行和单次命令投影，会增加独立的发布与恢复义务，却没有桌面消费者。

## Decision

Desktop 与 ACP 是持续维护的应用入口。共享 dsh 启动器继续负责 profile、插件管理和桌面启动；SDK 与 headless 应用没有兼容启动模式。退役名称和 bundle 选择在配置写入前失败，不会静默产生不完整的 base profile。用户 patch 和持久数据保留在磁盘。

Codex 提供方在包内拥有仅剩的 JSON-RPC 传输消费者。SSH 保留共享可执行文件 staging 与打包；桌面保留 Python 和 Office 运行时。提供方 SDK 归属于保留的集成，与退役 Harness SDK 相互独立。

历史 Session 输入保持不可变。活动共享回归通过 ACP 执行，桌面原生命令通过 Electron 执行。仅供兼容性检查的 corpus owner 不能指定可运行 profile、启动应用或重写代际，也不能替代活动行为覆盖。迁移后的载体写入独立的当前输出预期。

## Alternatives considered

**为测试保留隐藏 headless 应用。** 这会在移除公开功能后保留第二个可运行应用及其关闭和输出义务。测试改为驱动受支持入口。

**为 Codex 保留 SDK protocol 包。** 单个剩余消费者需要包内实现，无需保留带有闲置请求类型的公开 Harness 协议。

**随客户端适配器删除录制。** 这会失去已发布格式和保留工具的证据。存储兼容性与活动应用执行由不同归属方负责。

## Consequences

外部调用者失去 Harness SDK 与单次 CLI 接口。桌面能力和 ACP 自动化仍可独立测试。[升级指南](../../../../docs/upgrade-guide/v0.2.2-rc.2/remove-sdk-headless/guide.zh.md)负责迁移动作。未来增加入口需要实际产品消费者及完整的生命周期证据。
