# Create review Sessions from GitHub webhooks

English | [中文](github-review.zh.md)

This opt-in overlay adds a dedicated signed GitHub endpoint to True North Desktop. When a pull request in the configured repository changes from draft to ready for review, the rule creates a titled root Session under the repository's Desktop Workspace and starts a read-only review prompt.

## Prerequisites

- A local checkout that DSH may register as a Desktop Workspace.
- A high-entropy GitHub webhook secret available through the `DSH_GITHUB_WEBHOOK_SECRET` credential reference.
- A TLS reverse proxy or tunnel that can forward one public URL to the loopback listener.
- GitHub webhook subscription to the Pull requests event with content type `application/json`.

The overlay defaults the Workspace to the launch directory and the listener to `127.0.0.1:3081`. Override them with `DSH_GITHUB_REVIEW_WORKSPACE` and `DSH_GITHUB_WEBHOOK_PORT`.

## Start DSH

Generate a secret and retain the same value across restarts:

```sh
export DSH_GITHUB_WEBHOOK_SECRET="$(openssl rand -hex 32)"
printf '%s\n' "$DSH_GITHUB_WEBHOOK_SECRET"
```

Initialize Desktop once and fully quit it. Use the [Desktop-installed command](../../../apps/desktop/README.md#bundled-command-runtime), which can manage the reserved profile; the npm CLI cannot. Set `DSH_HOME` to this Desktop installation's actual Harness home, found through **Settings → Open configuration file**, before installing both experimental packages. The GitHub adapter requires its webhook runtime peer explicitly:

```sh
export DSH_HOME=/absolute/path/to/desktop/harness
dsh plugin --profile desktop add @deepseek-ai/dsh-webhook @deepseek-ai/dsh-webhook-github
```

Copy both files from `$DSH_HOME/profiles/desktop/node_modules/@deepseek-ai/dsh-webhook-github/examples/github-review/` into `$DSH_HOME/profiles/desktop/github-review/`. Merge the copied `cordis.yml` patch list into the existing Desktop `cordis.patch.yml`, preserving other entries. Replace the rule's relative `name: './github-ready-review-rule.mjs'` with that copied file's absolute path. Keeping the rule under the profile lets it resolve profile-installed peers.

Save `DSH_GITHUB_WEBHOOK_SECRET`, an absolute `DSH_GITHUB_REVIEW_WORKSPACE`, and any `DSH_GITHUB_WEBHOOK_PORT` override in `$DSH_HOME/.env` so Desktop reads them on its next launch. Reopen Desktop to activate the configuration. Do not launch the reserved profile through `dsh desktop`.

The repository example lives under `packages/experimental/webhook-github/examples/github-review/`. The CLI does not install webhook packages or list them as Official plugins; installing the packages and supplying the overlay are separate steps.

## Expose the dedicated endpoint

Desktop keeps its own authenticated RPC listener on loopback and serves no browser application. The overlay mounts a second WebServer in an isolated realm; only `POST /github` is registered there, and every other path returns `404`.

A Caddy configuration can expose only that listener:

```caddyfile
hooks.example.com {
  route {
    @github path /github
    reverse_proxy @github 127.0.0.1:3081
    respond 404
  }
}
```

Configure GitHub with:

```text
Payload URL:  https://hooks.example.com/github
Content type: application/json
Secret:       DSH_GITHUB_WEBHOOK_SECRET value
Events:       Pull requests
Active:       yes
```

## Rule behavior

The rule accepts only source `primary-github`, repository `deepseek-ai/deepseek-harness`, event `pull_request`, and action `ready_for_review`. It passes the exact head SHA plus selected PR fields to the review prompt, labeling the JSON as untrusted metadata and forbidding file, branch, PR, or GitHub mutation.

The Session request selects the `standard` agent preset and `read-only` permission preset. `workspacePath` is canonicalized through `WorkspaceRegistry.create()`, so the first matching delivery creates the Desktop Workspace when absent and later deliveries reuse it.

The HTTP response is intentionally weaker than the Agent outcome: `202` means the signature and JSON were accepted and rule calls were scheduled in memory. It does not mean this rule matched or that a Session was created.

## Programmatic extensions

`run()` is ordinary trusted JavaScript. A deployment can query an internal policy service before returning a Session request:

```js
const response = await fetch('https://policy.internal/pr-review', {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ repository: payload.repository.full_name }),
  signal,
})
if (!response.ok || (await response.json()).automaticReview !== true) return null
```

It can also map repositories to different local paths:

```js
const workspacePath = {
  'deepseek-ai/deepseek-harness': '/path/to/deepseek-harness',
  'deepseek-harness/dsh-sdk': '/path/to/dsh-sdk',
}[payload.repository.full_name]
if (workspacePath === undefined) return null
```

## Delivery semantics

The webhook runtime stores no delivery or execution state. Repeated delivery runs the rule and may create another Session. A crash loses rule calls that have not admitted their prompt. After prompt admission, the ordinary Session log, persistence, Workspace, and Agent lifecycle own the work.

The webhook secret authenticates inbound GitHub data only. It grants neither rule code nor the created Agent outbound GitHub access; configure that authority separately when a rule or Agent needs it.
