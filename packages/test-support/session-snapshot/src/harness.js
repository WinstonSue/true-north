/**
 * Shared subprocess harness for ACP snapshot suites. A library module driven by
 * the suite factory in ./suite.ts (and directly by harness-level specs); each
 * profile adapter names its own agent-under-test paths.
 *
 * It boots the REAL agent bin subprocess via the cordis Loader (so the
 * export-shape bug class stays guarded — see docs/postmortem/0001), drives it
 * over real ACP JSON-RPC stdio with a deterministic input script, tees raw
 * stdout (for the expected-output and purity checks) into an SDK client app,
 * and — in record mode — harvests the persisted session JSONL after a graceful
 * shutdown flush. The pure normalizers in ./normalize.ts turn the captured
 * stdout frames and the session-log events into stable, snapshot-able text.
 *
 * See packages/test-support/session-snapshot/README.md.
 *
 * @module @deepseek-ai/dsh-session-snapshot/harness
 */
import { cp, mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import { existsSync, realpathSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import { basename, dirname, join, delimiter } from 'node:path';
import { vi } from 'vitest';
import { PROTOCOL_VERSION, } from '@agentclientprotocol/sdk';
import { launchAcpTestAgent, } from "./launcher.js";
import { clearedProxyEnv } from '@deepseek-ai/dsh-http-proxy';
import { assertPersistedSessionVersion, latestPersistedSessionPaths, } from "./session-files.js";
import { captureWorkspaceSnapshot } from "./workspace.js";
const DEFAULT_WAIT_TIMEOUT_MS = 10_000;
const WAIT_POLL_INTERVAL_MS = 10;
/**
 * Credential environment every keyless replay layers under its scenario environment. Shipped
 * profiles offer `web_search` only while a DeepSeek search key is configured and recordings ran
 * with a real key, so a replay supplies a placeholder instead of whatever the runner exports.
 */
export const REPLAY_CREDENTIAL_ENV = { DEEPSEEK_API_KEY: 'snapshot-replay-key' };
/**
 * Derive the stable, fixed-length logical spill prefix; never allocate files here.
 * Windows uses a two-character-shorter root because drive resolution adds its drive prefix.
 * @param fixtureFile - The scenario fixture whose parent directory provides the stable identity.
 * @param platform - the host platform, injectable for unit coverage.
 * @returns the root-relative snapshot spill directory.
 */
export function snapshotSpillRoot(fixtureFile, platform = process.platform) {
    const scenario = basename(dirname(fixtureFile));
    const key = createHash('sha256').update(scenario).digest('hex').slice(0, 9);
    const root = platform === 'win32' ? '/t' : '/tmp';
    return `${root}/dsh-acp-snap-${key}`;
}
/**
 * Run a scenario end-to-end against a freshly-spawned subprocess. Owns the
 * child and its generated dirs; always tears them down. Returns the captured stdout
 * and (record mode) the harvested session-log path.
 *
 * @param input The scenario's input script (steps + optional permission answers).
 * @param opts The agent to boot, the mode, and the fixture wiring.
 * @returns The captured stdout/stderr, session id, generated cwd, and harvested logs.
 */
export async function runScenario(input, opts) {
    const cwd = realpathSync(await mkdtemp(join(opts.workspaceParent ?? tmpdir(), opts.workspacePrefix ?? 'acp-snap-cwd-')));
    const cwdAliases = [...new Set([realpathSync(cwd), realpathSync.native(cwd)])];
    const sessionsRoot = opts.persistenceInHome === true
        ? join(cwd, '.dsh', 'sessions')
        : await mkdtemp(join(tmpdir(), 'acp-snap-sessions-'));
    let spillRoot;
    // Everything past the temp-dir creation is followed by failure-safe cleanup,
    // so a failure in workspace seeding, spawn, or any step never leaks resources.
    let launched;
    let sessionId;
    let sessionLogs = [];
    let activeStep = 'prepare';
    const outcome = await (async () => {
        spillRoot = await mkdtemp(join(tmpdir(), 'acp-snap-spill-'));
        // Seed the workspace if the scenario ships one (a file the agent reads/edits).
        // Copied into the generated cwd so the agent's bash tools see it; the expected outputs
        // normalize the cwd, so the seeded paths stay stable across runs.
        if (opts.workspaceDir !== undefined && existsSync(opts.workspaceDir)) {
            await cp(opts.workspaceDir, cwd, { recursive: true });
        }
        await opts.prepareWorkspace?.(cwd);
        const initialWorkspace = await captureWorkspaceSnapshot(cwd, {
            ignoredRootEntries: opts.ignoredWorkspaceEntries ?? ['.agents', '.dsh', '.dsh-profile-patches', '.dsh-snapshot-stream-ready'],
        });
        const env = {
            ...opts.mode === 'replay' ? REPLAY_CREDENTIAL_ENV : {},
            ...opts.env,
            // A replay must not depend on the machine's network policy, the same reason it pins its home
            // and sessions root. The harness honors the proxy environment, so a runner that exports one
            // would send a scenario's fixture-server request to a proxy that cannot resolve the fixture
            // host and record that proxy's error page as the expected output. `undefined` removes the
            // name from the child rather than setting it empty.
            ...clearedProxyEnv(),
            DSH_SNAPSHOT: opts.mode,
            DSH_SNAPSHOT_FILE: opts.fixtureFile,
            DSH_SNAPSHOT_SESSIONS_ROOT: sessionsRoot,
            DSH_SNAPSHOT_SPILL_ROOT: opts.env?.DSH_SNAPSHOT_SPILL_ROOT ?? spillRoot,
            DSH_SNAPSHOT_SPILL_LOCATOR_ROOT: snapshotSpillRoot(opts.fixtureFile),
            DSH_HOME: join(cwd, '.dsh'),
            DSH_AGENTS_HOME: join(cwd, '.agents'),
            ...opts.overrideFile !== undefined ? { DSH_SNAPSHOT_OVERRIDE: opts.overrideFile } : {},
            ...opts.childFiles !== undefined && opts.childFiles.length > 0
                ? { DSH_SNAPSHOT_CHILD_FILES: opts.childFiles.join(delimiter) }
                : {},
        };
        // Permission answers are consumed FIFO across the whole run; exhaustion
        // falls back to `cancelled` so approval-free scenarios keep the plain stub.
        const permissionQueue = [...input.permissionAnswers ?? []];
        // A scenario bug detected inside a client callback (a scripted permission
        // kind the agent never offered). It cannot fail the run from in there: a
        // callback throw only becomes a JSON-RPC error RESPONSE to the agent, and
        // a tolerant agent treats that as a denial and carries on — the run (or
        // worse, a record) would absorb the impossible selection silently. So the
        // callback answers `cancelled` (a well-defined path for the agent),
        // captures the error here, and the step loop fails the run on it.
        let scriptError;
        const launch = () => launchAcpTestAgent({
            agent: opts.agent,
            cwd,
            ...opts.configPath !== undefined ? { configPath: opts.configPath } : {},
            env,
            ...(opts.patches === undefined ? {} : { patches: opts.patches }),
            requestPermission(params) {
                const answer = permissionQueue.shift();
                if (answer === undefined)
                    return Promise.resolve({ outcome: { outcome: 'cancelled' } });
                const option = params.options.find(o => o.kind === answer.kind);
                if (option === undefined) {
                    // The scenario scripted a selection the agent never offered — a scenario
                    // bug. Captured (last one wins; same bug class either way) and
                    // answered `cancelled`; the step loop rejects the run on it.
                    scriptError = new Error(`snapshot-harness: scripted permission answer ${answer.kind} not among `
                        + `the offered options [${params.options.map(o => o.kind).join(', ')}]`);
                    return Promise.resolve({ outcome: { outcome: 'cancelled' } });
                }
                return Promise.resolve({ outcome: { outcome: 'selected', optionId: option.optionId } });
            },
        });
        launched = launch();
        let active = launched;
        await active.spawned;
        let client = active.client;
        const bindings = new Map([['{{cwd}}', cwd]]);
        const materialize = (text) => {
            for (const [token, value] of bindings)
                text = text.replaceAll(token, value);
            if (/\{\{session:[1-9]\d*\}\}/u.test(text))
                throw new Error('snapshot-harness: input references an unbound Session role');
            return text;
        };
        const previousStdout = [];
        const previousStderr = [];
        for (const inputStep of input.steps) {
            const step = 'text' in inputStep ? { ...inputStep, text: materialize(inputStep.text) }
                : inputStep.op === 'promptContent' ? { ...inputStep, content: inputStep.content.map(block => block.type === 'text'
                        ? { ...block, text: materialize(block.text) } : block) } : inputStep;
            activeStep = step.op;
            if (step.op === 'bindChildSession') {
                const child = step.child ?? 1;
                if (!Number.isSafeInteger(child) || child < 1)
                    throw new Error('snapshot-harness: child role must be a positive integer');
                await waitForPersistedChildTurnEnd(sessionsRoot, child);
                const log = (await harvestSessionLogs(sessionsRoot))[child];
                if (log === undefined || log.parentSession !== sessionId)
                    throw new Error('snapshot-harness: child role does not belong to the active parent');
                bindings.set(`{{session:${String(child + 1)}}}`, log.id);
                continue;
            }
            if (step.op === 'restart') {
                await active.close();
                previousStdout.push(active.rawStdout());
                previousStderr.push(active.stderr());
                await opts.beforeRestart?.(cwd);
                launched = launch();
                active = launched;
                await active.spawned;
                client = active.client;
                continue;
            }
            await runStep(client, step, cwd, match => active.waitForUpdate(match), () => sessionId, (id) => { sessionId = id; bindings.set('{{session:1}}', id); }, (id, timeoutMs, minimumTurn) => waitForPersistedTurnStart(sessionsRoot, id, timeoutMs, minimumTurn), (id, timeoutMs, minimumTurn) => waitForPersistedTurnEnd(sessionsRoot, id, timeoutMs, minimumTurn), (child, timeoutMs, minimumTurn) => waitForPersistedChildTurnEnd(sessionsRoot, child, timeoutMs, minimumTurn), (id, phase, timeoutMs) => waitForPersistedGoalPhase(sessionsRoot, id, phase, timeoutMs), (id, text, timeoutMs) => waitForPersistedInboxMessage(sessionsRoot, id, text, timeoutMs), (id, timeoutMs) => waitForPersistedTitleAfterTurnEnd(sessionsRoot, id, timeoutMs), (id, title, timeoutMs, minimumMessageCount) => waitForPersistedTitle(sessionsRoot, id, title, timeoutMs, minimumMessageCount), (id, type, timeoutMs) => waitForPersistedEventAfterTurnEnd(sessionsRoot, id, type, timeoutMs));
            // A permission exchange happens while a step's request is in flight, so
            // by the time the step settles any script bug it exposed is captured —
            // fail the run HERE, as a harness error, rather than hoping the agent's
            // reaction to the answer perturbs the transcript.
            if (scriptError !== undefined)
                throw scriptError;
        }
        // Done driving: close stdin so the server disposes gracefully (flushing
        // persistence) and exits. Then await exit so the harvested log is complete.
        await active.close();
        // Harvest EVERY persisted log (parent + any subagent children) while the
        // generated dirs still exist, ordered primary-first.
        sessionLogs = await harvestSessionLogs(sessionsRoot);
        const finalWorkspace = await captureWorkspaceSnapshot(cwd, {
            ignoredRootEntries: opts.ignoredWorkspaceEntries ?? ['.agents', '.dsh', '.dsh-profile-patches', '.dsh-snapshot-stream-ready'],
        });
        const result = {
            rawStdout: previousStdout.join('') + launched.rawStdout(),
            stderr: previousStderr.join('') + launched.stderr(),
            cwd,
            cwdAliases,
            initialWorkspace,
            finalWorkspace,
            ...sessionId !== undefined ? { sessionId } : {},
            sessionLogs,
        };
        await opts.inspect?.(result);
        return result;
    })().then(value => ({ status: 'fulfilled', value }), (error) => {
        const stderr = launched?.stderr() ?? '';
        return {
            status: 'rejected',
            error: new Error(`snapshot-harness: ${activeStep} failed: ${String(error)}${stderr === '' ? '' : `\nagent stderr:\n${stderr}`}`, { cause: error }),
        };
    });
    // Failure-safe teardown: wait for a still-running child, then attempt every
    // owned-path removal even when an earlier cleanup rejects. Report every
    // teardown failure alongside a scenario failure so neither orthogonal
    // outcome hides the other.
    const cleanupResults = [];
    const cleanup = async (action) => {
        cleanupResults.push(...await Promise.allSettled([action()]));
    };
    /* v8 ignore next 1 -- launch itself can only throw on a defensive synchronous spawn API failure */
    await cleanup(() => launched?.close('SIGKILL') ?? Promise.resolve());
    await cleanup(() => rm(cwd, { recursive: true, force: true }));
    await cleanup(() => rm(sessionsRoot, { recursive: true, force: true }));
    const allocatedSpillRoot = spillRoot;
    if (allocatedSpillRoot !== undefined)
        await cleanup(() => rm(allocatedSpillRoot, { recursive: true, force: true }));
    const cleanupFailures = cleanupResults
        .filter((result) => result.status === 'rejected')
        .map(result => result.reason);
    if (cleanupFailures.length > 0) {
        throw new AggregateError(outcome.status === 'rejected' ? [outcome.error, ...cleanupFailures] : cleanupFailures, outcome.status === 'rejected'
            ? 'snapshot scenario and cleanup failed'
            : 'snapshot cleanup failed');
    }
    if (outcome.status === 'rejected')
        throw outcome.error;
    return outcome.value;
}
/** Drive one input step over the client connection. */
async function runStep(client, step, cwd, waitForUpdate, getSessionId, setSessionId, waitForTurnStart, waitForTurnEnd, waitForChildTurnEnd, waitForGoalPhase, waitForInboxMessage, waitForTitleAfterTurnEnd, waitForTitle, waitForEventAfterTurnEnd) {
    switch (step.op) {
        case 'bindChildSession':
        case 'restart':
            throw new Error('snapshot-harness: restart must be handled by the process owner');
        case 'initialize':
            await client.initialize({
                protocolVersion: PROTOCOL_VERSION,
                clientCapabilities: {},
            });
            return;
        case 'newSession': {
            const { sessionId } = await client.newSession({ cwd: step.cwd ?? cwd, mcpServers: step.mcpServers ?? [] });
            setSessionId(sessionId);
            return;
        }
        case 'closeSession': {
            const sessionId = getSessionId();
            if (sessionId === undefined)
                throw new Error('snapshot-harness: closeSession before newSession');
            await client.closeSession({ sessionId });
            return;
        }
        case 'resumeSession': {
            const sessionId = getSessionId();
            if (sessionId === undefined)
                throw new Error('snapshot-harness: resumeSession before newSession');
            await client.resumeSession({ sessionId, cwd: step.cwd ?? cwd, mcpServers: [] });
            return;
        }
        case 'setSessionConfigOption': {
            const sessionId = getSessionId();
            if (sessionId === undefined)
                throw new Error('snapshot-harness: setSessionConfigOption before newSession');
            await client.setSessionConfigOption({ sessionId, configId: step.configId, value: step.value });
            return;
        }
        case 'newSessionExpectError': {
            // The bridge rejects a session/new that widens the workspace scope
            // (non-empty additionalDirectories / mcpServers — unimplemented). The SDK
            // surfaces that as a rejected RPC; swallow it so the run completes and the
            // error frame is captured in the transcript.
            await client.newSession({
                cwd,
                mcpServers: [],
                ...step.additionalDirectories !== undefined ? { additionalDirectories: step.additionalDirectories } : {},
            }).then(() => { throw new Error('snapshot-harness: expected session/new to be rejected but it succeeded'); }, () => { });
            return;
        }
        case 'prompt': {
            const sessionId = getSessionId();
            if (sessionId === undefined)
                throw new Error('snapshot-harness: prompt before newSession');
            await client.prompt({ sessionId, prompt: [{ type: 'text', text: step.text }] });
            return;
        }
        case 'promptContent': {
            const sessionId = getSessionId();
            if (sessionId === undefined)
                throw new Error('snapshot-harness: promptContent before newSession');
            await client.prompt({ sessionId, prompt: step.content });
            return;
        }
        case 'promptAndWaitForAgentMessage': {
            const sessionId = getSessionId();
            if (sessionId === undefined)
                throw new Error('snapshot-harness: promptAndWaitForAgentMessage before newSession');
            const updateDone = waitForUpdate(update => update.sessionUpdate === 'agent_message_chunk'
                && update.content.type === 'text' && update.content.text === step.waitForText);
            await client.prompt({ sessionId, prompt: [{ type: 'text', text: step.text }] });
            await updateDone;
            return;
        }
        case 'promptExpectError': {
            const sessionId = getSessionId();
            if (sessionId === undefined)
                throw new Error('snapshot-harness: promptExpectError before newSession');
            // The model fails this turn (a recorded provider error), so the bridge
            // answers the prompt with a JSON-RPC error and the SDK rejects. That
            // rejection IS the expected protocol result — swallow it so the run
            // completes and the stdout transcript (the error frame) is captured.
            await client.prompt({ sessionId, prompt: [{ type: 'text', text: step.text }] })
                .then(() => { throw new Error('snapshot-harness: expected the prompt to fail but it succeeded'); }, () => { });
            return;
        }
        case 'promptAndCancel': {
            const sessionId = getSessionId();
            if (sessionId === undefined)
                throw new Error('snapshot-harness: promptAndCancel before newSession');
            // Dispatch without awaiting because the fixture does not settle on its
            // own. Wait for an external readiness marker or the durable turn start
            // before sending cancellation.
            const promptDone = client.prompt({ sessionId, prompt: [{ type: 'text', text: step.text }] });
            if (step.waitForFile !== undefined) {
                await waitForWorkspaceFile(cwd, step.waitForFile.path, step.waitForFile.timeoutMs);
            }
            else {
                await waitForTurnStart(sessionId);
            }
            await client.cancel({ sessionId });
            await promptDone;
            return;
        }
        case 'waitForFile':
            await waitForWorkspaceFile(cwd, step.path, step.timeoutMs);
            return;
        case 'waitForTurnEnd': {
            const sessionId = getSessionId();
            if (sessionId === undefined)
                throw new Error('snapshot-harness: waitForTurnEnd before newSession');
            await waitForTurnEnd(sessionId, step.timeoutMs, step.minimumTurn);
            return;
        }
        case 'waitForSubagentTurnEnd':
            await waitForChildTurnEnd(step.child ?? 1, step.timeoutMs, step.minimumTurn);
            return;
        case 'waitForGoalPhase': {
            const sessionId = getSessionId();
            if (sessionId === undefined)
                throw new Error('snapshot-harness: waitForGoalPhase before newSession');
            await waitForGoalPhase(sessionId, step.phase, step.timeoutMs);
            return;
        }
        case 'waitForInboxMessage': {
            const sessionId = getSessionId();
            if (sessionId === undefined)
                throw new Error('snapshot-harness: waitForInboxMessage before newSession');
            await waitForInboxMessage(sessionId, step.text, step.timeoutMs);
            return;
        }
        case 'waitForTitleAfterTurnEnd': {
            const sessionId = getSessionId();
            if (sessionId === undefined)
                throw new Error('snapshot-harness: waitForTitleAfterTurnEnd before newSession');
            await waitForTitleAfterTurnEnd(sessionId, step.timeoutMs);
            return;
        }
        case 'waitForTitle': {
            const sessionId = getSessionId();
            if (sessionId === undefined)
                throw new Error('snapshot-harness: waitForTitle before newSession');
            await waitForTitle(sessionId, step.title, step.timeoutMs, step.minimumMessageCount);
            return;
        }
        case 'waitForEventAfterTurnEnd': {
            const sessionId = getSessionId();
            if (sessionId === undefined)
                throw new Error('snapshot-harness: waitForEventAfterTurnEnd before newSession');
            await waitForEventAfterTurnEnd(sessionId, step.type, step.timeoutMs);
            return;
        }
        case 'waitForTurnStart': {
            const sessionId = getSessionId();
            if (sessionId === undefined)
                throw new Error('snapshot-harness: waitForTurnStart before newSession');
            await waitForTurnStart(sessionId, step.timeoutMs, step.minimumTurn);
            return;
        }
        case 'cancel': {
            const sessionId = getSessionId();
            if (sessionId === undefined)
                throw new Error('snapshot-harness: cancel before newSession');
            if (step.waitForFile !== undefined) {
                await waitForWorkspaceFile(cwd, step.waitForFile.path, step.waitForFile.timeoutMs);
            }
            await client.cancel({ sessionId });
            return;
        }
        default:
            throw new Error(`snapshot-harness: unknown input op ${JSON.stringify(step)}`);
    }
}
/** Wait until persistence exposes an open turn for the selected session. */
async function waitForPersistedTurnStart(root, sessionId, timeoutMs = DEFAULT_WAIT_TIMEOUT_MS, minimumTurn) {
    let invalidRecord;
    const detail = minimumTurn === undefined ? 'turn/start' : `turn/start at or beyond turn ${minimumTurn}`;
    const message = `snapshot-harness: session "${sessionId}" did not persist ${detail} within ${timeoutMs}ms`;
    try {
        await vi.waitFor(async () => {
            const log = (await harvestSessionLogs(root)).find(candidate => candidate.id === sessionId);
            let openTurn;
            try {
                openTurn = log === undefined ? undefined : latestOpenTurn(log.content);
            }
            catch (error) {
                // A malformed persisted record is a scenario bug, not a not-yet state:
                // vi.waitFor retries every callback throw, so capture the validation
                // failure, resolve the wait, and rethrow immediately below.
                invalidRecord = { error };
                return;
            }
            if (openTurn === undefined || (minimumTurn !== undefined && openTurn < minimumTurn)) {
                throw new Error(message);
            }
        }, { interval: WAIT_POLL_INTERVAL_MS, timeout: timeoutMs });
    }
    catch (cause) {
        throw new Error(message, { cause });
    }
    if (invalidRecord !== undefined)
        throw invalidRecord.error;
}
/**
 * Wait until the raw JSONL backend exposes one complete closing turn boundary.
 * The ACP cancel notification settles its prompt before the agent necessarily
 * reaches quiescence, so cancellation snapshots use this external boundary to
 * keep subprocess disposal from changing an `aborted` turn into `disposed`.
 */
async function waitForPersistedTurnEnd(root, sessionId, timeoutMs = DEFAULT_WAIT_TIMEOUT_MS, minimumTurn) {
    const detail = minimumTurn === undefined ? 'turn/end' : `turn/end at or beyond turn ${minimumTurn}`;
    const message = `snapshot-harness: session "${sessionId}" did not persist ${detail} within ${timeoutMs}ms`;
    try {
        await vi.waitFor(async () => {
            const log = (await harvestSessionLogs(root)).find(candidate => candidate.id === sessionId);
            if (log === undefined || !latestTurnIsClosed(log.content)
                || (minimumTurn !== undefined && !hasClosedTurnAtOrBeyond(log.content, minimumTurn)))
                throw new Error(message);
        }, { interval: WAIT_POLL_INTERVAL_MS, timeout: timeoutMs });
    }
    catch (cause) {
        // The deadline can precede the first harvest, before the callback names the missing turn.
        throw new Error(message, { cause });
    }
}
/** Whether a complete durable record closes the requested turn or a later turn. */
function hasClosedTurnAtOrBeyond(content, minimumTurn) {
    const complete = content.slice(0, content.lastIndexOf('\n') + 1);
    return complete.split('\n').filter(Boolean).some((line) => {
        const event = JSON.parse(line);
        return event.type === 'turn/end' && typeof event.data?.turn === 'number' && event.data.turn >= minimumTurn;
    });
}
/**
 * Wait until the Nth harvested child Session closes a model work turn.
 *
 * Harvest order matches `session.1.jsonl`, `session.2.jsonl`, and so on. A
 * continuable child appends its descriptor after any inherited history and
 * before accepting its first prompt, so only a later request header proves its
 * own model work reached a closed turn.
 */
async function waitForPersistedChildTurnEnd(root, child, timeoutMs = DEFAULT_WAIT_TIMEOUT_MS, minimumTurn = 1) {
    const message = `snapshot-harness: subagent child #${child} did not persist closed turn ${minimumTurn} within ${timeoutMs}ms`;
    try {
        await vi.waitFor(async () => {
            const log = (await harvestSessionLogs(root))[child];
            if (log === undefined || !latestTurnIsClosed(log.content)
                || !hasRequestHeaderAfterDescriptor(log.content)
                || !hasClosedTurn(log.content, minimumTurn)) {
                throw new Error(message);
            }
        }, { interval: WAIT_POLL_INTERVAL_MS, timeout: timeoutMs });
    }
    catch (cause) {
        // The deadline can precede the first harvest, before the callback names the missing turn.
        throw new Error(message, { cause });
    }
}
/** Whether a raw session log contains the requested closed turn. */
function hasClosedTurn(content, turn) {
    return content.split('\n').filter(Boolean).some((line) => {
        const event = JSON.parse(line);
        return event.type === 'turn/end' && event.data?.turn === turn;
    });
}
/** Wait until the latest durable goal snapshot reaches one phase. */
async function waitForPersistedGoalPhase(root, sessionId, phase, timeoutMs = DEFAULT_WAIT_TIMEOUT_MS) {
    const message = `snapshot-harness: session "${sessionId}" did not persist goal phase "${phase}" within ${timeoutMs}ms`;
    try {
        await vi.waitFor(async () => {
            const content = (await harvestSessionLogs(root)).find(log => log.id === sessionId)?.content;
            const matched = content?.split('\n').filter(Boolean).some((line) => {
                const event = JSON.parse(line);
                return event.type === 'goal/change' && event.data?.goal?.phase === phase;
            }) ?? false;
            if (!matched)
                throw new Error(message);
        }, { interval: WAIT_POLL_INTERVAL_MS, timeout: timeoutMs });
    }
    catch (cause) {
        throw new Error(message, { cause });
    }
}
/** Wait until an inserted inbox message contains scenario-owned text. */
async function waitForPersistedInboxMessage(root, sessionId, text, timeoutMs = DEFAULT_WAIT_TIMEOUT_MS) {
    const message = `snapshot-harness: session "${sessionId}" did not persist expected inbox message within ${timeoutMs}ms`;
    try {
        await vi.waitFor(async () => {
            const log = (await harvestSessionLogs(root)).find(candidate => candidate.id === sessionId);
            const matched = log?.content.split('\n').some((line) => {
                if (line.length === 0)
                    return false;
                const record = JSON.parse(line);
                return record.type === 'agent/inbox/spliced' && record.data?.inserted?.some(message => message.content?.some(block => block.type === 'text'
                    && typeof block.text === 'string' && block.text.includes(text))) === true;
            }) ?? false;
            if (!matched)
                throw new Error(message);
        }, { interval: WAIT_POLL_INTERVAL_MS, timeout: timeoutMs });
    }
    catch (cause) {
        throw new Error(message, { cause });
    }
}
/** Whether a child log contains model work after its own descriptor event. */
function hasRequestHeaderAfterDescriptor(content) {
    const events = content.slice(0, content.lastIndexOf('\n') + 1)
        .split('\n')
        .filter(line => line.length > 0)
        .map(line => JSON.parse(line));
    const descriptor = events.findLastIndex(event => event.type === 'subagent/descriptor');
    return descriptor >= 0
        && events.slice(descriptor + 1).some(event => event.type === 'request/header');
}
/** Wait for one exact provider title covering the requested number of human messages. */
async function waitForPersistedTitle(root, sessionId, title, timeoutMs = DEFAULT_WAIT_TIMEOUT_MS, minimumMessageCount = 0) {
    const message = `snapshot-harness: session "${sessionId}" did not persist provider title ${JSON.stringify(title)} within ${timeoutMs}ms`;
    try {
        await vi.waitFor(async () => {
            const log = (await harvestSessionLogs(root)).find(candidate => candidate.id === sessionId);
            const complete = log?.content.slice(0, log.content.lastIndexOf('\n') + 1);
            const matched = complete?.split('\n').filter(Boolean).some((line) => {
                const event = JSON.parse(line);
                return event.type === 'session/title' && event.data?.source?.kind === 'provider' && event.data.title === title
                    && Array.isArray(event.data.messageSeqs) && event.data.messageSeqs.length >= minimumMessageCount;
            }) ?? false;
            if (!matched)
                throw new Error(message);
        }, { interval: WAIT_POLL_INTERVAL_MS, timeout: timeoutMs });
    }
    catch (cause) {
        throw new Error(message, { cause });
    }
}
/** Wait until a complete provider or fallback title record follows the latest closed turn. */
async function waitForPersistedTitleAfterTurnEnd(root, sessionId, timeoutMs = DEFAULT_WAIT_TIMEOUT_MS) {
    const message = `snapshot-harness: session "${sessionId}" did not persist session/title after turn/end within ${timeoutMs}ms`;
    try {
        await vi.waitFor(async () => {
            const log = (await harvestSessionLogs(root)).find(candidate => candidate.id === sessionId);
            if (log === undefined || !latestTitleFollowsTurnEnd(log.content))
                throw new Error(message);
        }, { interval: WAIT_POLL_INTERVAL_MS, timeout: timeoutMs });
    }
    catch (cause) {
        throw new Error(message, { cause });
    }
}
/** Wait until a complete record of `type` follows the latest closed turn. */
async function waitForPersistedEventAfterTurnEnd(root, sessionId, type, timeoutMs = DEFAULT_WAIT_TIMEOUT_MS) {
    const message = `snapshot-harness: session "${sessionId}" did not persist ${type} after turn/end within ${timeoutMs}ms`;
    try {
        await vi.waitFor(async () => {
            const log = (await harvestSessionLogs(root)).find(candidate => candidate.id === sessionId);
            if (log === undefined || !latestEventFollowsTurnEnd(log.content, type))
                throw new Error(message);
        }, { interval: WAIT_POLL_INTERVAL_MS, timeout: timeoutMs });
    }
    catch (cause) {
        throw new Error(message, { cause });
    }
}
/** Wait for a cwd-relative marker proving an external action reached readiness. */
async function waitForWorkspaceFile(cwd, path, timeoutMs = DEFAULT_WAIT_TIMEOUT_MS) {
    const target = join(cwd, path);
    await vi.waitFor(() => {
        if (!existsSync(target)) {
            throw new Error(`snapshot-harness: workspace file "${path}" did not appear within ${timeoutMs}ms`);
        }
    }, { interval: WAIT_POLL_INTERVAL_MS, timeout: timeoutMs });
}
/** Return whether the last complete raw-JSONL turn boundary closes its turn. */
function latestTurnIsClosed(content) {
    const complete = content.slice(0, content.lastIndexOf('\n') + 1);
    return complete.lastIndexOf('\n{"type":"turn/end",')
        > complete.lastIndexOf('\n{"type":"turn/start",');
}
/** Return whether the last complete title record occurs after the last complete turn end. */
function latestTitleFollowsTurnEnd(content) {
    const complete = content.slice(0, content.lastIndexOf('\n') + 1);
    const turnEnd = complete.lastIndexOf('\n{"type":"turn/end",');
    return turnEnd >= 0 && complete.lastIndexOf('\n{"type":"session/title",') > turnEnd;
}
/** Return whether a complete record of `type` occurs after the last complete turn end. */
function latestEventFollowsTurnEnd(content, type) {
    const complete = content.slice(0, content.lastIndexOf('\n') + 1);
    const turnEnd = complete.lastIndexOf('\n{"type":"turn/end",');
    return turnEnd >= 0 && complete.lastIndexOf(`\n{"type":"${type}",`) > turnEnd;
}
/** Return the latest open turn number, validating the persisted boundary record. */
function latestOpenTurn(content) {
    const complete = content.slice(0, content.lastIndexOf('\n') + 1);
    const start = complete.lastIndexOf('\n{"type":"turn/start",');
    if (start <= complete.lastIndexOf('\n{"type":"turn/end",'))
        return undefined;
    const end = complete.indexOf('\n', start + 1);
    const record = JSON.parse(complete.slice(start + 1, end));
    const turn = record.data?.turn;
    if (!Number.isSafeInteger(turn) || turn < 1) {
        throw new Error('snapshot-harness: invalid persisted turn/start record');
    }
    return turn;
}
/**
 * Harvest every latest-generation raw JSONL Session under a sessions root, parse each
 * header line, and return them ordered primary-first: the top-level session (no
 * `parentSession`) leads, then each subagent child by ascending `createdAt`.
 *
 * Snapshot configs select the JSONL backend's raw mode, which lays each immutable
 * generation beneath `<root>/<project>/<session-id>/`. Recursive collection
 * chooses the numerically highest generation for the primary and every child.
 * Returns `[]` if no log was
 * produced (a no-session scenario).
 */
async function harvestSessionLogs(root) {
    let files;
    try {
        files = await readdir(root, { recursive: true });
    }
    catch {
        return [];
    }
    const logs = [];
    for (const file of latestPersistedSessionPaths(files)) {
        const content = await readFile(join(root, file), 'utf8');
        assertPersistedSessionVersion(basename(file), content);
        /* v8 ignore next -- the generation validator above rejects header-less content. */
        const firstLine = content.split('\n').find(line => line.trim().length > 0) ?? '{}';
        const header = JSON.parse(firstLine);
        logs.push({
            id: typeof header.id === 'string' ? header.id : '',
            createdAt: typeof header.createdAt === 'number' ? header.createdAt : 0,
            ...typeof header.parentSession === 'string' ? { parentSession: header.parentSession } : {},
            content,
        });
    }
    // Primary (no parentSession) first, then children by ascending createdAt. A
    // scenario has exactly one top-level session. Subagent children are created
    // synchronously and strictly sequentially, so their createdAt values are
    // strictly ordered; the recordedId tiebreak only keeps a degenerate
    // same-millisecond collision (unreachable here) deterministic. This harvest
    // order must match the replay load order in dsh-llm-replay's loadSessionScripts
    // so session.<n>.jsonl maps to the same child on record and replay — replay
    // re-sorts childFiles by the same key, so the two stay consistent.
    logs.sort((a, b) => {
        const ap = Number(a.parentSession !== undefined);
        const bp = Number(b.parentSession !== undefined);
        return ap - bp || a.createdAt - b.createdAt || a.id.localeCompare(b.id);
    });
    return logs;
}
//# sourceMappingURL=harness.js.map