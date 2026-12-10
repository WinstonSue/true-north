import { readFile, readdir, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  normalizeSessionSnapshot,
  normalizeSessionSnapshots,
  type NormalizeContext,
} from '@deepseek-ai/dsh-session-snapshot'
import { LOADER_SMOKE_TEST_TIMEOUT_MS } from '@deepseek-ai/dsh-loader-smoke'
import {
  decompressZstdFrame,
  scanZstdFrames,
} from '@deepseek-ai/dsh-session-persistence-jsonl/src/zstd.ts'
import { describe, expect, it } from 'vitest'
import { runAcpCase } from './runtime.ts'

const goldensDir = fileURLToPath(new URL('../../headless/tests/expected/', import.meta.url))
const goalScenarioDir = join(goldensDir, 'goal-tools')
const goalConfigPath = fileURLToPath(new URL('../fixtures/goal-snapshot.patch.yml', import.meta.url))
const retryScenarioDir = join(goldensDir, 'provider-retry')
const retryConfigPath = fileURLToPath(new URL('../fixtures/retry-snapshot.patch.yml', import.meta.url))
const settlementScenarioDir = join(goldensDir, 'subagent-settlement')
const settlementConfigPath = fileURLToPath(new URL('../fixtures/subagent-settlement-snapshot.patch.yml', import.meta.url))
const teamConfigPath = fileURLToPath(new URL('../fixtures/team-snapshot.patch.yml', import.meta.url))
const startupFailureConfigPath = fileURLToPath(new URL('../fixtures/activation-error.patch.yml', import.meta.url))
const startupFailurePluginUrl = new URL('../../headless/tests/fixtures/startup-activation-error/activation-error.mjs', import.meta.url).href
const startupFailureExpected = join(goldensDir, 'startup-activation-error', 'stderr.expected.txt')
const reasoningConfigPath = fileURLToPath(new URL('../fixtures/cli.patch.yml', import.meta.url))
const deepseekDefaultsConfigPath = fileURLToPath(new URL('../fixtures/deepseek-defaults.patch.yml', import.meta.url))
const piAiDefaultsConfigPath = fileURLToPath(new URL('../fixtures/pi-ai-defaults.patch.yml', import.meta.url))
const piAiConversationUpdatesConfigPath = fileURLToPath(new URL('../fixtures/pi-ai-conversation-updates.patch.yml', import.meta.url))
const mockOverlayPath = fileURLToPath(new URL('../fixtures/mock-profile.patch.yml', import.meta.url))
/** The shipped base bundle's title output cap, which marks a title request's `max_tokens`. */
const TITLE_MAX_TOKENS = 4096

interface JsonObject {
  [key: string]: unknown
}

/** Framed user text that distinguishes the auxiliary title request from a main request. */
const TITLE_PROMPT_MARKER = 'Generate the session title from this JSON array of human messages'

/** Whether one recorded request body is the auxiliary title request. */
function isTitleRequest(request: JsonObject): boolean {
  return JSON.stringify(request['messages'] ?? null).includes(TITLE_PROMPT_MARKER)
}

interface PersistedLog {
  readonly content: string
  readonly header: JsonObject
}

interface DeepSeekDefaultsServer {
  readonly url: string
  readonly requests: JsonObject[]
  readonly paths: string[]
  close(): Promise<void>
}

/** Compare one current Session with an older committed generation in memory. */
async function expectSessionSnapshot(
  actual: string,
  context: NormalizeContext,
  expectedPath: string,
): Promise<void> {
  const [normalizedActual] = normalizeSessionSnapshots([actual], context)
  const expected = await readFile(expectedPath, 'utf8')
  const [normalizedExpected] = normalizeSessionSnapshots([expected], context)
  expect(parseJsonl(normalizedActual ?? '')).toEqual(parseJsonl(normalizedExpected ?? ''))
}

