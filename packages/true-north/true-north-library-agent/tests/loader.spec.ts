/** Real configured native Agent, human confirmation and Workflow inverse behavior across process restarts. */
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect, it, onTestFinished } from 'vitest'
import { runLoaderSmoke } from '@deepseek-ai/dsh-loader-smoke'

it.each(['src', 'lib'] as const)(
  'runs a reviewed bookmark and versioned Workflow inverse through the %s Loader composition',
  async (mode) => {
    const root = await mkdtemp(join(tmpdir(), 'true-north-library-native-'))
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
        entry('sandbox/sandbox-policy', { mode: 'workspace-write', workspaceRoot: root }),
        entry('true-north/true-north-business'),
        entry('true-north/true-north-workflow', { databasePath: join(root, 'workflow.sqlite') }),
        entry('true-north/true-north-library', {
          databasePath: join(root, 'library.sqlite'),
          documentsPath: join(root, 'documents'),
          nativeOpen: false,
        }),
        entry('true-north/true-north-library-agent'),
        entry('true-north/true-north-library-workflow'),
      ]),
    )
    for (const stage of ['seed', 'read'] as const) {
      const result = await runLoaderSmoke({
        label: `library-native-${mode}-${stage}`,
        cwd: root,
        binScript: fileURLToPath(new URL('./fixtures/process.ts', import.meta.url)),
        libBinScript: fileURLToPath(new URL('./fixtures/process.ts', import.meta.url)),
        configPath,
        binArgs: [configPath, stage],
        tsconfigPath: fileURLToPath(new URL('../../../../tsconfig.base.json', import.meta.url)),
        mode,
        sourceImport: 'tsx/esm',
      })
      const line = result.stdout.split('\n').find(value => value.startsWith('LIBRARY_NATIVE:'))
      expect(line).toBeDefined()
      expect(JSON.parse(line!.slice('LIBRARY_NATIVE:'.length))).toEqual({
        stage,
        modelRequests: stage === 'seed' ? 5 : 0,
        bookmarkCount: 1,
        title: 'Human-reviewed title',
        proposal: 'applied',
        workflowCreate: stage === 'seed' ? 'applied' : 'noop',
        staleInverse: stage === 'seed' ? 'conflict' : 'notFound',
        inverse: stage === 'seed' ? 'applied' : 'noop',
        workflowEvents: 4,
      })
    }
  },
)
