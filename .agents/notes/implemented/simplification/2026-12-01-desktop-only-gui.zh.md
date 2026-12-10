# Agent Note: 桌面端拥有产品 GUI

Status: implemented

[English](2026-12-01-desktop-only-gui.md) | 中文

## Problem

产品使用同一套渲染资源和 Host，同时支持 Electron 应用与独立启动的浏览器应用。维护两套启动和部署路径，还会携带仅保留桌面的产品不再提供的浏览器安装资源、Worker 预览和 LiveShare 读者页面分发。若直接移除共享客户端或 HTTP 服务，则会破坏 Electron 自己的页面与通信。

## Decision

Electron 拥有唯一的产品 GUI。desktop-renderer 应用构建页面与资源；desktop-app 组合包提供 Host 与客户端插件组合。私有 Desktop Host 仍通过共享 dsh runner 启动专属桌面配置。Headless、SDK、ACP，以及面向模型的网页搜索和抓取继续作为独立支持的能力存在。

Host 保留经过认证的回环 HTTP 与 WebSocket 通信，承载 API、上传、流和插件资源。Electron 在 dsh-app://app 提供打包页面，通过私有 IPC 接收启动注入，并用 Host 进程 token 换取签名 Cookie。Host 根路由负责交换，不返回应用 HTML。独立 Web 配置启动、打开浏览器、公开部署参数、PWA 安装、Worker 预览和 LiveShare 发布不再提供。

已发行会话代际、消息来源 principal 和持久化变更确认保持完整。保留的 principal 是归属数据，不表示当前授权，也不要求重建退役的读者页面。已有桌面配置替换安装程序所属的 Web 组合包引用，同时保留用户补丁、外部插件和包管理器状态。

[LiveShare 决策](../feature/2026-09-13-liveshare-protocol-and-owner-surfaces.zh.md)继续作为保留 principal 和通用组合包可见性规则的活跃记录。已退役的[插件目录](../../archived/feature/2026-11-02-liveshare-plugin-method-catalog.md)与 [Worker 预览设计](../../archived/architecture/2026-10-14-webworker-preview-profile-parity.md)成为历史记录。当前客户端加载和 Inspector 说明持有仍受支持的通信与失败策略。

[共享桌面运行时决策](../architecture/2026-09-10-desktop-web-wrapper.zh.md)继续持有公共 profile runner、认证本地通信、分离包所有权和原生恢复。页面所有权与桌面组合包元组由本说明定义。

## Alternatives considered

**只隐藏 Web 启动命令。** 这会使浏览器页面组合、预览产物、部署参数和测试继续作为需维护的产品路径存在，尽管产品只保留一个 GUI 载体。

**删除所有浏览器渲染代码，并用 IPC 替换本地 HTTP。** Electron 仍需要渲染资源和动态插件。替换已有认证、API 与流会引入新的通信重构工作，却不会再减少任何受支持的用户入口。

**随 LiveShare 一起删除历史 principal。** 功能可用性与存储数据解释是两项独立义务；删除已发行记录或改变其含义会使旧会话无法安全读取。

## Consequences

仅浏览器安装、预览和远程分享流程不再可用。恢复这些能力需要明确的产品决定，以及完整的载体、授权、打包和验证设计；闲置的 principal 或通用通信能力不构成支持承诺。桌面开发继续在统一启动器拥有的监视器生命周期内重建客户端插件和渲染资源。

桌面启动与配置升级测试覆盖无 HTML 页面的 token 交换及用户状态保留。渲染资源检查拒绝 Web 入口与 PWA 资源。功能移除不重新生成历史 schema 或已提交的会话代际。