/** Serve one deterministic DeepSeek-compatible response while retaining its request body. */
async function deepseekDefaultsServer(
  options: { waitForTitleRequest?: boolean; piAiCompatibility?: true } = {},
): Promise<DeepSeekDefaultsServer> {
  const requests: JsonObject[] = []
  const paths: string[] = []
  const server = createServer((request: IncomingMessage, response: ServerResponse) => {
    let body = ''
    request.setEncoding('utf8')
    request.on('data', (chunk: string) => { body += chunk })
    request.on('end', () => {
      requests.push(JSON.parse(body) as JsonObject)
      paths.push(request.url ?? '')
      response.writeHead(200, { 'content-type': 'text/event-stream' })
      let keepAlives = 3
      const write = (): void => {
        // One-shot teardown may cancel background title work after the main response.
        if (keepAlives-- > 0
          || (options.waitForTitleRequest === true && !requests.some(isTitleRequest))) {
          response.write(': keep-alive\n\n')
          timer = setTimeout(write, 60)
          return
        }
        if (options.piAiCompatibility !== true) {
          response.end([
            { type: 'message_start', message: { id: 'defaults-response', model: 'deepseek-v4-flash', usage: { input_tokens: 3, output_tokens: 0 } } },
            { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } },
            { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'DEFAULTS_OK' } },
            { type: 'content_block_stop', index: 0 },
            { type: 'message_delta', delta: { stop_reason: 'end_turn' }, usage: { output_tokens: 1 } },
            { type: 'message_stop' },
          ].map(event => `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`).join(''))
          return
        }
        response.end([
          'data: {"choices":[{"delta":{"content":"DEFAULTS_OK"}}]}',
          'data: {"choices":[{"delta":{},"finish_reason":"stop"}],"usage":{"prompt_tokens":3,"completion_tokens":1}}',
          'data: [DONE]',
          '',
        ].join('\n\n'))
      }
      let timer = setTimeout(write, 60)
      response.once('close', () => { clearTimeout(timer) })
    })
  })
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  const address = server.address()
  if (address === null || typeof address === 'string') throw new Error('DeepSeek defaults snapshot server has no port')
  return {
    url: `http://127.0.0.1:${address.port}`,
    requests,
    paths,
    close: () => new Promise(resolve => server.close(() => { resolve() })),
  }
}

/** Script Chat Completions responses in request order: `read`, then `snapshot_ping`, then text. */
async function piAiConversationServer(): Promise<DeepSeekDefaultsServer> {
  const requests: JsonObject[] = []
  const agentReplies = [
    { tool_calls: [{ index: 0, id: 'call_read', type: 'function', function: { name: 'read', arguments: '{"file_path":"task.txt"}' } }] },
    { tool_calls: [{ index: 0, id: 'call_ping', type: 'function', function: { name: 'snapshot_ping', arguments: '{}' } }] },
    { content: 'DONE' },
  ]
  const server = createServer((request: IncomingMessage, response: ServerResponse) => {
    let body = ''
    request.setEncoding('utf8')
    request.on('data', (chunk: string) => { body += chunk })
    request.on('end', () => {
      requests.push(JSON.parse(body) as JsonObject)
      const delta = agentReplies[requests.length - 1] ?? { content: 'UNEXPECTED' }
      const finish = 'tool_calls' in delta ? 'tool_calls' : 'stop'
      response.writeHead(200, { 'content-type': 'text/event-stream' })
      response.end([
        `data: ${JSON.stringify({ choices: [{ delta }] })}`,
        `data: ${JSON.stringify({ choices: [{ delta: {}, finish_reason: finish }], usage: { prompt_tokens: 3, completion_tokens: 1 } })}`,
        'data: [DONE]',
        '',
      ].join('\n\n'))
    })
  })
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  const address = server.address()
  if (address === null || typeof address === 'string') throw new Error('pi-ai conversation snapshot server has no port')
  return {
    url: `http://127.0.0.1:${address.port}`,
    requests,
    paths: [],
    close: () => new Promise(resolve => server.close(() => { resolve() })),
  }
}

/** Project one Chat Completions request to its fixture-owned declarations and message roles, tools, and prompt markers. */
function piAiTranscript(request: JsonObject): JsonObject {
  const names = (tools: unknown): string[] => Array.isArray(tools)
    ? tools.map(tool => ((tool as { function: { name: string } }).function.name))
    : []
  return {
    // Profile tools change independently of this scenario; only the fixture's tool is recorded.
    tools: names(request.tools).filter(name => name === 'snapshot_ping'),
    messages: (request.messages as JsonObject[]).map(message => ({
      role: message.role,
      ...message.tools === undefined ? {} : { tools: names(message.tools) },
      ...typeof message.content === 'string' && message.content.includes('Dynamic tool guidance') ? { guidance: true } : {},
    })),
  }
}

function parseJsonl(content: string): JsonObject[] {
  return content.split('\n')
    .filter(line => line.trim().length > 0)
    .map(line => JSON.parse(line) as JsonObject)
}

function contextFromLogs(contents: readonly string[]): NormalizeContext {
  const headers = contents.map(content => parseJsonl(content)[0])
  return {
    sessionIds: headers.flatMap(header => typeof header?.id === 'string' ? [header.id] : []),
    cwd: typeof headers[0]?.cwd === 'string' ? headers[0].cwd : '\0no-cwd\0',
  }
}

async function scenarioPrompt(dir: string, label: string): Promise<string> {
  const input = JSON.parse(await readFile(join(dir, 'input.json'), 'utf8')) as {
    steps?: { op?: unknown; text?: unknown }[]
  }
  const prompt = input.steps?.find(step => step.op === 'prompt')?.text
  if (typeof prompt !== 'string') throw new Error(`${label} input has no prompt step`)
  return prompt
}

