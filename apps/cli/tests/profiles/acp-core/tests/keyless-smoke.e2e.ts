/** Real ACP tool dispatch and compressed durable output through the production composition. */
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { zstdDecompressSync } from 'node:zlib'
import { expect, it, onTestFinished } from 'vitest'
import { scanZstdFrames } from '@deepseek-ai/dsh-session-persistence-jsonl/src/zstd.js'
import { startAcpRuntime, type AcpRuntime } from '../../acp-runtime/runtime.ts'

it('runs the production shell tool over ACP and persists its request in compressed JSONL', async () => {
  const cwd = await mkdtemp(join(tmpdir(), 'dsh-acp-shell-smoke-'))
  let runtime: AcpRuntime | undefined
  onTestFinished(async () => {
    const failures: unknown[] = []
    try { await runtime?.close() } catch (error) { failures.push(error) }
    try { await rm(cwd, { recursive: true, force: true }) } catch (error) { failures.push(error) }
    if (failures.length > 0) throw new AggregateError(failures, 'ACP shell smoke cleanup failed')
  })
  const root = join(cwd, '.sessions')
  const compression = join(cwd, 'compression.patch.json')
  await writeFile(compression, JSON.stringify([{ id: 'session-persistence-jsonl', config: { root, compression: 'zstd' } }]))
  runtime = await startAcpRuntime({ cwd, provider: 'cli-mock', model: 'cli-mock', patches: [
    fileURLToPath(new URL('../fixtures/cli.patch.yml', import.meta.url)), compression,
  ] })
  const sessionId = await runtime.newSession()
  const response = await runtime.process.client.prompt({ sessionId, prompt: [{ type: 'text', text: 'Prove the tool path.' }] })
  expect(response.stopReason).toBe('end_turn')
  const process = runtime.process
  await runtime.close()
  runtime = undefined
  expect(process.stderr()).toBe('')
  expect(process.updates.some(update => update.sessionUpdate === 'tool_call')).toBe(true)
  expect(JSON.stringify(process.updates)).toContain('CLI_TOOL_ROUND_TRIP')
  const files = await readdir(root, { recursive: true })
  const relativePath = files.find(file => file.endsWith('.jsonl.zstd'))
  expect(relativePath).toBeDefined()
  const compressed = await readFile(join(root, relativePath!))
  expect(compressed.subarray(0, 4).toString('hex')).toBe('28b52ffd')
  const { frames, tornStart } = scanZstdFrames(compressed)
  expect(tornStart).toBeUndefined()
  const records = frames.flatMap(({ start, end }) => zstdDecompressSync(compressed.subarray(start, end)).toString().trim().split('\n'))
    .map(line => JSON.parse(line) as Record<string, unknown>)
  expect(records[0]).toMatchObject({ type: 'session' })
  const request = records.find(record => record.type === 'request/header')?.data as {
    header?: { tools?: Array<{ name?: string }> }
  } | undefined
  const names = request?.header?.tools?.flatMap(tool => tool.name === undefined ? [] : [tool.name]) ?? []
  expect(names).toEqual(expect.arrayContaining(['read', 'write', 'edit', 'web_fetch']))
  expect(names).not.toContain('web_search')
  expect(names).not.toContain('str_replace_editor')
}, 75_000)
