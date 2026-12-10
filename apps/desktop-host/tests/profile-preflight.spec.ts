/** Direct Host startup must reject removed applications before profile normalization writes. */
import { execFile, type ExecFileException } from 'node:child_process'
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect, it, onTestFinished } from 'vitest'

const source = fileURLToPath(new URL('../src/index.ts', import.meta.url))
const tsconfig = fileURLToPath(new URL('../../../tsconfig.base.json', import.meta.url))

it.each(['@deepseek-ai/dsh-headless', '@deepseek-ai/dsh-sdk-app', '@deepseek-ai/dsh-sdk-minimal'])(
  'rejects unresolved %s before rewriting a directly launched Desktop profile', async (bundle) => {
    const root = await mkdtemp(join(tmpdir(), 'desktop-host-preflight-'))
    onTestFinished(async () => { await rm(root, { recursive: true, force: true }) })
    const profile = join(root, 'profile')
    await mkdir(profile)
    const files = {
      'package.json': JSON.stringify({
        private: true, dependencies: { [bundle]: '0.2.1' },
        dsh: { profile: { bundles: ['@deepseek-ai/dsh-experimental-schedule-bundle', bundle] } },
      }),
      'cordis.yml': '# retained profile root\n[]\n',
      'cordis.patch.yml': '# retained user patch\n[]\n',
      'pnpm-workspace.yaml': 'retained pnpm settings\n',
      'user-data': 'retained Session data\n',
    }
    for (const [name, contents] of Object.entries(files)) await writeFile(join(profile, name), contents)
    const result = await new Promise<{ error: ExecFileException | null; stdout: string; stderr: string }>((resolve) => {
      execFile(process.execPath, ['--import', 'tsx/esm', source, join(root, 'runtime'), profile], {
        timeout: 15_000, killSignal: 'SIGKILL', encoding: 'utf8',
        env: { ...process.env, DSH_HOME: join(root, 'home'), TSX_TSCONFIG_PATH: tsconfig },
      }, (error, stdout, stderr) => { resolve({ error, stdout, stderr }) })
    })
    expect(result.error?.code, result.stderr).toBe(1)
    expect(result.stderr).toContain(`selects removed application bundle "${bundle}"`)
    expect(result.stdout).toBe('')
    for (const [name, contents] of Object.entries(files)) expect(await readFile(join(profile, name), 'utf8')).toBe(contents)
  },
)
