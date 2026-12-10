/** Shared recorded conversations through the shipped ACP profile; released Session inputs remain immutable. */

import { existsSync } from 'node:fs'
import { mkdir, readFile, readdir, realpath, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, join, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import {
  assertSessionFixtureVersion, captureExpectedWorkspaceSnapshot,
  formatSystemPromptSnapshot, formatToolSchemasSnapshot, materializeProfilePatch,
  normalizedHeaders, normalizedSystemPrompts, normalizedToolSchemas, normalizeSessionSnapshots,
  parseSnapshotCorpusManifest, parseToolSchemasSnapshot,
  redactSessionSnapshotIds, reconcileCatalogCreationTimes, refreshFixtureReplacements,
  REPLAY_CREDENTIAL_ENV, restorePinnedToolSchemas, runScenario as runAcpScenario,
  scrubModelRequestBulk, scrubSessionSnapshot, sessionFixtureNames, sessionHeaderVersion,
  stabilizeFixtureMessageIds, stabilizeRefreshLog, systemPromptPrecedesRequests,
  tokenizeSessionFixtureCwd, writerSnapshotName,
  type HarvestedLog, type InputStep, type NormalizeContext, type SnapshotManifest, type WorkspaceSnapshotEntry,
} from '@deepseek-ai/dsh-session-snapshot'
import { SESSION_FORMAT_VERSION, type SessionEvent } from '@deepseek-ai/dsh-session'
import { deriveReplayScript, parseSessionLog, prepareSessionSnapshotFixtureForComparison } from '@deepseek-ai/dsh-llm-replay'

const corpusRoot = fileURLToPath(new URL('../', import.meta.url))
const repoRoot = fileURLToPath(new URL('../../', import.meta.url))
const mode = process.env.DSH_SNAPSHOT ?? 'replay'
const recording = mode === 'record'
const refreshing = mode === 'refresh'
const RUNTIME_WORKSPACE_ENTRIES = ['.agents', '.child-dsh', '.dsh', '.replay-fixtures', '.snapshot-patches',
  '.dsh-profile-patches', '.dsh-snapshot-stream-ready'] as const

type JsonObject = Record<string, unknown>
type PromptContent = Extract<InputStep, { op: 'promptContent' }>['content']

interface ScenarioAssertions {
  patches?: readonly string[]
  modelRequestsFile?: string
  waitForProviderTitle?: boolean
  expectedFinalResponse?: string
  environment?: Readonly<Record<string, string>>
  expectedTools?: Readonly<Record<string, readonly string[]>>
  expectedSystem?: string
  expectedToolDescriptions?: Readonly<Record<string, string>>
  runtimeContext?: false | { includes: readonly string[]; excludes: readonly string[] }
}

interface CorpusScenario {
  readonly key: string
  readonly name: string
  readonly dir: string
  readonly manifest: SnapshotManifest & {
    composition: string
    recording: 'live' | 'authored'
    header: NonNullable<SnapshotManifest['header']>
  }
}

async function collectCorpus(): Promise<CorpusScenario[]> {
  const scenarios: CorpusScenario[] = []
  for (const profile of ['session', 'sdk']) {
    const root = join(corpusRoot, profile)
    for (const entry of await readdir(root, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue
      const dir = join(root, entry.name)
      const path = join(dir, 'snapshot.yml')
      if (!existsSync(path)) continue
      const manifest = parseSnapshotCorpusManifest(await readFile(path, 'utf8'), path)
      if (manifest.compatibilityOnly === true || manifest.profile !== 'acp' || manifest.composition === undefined
        || manifest.recording === undefined || manifest.header === undefined) continue
      scenarios.push({ key: `${profile}/${entry.name}`, name: entry.name, dir,
        manifest: { ...manifest, composition: manifest.composition, recording: manifest.recording, header: manifest.header } })
    }
  }
  return scenarios
}

const corpus = await collectCorpus()
const scenarioByKey = new Map(corpus.map(scenario => [scenario.key, scenario]))
const scenarios = corpus.filter(scenario => scenario.key.startsWith('sdk/'))
const compositionOwners = new Map<string, CorpusScenario>()
const headerPins = new Map<string, CorpusScenario>()
for (const scenario of corpus) {
  if (existsSync(join(scenario.dir, 'cordis.yml'))) {
    if (compositionOwners.has(scenario.manifest.composition)) throw new Error(`duplicate composition ${scenario.manifest.composition}`)
    compositionOwners.set(scenario.manifest.composition, scenario)
  }
  if (scenario.manifest.header.pin === true) {
    const key = `${scenario.manifest.composition}/${scenario.manifest.header.class}`
    if (headerPins.has(key)) throw new Error(`duplicate header pin ${key}`)
    headerPins.set(key, scenario)
  }
}

function compositionOwner(scenario: CorpusScenario): CorpusScenario {
  const owner = compositionOwners.get(scenario.manifest.composition)
  if (owner === undefined) throw new Error(`${scenario.key}: no composition owner`)
  return owner
}

function headerPin(scenario: CorpusScenario): CorpusScenario {
  const pin = headerPins.get(`${scenario.manifest.composition}/${scenario.manifest.header.class}`)
  if (pin === undefined) throw new Error(`${scenario.key}: no header pin`)
  return pin
}

function sourceScenario(owner: CorpusScenario, source: string | undefined): CorpusScenario {
  const key = source === undefined ? owner.key : source.includes('/') ? source : `${owner.key.split('/')[0]}/${source}`
  const scenario = scenarioByKey.get(key)
  if (scenario === undefined) throw new Error(`${owner.key}: unknown sidecar source ${key}`)
  return scenario
}

const MINIMAL_SYSTEM_PROMPT = 'You are the environment-selected minimal software engineer.'
const MINIMAL_BASH_DESCRIPTION = `Run commands in a bash shell
* When invoking this tool, the contents of the "command" parameter does NOT need to be XML-escaped.
* You don't have access to the internet via this tool.
* You do have access to a mirror of common linux and python packages via apt and pip.
* State is persistent across command calls and discussions with the user.
* To inspect a particular line range of a file, e.g. lines 10-25, try 'sed -n 10,25p /path/to/the/file'.
* Please avoid commands that may produce a very large amount of output.
* Please run long lived commands in the background, e.g. 'sleep 10 &' or start a server in the background.`

const SCENARIO_ASSERTIONS: Readonly<Record<string, ScenarioAssertions>> = {
'team-default-enabled': {
    expectedFinalResponse: 'TEAM_CONFIG_OK',
    patches: [
      fileURLToPath(new URL('../../apps/cli/config/examples/team-mode.yml', import.meta.url)),
      fileURLToPath(new URL('./team-default-enabled/capture.cordis.yml', import.meta.url)),
    ],
    modelRequestsFile: 'team-requests.jsonl',
  },
'minimal-image-compaction': {
    expectedFinalResponse: 'MINIMAL_IMAGE_OK',
    expectedTools: { bash: ['command'], read_image: ['file_path'], working_directory: [] },
  },
'session-title-stability': { waitForProviderTitle: true },
'dynamic-tool-updates': {
    expectedFinalResponse: 'DONE',
  },
'tool-scheduler-recovery': {
    patches: [fileURLToPath(new URL('./tool-scheduler-recovery/runtime.cordis.yml', import.meta.url))],
  },
'tool-error-details': {
    patches: [fileURLToPath(new URL('./tool-error-details/runtime.cordis.yml', import.meta.url))],
    expectedFinalResponse: 'ERROR_DETAILS_OK',
  },
'ptc-cancel': {
    patches: [fileURLToPath(new URL('./ptc-cancel/runtime.cordis.yml', import.meta.url))],
  },
'ptc-turn': {
    patches: [fileURLToPath(new URL('./ptc-turn/runtime.cordis.yml', import.meta.url))],
    expectedFinalResponse: 'CODE_ONE+CODE_TWO',
    expectedTools: { run_code: ['code', 'description'] },
  },
'subagent-spawn-in-process': {
    patches: [fileURLToPath(new URL('./subagent-spawn-in-process/runtime.cordis.yml', import.meta.url))],
  },
'subagent-fork-in-process': {
    patches: [fileURLToPath(new URL('./subagent-spawn-in-process/runtime.cordis.yml', import.meta.url))],
  },
'subagent-mixed': {
    patches: [fileURLToPath(new URL('./subagent-spawn-in-process/runtime.cordis.yml', import.meta.url))],
  },
'subagent-continuable-inheritance': {
    patches: [fileURLToPath(new URL('./subagent-spawn-in-process/runtime.cordis.yml', import.meta.url))],
  },
'subagent-continuable': {
    environment: { DSH_SNAPSHOT_HUMAN_STEER: '1' },
  },
'persistent-tools': {
    environment: { DSH_SYSTEM_PROMPT: MINIMAL_SYSTEM_PROMPT },
    expectedTools: { bash: ['command'], str_replace_editor: ['command', 'path'], working_directory: [] },
    expectedSystem: MINIMAL_SYSTEM_PROMPT,
    expectedToolDescriptions: { bash: MINIMAL_BASH_DESCRIPTION },
    runtimeContext: {
      includes: ['Current working directory:', 'Current DSH file policy: danger-full-access', 'Approval prompts are disabled in this session'],
      excludes: ['workspace-write'],
    },
  }
}

interface PersistedLog {
  readonly path: string
  readonly content: string
  readonly header: Record<string, unknown>
}

interface LoggedRequestHeader {
  type?: string
  data?: { header?: { tools?: LoggedTool[] } }
}

interface LoggedSystemMessage {
  type?: string
  data?: { message?: { content?: Array<{ type?: string; text?: unknown }> } }
}

interface LoggedTool {
  readonly name: string
  readonly description?: unknown
  readonly parameters: { readonly required?: string[] }
}

function assembledTools(log: PersistedLog): LoggedTool[] {
  const event = log.content.trimEnd().split('\n')
    .map(line => JSON.parse(line) as LoggedRequestHeader)
    .find(candidate => candidate.type === 'request/header')
  const tools = event?.data?.header?.tools
  if (tools === undefined) throw new Error('session log has no request/header tools')
  return tools
}

function assembledToolRequirements(log: PersistedLog): Record<string, string[]> {
  return Object.fromEntries(assembledTools(log).map(tool => [tool.name, tool.parameters.required ?? []]))
}

function assembledToolDescriptions(log: PersistedLog): Record<string, string> {
  return Object.fromEntries(assembledTools(log).map((tool) => {
    if (typeof tool.description !== 'string') throw new Error(`tool ${tool.name} has no description`)
    return [tool.name, tool.description]
  }))
}

function assembledSystem(log: PersistedLog): string {
  const event = log.content.trimEnd().split('\n')
    .map(line => JSON.parse(line) as LoggedSystemMessage)
    .find(candidate => candidate.type === 'system/message')
  const system = event?.data?.message?.content?.[0]?.text
  if (typeof system !== 'string') throw new Error('session log has no system/message text')
  return system
}

function assembledRuntimeContexts(log: PersistedLog): string[] {
  return log.content.trimEnd().split('\n').flatMap((line) => {
    const event = JSON.parse(line) as {
      type?: string
      data?: { source?: { kind?: string; plugin?: string }; content?: Array<{ type?: string; text?: unknown }> }
    }
    if (event.type !== 'user/message'
      || event.data?.source?.kind !== 'runtime-context') return []
    return event.data.content?.flatMap(block => block.type === 'text' && typeof block.text === 'string' ? [block.text] : []) ?? []
  })
}

function contextOf(logs: readonly { content: string; header: Record<string, unknown> }[], cwd: string): NormalizeContext {
  return {
    sessionIds: logs.flatMap(log => typeof log.header.id === 'string' ? [log.header.id] : []),
    cwd,
  }
}

function contextOfContents(contents: readonly string[]): NormalizeContext {
  const headers = contents.map(content => JSON.parse(content.slice(0, content.indexOf('\n'))) as Record<string, unknown>)
  return {
    sessionIds: headers.flatMap(header => typeof header.id === 'string' ? [header.id] : []),
    cwd: typeof headers[0]?.cwd === 'string' ? headers[0].cwd : '\0no-cwd\0',
  }
}

async function fixtureFiles(scenario: CorpusScenario): Promise<string[]> {
  const names = sessionFixtureNames(await readdir(scenario.dir))
  return Promise.all(names.map(async (name) => {
    const path = join(scenario.dir, name)
    assertSessionFixtureVersion(name, await readFile(path, 'utf8'))
    return path
  }))
}

function records(log: string): JsonObject[] {
  return log.split(/\r?\n/)
    .filter(line => line.trim() !== '')
    .map(line => JSON.parse(line) as JsonObject)
}

function modelFromSession(log: string): { provider: string; model: string } {
  for (const record of records(log)) {
    if (record.type !== 'request/header') continue
    const data = record.data as JsonObject | undefined
    const header = data?.header as JsonObject | undefined
    const config = header?.config as JsonObject | undefined
    if (typeof config?.provider === 'string' && typeof config.model === 'string') {
      return { provider: config.provider, model: config.model }
    }
  }
  throw new Error('recorded conversation has no request model')
}

function authoredPatches(scenario: CorpusScenario, replaying: boolean): string[] {
  const owner = compositionOwner(scenario)
  if (scenario.manifest.composition.startsWith('sdk-')) {
    return [join(owner.dir, 'cordis.yml'), ...(replaying ? [join(owner.dir, 'cordis.snapshot.yml')] : [])]
  }
  const base = compositionOwners.get('default')
  if (base === undefined) throw new Error('conversation corpus has no default transport-neutral composition')
  return [
    join(base.dir, 'cordis.yml'),
    ...owner === base && !replaying ? [] : [join(owner.dir, replaying ? 'cordis.snapshot.yml' : 'cordis.yml')],
    join(base.dir, 'model.cordis.yml'),
  ]
}

async function writeHeaderSidecars(
  scenario: CorpusScenario,
  ordered: readonly PersistedLog[],
  ctx: NormalizeContext,
): Promise<void> {
  if (scenario.manifest.header.pin === true) {
    const primary = ordered[0]
    if (primary === undefined) throw new Error(`${scenario.name}: no primary header to snapshot`)
    const prompts = normalizedSystemPrompts(primary.content, ctx)
    const schemas = normalizedToolSchemas(primary.content, ctx)
    if (scenario.manifest.header.systemPromptSource === undefined) {
      await writeFile(
        join(scenario.dir, 'system-prompt.expected.md'),
        formatSystemPromptSnapshot(prompts[0] as string, prompts.slice(1)),
      )
    }
    if (scenario.manifest.header.toolSchemasSource === undefined) {
      await writeFile(
        join(scenario.dir, 'tool-schemas.expected.json'),
        formatToolSchemasSnapshot(schemas[0] ?? [], schemas.slice(1)),
      )
    }
  }
  for (const index of scenario.manifest.header.childSystemPrompts ?? []) {
    const child = ordered[index]
    if (child === undefined) throw new Error(`${scenario.name}: no child ${index} prompt to snapshot`)
    const prompts = normalizedSystemPrompts(child.content, ctx)
    await writeFile(join(scenario.dir, `system-prompt.${index}.expected.md`), formatSystemPromptSnapshot(
      prompts[0] as string,
      prompts.slice(1),
    ))
  }
  for (const index of scenario.manifest.header.childToolSchemas ?? []) {
    const child = ordered[index]
    if (child === undefined) throw new Error(`${scenario.name}: no child ${index} schemas to snapshot`)
    const schemas = normalizedToolSchemas(child.content, ctx)
    await writeFile(join(scenario.dir, `tool-schemas.${index}.expected.json`), formatToolSchemasSnapshot(
      schemas[0] ?? [],
      schemas.slice(1),
    ))
  }
}

interface ConversationAction { readonly turn: number; readonly content?: JsonObject[]; readonly expectedError?: boolean }
interface ConversationTurn { readonly events: SessionEvent[]; readonly finalResponse: string }

function conversationActions(log: string): ConversationAction[] {
  const actions: ConversationAction[] = []
  let current: ConversationAction | undefined
  for (const event of records(log)) {
    const data = event.data as JsonObject | undefined
    if (event.type === 'turn/start' && typeof data?.turn === 'number') current = { turn: data.turn }
    if (event.type === 'user/message' && current !== undefined && current.content === undefined
      && (data?.source as JsonObject | undefined)?.kind === 'user' && Array.isArray(data?.content)) {
      current = { ...current, content: data.content as JsonObject[] }
    }
    if (event.type === 'turn/end' && current !== undefined) {
      actions.push({ ...current, expectedError: (data?.reason as JsonObject | undefined)?.kind === 'error' }); current = undefined
    }
  }
  return actions
}

function promptContent(content: readonly JsonObject[], scenario: CorpusScenario): PromptContent {
  return content.map(block => {
    if (block.type === 'text' && typeof block.text === 'string') {
      return { type: 'text', text: block.text.replaceAll('{{session:1}}', '{{sessionId}}') }
    }
    if (block.type === 'image') {
      const id = (block.attachment as JsonObject | undefined)?.attachmentId
      const input = scenario.manifest.input?.attachments?.find(item => item.id === id)
      if (input === undefined) throw new Error(`${scenario.name}: missing image input ${String(id)}`)
      return { type: 'image', data: input.data, mimeType: input.mediaType }
    }
    throw new Error(`${scenario.name}: unsupported recorded user content ${String(block.type)}`)
  })
}

function conversationTurns(log: string): ConversationTurn[] {
  const turns: ConversationTurn[] = []
  let events: SessionEvent[] = []
  for (const event of parseSessionLog(log)) {
    events.push(event)
    if (event.type !== 'turn/end') continue
    const message = events.findLast(item => item.type === 'assistant/message')
    const finalResponse = message?.type === 'assistant/message'
      ? message.data.message.content.flatMap(block => block.type === 'text' ? [block.text] : []).join('') : ''
    turns.push({ events, finalResponse })
    events = []
  }
  return turns
}

async function runConversation(scenario: CorpusScenario): Promise<{
  results: ConversationTurn[]; logs: PersistedLog[]; initialWorkspace: WorkspaceSnapshotEntry[];
  finalWorkspace: WorkspaceSnapshotEntry[]; cwd: string; modelRequests: JsonObject[];
}> {
  const assertions = SCENARIO_ASSERTIONS[scenario.name] ?? {}
  const files = await fixtureFiles(scenario)
  const primary = await readFile(files[0] as string, 'utf8')
  const route = modelFromSession(primary)
  const actions = conversationActions(primary).filter(action => scenario.name !== 'serial-created' || action.content !== undefined)
  const steps: InputStep[] = [{ op: 'initialize' }, { op: 'newSession' }]
  const titles = parseSessionLog(primary).filter(event => event.type === 'session/title' && event.data.source.kind === 'provider')
  let prompted = false
  let promptCount = 0
  for (const action of actions) {
    if (action.content === undefined) { steps.push({ op: 'waitForTurnEnd', minimumTurn: action.turn }); continue }
    if (scenario.name === 'session-resume' && prompted) steps.push(
      { op: 'restart' }, { op: 'initialize' }, { op: 'resumeSession' },
      { op: 'setSessionConfigOption', configId: 'model', value: JSON.stringify([route.provider, 'deepseek-v4-pro']) },
    )
    const content = promptContent(action.content, scenario)
    if (JSON.stringify(content).includes('{{session:2}}')) steps.push({ op: 'bindChildSession' })
    if (action.expectedError === true) {
      const [block] = content
      if (content.length !== 1 || block?.type !== 'text') throw new Error('recorded failed prompt requires one text input')
      steps.push({ op: 'promptExpectError', text: block.text })
    } else steps.push({ op: 'promptContent', content })
    if (assertions.waitForProviderTitle === true) {
      const title = titles[promptCount]
      if (title?.type !== 'session/title') throw new Error('recorded provider title is missing')
      steps.push({ op: 'waitForTitle', title: title.data.title, minimumMessageCount: promptCount + 1 })
    }
    promptCount++
    prompted = true
  }
  const lastEnd = records(primary).findLastIndex(event => event.type === 'turn/end')
  const postTypes = new Set(records(primary).slice(lastEnd + 1).flatMap(event => typeof event.type === 'string' ? [event.type] : []))
  for (const type of postTypes) steps.push({ op: 'waitForEventAfterTurnEnd', type })
  const patchRoot = '.snapshot-patches'
  const runtimePatch = join(patchRoot, 'acp-runtime.cordis.yml')
  const authored = [fileURLToPath(new URL('./legacy-context.patch.yml', import.meta.url)),
    ...scenario.name === 'minimal-image-compaction' ? [fileURLToPath(new URL('./persistent-tools/cordis.yml', import.meta.url))] : [],
    ...authoredPatches(scenario, !recording), ...assertions.patches ?? [],
    ...scenario.name === 'session-resume' && !recording ? [join(scenario.dir, 'replay.cordis.yml')] : []]
  const prepareReplay = async (cwd: string, turn: number): Promise<void> => {
    const events = parseSessionLog(primary).filter(event => 'turn' in event.data && event.data.turn === turn)
    await writeFile(join(cwd, patchRoot, 'resume-replay.json'), JSON.stringify(deriveReplayScript(events)))
  }
  const workspaceParent = await realpath(tmpdir())
  let workspacePrefix = `acp-shared-${scenario.name}-`
  if (scenario.name === 'minimal-image-compaction') {
    const padding = 192 - JSON.stringify(join(workspaceParent, workspacePrefix + 'XXXXXX')).length
    if (padding < 0) throw new Error('compaction workspace prefix exceeds the recorded fixed width')
    workspacePrefix += '-'.repeat(padding)
  }
  let modelRequests: JsonObject[] = []
  const hydrated = files.map(file => join('.replay-fixtures', scenario.name, basename(file)))
  const output = await runAcpScenario({ steps }, {
    agent: { binScript: join(repoRoot, 'apps/cli/src/bin.ts'), profile: 'acp',
      configPath: join(compositionOwner(scenario).dir, 'cordis.yml'), tsconfigPath: join(repoRoot, 'tsconfig.json') },
    mode: recording ? 'record' : 'replay', fixtureFile: hydrated[0] as string,
    ...files.length < 2 ? {} : { childFiles: hydrated.slice(1) },
    ...scenario.manifest.replay?.override === true ? { overrideFile: join(scenario.dir, 'replay.override.json') } : {},
    workspaceParent, workspacePrefix, workspaceDir: join(scenario.dir, 'workspace'),
    persistenceInHome: true, ignoredWorkspaceEntries: RUNTIME_WORKSPACE_ENTRIES,
    patches: [...authored.map((_, index) => join(patchRoot, `${String(index)}-${basename(authored[index] as string)}`)), runtimePatch],
    env: { ...recording ? {} : REPLAY_CREDENTIAL_ENV,
      DSH_SNAPSHOT_PROVIDER: route.provider, DSH_SNAPSHOT_MODEL: route.model, DSH_TELEMETRY_DISABLED: '1',
      ...scenario.manifest.permission === undefined ? {} : { DSH_PERMISSION_MODE: scenario.manifest.permission },
      ...scenario.manifest.environment, ...assertions.environment,
      ...scenario.name === 'session-resume' && !recording ? { DSH_SNAPSHOT_OVERRIDE: join(patchRoot, 'resume-replay.json') } : {},
      NODE_OPTIONS: [process.env.NODE_OPTIONS, '--disable-warning=ExperimentalWarning'].filter(Boolean).join(' '),
    },
    prepareWorkspace: async cwd => {
      await mkdir(join(cwd, patchRoot), { recursive: true })
      await mkdir(join(cwd, '.replay-fixtures', scenario.name), { recursive: true })
      for (const [index, file] of files.entries()) {
        await writeFile(join(cwd, hydrated[index] as string), (await readFile(file, 'utf8')).replaceAll('{{cwd}}', cwd))
      }
      for (const [index, path] of authored.entries()) materializeProfilePatch(path, cwd, 'acp', join(cwd, patchRoot), index)
      await writeFile(join(cwd, runtimePatch), [
        '- id: acp', '  config:', '    provider: !!js process.env.DSH_SNAPSHOT_PROVIDER',
        '    model: !!js process.env.DSH_SNAPSHOT_MODEL',
        '- id: session-persistence-jsonl', '  config:', "    root: !!js dshHomePath('sessions')", '    compression: none', '',
      ].join('\n'))
      if (scenario.name === 'session-resume' && !recording) await prepareReplay(cwd, actions[0]?.turn ?? 1)
    },
    ...scenario.name !== 'session-resume' || recording ? {} : { beforeRestart: (cwd: string) => prepareReplay(cwd, actions[1]?.turn ?? 2) },
    inspect: async result => {
      if (assertions.modelRequestsFile !== undefined) {
        modelRequests = records(await readFile(join(result.cwd, '.dsh', assertions.modelRequestsFile), 'utf8'))
      }
    },
  })
  const logs = output.sessionLogs.map(log => ({ path: log.id, content: log.content,
    header: JSON.parse(log.content.slice(0, log.content.indexOf('\n'))) as JsonObject }))
  return { results: conversationTurns(logs[0]?.content ?? ''), logs, cwd: output.cwd,
    initialWorkspace: output.initialWorkspace, finalWorkspace: output.finalWorkspace, modelRequests }
}

async function writeWriterOracles(scenario: CorpusScenario, logs: readonly PersistedLog[], previous: readonly string[], ctx: NormalizeContext): Promise<void> {
  const harvested = logs.map(log => ({ id: String(log.header.id), createdAt: Number(log.header.createdAt),
    ...typeof log.header.parentSession === 'string' ? { parentSession: log.header.parentSession } : {}, content: log.content }))
  const replacements = refreshing ? refreshFixtureReplacements(harvested, previous) : []
  for (const replacement of [...replacements]) if (replacement.from === ctx.cwd) {
    replacements.push({ from: ctx.cwd.split(sep).join('/'), to: replacement.to })
  }
  const fresh = logs.map((log, index) => scrubSessionSnapshot(prepareSessionSnapshotFixtureForComparison(tokenizeSessionFixtureCwd(
    refreshing ? stabilizeRefreshLog(log.content, previous[index] ?? '', replacements, ctx) : log.content,
  ))))
  const stable = redactSessionSnapshotIds(stabilizeFixtureMessageIds(fresh, previous))
  await Promise.all(stable.map((content, index) => writeFile(join(scenario.dir, writerSnapshotName(index)), content)))
}

async function verifyHeaders(scenario: CorpusScenario, logs: readonly PersistedLog[], ctx: NormalizeContext): Promise<void> {
  const pin = headerPin(scenario)
  const source = await readFile(join(pin.dir, writerSnapshotName(0)), 'utf8')
  const pinContext = contextOfContents([source])
  const headers = normalizedHeaders(source, pinContext)
  const promptOwner = sourceScenario(pin, pin.manifest.header.systemPromptSource)
  const schemaOwner = sourceScenario(pin, pin.manifest.header.toolSchemasSource)
  const prompt = await readFile(join(promptOwner.dir, 'system-prompt.expected.md'), 'utf8')
  const schemas = parseToolSchemasSnapshot(await readFile(join(schemaOwner.dir, 'tool-schemas.expected.json'), 'utf8'))
  const schemaSets = [schemas.initial, ...schemas.changes]
  const expectedHeaders = headers.map((header, index) => restorePinnedToolSchemas(header, schemaSets[index] ?? schemaSets[0] ?? []))
  for (const [index, log] of logs.entries()) {
    const actualHeaders = normalizedHeaders(log.content, ctx)
    const prompts = normalizedSystemPrompts(log.content, ctx)
    expect(systemPromptPrecedesRequests(log.content), `${scenario.name}: prompt precedes model requests`).toBe(true)
    if (actualHeaders.length > 0) expect(prompts).toHaveLength(1 + (index === 0 ? pin.manifest.header.promptChanges ?? 0 : 0))
    const childSchemasPath = join(scenario.dir, `tool-schemas.${String(index)}.expected.json`)
    const childSchemas = scenario.manifest.header.childToolSchemas?.includes(index)
      ? parseToolSchemasSnapshot(await readFile(childSchemasPath, 'utf8')) : undefined
    const childSchemaSets = childSchemas === undefined ? undefined : [childSchemas.initial, ...childSchemas.changes]
    for (const [ordinal, actual] of actualHeaders.entries()) {
      const expected = expectedHeaders[ordinal] ?? expectedHeaders[0]
      expect(actual, `${scenario.name}: session ${String(index)} request header`).toEqual(childSchemaSets === undefined
        ? expected : { ...expected, tools: childSchemaSets[ordinal] })
    }
    const expectedPrompt = scenario.manifest.header.childSystemPrompts?.includes(index)
      ? await readFile(join(scenario.dir, `system-prompt.${String(index)}.expected.md`), 'utf8') : prompt
    if (prompts.length > 0) expect(formatSystemPromptSnapshot(prompts[0] as string, prompts.slice(1))).toBe(expectedPrompt)
  }
}

describe('shared conversation snapshots through ACP', () => {
  for (const scenario of scenarios) {
    const scenarioTest = recording && (scenario.manifest.recording === 'authored' || scenario.manifest.sessionFormat !== undefined) ? it.skip : it
    scenarioTest(`${mode}s ${scenario.name} through dsh --profile acp`, async () => {
      const assertions = SCENARIO_ASSERTIONS[scenario.name] ?? {}
      const files = await fixtureFiles(scenario)
      const replayContents = await Promise.all(files.map(file => readFile(file, 'utf8')))
      const { results, logs, initialWorkspace, finalWorkspace, cwd, modelRequests } = await runConversation(scenario)
      const ordered = logs
      for (const log of ordered) expect(sessionHeaderVersion(log.content, log.path)).toBe(SESSION_FORMAT_VERSION)
      expect(ordered, `${scenario.name}: complete Session tree`).toHaveLength(files.length)
      for (const [index, log] of ordered.entries()) {
        const outcomes = (content: string) => parseSessionLog(content).filter(event => event.type === 'tool/result')
          .map(event => [event.data.message.toolCallId, event.data.message.isError])
        expect(outcomes(log.content), `${scenario.name}: session ${String(index)} preserves recorded tool outcomes`)
          .toEqual(outcomes(replayContents[index]!))
      }
      reconcileCatalogCreationTimes(ordered.map(log => log.content), 'validate')
      const actualContext = contextOf(ordered, cwd)
      if (scenario.name === 'team-default-enabled') {
        const parent = ordered[0]!
        const events = parseSessionLog(parent.content)
        expect(events.filter(event => event.type === 'team/mode').map(event => event.data.enabled)).toEqual([true])
        expect(events.findIndex(event => event.type === 'team/mode'))
          .toBeLessThan(events.findIndex(event => event.type === 'step/start'))
        expect(modelRequests).toHaveLength(6)
        const first = modelRequests[0]!
        expect((first.tools as JsonObject[]).map(tool => tool.name)).toEqual(expect.arrayContaining([
          'team_task_create', 'team_task_get', 'team_task_list', 'team_task_update',
        ]))
        expect(JSON.stringify(first.messages)).toContain('Agent Teams is available in this session.')
        expect(events.filter(event => event.type === 'team/task').map(event => event.data.task))
          .toEqual([expect.objectContaining({ subject: 'Configured Team', status: 'pending' })])
        expect(events.filter(event => event.type === 'tool/result').map(event => event.data.message.isError))
          .toEqual([false, false, false])
        const child = parseSessionLog(ordered[1]!.content)
        expect(child.filter(event => event.type === 'team/mode')).toEqual([])
        const childResults = child.filter(event => event.type === 'tool/result')
        expect(childResults.map(event => event.data.message.isError)).toEqual([false])
        expect(JSON.stringify(childResults)).toContain('Configured Team')
        for (const request of modelRequests) {
          expect((request.tools as JsonObject[]).map(tool => tool.name)).toContain('team_task_list')
          expect(JSON.stringify(request.messages)).toContain('Agent Teams is available in this session.')
        }
      }
      if (scenario.name === 'ptc-cancel') {
        const events = results.flatMap(result => result.events)
        expect(events.find(event => event.type === 'tool/result')).toMatchObject({ data: {
          message: {
            toolCallId: 'ptc-cancel',
            isError: true,
            content: [{ type: 'text', text: 'Error: tool call aborted' }],
          },
          error: { name: 'AbortError', code: 'ABORTED' },
        } })
        expect(events.find(event => event.type === 'turn/end')).toMatchObject({
          data: { reason: { kind: 'aborted', reason: { kind: 'user' } } },
        })
      }
      if (scenario.name === 'minimal-image-compaction') {
        const events = results.flatMap(result => result.events)
        const failures = events.filter(event => event.type === 'turn/end' && event.data.reason.kind === 'error')
        expect(failures, 'minimal profile completes its checkpointed turn').toEqual([])
        const image = events.find(event => event.type === 'tool/result')
        expect(image).toMatchObject({ data: { message: {
          toolCallId: 'minimal-image-read',
          isError: false,
          content: expect.arrayContaining([expect.objectContaining({ type: 'image', attachment: {
            attachmentId: expect.stringMatching(/^sha256:/u),
            mediaType: 'image/png', bytes: 69, width: 1, height: 1, name: 'red.png',
          } })]),
        } } })
        const summaries = events.filter(event => event.type === 'compaction/summary')
        expect(summaries).toHaveLength(1)
        expect(summaries[0]).toMatchObject({ data: {
          llmStreamCall: true,
          rawOutput: [{ type: 'text', text: 'Read red.png and report MINIMAL_IMAGE_OK.' }],
        } })
        expect(summaries[0]?.data).not.toHaveProperty('sourceCommandId')
        expect(events.filter(event => event.type === 'compaction/end')).toHaveLength(1)
        expect(events.filter(event => event.type === 'compaction/error')).toHaveLength(0)
        const offloads = events.filter(event => event.type === 'image/offload')
        expect(offloads).toHaveLength(1)
        const imageSeq = events.find(event => event.type === 'tool/result')?.seq
        expect(offloads[0]).toMatchObject({ data: { targets: [{ seq: imageSeq, imageIndexes: [0] }] } })
        expect(events.findLastIndex(event => event.type === 'assistant/message'))
          .toBeGreaterThan(events.findIndex(event => event.type === 'compaction/summary'))
      }
      expect(logs.some(log => log.content.includes('llm-replay: script exhausted')), `${scenario.name}: replay script covers every model request`).toBe(false)
      if (scenario.name === 'dynamic-tool-updates') {
        const selectedTypes = new Set(['request/header', 'request/context', 'developer/message', 'tool/call', 'tool/result'])
        const events = results.flatMap(result => result.events).filter(event => selectedTypes.has(event.type))
        const headers = events.filter(event => event.type === 'request/header')
        expect(headers).toHaveLength(3)
        const toolNames = headers.map(event => (event.data as { header: { tools: LoggedTool[] } }).header.tools.map(tool => tool.name))
        expect(toolNames.map(names => names.includes('snapshot_ping'))).toEqual([false, true, false])
        expect(toolNames[1]!.filter(name => !toolNames[0]!.includes(name))).toEqual(['snapshot_ping'])
        expect(toolNames[2]).toEqual(toolNames[0])
        const updates = events.filter(event => event.type === 'developer/message')
        expect(updates).toMatchObject([
          { data: { headerSeq: headers[1]!.seq, message: {
            role: 'developer', source: { kind: 'tool-registry' },
            content: [{ type: 'tool-addition', toolName: 'snapshot_ping' }],
          } }, surfaceOp: 'append' },
          { data: { message: {
            role: 'developer', source: { kind: 'tool-registry' },
            content: [{ type: 'tool-removal', toolName: 'snapshot_ping' }],
          } }, surfaceOp: 'append' },
        ])
        expect(updates[1]!.data).not.toHaveProperty('headerSeq')
        expect(events.filter(event => event.type === 'tool/call').map(event => event.data['name']))
          .toEqual(['read', 'snapshot_ping'])
        expect(events.filter(event => event.type === 'tool/result').at(-1)).toMatchObject({ data: { message: {
          toolCallId: 'call_dynamic_ping', isError: false, content: [{ type: 'text', text: 'pong' }],
        } } })
      }
      if (scenario.name === 'tool-scheduler-recovery') {
        expect(results).toHaveLength(2)
        const events = results.flatMap(result => result.events)
        expect(results[1]?.finalResponse, JSON.stringify(events.filter(event => event.type === 'turn/end')))
          .toBe('SCHEDULER_RECOVERY_OK')
        expect(events.filter(event => event.type === 'turn/end').map(event => event.data['reason']))
          .toEqual([
            { kind: 'error', error: { message: 'Snapshot scheduler preparation failed', code: 'UNKNOWN' } },
            { kind: 'completed' },
          ])
        expect(events.filter(event => event.type === 'tool/call').map(event => event.data['callId']))
          .toEqual(['scheduler-complete', 'scheduler-fail'])
        const toolResults = events.filter(event => event.type === 'tool/result')
          .map(event => event.data['message'] as { role: string; toolCallId: string; isError: boolean })
        expect(toolResults.map(result => [result.role, result.toolCallId, result.isError])).toEqual([
          ['tool', 'scheduler-complete', false], ['tool', 'scheduler-fail', true], ['tool', 'scheduler-unstarted', true],
        ])
        expect(events.filter(event => event.type === 'todo/write')).toHaveLength(1)
      }
      if (scenario.name === 'subagent-activation-limit') {
        expect(ordered).toHaveLength(2)
        const denied = records(ordered[0]!.content).find(record => record.type === 'tool/result'
          && JSON.stringify(record).includes('call_over_capacity'))
        expect(denied).toMatchObject({ data: {
          message: { content: [{ type: 'text', text: expect.stringContaining('subagent limit reached (active child limit: 1)') }], isError: true },
        } })
      }
      if (scenario.name === 'tool-error-details') {
        const events = results.flatMap(result => result.events)
        const headers = events.filter(event => event.type === 'request/header')
          .map(event => (event.data.header as { tools: { name: string }[] }).tools.map(tool => tool.name))
        expect(headers, JSON.stringify(events.filter(event => event.type === 'turn/end' || event.type === 'tool/result'))).toHaveLength(2)
        expect(headers[0]).toContain('bash')
        expect(headers[0]).not.toContain('run_code')
        expect(headers[1]).toEqual(['run_code'])
        const errors = events.filter(event => event.type === 'tool/result' || event.type === 'tool/ptc-dispatch')
          .map(event => event.data['error']).filter(error => error !== undefined)
        expect(errors).toEqual(Array.from({ length: 2 }, () => ({
          name: 'AutoReviewDeniedError', code: 'AUTO_REVIEW_DENIED', reason: '  transport raw\r\nreason  ',
        })))
        const ptc = events.filter(event => event.type.startsWith('tool/ptc-dispatch'))
        expect(ptc.map(event => event.type)).toEqual(['tool/ptc-dispatch-start', 'tool/ptc-dispatch'])
        for (const event of ptc) {
          expect(event.data).not.toHaveProperty('description')
          expect(event.data).not.toHaveProperty('parameters')
          expect(event.data).not.toHaveProperty('schema')
        }
      }
      if (assertions.expectedFinalResponse !== undefined) {
        const failures = results.flatMap(result => result.events).filter(event => event.type === 'turn/end' || event.type === 'tool/result')
        expect(results.at(-1)?.finalResponse, `${scenario.name}: final response; outcomes: ${JSON.stringify(failures)}`).toBe(assertions.expectedFinalResponse)
        const parent = ordered[0]
        if (parent === undefined) throw new Error(`${scenario.name}: no primary session log`)
        const turnEnds = records(parent.content).filter(record => record.type === 'turn/end')
        const expectedTurns = records(replayContents[0]!).filter(record => record.type === 'turn/end')
        expect(turnEnds, `${scenario.name}: completed turns`).toHaveLength(expectedTurns.length)
        for (const turnEnd of turnEnds) expect(turnEnd).toMatchObject({ data: { reason: { kind: 'completed' } } })
      }


      if (scenario.name === 'system-prompt-in-history') {
        const events = parseSessionLog(ordered[0]!.content)
        const systems = events.filter(event => event.type === 'system/message')
        expect(systems).toHaveLength(2)
        expect(systems.map(event => event.surfaceOp)).toEqual(['append', 'append'])
        expect(JSON.stringify(systems[0])).not.toContain('Snapshot guidance added after the first read')
        expect(JSON.stringify(systems[1])).toContain('Snapshot guidance added after the first read')
        expect(events.indexOf(systems[1]!)).toBeGreaterThan(events.findIndex(event => event.type === 'tool/result'))
        expect(events.filter(event => event.type === 'request/header')).toHaveLength(1)
        expect(events.filter(event => event.type === 'request/context')).toMatchObject([{ data: { systemPromptUpdate: 'in-history' } }])
      }
      if (assertions.expectedTools !== undefined) expect(assembledToolRequirements(ordered[0]!)).toEqual(assertions.expectedTools)
      if (assertions.expectedSystem !== undefined) expect(assembledSystem(ordered[0]!)).toBe(assertions.expectedSystem)
      if (assertions.expectedToolDescriptions !== undefined) expect(assembledToolDescriptions(ordered[0]!)).toMatchObject(assertions.expectedToolDescriptions)
      if (assertions.runtimeContext !== undefined) {
        const contexts = assembledRuntimeContexts(ordered[0]!)
        if (assertions.runtimeContext === false) expect(contexts).toEqual([])
        else {
          expect(contexts).toHaveLength(1)
          for (const clause of assertions.runtimeContext.includes) expect(contexts[0]).toContain(clause)
          for (const clause of assertions.runtimeContext.excludes) expect(contexts[0]).not.toContain(clause)
          for (const clause of assertions.runtimeContext.includes) expect(assembledSystem(ordered[0]!)).not.toContain(clause)
        }
      }
      if (scenario.name === 'session-title-stability') {
        const titles = parseSessionLog(ordered[0]!.content).filter(event => event.type === 'session/title' && event.data.source.kind === 'provider')
        const expectedTitles = parseSessionLog(replayContents[0]!).filter(event => event.type === 'session/title' && event.data.source.kind === 'provider')
        expect(titles.map(event => event.data.title)).toEqual(expectedTitles.map(event => event.data.title))
        expect(titles.map(event => event.data.messageSeqs.length)).toEqual([1, 2, 3, 4])
        expect(parseSessionLog(ordered[0]!.content).filter(event => event.type === 'session/title-llm-request')).toHaveLength(4)
      }
      if (scenario.name === 'serial-created') expect(parseSessionLog(ordered[0]!.content).filter(event => event.type === 'turn/end')
        .map(event => event.data.reason)).toEqual([{ kind: 'aborted', reason: { kind: 'user' } }, { kind: 'completed' }])
      if (scenario.manifest.workspace?.final === true) {
        expect(finalWorkspace).toEqual(await captureExpectedWorkspaceSnapshot(join(scenario.dir, 'workspace.expected')))
      } else expect(finalWorkspace).toEqual(initialWorkspace)
      if (recording || refreshing) {
        await writeWriterOracles(scenario, ordered, replayContents, actualContext)
        await writeHeaderSidecars(scenario, ordered, actualContext)
      }
      expect(await Promise.all(files.map(file => readFile(file, 'utf8'))), 'released Session inputs remain unchanged').toEqual(replayContents)
      const expected = await Promise.all(files.map((_, index) => readFile(join(scenario.dir, writerSnapshotName(index)), 'utf8')))
      expect((await readdir(scenario.dir)).filter(name => /^writer(?:\.[1-9]\d*)?\.expected\.jsonl$/u.test(name)).sort())
        .toEqual(files.map((_, index) => writerSnapshotName(index)).sort())
      for (const fixture of expected) expect(scrubModelRequestBulk(fixture)).toBe(fixture)
      expect(redactSessionSnapshotIds(expected)).toEqual(expected)
      expect(normalizeSessionSnapshots(ordered.map(log => log.content), actualContext, { nativeWriterOutput: true }).map(records))
        .toEqual(normalizeSessionSnapshots(expected, contextOfContents(expected), { nativeWriterOutput: true }).map(records))
      await verifyHeaders(scenario, ordered, actualContext)
    }, 120_000)
  }
})
