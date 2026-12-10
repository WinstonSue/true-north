# 通过 GitHub Webhook 创建评审会话

[English](github-review.md) | 中文

此可选 overlay 会为 True North Desktop 增加一个专用签名 GitHub 端点。当已配置仓库中的 pull request 从 draft 变为 ready for review 时，规则会在该仓库的 Desktop Workspace 下创建带标题的根 Session，并启动只读评审提示词。

## 前置条件

- 一个可由 DSH 注册为 Desktop Workspace 的本地 checkout。
- 一个可通过 `DSH_GITHUB_WEBHOOK_SECRET` 凭据引用访问的高熵 GitHub webhook 密钥。
- 一个可以把单个公共 URL 转发到 loopback 监听器的 TLS 反向代理或 tunnel。
- GitHub webhook 订阅 Pull requests 事件，且 content type 为 `application/json`。

overlay 默认使用启动目录作为 Workspace，并监听 `127.0.0.1:3081`。可通过 `DSH_GITHUB_REVIEW_WORKSPACE` 与 `DSH_GITHUB_WEBHOOK_PORT` 覆盖它们。

## 启动 DSH

生成密钥，并在重启后继续使用同一值：

```sh
export DSH_GITHUB_WEBHOOK_SECRET="$(openssl rand -hex 32)"
printf '%s\n' "$DSH_GITHUB_WEBHOOK_SECRET"
```

先初始化 Desktop 并完全退出。使用可管理保留 profile 的 [Desktop 内置命令](../../../apps/desktop/README.zh.md#bundled-command-runtime)；npm CLI 不允许该操作。通过**设置 → 打开配置文件**确认本次 Desktop 安装的实际 Harness home，将其设为 `DSH_HOME`，再安装两个实验包。GitHub 适配器需要显式安装 webhook 运行时 peer：

```sh
export DSH_HOME=/absolute/path/to/desktop/harness
dsh plugin --profile desktop add @deepseek-ai/dsh-webhook @deepseek-ai/dsh-webhook-github
```

把 `$DSH_HOME/profiles/desktop/node_modules/@deepseek-ai/dsh-webhook-github/examples/github-review/` 中的两个文件复制到 `$DSH_HOME/profiles/desktop/github-review/`。保留现有条目，将复制后的 `cordis.yml` patch 列表合并到 Desktop 的 `cordis.patch.yml`，并把规则的相对 `name: './github-ready-review-rule.mjs'` 改为复制文件的绝对路径。规则保留在 profile 中，才能解析该 profile 安装的 peer。

将 `DSH_GITHUB_WEBHOOK_SECRET`、绝对路径 `DSH_GITHUB_REVIEW_WORKSPACE` 以及可选的 `DSH_GITHUB_WEBHOOK_PORT` 覆盖值保存到 `$DSH_HOME/.env`，供 Desktop 下次启动读取。重新打开 Desktop 激活配置。不要通过 `dsh desktop` 启动保留 profile。

仓库中的示例位于 `packages/experimental/webhook-github/examples/github-review/`。Webhook 包不随 CLI 安装，也不出现在官方插件列表中；安装包与提供 overlay 是两个独立步骤。

## 暴露专用端点

Desktop 保留自己的 loopback 认证 RPC 监听器，不提供浏览器应用。overlay 会在隔离 realm 中挂载第二个 WebServer；其中只注册 `POST /github`，其他路径均返回 `404`。

Caddy 配置可以只暴露该监听器：

```caddyfile
hooks.example.com {
  route {
    @github path /github
    reverse_proxy @github 127.0.0.1:3081
    respond 404
  }
}
```

GitHub 配置如下：

```text
Payload URL:  https://hooks.example.com/github
Content type: application/json
Secret:       DSH_GITHUB_WEBHOOK_SECRET value
Events:       Pull requests
Active:       yes
```

## 规则行为

规则只接受来源 `primary-github`、仓库 `deepseek-ai/deepseek-harness`、事件 `pull_request` 与动作 `ready_for_review`。它会把精确 head SHA 和选定 PR 字段传给评审提示词，把 JSON 标为不受信任的元数据，并禁止修改文件、分支、PR 或 GitHub 状态。

Session 请求选择 `standard` agent preset 与 `read-only` permission preset。`workspacePath` 通过 `WorkspaceRegistry.create()` 规范化，因此第一次匹配交付会在 Workspace 不存在时创建它，后续交付会复用它。

HTTP 响应刻意弱于 Agent 结果：`202` 表示签名与 JSON 已被接受，规则调用已在内存中调度。它不表示此规则已经匹配，也不表示已创建 Session。

## 程序化扩展

`run()` 是普通受信任 JavaScript。部署可以在返回 Session 请求前查询内部策略服务：

```js
const response = await fetch('https://policy.internal/pr-review', {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ repository: payload.repository.full_name }),
  signal,
})
if (!response.ok || (await response.json()).automaticReview !== true) return null
```

它还可以把仓库映射到不同本地路径：

```js
const workspacePath = {
  'deepseek-ai/deepseek-harness': '/path/to/deepseek-harness',
  'deepseek-harness/dsh-sdk': '/path/to/dsh-sdk',
}[payload.repository.full_name]
if (workspacePath === undefined) return null
```

## 交付语义

webhook runtime 不存储交付或执行状态。重复交付会运行规则，并可能创建另一个 Session。崩溃会丢失尚未接纳提示词的规则调用。提示词接纳后，工作由普通 Session 日志、persistence、Workspace 与 Agent 生命周期拥有。

webhook 密钥只验证入站 GitHub 数据。它不会向规则代码或所创建 Agent 授予出站 GitHub 访问权；规则或 Agent 需要时应单独配置该权限。
