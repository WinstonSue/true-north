---
description: "The desktop application bundle: renderer plugins, local authenticated APIs, and agent presets over dsh-base."
kind: "package-bundle"
---

# @deepseek-ai/dsh-desktop-app

English | [中文](README.zh.md)

## Summary

The Desktop profile includes this bundle after `dsh-base` to provide chat, settings, workspace APIs, and agent presets. Electron owns the application page and loads its packaged renderer. The Host provides authenticated local communication without a standalone browser application.

## Table of Contents

- [Use this package](#use-this-package)
- [Understand the implementation](#understand-the-implementation)
- [Further Exploration](#further-exploration)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

-----

<a id="use-this-package"></a>
## Use this package

Desktop profiles start device listeners with `listenForDevices` from `@deepseek-ai/dsh-desktop-app/remote-listener`.

`listenForDevices` serves the browser on a separate interface with an explicit HTTPS origin. A Tailscale Serve upstream must bind to loopback. The listener authenticates each API request and WebSocket upgrade with a device grant. Closing it terminates sockets without stopping the local Desktop Host. Set `mobileDist` to serve the mobile site at `/m/` with the same device grant.

Desktop initializes and maintains its reserved profile with `dsh-base`, this bundle, and `dsh-true-north-app`, in that order. Use the [desktop application](../../../apps/desktop/README.md) to run it; CLI, SDK, and ACP profiles retain their own applications. A profile patch can override the contributed rows.

### What you get

The bundle supplies client plugins for conversations, settings, workspaces, tools, files, terminals, and scheduled tasks, together with their Host APIs. The `standard`, `ptc`, `minimal`, and `cordis` preset declarations keep agent-scoped tools and prompts separate from shared Host services. The later True North layer selects the product defaults.

Electron loads the page from the [`desktop-renderer` package](../../../apps/desktop-renderer/). The local listener supplies authentication, RPC, uploads, streams, and plugin resources; it does not serve the renderer HTML or its application assets. Client-plugin HMR remains available through the desktop development watcher.

### Local authentication

The listener defaults to `127.0.0.1` and an OS-assigned port. The `desktop-auth` row rejects non-loopback listener overrides. Electron exchanges the process token for a signed cookie through the root route and keeps that credential outside the renderer cookie store.

A valid token GET receives a 303 cookie exchange; an authenticated GET receives an empty 204 response. Missing or invalid authentication receives 401, and other methods receive 405. No URL announcement, default-browser handoff, or Web deployment flags are provided.

-----

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation internals — click to expand</summary>

The manifest applies [`cordis.patch.yml`](cordis.patch.yml) and the four [`preset patches`](presets/) after the base layer. An id-targeted patch replaces the row’s complete `config`; later profile, home, and invocation patches retain their normal precedence.

The [`desktop-auth` plugin](src/index.ts) registers the root route through an effect and delegates cookie issuance to Connection. Disposing the fiber removes the route. Connection, client modules, and the webserver retain ownership of authenticated APIs, boot injections, plugin resources, and streaming; the launcher audits required entries before reporting readiness.

</details>

-----

<a id="further-exploration"></a>
## Further Exploration

- [Bundle group](../README.md) — profile layers.
- [Base bundle](../base/README.md) — shared model, tool, persistence, and safety defaults.
- [Connection](../../client/connection/README.md) — authentication and RPC.
- [Client HMR](../../client/hmr/README.md) — rebuilt plugin activation.

-----

<a id="model-experience"></a>
## Model Experience

Indirectly, through the [agent presets](../../preset/agent-preset/README.md) and their tool, persona, skill, and context plugins.

#### KV Cache effect

Authentication and renderer transport add no model tokens. Changes to selected preset plugins affect the request prefix according to each plugin’s documented behavior.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- **Desktop carrier required** — the bundle supplies no standalone HTML application; the Electron renderer and matching runtime must be available together.
- **Local transport only** — a non-loopback listener prevents authentication-plugin activation and fails the required startup audit.
- **Complete config replacement** — a row override must retain every field required by its owning plugin.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

None.

</details>
