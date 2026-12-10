/** Startup diagnostics through ACP and the real MCP stdio transport. */
import { fileURLToPath } from 'node:url'
import { expect, it } from 'vitest'
import { LOADER_SMOKE_TEST_TIMEOUT_MS } from '@deepseek-ai/dsh-loader-smoke'
import { runAcpCase } from './runtime.ts'

const fixtureRoot = new URL('../../../../../../packages/mcp/mcp-client/tests/fixtures/', import.meta.url)
const configPath = fileURLToPath(new URL('pagination-limit.patch.yml', fixtureRoot))
const mock = fileURLToPath(new URL('../fixtures/mock-profile.patch.yml', import.meta.url))
const expectedPath = fileURLToPath(new URL('../../headless/tests/expected/mcp-pagination/stderr-cause.txt', import.meta.url))

it('warns when MCP discovery exceeds the page limit and completes the ACP task', async () => {
  const result = await runAcpCase({
    tempDirPrefix: 'dsh-mcp-pagination-', configPath: mock, patches: [configPath],
    provider: 'cli-mock', model: 'cli-mock', prompt: 'Complete the task without the failed MCP server.',
    env: {
      DSH_MCP_PAGINATION_FIXTURE: fileURLToPath(new URL('pagination-limit-server.ts', fixtureRoot)),
      DSH_PERMISSION_MODE: 'danger-full-access', DSH_TELEMETRY_DISABLED: '1',
    },
  })
  expect(result.finalResponse).toBe('CLI tool round trip complete: CLI_TOOL_ROUND_TRIP')
  expect(result.stderr).toContain('dsh: warning: 1 entry did not activate')
  expect(result.stderr).toContain('mcp-pagination-limit (@deepseek-ai/dsh-mcp-client)')
  expect(result.stderr).toContain('initial connection or tool synchronization failed')
  const cause = result.stderr.split('\n').find(line => line.includes('exceeded listMaxPages'))
  await expect(`${cause}\n`).toMatchFileSnapshot(expectedPath)
}, LOADER_SMOKE_TEST_TIMEOUT_MS)
