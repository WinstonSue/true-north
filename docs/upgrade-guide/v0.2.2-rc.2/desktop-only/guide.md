---
kind: upgrade-guide
description: The standalone Web application is removed; use the Electron desktop application for the graphical interface.
---

# Desktop graphical interface

English | [中文](guide.zh.md)

## Change

The `web` and `true-north` browser profiles, Web deployment flags, PWA, browser-worker preview and Liveshare viewer are removed. Existing browser profiles and their data remain on disk. Launching a retired profile, or a custom profile selecting `@deepseek-ai/dsh-web-app`, reports a migration error instead of starting a browser application.

The graphical interface runs through Electron. `@deepseek-ai/dsh-desktop-app` replaces `@deepseek-ai/dsh-web-app`; `@deepseek-ai/dsh-desktop-renderer` replaces `@deepseek-ai/dsh-web-frontend`. Desktop upgrades replace installation-owned bundle references while preserving user patches, third-party plugins and data. The internal Host still authenticates local API and stream requests, but does not serve the application HTML.

ACP, plugin management, AI search and fetch, and the desktop's embedded browser remain available. Harness SDK and headless retirement is covered by the [SDK and headless guide](../remove-sdk-headless/guide.md). Business databases and Session formats are unchanged.

## Migration

1. Stop the browser server. Keep its existing data directory; this change does not import it into the desktop data directory.
2. In a source checkout, run `pnpm install` and `pnpm dev`. After a complete build, use `pnpm start` to launch existing desktop artifacts. `start:web`, `dev:web`, `make web` and `make dev-web` have no replacement browser server.
3. Remove custom configuration targeting `web-startup` or `web-runtime`. Do not replace a browser profile's bundle name to expose the desktop renderer over HTTP. Use the desktop application's managed profile for graphical plugins; existing retired profiles remain accessible to `dsh plugin --profile <name>` for inspection or cleanup.
4. Verify that the desktop opens its business pages and existing records. An ordinary browser pointed at the internal Host must not receive the graphical application.