async function readPersistedLog(file: string): Promise<string> {
  const content = await readFile(file)
  if (!file.endsWith('.zstd')) return content.toString('utf8')
  const scan = scanZstdFrames(content)
  if (scan.tornStart !== undefined) throw new Error(`persisted snapshot log has a torn Zstandard frame: ${file}`)
  const decoded: Buffer[] = []
  for (const frame of scan.frames) {
    decoded.push(await decompressZstdFrame(content.subarray(frame.start, frame.end)))
  }
  return Buffer.concat(decoded).toString('utf8')
}

async function persistedLogs(cwd: string, root: string = join(cwd, '.dsh', 'sessions')): Promise<PersistedLog[]> {
  const files = (await readdir(root, { recursive: true }))
    .filter(file => file.endsWith('.jsonl') || file.endsWith('.jsonl.zstd'))
  return Promise.all(files.map(async (file) => {
    const content = await readPersistedLog(join(root, file))
    return { content, header: parseJsonl(content)[0] ?? {} }
  }))
}

describe('shared runtime through ACP', () => {
  it('reports a terminal model failure through ACP and persists the failed turn', async () => {
    const result = await runAcpCase({
      tempDirPrefix: 'acp-model-failure-', configPath: mockOverlayPath,
      provider: 'cli-mock', model: 'cli-mock', prompt: 'Trigger the keyless model failure.',
      env: { DSH_CLI_MOCK_FAILURE: '1' }, expectFailure: true,
      inspect: async (cwd) => {
        const logs = await persistedLogs(cwd)
        expect(logs).toHaveLength(1)
        const rows = parseJsonl(logs[0]!.content)
        expect(JSON.stringify(rows.findLast(row => row.type === 'turn/end'))).toContain('CLI mock provider failed')
      },
    })
    expect(String(result.failure)).toContain('CLI mock provider failed')
    expect(result.finalResponse).toBe('')
  })

  it('warns about an unrelated activation error and completes the ACP task', async () => {
    const result = await runAcpCase({
      tempDirPrefix: 'acp-runtime-startup-error-',
      configPath: startupFailureConfigPath,
      patches: [mockOverlayPath], provider: 'cli-mock', model: 'cli-mock',
      prompt: 'Complete the task despite the unrelated startup failure.',
      env: {
        DSH_PERMISSION_MODE: 'danger-full-access',
        DSH_TELEMETRY_DISABLED: '1',
        NODE_OPTIONS: [process.env.NODE_OPTIONS, '--disable-warning=ExperimentalWarning'].filter(Boolean).join(' '),
      },
    })
    expect(result.finalResponse).toBe('CLI tool round trip complete: CLI_TOOL_ROUND_TRIP')
    expect(result.stderr.replaceAll(startupFailurePluginUrl, './activation-error.mjs'))
      .toBe((await readFile(startupFailureExpected, 'utf8')).split('dsh: reasoning:')[0])
  }, LOADER_SMOKE_TEST_TIMEOUT_MS)

  it('retries a transient provider failure through the ACP application', async () => {
    const prompt = await scenarioPrompt(retryScenarioDir, 'provider-retry')
    const result = await runAcpCase({
      tempDirPrefix: 'acp-runtime-provider-retry-',
      configPath: retryConfigPath,
      prompt,
      env: {
        DSH_SNAPSHOT: 'replay',
        NODE_OPTIONS: [process.env.NODE_OPTIONS, '--disable-warning=ExperimentalWarning'].filter(Boolean).join(' '),
      },
      inspect: async (cwd) => {
        const logs = await persistedLogs(cwd)
        expect(logs).toHaveLength(1)
        const records = parseJsonl(logs[0]?.content ?? '')
        const retries = records.filter(record => record.type === 'llm/retry')
        expect(retries).toHaveLength(1)
        expect(retries[0]?.data).toMatchObject({
          provider: 'deepseek-official',
          mode: 'normal',
          policyKey: '["normal",1,["RATE_LIMIT"],1,1,0]',
          retry: 1,
          maxRetries: 1,
          delayMs: 1,
          failure: { message: 'snapshot transient failure', code: 'RATE_LIMIT', status: 429 },
        })
      },
    })

    expect(result.stderr).toBe('')
  }, LOADER_SMOKE_TEST_TIMEOUT_MS)

  it('logs the model default and a dynamic next-step reasoning effort', async () => {
    const result = await runAcpCase({
      tempDirPrefix: 'acp-runtime-reasoning-effort-',
      configPath: reasoningConfigPath,
      prompt: 'Check dynamic reasoning effort', provider: 'cli-mock', model: 'cli-mock',
    })

    expect(result.stderr).toBe('')
    const headers = result.events
      .filter((event): event is Extract<typeof event, { type: 'request/header' }> => (
        event !== null
        && typeof event === 'object'
        && !Array.isArray(event)
        && 'type' in event
        && event.type === 'request/header'
      ))
      .map((event) => {
        const data = event.data as JsonObject
        return (data.header as JsonObject).config
      })
    expect(headers).toMatchInlineSnapshot(`
      [
        {
          "model": "cli-mock",
          "provider": "cli-mock",
          "reasoningEffort": "high",
        },
        {
          "model": "cli-mock",
          "provider": "cli-mock",
          "reasoningEffort": "off",
        },
      ]
    `)
  }, LOADER_SMOKE_TEST_TIMEOUT_MS)

  it('keeps provider comments alive and sends DeepSeek defaults through the ACP application', async () => {
    const server = await deepseekDefaultsServer()
    try {
      const result = await runAcpCase({
        tempDirPrefix: 'acp-runtime-deepseek-defaults-',
        configPath: deepseekDefaultsConfigPath,
        prompt: 'return the deterministic response',
        env: {
          // Configuration carries only the reference; the key rides the
          // launching environment, which is the whole credential plane here.
          DEEPSEEK_API_KEY: 'snapshot-key',
          DSH_SNAPSHOT_BASE_URL: server.url,
          NODE_OPTIONS: [process.env.NODE_OPTIONS, '--disable-warning=ExperimentalWarning'].filter(Boolean).join(' '),
        },
      })

      expect(result.stderr).toBe('')
      expect(server.requests).toHaveLength(2)
      expect(server.paths).toEqual(['/v1/messages', '/v1/messages'])
      const agentRequest = server.requests.find(request => request.max_tokens === 256_000)
      const titleRequest = server.requests.find(isTitleRequest)
      expect(titleRequest?.max_tokens).toBe(TITLE_MAX_TOKENS)
      expect(agentRequest?.output_config).toEqual({ effort: 'low' })
      expect(titleRequest).toBeDefined()
      const header = (result.events
        .find((event): event is Extract<typeof event, { type: 'request/header' }> => (
          event !== null
          && typeof event === 'object'
          && !Array.isArray(event)
          && 'type' in event
          && event.type === 'request/header'
        ))?.data as JsonObject | undefined)?.header as JsonObject | undefined
      expect(header?.config).toMatchInlineSnapshot(`
        {
          "maxTokens": 256000,
          "model": "deepseek-v4-flash",
          "provider": "deepseek-official",
          "reasoningEffort": "low",
        }
      `)
      expect(header?.adapterDefaults).toEqual({
        maxTokens: true,
        reasoningEffort: true,
      })
    } finally {
      await server.close()
    }
  }, LOADER_SMOKE_TEST_TIMEOUT_MS)

  it('keeps the compatibility stream open until the title request arrives', async () => {
    const server = await deepseekDefaultsServer({ waitForTitleRequest: true, piAiCompatibility: true })
    try {
      const response = await fetch(server.url, {
        method: 'POST',
        body: JSON.stringify({ max_tokens: 1024 }),
      })
      const reader = response.body!.getReader()
      try {
        const decoder = new TextDecoder()
        let body = ''
        // Four heartbeats cross the ordinary fixture's three-heartbeat response.
        while (body.split(': keep-alive\n\n').length < 5) {
          const chunk = await reader.read()
          expect(chunk.done).toBe(false)
          body += decoder.decode(chunk.value)
          expect(body).not.toContain('data:')
        }
        const title = await fetch(server.url, {
          method: 'POST',
          body: JSON.stringify({
            max_tokens: TITLE_MAX_TOKENS,
            messages: [{ role: 'user', content: [{ type: 'text', text: TITLE_PROMPT_MARKER }] }],
          }),
        })
        for (;;) {
          const chunk = await reader.read()
          if (chunk.done) break
          body += decoder.decode(chunk.value)
        }
        expect(body).toContain('data: [DONE]')
        expect(await title.text()).toContain('data: [DONE]')
      } finally {
        await reader.cancel()
      }
    } finally {
      await server.close()
    }
  })

  it('sends pi-ai DeepSeek compatibility through the ACP application', async () => {
    const server = await deepseekDefaultsServer({ waitForTitleRequest: true, piAiCompatibility: true })
    try {
      const result = await runAcpCase({
        tempDirPrefix: 'acp-runtime-pi-ai-defaults-',
        configPath: piAiDefaultsConfigPath, provider: 'deepseek', model: 'deepseek-flash',
        prompt: 'return the deterministic response',
        env: {
          DEEPSEEK_API_KEY: 'snapshot-key',
          DSH_SNAPSHOT_BASE_URL: server.url,
          NODE_OPTIONS: [process.env.NODE_OPTIONS, '--disable-warning=ExperimentalWarning'].filter(Boolean).join(' '),
        },
      })

      expect(result.stderr).toBe('')
      expect(server.requests).toHaveLength(2)
      const agentRequest = server.requests.find(request => !isTitleRequest(request))
      const titleRequest = server.requests.find(isTitleRequest)
      expect(agentRequest).not.toHaveProperty('max_completion_tokens')
      expect(titleRequest?.max_tokens).toBe(TITLE_MAX_TOKENS)
      const header = (result.events
        .find((event): event is Extract<typeof event, { type: 'request/header' }> => (
          event !== null
          && typeof event === 'object'
          && !Array.isArray(event)
          && 'type' in event
          && event.type === 'request/header'
        ))?.data as JsonObject | undefined)?.header as JsonObject | undefined
      expect(header?.config).toMatchInlineSnapshot(`
        {
          "maxTokens": 1024,
          "model": "deepseek-flash",
          "provider": "deepseek",
          "reasoningEffort": "low",
        }
      `)
      expect(header?.adapterDefaults).toEqual({
        maxTokens: true,
        reasoningEffort: true,
      })
    } finally {
      await server.close()
    }
  }, LOADER_SMOKE_TEST_TIMEOUT_MS)

  it('sends pi-ai Kimi prompt and tool updates in conversation history', async () => {
    const server = await piAiConversationServer()
    try {
      const result = await runAcpCase({
        tempDirPrefix: 'acp-runtime-pi-ai-conversation-updates-',
        configPath: piAiConversationUpdatesConfigPath, provider: 'moonshotai', model: 'kimi-k3',
        prompt: 'read task.txt and follow it',
        prepare: cwd => writeFile(join(cwd, 'task.txt'), 'Call snapshot_ping once.\n'),
        env: {
          MOONSHOT_API_KEY: 'snapshot-key',
          DSH_SNAPSHOT_BASE_URL: server.url,
          NODE_OPTIONS: [process.env.NODE_OPTIONS, '--disable-warning=ExperimentalWarning'].filter(Boolean).join(' '),
        },
      })

      expect(result.stderr).toBe('')
      expect(result.finalResponse).toBe('DONE')
      expect(server.requests.map(piAiTranscript)).toMatchInlineSnapshot(`
        [
          {
            "messages": [
              {
                "role": "system",
              },
              {
                "role": "user",
              },
              {
                "role": "user",
              },
            ],
            "tools": [],
          },
          {
            "messages": [
              {
                "role": "system",
              },
              {
                "role": "user",
              },
              {
                "role": "user",
              },
              {
                "role": "assistant",
              },
              {
                "role": "tool",
              },
              {
                "guidance": true,
                "role": "system",
              },
              {
                "role": "system",
                "tools": [
                  "snapshot_ping",
                ],
              },
            ],
            "tools": [],
          },
          {
            "messages": [
              {
                "role": "system",
              },
              {
                "role": "user",
              },
              {
                "role": "user",
              },
              {
                "role": "assistant",
              },
              {
                "role": "tool",
              },
              {
                "guidance": true,
                "role": "system",
              },
              {
                "role": "assistant",
              },
              {
                "role": "tool",
              },
            ],
            "tools": [],
          },
        ]
      `)
    } finally {
      await server.close()
    }
  }, LOADER_SMOKE_TEST_TIMEOUT_MS)

  it('runs a keyless Agent Team with described teammates, sibling messages, dependent tasks, waiting, and Lead aggregation', async () => {
    let projection: unknown
    const result = await runAcpCase({
      tempDirPrefix: 'acp-runtime-agent-team-',
      configPath: teamConfigPath,
      prompt: '请先运行 workflow 检查，再使用 Agent Teams 把调研和实现拆给两个 teammate，等待完成后汇总。',
      env: {
        DSH_SNAPSHOT: 'team',
        NODE_OPTIONS: [process.env.NODE_OPTIONS, '--disable-warning=ExperimentalWarning'].filter(Boolean).join(' '),
      },
      inspect: async (cwd) => {
        const logs = await persistedLogs(cwd)
        const parent = logs.find(log => typeof log.header.parentSession !== 'string')
        if (parent === undefined) throw new Error('Agent Teams snapshot did not persist its Lead')
        const rows = parseJsonl(parent.content)
        const workflowChild = logs.find(log => parseJsonl(log.content).some(row => row.type === 'user/message'
          && JSON.stringify((row.data as JsonObject).content) === JSON.stringify([{ type: 'text', text: 'TEAM_WORKFLOW_CHILD' }])))
        if (workflowChild === undefined) throw new Error('Team profile did not persist its workflow child')
        const workflowRows = parseJsonl(workflowChild.content)
        expect(workflowRows.find(row => row.type === 'subagent/descriptor')?.data)
          .toMatchObject({ mode: 'continuable', provider: 'spawn' })
        expect(workflowRows.filter(row => row.type === 'user/message'
          && ((row.data as JsonObject).source as JsonObject).kind === 'user').map(row => row.data))
          .toEqual([expect.objectContaining({ content: [{ type: 'text', text: 'TEAM_WORKFLOW_CHILD' }] })])
        const teammates = rows.filter(row => row.type === 'subagent/catalog')
          .flatMap(row => typeof (row.data as JsonObject).label === 'string' && ((row.data as JsonObject).label as string).startsWith('Own deterministic ') ? [(row.data as JsonObject).label as string] : [])
        const tasks = rows.filter(row => row.type === 'team/task')
          .map(row => ((row.data as JsonObject).task as JsonObject))
        const latestTasks = Object.values(Object.fromEntries(tasks.map(task => [String(task.subject), task])))
        const implementer = logs.find(log => typeof log.header.parentSession === 'string'
          && parseJsonl(log.content).some((row) => {
            if (row.type !== 'user/message') return false
            const content: unknown = (row.data as JsonObject).content
            return Array.isArray(content) && content.some((block: unknown) => (
              typeof block === 'object' && block !== null && !Array.isArray(block)
              && (block as JsonObject).type === 'text'
              && typeof (block as JsonObject).text === 'string'
              && ((block as JsonObject).text as string).includes('IMPLEMENTER_MARK')
            ))
          }))
        if (implementer === undefined) throw new Error('Agent Teams snapshot did not persist the implementer')
        const implementerRows = parseJsonl(implementer.content)
        const steeredInboxIndex = implementerRows.findIndex((row) => {
          if (row.type !== 'agent/inbox/spliced') return false
          const data = row.data as JsonObject
          const inserted: unknown = data.inserted
          return data.target === 'next-step' && Array.isArray(inserted)
            && inserted.some((message: unknown) => {
              if (typeof message !== 'object' || message === null || Array.isArray(message)) return false
              const source = (message as JsonObject).source
              return typeof source === 'object' && source !== null && !Array.isArray(source)
                && (source as JsonObject).kind === 'agent-message'
            })
        })
        const steeredMessageIndex = implementerRows.findIndex((row) => {
          if (row.type !== 'user/message') return false
          const source = (row.data as JsonObject).source
          return typeof source === 'object' && source !== null && !Array.isArray(source)
            && (source as JsonObject).kind === 'agent-message'
        })
        const openTurnStart = implementerRows.findLastIndex((row, index) => (
          index < steeredMessageIndex && row.type === 'turn/start'
        ))
        const openTurnEnd = implementerRows.findLastIndex((row, index) => (
          index < steeredMessageIndex && row.type === 'turn/end'
        ))
        const completionAfterSteer = implementerRows.some((row, index) => {
          if (index <= steeredMessageIndex || row.type !== 'tool/call') return false
          const data = row.data as JsonObject
          if (data.name !== 'team_task_update' || typeof data.arguments !== 'string') return false
          return (JSON.parse(data.arguments) as JsonObject).action === 'complete'
        })
        const identities = logs.flatMap((log) => {
          if (log === parent || log === workflowChild) return []
          const initial = parseJsonl(log.content).find(row => row.type === 'user/message'
            && ((row.data as JsonObject).source as JsonObject).kind === 'user')
          if (initial === undefined) throw new Error('Teammate Session has no initial task')
          const content = (initial.data as JsonObject).content as JsonObject[]
          // The task block is followed by the standard return guidance naming the Lead.
          expect(content).toHaveLength(2)
          const context = parseJsonl(log.content).find(row => row.type === 'user/message'
            && ((row.data as JsonObject).source as JsonObject).kind === 'runtime-context')
          const source = (context?.data as JsonObject)?.source as JsonObject
          const sections = source?.sections as JsonObject[] | undefined
          const leadId = parent.header.id as string
          const text = (name: string) => {
            const value = sections?.find(section => section.name === name)?.text
            if (typeof value !== 'string') throw new Error(`Teammate runtime context has no ${name}`)
            return value.replaceAll(log.header.id as string, '<self>').replaceAll(leadId, '<lead>')
          }
          expect(sections?.some(section => section.name === 'team:identity')).toBe(false)
          return [text('subagent:identity')]
        }).sort()
        const allRows = logs.flatMap(log => parseJsonl(log.content))
        const messageSources = allRows.flatMap((row) => {
          const data = row.data as JsonObject
          if (row.type === 'user/message') return [(data.source as JsonObject).kind]
          if (row.type === 'agent/inbox/spliced') {
            return (data.inserted as JsonObject[]).map(message => (message.source as JsonObject).kind)
          }
          return []
        })
        expect(messageSources).not.toContain('team-task-change')
        const waitIds = new Set(allRows.filter(row => row.type === 'tool/call'
          && (row.data as JsonObject).name === 'wait_agent').map(row => (row.data as JsonObject).callId))
        const waitResults = allRows.filter((row) => {
          if (row.type !== 'tool/result') return false
          const message = (row.data as JsonObject).message as JsonObject
          return waitIds.has((message.source as JsonObject).callId)
        })
        expect(waitResults).toHaveLength(waitIds.size)
        for (const row of waitResults) {
          const message = (row.data as JsonObject).message as JsonObject
          expect(message.isError).not.toBe(true)
          const content = message.content as JsonObject[]
          expect(JSON.parse(content.filter(block => block.type === 'text').map(block => block.text).join('')))
            .toEqual({ timedOut: false })
        }
        projection = {
          sessions: logs.length,
          workflowStopReason: (rows.find(row => row.type === 'tool-workflow/run-end')?.data as JsonObject)?.stopReason,
          identities,
          teammates: [...teammates].sort(),
          tasks: latestTasks.map(task => ({
            subject: task.subject,
            revision: task.revision,
            status: task.status,
          })).sort((left, right) => String(left.subject).localeCompare(String(right.subject))),
          queuedMessages: rows.filter(row => row.type === 'team/message/queued').length,
          deliveredMessages: rows.filter(row => row.type === 'team/message/delivered').length,
          waited: rows.some(row => row.type === 'tool/call'
            && (row.data as JsonObject).name === 'wait_agent'),
          checkedAgents: rows.some(row => row.type === 'tool/call'
            && (row.data as JsonObject).name === 'list_agents'),
          steerEvidence: {
            nextStepInbox: steeredInboxIndex >= 0,
            messageEntered: steeredMessageIndex > steeredInboxIndex,
            enteredOpenTurn: openTurnStart > openTurnEnd,
            completedAfterMessage: completionAfterSteer,
          },
        }
      },
    })
    expect(result.stderr).toBe('')
    expect(result.finalResponse).toBe('TEAM_WORKFLOW_OK: both teammates and dependent tasks completed.')
    expect(projection).toMatchInlineSnapshot(`
      {
        "checkedAgents": true,
        "deliveredMessages": 0,
        "identities": [
          "You are a subagent delegated by agent "lead".
      Your name is "agent-2".
      The root agent of your collaboration tree is "lead".

      To message other agents, use send_message({ agent: "<agent-name>", message: "..." }).
      Use list_agents({}) to find your collaborator agents and their names.",
          "You are a subagent delegated by agent "lead".
      Your name is "agent-3".
      The root agent of your collaboration tree is "lead".

      To message other agents, use send_message({ agent: "<agent-name>", message: "..." }).
      Use list_agents({}) to find your collaborator agents and their names.",
        ],
        "queuedMessages": 0,
        "sessions": 4,
        "steerEvidence": {
          "completedAfterMessage": true,
          "enteredOpenTurn": true,
          "messageEntered": true,
          "nextStepInbox": true,
        },
        "tasks": [
          {
            "revision": 3,
            "status": "completed",
            "subject": "Implementation",
          },
          {
            "revision": 3,
            "status": "completed",
            "subject": "Research",
          },
        ],
        "teammates": [
          "Own deterministic implementation.",
          "Own deterministic research.",
        ],
        "waited": true,
        "workflowStopReason": "completed",
      }
    `)
  }, 75_000)

  it('replays persisted goal tools through the ACP application', async () => {
    const prompt = await scenarioPrompt(goalScenarioDir, 'goal-tools')
    const result = await runAcpCase({
      tempDirPrefix: 'acp-runtime-goal-tools-',
      configPath: goalConfigPath,
      prompt,
      env: {
        DSH_SNAPSHOT: 'replay',
        DSH_SNAPSHOT_FILE: join(goalScenarioDir, 'session.jsonl'),
        DSH_SNAPSHOT_OVERRIDE: fileURLToPath(new URL('../fixtures/goal-acp.override.json', import.meta.url)),
        NODE_OPTIONS: [process.env.NODE_OPTIONS, '--disable-warning=ExperimentalWarning'].filter(Boolean).join(' '),
      },
      inspect: async (cwd) => {
        const logs = await persistedLogs(cwd)
        expect(logs).toHaveLength(1)
        const records = parseJsonl(logs[0]?.content ?? '')
        const calls = records.filter(record => record.type === 'tool/call')
          .map(record => (record.data as JsonObject | undefined)?.name)
        expect(calls).toEqual(['update_goal', 'create_goal', 'get_goal'])
        const probeResult = records.find((record) => {
          if (record.type !== 'tool/result') return false
          const data = record.data as JsonObject | undefined
          const message = data?.message as JsonObject | undefined
          const source = message?.source as JsonObject | undefined
          return source?.callId === 'call_goal_probe'
        })
        const probeData = probeResult?.data as JsonObject | undefined
        const probeMessage = probeData?.message as JsonObject | undefined
        expect(probeMessage?.isError).toBe(true)
        expect((probeData?.error as JsonObject | undefined)?.code).toBe('GOAL_NOT_FOUND')
        const goalChanges = records.filter(record => record.type === 'goal/change')
        expect(goalChanges).toHaveLength(1)
        const data = goalChanges[0]?.data as JsonObject | undefined
        const goal = data?.goal as JsonObject | undefined
        expect(data?.operation).toBe('create')
        expect(goal).toMatchObject({
          objective: 'Finish the headless goal-tool snapshot proof',
          phase: 'active',
          maxGoalRounds: 7,
        })
      },
    })

    expect(result.stderr).toBe('')
    expect(result.events.some(event => event.type === 'goal/change')).toBe(true)
  }, LOADER_SMOKE_TEST_TIMEOUT_MS)

  it('notifies the parent when a continuable child settles without polling', async () => {
    const parentReplay = join(settlementScenarioDir, 'parent.replay.jsonl')
    const parentOverride = fileURLToPath(new URL('../fixtures/settlement-acp.override.json', import.meta.url))
    const childReplay = join(settlementScenarioDir, 'child.replay.jsonl')
    const childExpected = join(settlementScenarioDir, 'writer.1.expected.jsonl')
    const task = 'Start one continuable subagent and acknowledge its completion notice. Do not call list_agents or send_message.'
    const result = await runAcpCase({
      tempDirPrefix: 'acp-runtime-subagent-settlement-',
      configPath: settlementConfigPath,
      prompt: task,
      env: {
        // The override fully supplies the parent script; the child fixture
        // remains separate so replay binds it to the fresh child Session.
        DSH_SNAPSHOT_FILE: parentReplay,
        DSH_SNAPSHOT_OVERRIDE: parentOverride,
        DSH_SNAPSHOT_CHILD_FILES: childReplay,
        NODE_OPTIONS: [process.env.NODE_OPTIONS, '--disable-warning=ExperimentalWarning'].filter(Boolean).join(' '),
      },
      inspect: async (cwd) => {
        const logs = await persistedLogs(cwd)
        expect(logs).toHaveLength(2)
        const parent = logs.find(log => typeof log.header.parentSession !== 'string')
        const child = logs.find(log => typeof log.header.parentSession === 'string')
        if (parent === undefined || child === undefined) throw new Error('missing persisted parent or child log')

        const parentRecords = parseJsonl(parent.content)
        const calls = parentRecords.filter(record => record.type === 'tool/call')
        expect(calls.map(record => (record.data as JsonObject | undefined)?.name)).toEqual(['subagent'])
        const callArguments = (calls[0]?.data as JsonObject | undefined)?.arguments
        if (typeof callArguments !== 'string') throw new Error('subagent call did not persist its arguments')
        expect(JSON.parse(callArguments)).not.toHaveProperty('run_in_background')

        const notices = parentRecords.flatMap((record) => {
          if (record.type !== 'agent/inbox/spliced') return []
          const inserted = (record.data as JsonObject | undefined)?.inserted
          if (!Array.isArray(inserted)) return []
          return (inserted as JsonObject[]).filter((message) => {
            const source = message.source as JsonObject | undefined
            return source?.kind === 'subagent-settled'
          })
        })
        expect(notices).toHaveLength(1)
        expect(notices[0]).toMatchObject({
          source: { kind: 'subagent-settled', form: 'notice', senderSessionId: child.header.id },
        })
        expect(JSON.stringify(notices[0])).toContain('finished and will do no further work unless you send it more.')
        expect(JSON.stringify(notices[0])).toContain('CHILD_RESULT')

        const context = contextFromLogs([parent.content, child.content])
        const normalizedChild = normalizeSessionSnapshot(child.content, context)
        if (process.env.DSH_SNAPSHOT === 'refresh') await writeFile(childExpected, normalizedChild)
        await expectSessionSnapshot(normalizedChild, context, childExpected)
        expect(normalizedChild).toContain('CHILD_RESULT')
        expect(normalizedChild).not.toContain('"name":"report"')
      },
    })

    expect(result.stderr).toBe('')
    expect(result.finalResponse).toBe('STARTEDPARENT_RECEIVED_SETTLEMENT_NOTICE')
    const finalMessage = result.events.findLast(event => event.type === 'assistant/message')
    expect(finalMessage?.data.message.content).toEqual([{ type: 'text', text: 'PARENT_RECEIVED_SETTLEMENT_NOTICE' }])
  }, LOADER_SMOKE_TEST_TIMEOUT_MS)
})
