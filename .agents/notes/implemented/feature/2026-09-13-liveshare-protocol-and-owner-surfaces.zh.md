# Agent Note: Liveshare——与同事分享 DSH 会话

Status: implemented

[English](2026-09-13-liveshare-protocol-and-owner-surfaces.md) | 中文

## Problem

同事查看智能体会话需要所有者的渲染结果与明确授权，不需要所有者凭据或不受限制的宿主访问。分享还引入了可能比通信载体存在更久的会话日志身份，而插件的选择状态也可能与其条目是否运行不同。即使分享载体不存在，这些区别仍约束保留的消息来源和插件管理行为。

## Decision

[仅保留桌面 GUI 的决策](../simplification/2026-12-01-desktop-only-gui.zh.md)退役 LiveShare 发布、Relay 与读者通信、所有者登录路由和分享对话框。本说明保留仍然适用的原有 principal 与通用插件可见性决策，不表示存在已安装的分享能力。

### 保留的消息 principal

读者已记录的 user-rpc 来源可以包含 share-viewer principal，带分享 ID、Relay 断言的身份三元组，以及仅供归属展示的可选显示名。凭据与头像永不属于该 principal；显示名不是授权键。已有会话数据和历史持久化 schema 保持可读，无需恢复已移除的分享实现。[Principal 架构](../architecture/2026-10-12-peer-principal-and-remote-access.zh.md)和[持久化变更确认](../../../../docs/persistence-changes/2026-10-13-liveshare-share-viewer-principal.zh.md)持有共享类型与历史字段。

只有进程内准入代码可以指定活跃 Peer 的 principal。请求体身份和持久化归属不能扩大其访问权限。没有已注册策略的非 owner 种类不会获得授权；读者页面从不充当安全边界。任何重新引入的分享载体都必须在所有者操作处执行授权，并在撤销后重新检查排队输入，不能依赖隐藏控件或先前记录的身份。

### 通用组合包可见性

包通过 dsh.bundle.listedByDefault: false 声明默认隐藏意图。管理器保留通用 manifest 规则，不维护客户端包名集合。普通组合包默认展示；默认隐藏的组合包在启用、显式安装或其已声明条目运行时变为可见。管理清单始终完整。隐藏卡片在满足相同展示条件之前，不能通过组合包导航访问。

enabled 标志表示在 dsh.profile.bundles 中选中，不表示成功运行。通过 cordis.patch.yml 插入条目，可以在未选中组合包时运行它们。只检查 enabled 会隐藏用户已显式激活的插件；在 Host 中重定义 enabled 则会为展示规则改变共享契约。BundleInfo.rows 与客户端条目状态提供独立的运行答案。

## Alternatives considered

**让读者页面决定访问权限。** 页面可以改变控件或请求；所有者操作必须独立执行授权。保留的身份数据是归属信息，不是凭据。

**根据显示身份推导访问权限。** 显示字段不能建立准入所有者信任的已验证 provider、tenant 与 subject。

**只检查组合包的 enabled 标志。** 条目补丁激活路径不会选中组合包，因此插件运行时卡片反而仍会隐藏。

**在 Host 中重定义实际启用状态。** 共享消费者需要 enabled 继续表示配置选择；展示层可以改用已有条目状态。

**保留客户端隐藏包名列表。** 每个新隐藏组合包都会要求新增产品专属例外；包 manifest 可以表达同一意图，而不让通用管理依赖某项能力。

## Consequences

旧会话归属在功能移除后继续存在，但不恢复分享、凭据、ACL 或读者执行。运行时不提供 LiveShare 创建、续期、发布、读者模式或同事选择。已退役的插件方法目录作为[归档决策](../../archived/feature/2026-11-02-liveshare-plugin-method-catalog.md)保留。

默认隐藏的组合包在显式激活前保持不可发现，但选中、安装和运行仍是不同事实。插件管理测试覆盖配置选择与已声明条目运行两种情况。退役过程不重写已有会话代际或持久化变更确认。
