---
kind: upgrade-guide
description: The Harness SDKs and headless application are removed from the desktop distribution.
---

# SDK and headless retirement

English | [中文](guide.zh.md)

## Change

The TypeScript and Python Harness SDKs, their JSON-RPC server, the Python runtime wheel and executable, and the `headless`, `sdk`, and `sdk-minimal` profiles are removed. The `subagent-dsh-sdk` provider is also removed. These entry points report retirement errors rather than opening a replacement profile. Custom profiles selecting their retired bundles also fail before application startup.

The removed npm packages are `@deepseek-ai/dsh-sdk-client`, `@deepseek-ai/dsh-sdk-jsonrpc-server`, `@deepseek-ai/dsh-sdk-protocol`, `@deepseek-ai/dsh-headless`, `@deepseek-ai/dsh-sdk-app`, `@deepseek-ai/dsh-sdk-minimal`, and `@deepseek-ai/dsh-subagent-dsh-sdk`. The Python distributions `deepseek-harness-sdk` and `deepseek-harness-runtime-bin` also retire. Remove custom `headless-startup`, `headless-runner`, `sdk-app-startup`, and `sdk-jsonrpc-server` rows; the SDK-only `DSH_MAX_TOKENS_AS_SUCCESS` and headless task and output options retire with their entry points.

Desktop, ACP, plugin management, and the Codex, Claude Code, and ACP subagent providers remain available. The desktop's Python and Office runtime remains bundled. Business databases and Session formats are unchanged; existing profiles, patches, and Session data remain on disk.

## Migration

1. Start tasks in the desktop application. Remove calls to the retired profiles and remove Harness SDK dependencies from integrations. An integration that needs automation must explicitly implement the supported ACP protocol; the retired SDK protocol has no compatibility endpoint.
2. Inspect or remove old profile plugins with `dsh plugin --profile <name>`. Retired profiles are not automatically converted to ACP or desktop profiles, and their data is not imported or deleted.
3. Remove `subagent-dsh-sdk` from custom configurations. Use the desktop's existing delegation providers for new work. Do not remove third-party provider SDKs or the desktop Python runtime.
4. Verify desktop task execution and Session recovery, and confirm that old SDK/headless invocations report retirement errors without rewriting their profiles.
