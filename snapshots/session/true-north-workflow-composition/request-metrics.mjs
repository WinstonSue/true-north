/** First-request diagnostics use the native heuristic without provider billing claims. */
import { estimateSystemMessage, estimateToolsTokens } from '../../../packages/llm/token-meter/src/estimate.ts'

/** Report raw first-request sizes before snapshot normalization alongside the independent state checks. */
export function reportFirstRequestMetrics(scenario, events) {
  const system = events.find(event => event.type === 'system/message')?.data.message
  const header = events.find(event => event.type === 'request/header')?.data.header
  if (!system || !Array.isArray(header?.tools)) throw new Error('First-request metrics require the actual native system message and tool schemas.')
  const prompt = system.content.map(block => block.type === 'text' ? block.text : JSON.stringify(block)).join('')
  const schemas = JSON.stringify(header.tools)
  const systemTokens = estimateSystemMessage(system), toolsTokens = estimateToolsTokens(header)
  process.stdout.write(`TRUE_NORTH_REQUEST_METRICS ${JSON.stringify({
    scenario,
    systemPrompt: { chars: prompt.length, utf8Bytes: Buffer.byteLength(prompt, 'utf8') },
    toolSchemas: { count: header.tools.length, jsonChars: schemas.length, jsonUtf8Bytes: Buffer.byteLength(schemas, 'utf8') },
    nativeTokenMeter: { kind: 'estimated', systemTokens, toolsTokens, systemAndToolsTokens: systemTokens + toolsTokens, formula: 'ceil(system chars/4)+4; ceil(tool-schema JSON chars/4)+4', providerUsageAvailable: false },
  })}\n`)
}
