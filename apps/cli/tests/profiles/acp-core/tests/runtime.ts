/** Isolated ACP turns for shared runtime regressions and their filesystem observations. */
import { mkdtemp, realpath, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { isAbsolute, join } from 'node:path'
import type { SessionEvent } from '@deepseek-ai/dsh-session'
import { startAcpRuntime, type AcpRuntime } from '../../acp-runtime/runtime.ts'

/** One real ACP process and its independently inspected workspace. */
export interface AcpCaseOptions {
  readonly tempDirPrefix: string
  readonly configPath?: string
  readonly patches?: readonly string[]
  readonly prompt: string
  readonly resumeSessionId?: string
  readonly provider?: string
  readonly model?: string
  readonly env?: NodeJS.ProcessEnv
  readonly expectFailure?: boolean
  readonly prepare?: (cwd: string) => Promise<void>
  readonly inspect?: (cwd: string) => Promise<void>
}

/** Protocol response, durable events and diagnostics from the completed process. */
export interface AcpCaseResult {
  readonly finalResponse: string
  readonly events: readonly SessionEvent[]
  readonly stderr: string
  readonly failure: unknown
}

/**
 * Drive the shipped ACP profile and retain ownership until its process closes.
 * @param options - Test composition, task and workspace setup/observation.
 * @returns The prompt result or an explicitly expected protocol failure.
 */
export async function runAcpCase(options: AcpCaseOptions): Promise<AcpCaseResult> {
  const cwd = await realpath(await mkdtemp(join(tmpdir(), options.tempDirPrefix)))
  const failures: unknown[] = []
  let runtime: AcpRuntime | undefined
  let finalResponse = ''
  let events: readonly SessionEvent[] = []
  let failure: unknown
  try {
    await options.prepare?.(cwd)
    const patches = [options.configPath, ...options.patches ?? []]
      .filter((path): path is string => path !== undefined && path.length > 0)
      .map(path => isAbsolute(path) ? path : join(cwd, path))
    runtime = await startAcpRuntime({
      cwd, patches,
      ...options.env === undefined ? {} : { env: options.env },
      ...options.provider === undefined ? {} : { provider: options.provider },
      ...options.model === undefined ? {} : { model: options.model },
    })
    const sessionId = options.resumeSessionId ?? await runtime.newSession()
    if (options.resumeSessionId !== undefined) await runtime.resumeSession(sessionId)
    const result = await runtime.prompt(sessionId, options.prompt)
    finalResponse = result.finalResponse
    events = result.events
  } catch (error) {
    if (options.expectFailure) failure = error
    else failures.push(new Error(`ACP operation failed: ${JSON.stringify(error)}`, { cause: error }))
  }
  try { await runtime?.close() } catch (error) { failures.push(error) }
  const stderr = runtime?.process.stderr() ?? ''
  try { await options.inspect?.(cwd) } catch (error) { failures.push(error) }
  try { await rm(cwd, { recursive: true, force: true }) } catch (error) { failures.push(error) }
  if (failures.length > 0) throw new AggregateError(failures, 'ACP runtime assertion or cleanup failed')
  return { finalResponse, events, stderr, failure }
}
