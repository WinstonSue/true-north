# 配置持久插件

[English](dynamic-cordis.md) | 中文

True North Desktop 从保留 profile 读取持久插件配置。产品不提供创造模式或面向模型的插件管理工具。请直接在 profile patch 中配置可选插件。

## 连接 MCP 服务器

通过**设置 → 打开配置文件**打开已有的 `cordis.patch.yml`，保留其他设置并合并 MCP client 条目。通用字段见[记忆 MCP 指南](../../guide/mcp-memory.zh.md)，传输与连接失败语义见 [MCP client 参考](../../../../packages/mcp/mcp-client/README.zh.md)。

完全退出并重新打开 Desktop，等待配置的 `mcp__<serverName>__<tool>` 工具出现，再要求模型调用服务器的 `ping` 工具。调用成功才能确认激活；仅保存配置不代表已激活。

从同一 patch 删除该条目并重启 Desktop，即可断开服务器。外部组合包只能通过 [Desktop 内置命令](../../../../apps/desktop/README.zh.md#bundled-command-runtime)安装到已有的 `desktop` profile。
