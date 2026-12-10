# Agent Note: Web 监听器原生 HTTPS

Status: implemented

[English](2026-09-23-native-https-web-listener.md) | 中文

## Problem

选择 HTTPS Host 监听器的组合需要加密 token 与 Cookie 传输、可靠的证书失败行为，以及由传输决定的 Cookie audience。公告 URL 或转发 header 不能建立 socket 加密或证书信任。

## Decision

WebServer 通过插件配置中的 `tls: { certFile, keyFile }` 提供可选 TLS。证书与不带口令的私钥 PEM 文件在绑定前加载；材料不可读、为空、无效或不匹配时激活失败，绝不回退到 HTTP。HTTP 仍为默认值。两种传输共用路由、升级与释放；释放也负责未完成的 TLS 握手。

`webServer.protocol` 决定监听器 URL 及 Connection 的 `Secure` cookie 属性。转发 header 与公告 URL 都不控制加密或该属性。显式 Host 端口授权按监听器的 scheme 归一化，Origin 比较则按 Origin 的 HTTP(S) scheme 进行，以允许 HTTPS 代理保留 HTTP 上游。TLS 不授予额外的 Host authority，也不替代认证。

API authority 校验不会把代理的上游传输等同于浏览器页面的 scheme。HTTPS 监听器可接受 authority 匹配的 HTTP Origin，但 `sec-fetch-site: cross-site` 仍会拒绝请求，且请求仍须认证。区分 scheme 的 `SameSite=Strict` cookie 阻止浏览器跨 scheme 携带凭据；这不表示支持以 HTTP 向公开浏览器前端提供页面、同时使用 TLS 上游。

HTTP cookie audience 保留既有写法，避免启用 TLS 支持时使无关的 HTTP 会话失效。HTTPS cookie 名称与签名 audience 包含 `https:` scheme，因此即使修改 cookie 名称，HTTP 凭据也不能在任何 HTTPS 端口上重放。默认端口遵循 URL 归一化，不为 443 端口另设写法。

证书签发、信任、续期与更换归操作者负责。每次激活只读取一次文件；更换后需重新加载监听器或重启进程。证书必须覆盖 TLS 客户端拨号的 hostname 或 IP。端口由应用组合提供。Desktop 选择回环监听器和系统分配的端口；这些通用 TLS 配置不提供独立浏览器应用。

## Alternatives considered

**要求终止 TLS 的代理。** 仍然支持，但会为直接访问的监听器增加一个服务。

**根据 `publicUrl` 或转发 header 推导传输或 cookie 安全属性。** 公告不描述接收请求的 socket，请求 header 也不能建立可信代理身份。原生监听器状态使这一决策独立于代理策略。

**签发、续期或生成证书。** 这会增加证书生命周期与信任分发职责。自动生成证书本身不能建立浏览器信任。

**证书错误时回退到 HTTP。** 这会在操作者明确要求加密时暴露凭据；激活必须失败。

## Consequences

直接 HTTPS 不需要终止 TLS 的代理。HTTP 监听器前的 HTTPS 代理仍负责外部 cookie 重写。HTTPS 监听器签发 `Secure` cookie，因此公开部署的浏览器侧必须保持 HTTPS，而不应依赖本地浏览器对 HTTP 的例外。监听器配置归 [WebServer 包](../../../../packages/host/webserver/README.zh.md)所有。

本决策部分取代[浏览器启动 token 认证](2026-08-24-browser-token-authentication.zh.md)与[具体绑定地址](2026-09-19-concrete-web-bind-address.zh.md)中仅支持 HTTP 的前提。这些说明分别继续定义 cookie 载荷与有效期及绑定准入，保持活跃。

## Testing

WebServer 套件覆盖校验证书的 HTTPS、无效材料与释放。Connection 覆盖由监听器决定的 cookie 属性、跨协议凭据重放和精确端口授权。Desktop 启动套件覆盖匹配的 WS/WSS 凭据及不同传输下的拒绝。
