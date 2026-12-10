---
kind: upgrade-guide
description: 独立 Web 应用已移除，图形界面改用 Electron 桌面应用。
---

# 桌面图形界面

[English](guide.md) | 中文

## 变更

`web` 和 `true-north` 浏览器 profile、Web 部署参数、PWA、浏览器 Worker 预览及 Liveshare 查看器已移除。现有浏览器 profile 和数据仍保留在磁盘。启动退役 profile，或选择 `@deepseek-ai/dsh-web-app` 的自定义 profile，都会报告迁移错误，不会启动浏览器应用。

图形界面通过 Electron 运行。`@deepseek-ai/dsh-desktop-app` 替代 `@deepseek-ai/dsh-web-app`；`@deepseek-ai/dsh-desktop-renderer` 替代 `@deepseek-ai/dsh-web-frontend`。桌面升级会替换安装所属的 bundle 引用，保留用户 patch、第三方插件和数据。内部 Host 继续认证本地 API 和流请求，但不提供应用 HTML。

ACP、插件管理、AI 搜索与抓取，以及桌面内置浏览器继续可用。Harness SDK 与 headless 的退役见 [SDK 与 headless 指南](../remove-sdk-headless/guide.zh.md)。业务数据库和 Session 格式保持不变。

## 迁移

1. 停止浏览器服务器。保留其现有数据目录；本次变更不会将其导入桌面数据目录。
2. 在源码 checkout 执行 `pnpm install` 和 `pnpm dev`。完成完整构建后，使用 `pnpm start` 启动已有桌面产物。`start:web`、`dev:web`、`make web` 和 `make dev-web` 不再提供浏览器服务器。
3. 移除针对 `web-startup` 或 `web-runtime` 的自定义配置。不要通过替换浏览器 profile 的 bundle 名称来以 HTTP 暴露桌面界面。图形插件使用桌面应用管理的 profile；现有退役 profile 仍可通过 `dsh plugin --profile <name>` 检查或清理。
4. 确认桌面能够打开业务页面和已有记录。普通浏览器访问内部 Host 时，不应获得图形应用。
