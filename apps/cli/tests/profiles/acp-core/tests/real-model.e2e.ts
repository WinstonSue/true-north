/** Live-provider workspace editing through the supported ACP application. */
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { runAcpCase } from './runtime.ts'

describe.skipIf(!process.env.DEEPSEEK_API_KEY)('ACP with a real model', () => {
  it('modifies a temporary workspace and verifies the file outside the agent', async () => {
    let verified = ''
    const result = await runAcpCase({
      tempDirPrefix: 'dsh-acp-real-',
      configPath: fileURLToPath(new URL('../fixtures/real-model.patch.yml', import.meta.url)),
      prompt: 'Read task.txt, replace its complete contents with exactly "value=after" followed by a newline, read it again, and report briefly.',
      prepare: cwd => writeFile(join(cwd, 'task.txt'), 'value=before\n'),
      inspect: async (cwd) => { verified = await readFile(join(cwd, 'task.txt'), 'utf8') },
    })
    expect(verified).toBe('value=after\n')
    expect(result.finalResponse.trim().length).toBeGreaterThan(0)
  }, 135_000)
})
