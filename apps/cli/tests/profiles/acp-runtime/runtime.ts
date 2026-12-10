/** Test conveniences over the shipped ACP process and its durable Session files. */
import { mkdtemp, readFile, readdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { PROTOCOL_VERSION, type RequestPermissionRequest, type RequestPermissionResponse } from '@agentclientprotocol/sdk'
import { entryListSchema, type PatchOptions } from '@deepseek-ai/cordis-plugin-include'
import { loadOverlayPatches } from '@deepseek-ai/dsh-app-boot'
import { parseSessionLog } from '@deepseek-ai/dsh-llm-replay'
import { SessionId, type SessionEvent } from '@deepseek-ai/dsh-session'
import { sessionDir } from '@deepseek-ai/dsh-session-persistence-jsonl/src/format.ts'
import { launchAcpTestAgent, materializeProfilePatch, type LaunchedAcpTestAgent } from '@deepseek-ai/dsh-session-snapshot'
import { dump } from 'js-yaml'

/** Settings for an isolated ACP process; every path is test-owned. */
export interface RuntimeOptions {
  readonly cwd: string
  readonly patches?: readonly string[]
  readonly env?: NodeJS.ProcessEnv
  readonly provider?: string
  readonly model?: string
  readonly requestPermission?: (params: RequestPermissionRequest) => Promise<RequestPermissionResponse>
}

/** A completed ACP prompt and the current durable events, without an SDK projection. */
export interface PromptObservation {
  readonly finalResponse: string
  readonly events: readonly SessionEvent[]
}

/** Test-owned process with protocol controls and durable-output observation. */
export interface AcpRuntime {
  readonly process: LaunchedAcpTestAgent
  newSession(): Promise<string>
  resumeSession(sessionId: string): Promise<void>
  prompt(sessionId: string, text: string): Promise<PromptObservation>
  events(sessionId: string): Promise<readonly SessionEvent[]>
  close(): Promise<void>
}

/**
 * Start the normal ACP profile with isolated persistence and ordered test patches.
 * @param options - Workspace, model route, environment and protocol permission handler.
 * @returns An initialized process whose caller must close before removing the workspace.
 */
export async function startAcpRuntime(options: RuntimeOptions): Promise<AcpRuntime> {
  const support = await mkdtemp(join(options.cwd, '.acp-test-'))
  const root = join(options.cwd, '.dsh', 'sessions')
  const provider = options.provider ?? 'deepseek-official'
  const model = options.model ?? 'deepseek-v4-flash'
  const patches: PatchOptions[] = [
    { id: 'session-persistence-jsonl', config: { root, compression: 'none' } },
    { id: 'agent-default-model', config: { provider, model } },
    { id: 'acp', config: { provider, model } },
  ]
  for (const [index, file] of (options.patches ?? []).entries()) {
    const materialized = materializeProfilePatch(file, options.cwd, 'acp', support, index)
    patches.push(...loadOverlayPatches('dsh', materialized))
  }
  const config = join(support, 'runtime.patch.yml')
  await writeFile(config, dump(patches, { schema: entryListSchema, lineWidth: -1, noRefs: true }))
  const process = launchAcpTestAgent({
    agent: {
      binScript: fileURLToPath(new URL('../../../src/bin.ts', import.meta.url)),
      configPath: config, profile: 'acp',
      tsconfigPath: fileURLToPath(new URL('../../../../../tsconfig.json', import.meta.url)),
    },
    cwd: options.cwd,
    env: { ...options.env, DSH_TELEMETRY_DISABLED: '1' },
    ...(options.requestPermission === undefined ? {} : { requestPermission: options.requestPermission }),
  })
  try {
    await process.client.initialize({ protocolVersion: PROTOCOL_VERSION, clientCapabilities: {} })
  } catch (error) {
    try { await process.close() }
    catch (cleanupError) { throw new AggregateError([error, cleanupError], 'ACP test initialization and shutdown failed') }
    throw new Error(`ACP test initialization failed: ${process.stderr()}`, { cause: error })
  }
  const events = async (sessionId: string): Promise<readonly SessionEvent[]> => {
    const directory = sessionDir(root, options.cwd, SessionId(sessionId))
    const files = (await readdir(directory)).filter(file => /^session\.v\d+\.jsonl$/u.test(file))
      .sort((left, right) => Number(right.slice(9, -6)) - Number(left.slice(9, -6)))
    const file = files[0]
    if (file === undefined) throw new Error(`ACP test Session ${sessionId} has no durable JSONL generation`)
    return parseSessionLog(await readFile(join(directory, file), 'utf8'))
  }
  return {
    process,
    newSession: async () => (await process.client.newSession({ cwd: options.cwd, mcpServers: [] })).sessionId,
    resumeSession: async (sessionId) => {
      await process.client.resumeSession({ sessionId, cwd: options.cwd, mcpServers: [] })
    },
    prompt: async (sessionId, text) => {
      const offset = process.updates.length
      await process.client.prompt({ sessionId, prompt: [{ type: 'text', text }] })
      const finalResponse = process.updates.slice(offset)
        .filter(update => update.sessionUpdate === 'agent_message_chunk' && update.content.type === 'text')
        .map(update => update.sessionUpdate === 'agent_message_chunk' && update.content.type === 'text' ? update.content.text : '')
        .join('')
      return { finalResponse, events: await events(sessionId) }
    },
    events,
    close: () => process.close(),
  }
}
