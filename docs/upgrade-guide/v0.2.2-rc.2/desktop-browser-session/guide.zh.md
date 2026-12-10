---
kind: upgrade-guide
description: "Desktop Browser 将临时工作区分区替换为所有项目共用的持久网站会话。"
---

# Desktop Browser 共用持久网站会话

[English](guide.md) | 中文

## 变更

Desktop Browser 使用 `WebContentsView` 和单个持久化的 `persist:embedded-browser` 分区。网站 Cookie 和存储在项目间共享，并按站点的有效期规则跨应用重启保留。此前，各工作区的分区相互独立且不持久化。应用主页面和 Platform 账户页面仍使用单独的会话。

已保存 tab 的地址和标题格式保持不变。重启后不恢复页面内存、表单或原生导航历史；已保存页面仍需明确点击恢复或刷新才加载。

## 迁移

1. 升级后重启 Desktop。已有临时网站会话不会复制到持久分区。
2. 恢复 Browser 页面，按需重新登录。所有项目现在使用同一网站账号；退出网站登录也会影响其他项目。
3. 重启 Desktop 并恢复同一页面，确认尚未过期的网站登录仍可使用。不需要迁移 Session log 或数据库。
