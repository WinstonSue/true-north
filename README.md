# True North（知止）

English | [中文](README.zh.md)

True North is a personal-affairs desktop application for goals, tasks, spending, inventory, saved material, travel and local account metadata. Start with [desktop development](apps/desktop/README.md#develop), [business modules](packages/true-north/README.md) and the [distribution and data-home guide](docs/upgrade-guide/v0.2.2-rc.2/true-north-distribution/guide.md). Local business pages work without model credentials; AI uses the native provider settings.

This distribution uses the fixed DeepSeek Harness release recorded in [dsh-upstream.json](dsh-upstream.json), which also lists local patch owners for selective upgrades. DeepSeek Harness (`dsh`) is an open-source agent harness developed by [DeepSeek AI](https://deepseek.com).

It is built on an **everything-is-a-plugin** architecture and powered by [Cordis](https://github.com/cordiverse/cordis), whose design is described in [_A Programming Paradigm for Spatiotemporal Composability_](https://arxiv.org/abs/2608.25512).

Upstream documentation: [DeepSeek Harness](https://deepseek-harness.github.io/deepseek-harness/).

## Main branch update · 2026-12-16

- Open the desktop workspace directly. Use local features without signing in and configure a model when you need AI.
- Group tasks by goal, review focus time and set reminders before deadlines. Review suggested changes before applying them.
- Track account balances by currency, reconcile transfers and review bill imports. Filter monthly totals and spending categories by account, currency and date.
- Manage schedules, workflows and run history in Automation. Review pending items in the inbox and manage local backups in Settings.

**Before upgrading**, close the old app and back up its data directory. This edition uses a separate `TrueNorthDSH` directory and leaves legacy data in place without importing it. Older builds cannot open upgraded ledgers or workflow databases. Keep the original backup for rollback. See the [upgrade guide](docs/upgrade-guide/v0.2.2-rc.2/true-north-distribution/guide.md).

## Developer preview

DeepSeek Harness is in _developer preview_ and iterating rapidly. **THERE WILL BE COMPATIBILITY-BREAKING CHANGES.**

Review the [safety notice](SAFETY.md) before running the project.

## Run

Run the True North desktop application from this checkout:

```sh
pnpm install
pnpm dev
```

`pnpm dev` builds the runtime, launches Electron and rebuilds renderer assets during development. After a complete build, `pnpm start` launches the existing artifacts. Local business pages work without model credentials. See the [desktop development guide](apps/desktop/README.md#develop) for isolated development data and model setup.

[ACP](packages/acp/README.md) remains available for automation, and the [CLI](apps/cli/README.md) owns profile startup and plugin management.

## Support and upstream

- See the [True North product roadmap](docs/product-roadmap.md) for work under consideration.
- Report True North product issues or suggestions in [WinstonSue/true-north](https://github.com/WinstonSue/true-north/issues).
- Upstream runtime documentation: [DeepSeek Harness](https://deepseek-harness.github.io/deepseek-harness/).

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md).

## Development

Start with the [development guide](docs/development.md) and [architecture documentation](docs/architecture.md).

`make help` lists the desktop launch and build commands. The [development guide](docs/development.md#application-commands) describes their build and watcher behavior.

With the user-level `remote-test` CLI installed and this checkout registered in `~/.config/remote-test/config.json`, `pnpm test:remote -- path/to/spec.ts` submits the selected unit tests in a frozen source copy. Omit the file filter to run the unit suite. Use `remote-test run product` for the True North business tests. The configured executor creates a snapshot commit, installs dependencies and builds the repository before testing. `remote-test logs TASK_ID` retrieves the run log.

For agents, follow [AGENTS.md](AGENTS.md).

## Citation

```bibtex
@misc{deepseek-harness2026,
  title={DeepSeek Harness: Everything is a Plugin},
  author={DeepSeek-AI},
  year={2026},
  publisher={GitHub},
  howpublished={\url{https://github.com/deepseek-ai/deepseek-harness}},
}
```

## License

[MIT](LICENSE) applies to the Harness and True North packages. Bundled components retain their own terms, including the [product-owned proprietary canvas components](THIRD_PARTY_NOTICES.md#product-owned-canvas-components).

Third-party dependencies and their licenses are disclosed in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
