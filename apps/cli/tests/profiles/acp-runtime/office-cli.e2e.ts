/**
 * PDF export through the ACP test composition: the agent loads an Office skill, converts with `office_convert`, and
 * copies the temporary PDF into the workspace with the shell, with no Node on PATH.
 * Uses the normal ACP launcher. API=openai-completions selects a development gateway instead of the default Messages API.
 */
import { access, chmod, mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { startAcpRuntime } from './runtime.ts'
import { execa } from 'execa'
import { strToU8, zipSync } from 'fflate'
import { expect, it } from 'vitest'

const carrier = 'ACP'

/** One model tool call reported by the durable Session. */
interface ToolCall {
  readonly name?: string
  readonly arguments?: unknown
}

function callArguments(call: ToolCall): Record<string, unknown> {
  if (typeof call.arguments !== 'string') throw new Error(`Tool call ${call.name} did not contain serialized arguments`)
  return JSON.parse(call.arguments) as Record<string, unknown>
}

it.skipIf(!process.env.DEEPSEEK_API_KEY || process.platform === 'win32')(`agent exports a PDF with office_convert in the ${carrier} carrier without Node on PATH`, async () => {
  const root = await mkdtemp(join(tmpdir(), 'dsh office export '))
  try {
    const source = zipSync({
      '[Content_Types].xml': strToU8('<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>'),
      '_rels/.rels': strToU8('<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>'),
      'word/document.xml': strToU8('<?xml version="1.0"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>Office PDF export</w:t></w:r></w:p><w:sectPr/></w:body></w:document>'),
    })
    await writeFile(join(root, 'input.docx'), source)
    const patch = join(root, 'office.patch.yml')
    await writeFile(patch, JSON.stringify([
      ...(process.env.DSH_OFFICE_TEST_API === 'openai-completions' ? [{ id: 'llm-deepseek', disabled: true }, { id: 'llm-pi-ai', config: { providers: { 'office-test': { api: 'openai-completions', apiKeyEnv: 'DEEPSEEK_API_KEY', baseURL: process.env.DEEPSEEK_BASE_URL, compat: { thinkingFormat: 'deepseek' }, models: [{ id: process.env.MODEL_NAME ?? 'deepseek-v4-flash', contextWindow: 128000, maxTokens: 8000 }] } } } }] : []),
      { insert: [
        { id: 'office-kit', name: '@deepseek-ai/dsh-office-kit', config: { outputDirectory: join(root, 'outputs') } },
        { id: 'tool-office', name: '@deepseek-ai/dsh-tool-office' },
        { id: 'skill-office', name: '@deepseek-ai/dsh-skill-office' },
      ] },
    ]))
    // A private POSIX tool directory also excludes /usr/bin/node on Linux.
    const path = join(root, 'bin')
    await mkdir(path)
    for (const name of ['bash', 'sh', 'cat', 'cp', 'ls', 'head', 'tail', 'mkdir', 'od', 'wc']) {
      const binary = (existsSync('/bin/' + name) ? '/bin/' : '/usr/bin/') + name
      await access(binary)
      await symlink(binary, join(path, name))
    }
    const decoyMarker = join(root, 'system-office-invoked')
    for (const name of ['libreoffice', 'soffice']) {
      const decoy = join(path, name)
      await writeFile(decoy, '#!/bin/sh\nprintf invoked > ' + "'" + decoyMarker.replaceAll("'", "'\\''") + "'" + '\nexit 86\n')
      await chmod(decoy, 0o755)
    }
    const lookup = await execa('/bin/sh', ['-c', 'command -v node'], { env: { PATH: path }, reject: false })
    expect(lookup.exitCode, 'the fixture must not expose Node through PATH').not.toBe(0)
    const harness = await startAcpRuntime({
      cwd: root, patches: [patch],
      provider: process.env.DSH_OFFICE_TEST_API === 'openai-completions' ? 'office-test' : 'deepseek-official',
      model: process.env.MODEL_NAME ?? 'deepseek-v4-flash',
      env: { ...process.env, PATH: path, DSH_PERMISSION_MODE: 'danger-full-access',
        DSH_TELEMETRY_DISABLED: '1' },
    })
    try {
      const sessionId = await harness.newSession()
      const result = await harness.prompt(sessionId,
        'Export input.docx to result.pdf in this directory. Use the supplied tools; do not install anything. Report briefly after the file exists.')
      const diagnostic = harness.process.stderr()
      const calls = result.events.flatMap(event => event.type === 'tool/call' ? [event.data] : [])
      const skill = calls.findIndex(call => call.name === 'skill')
      const convert = calls.findIndex(call => call.name === 'office_convert' && callArguments(call).format === 'pdf')
      const copy = calls.findIndex(call => call.name === 'bash' && /\bcp\b/u.test(String(callArguments(call).command)))
      expect(skill, diagnostic).toBeGreaterThanOrEqual(0)
      expect(convert, diagnostic).toBeGreaterThan(skill)
      expect(copy, diagnostic).toBeGreaterThan(convert)
      expect(existsSync(decoyMarker), 'the agent must not invoke system Office').toBe(false)
      const pdf = await readFile(join(root, 'result.pdf'))
      expect(pdf.subarray(0, 5).toString()).toBe('%PDF-')
      expect(pdf.length).toBeGreaterThan(1000)
      expect(await readFile(join(root, 'input.docx'))).toEqual(Buffer.from(source))
    } finally { await harness.close() }
  } finally { await rm(root, { recursive: true, force: true }) }
}, 120_000)
