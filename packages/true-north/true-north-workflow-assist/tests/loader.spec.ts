/** Actual Loader compositions restore assistance Sessions in fresh source and artifact processes. */
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect, it, onTestFinished } from 'vitest'
import { runLoaderSmoke } from '@deepseek-ai/dsh-loader-smoke'

it.each(['src', 'lib'] as const)(
  'boots and restores conflict assistance through the %s Loader composition',
  async (mode) => {
    const root = await mkdtemp(join(tmpdir(), 'true-north-conflict-loader-'))
    onTestFinished(() => rm(root, { recursive: true, force: true }))
    const face = mode === 'src' ? 'src/index.ts' : 'lib/index.js'
    const entry = (path: string, config: object = {}) => ({
      id: path.split('/').at(-1),
      name: new URL(`../../../${path}/${face}`, import.meta.url).href,
      config,
    })
    const configPath = join(root, 'cordis.yml')
    await writeFile(
      configPath,
      JSON.stringify([
        entry('llm/llm'),
        entry('core/session'),
        entry('session/session-projection'),
        entry('core/system-prompt'),
        entry('core/tools'),
        entry('core/tool-executor-native'),
        entry('core/agent'),
        entry('core/agent-loop', { agents: [] }),
        entry('api/remote-access'),
        entry('session/session-persistence-jsonl', { root: join(root, 'sessions'), compression: 'none' }),
        entry('preset/agent-preset-registry', { default: 'conflict-test' }),
        entry('true-north/true-north-workflow', { databasePath: join(root, 'workflow.sqlite') }),
        entry('mcp/mcp-resources'),
        entry('true-north/true-north-library', {
          databasePath: join(root, 'library.sqlite'),
          documentsPath: join(root, 'documents'),
        }),
        entry('true-north/true-north-resources'),
        entry('true-north/true-north-workflow-assist', { presetId: 'conflict-test' }),
        entry('preset/agent-preset', {
          id: 'conflict-test',
          plugins: [
            { name: new URL(`../${mode === 'src' ? 'src/policy.ts' : 'lib/types/policy.js'}`, import.meta.url).href },
            { name: new URL(`../${mode === 'src' ? 'src/preset.ts' : 'lib/types/preset.js'}`, import.meta.url).href },
          ],
        }),
      ]),
    )
    for (const stage of ['seed', 'read'] as const) {
      const result = await runLoaderSmoke({
        label: `workflow-assist-${mode}-${stage}`,
        cwd: root,
        binScript: fileURLToPath(new URL('./fixtures/process.ts', import.meta.url)),
        libBinScript: fileURLToPath(new URL('./fixtures/process.ts', import.meta.url)),
        configPath,
        binArgs: [configPath, stage],
        tsconfigPath: fileURLToPath(new URL('../../../../tsconfig.base.json', import.meta.url)),
        mode,
        sourceImport: 'tsx/esm',
      })
      const line = result.stdout.split('\n').find(value => value.startsWith('TRUE_NORTH_CONFLICT:'))
      expect(line).toBeDefined()
      expect(JSON.parse(line!.slice('TRUE_NORTH_CONFLICT:'.length))).toEqual({
        stage,
        bindingRestored: true,
        schemas: [
          'list_mcp_resource_templates',
          'list_mcp_resources',
          'read_mcp_resource',
          'read_workflow_conflict',
          'suggest_workflow_conflict_resolution',
        ],
        ticketOpen: true,
        plans: 1,
        modelRequests: stage === 'seed' ? 4 : 0,
        domainReads: stage === 'seed' ? 1 : 0,
        suggestions: 1,
        start: stage === 'seed' ? 'started' : 'existing',
        currentTitle: 'Current value',
        currentRevision: 3,
        recordedCurrent: { title: 'At conflict' },
        businessReceiptsUnchanged: true,
      })
    }
  },
)
