/** Read-only article extraction adapted from @sue/extract 1.0.0 (MIT). */
export { isLibraryCaptureImage } from './capture-image.ts'
import { HarnessError } from '@deepseek-ai/dsh-error'
import { z } from 'zod'
import type { LibraryExtractPage, LibraryExtractedDocument, LibraryExtractionRuleId } from './types.ts'

/** A selected URL or its detached extraction result failed validation. */
export class LibraryExtractionError extends HarnessError {
  /** @param code - Stable extraction admission failure. @param message - Task-relevant explanation. */
  constructor(code: 'LIBRARY_EXTRACTION_UNSUPPORTED' | 'LIBRARY_EXTRACTION_INVALID_RESULT', message: string) {
    super(message, code)
    this.name = 'LibraryExtractionError'
  }
}

/** Selected article rule, optional readiness selector, and known login route. */
export interface LibraryExtractionRule {
  id: LibraryExtractionRuleId
  waitFor: string | null
  loginRequired?: true
}

/**
 * Prefer site-specific Zhihu rules and use generic extraction for other web pages.
 * @param raw - Explicit user-selected URL.
 * @returns its specific rule; null refuses the page before reading any DOM.
 */
export function libraryExtractionRule(raw: string): LibraryExtractionRule | null {
  let url: URL
  try {
    url = new URL(raw)
  } catch (_error) {
    return null
  }
  if (!(url.protocol === 'http:' || url.protocol === 'https:') || url.username || url.password) return null
  if (/^(www\.)?zhihu\.com$/u.test(url.hostname)) {
    if (/^\/(signin|signup)(\/|$)/u.test(url.pathname)) {
      return { id: 'zhihu-question', waitFor: null, loginRequired: true }
    }
    if (/^\/question\/\d+(\/answer\/\d+)?\/?$/u.test(url.pathname))
      return { id: 'zhihu-question', waitFor: '.QuestionHeader-title, .AnswerItem .RichText, .ContentItem .RichText' }
  }
  return url.hostname === 'daily.zhihu.com' && /^\/story\/\d+\/?$/u.test(url.pathname)
    ? { id: 'zhihu-daily', waitFor: '.DailyHeader-title, .DailyRichText .RichText .content' }
    : { id: 'generic', waitFor: null }
}

const rawSchema = z
  .object({
    title: z.string().nullable(),
    author: z.string().nullable(),
    publishedTime: z.string().nullable(),
    contentMarkdown: z.string().nullable(),
    images: z.array(z.string()),
    blocked: z.boolean(),
  })
  .strict()
type RawDocument = z.infer<typeof rawSchema>

/**
 * Read one supported page through its owner's scoped evaluator without navigation or mutation.
 * @param page - Lease-scoped read-only browser evaluator.
 * @param options - Exact user-selected URL, revalidated before DOM access.
 * @returns article content or explicit login/risk/empty states; no library records are written.
 */
export async function extractLibraryPage(
  page: LibraryExtractPage,
  options: { url: string },
): Promise<LibraryExtractedDocument> {
  const rule = libraryExtractionRule(options.url)
  if (!rule)
    throw new LibraryExtractionError(
      'LIBRARY_EXTRACTION_UNSUPPORTED',
      'Library extraction requires an HTTP or HTTPS page without URL credentials.',
    )
  if (rule.loginRequired)
    return {
      schemaVersion: '1.0',
      url: options.url,
      ruleId: rule.id,
      title: null,
      author: null,
      publishedTime: null,
      contentMarkdown: null,
      images: [],
      status: 'blocked',
      reasonCode: 'login_required',
    }
  const raw = rawSchema.safeParse(await page.evaluate(extractLibraryDom, { ruleId: rule.id }))
  if (!raw.success)
    throw new LibraryExtractionError(
      'LIBRARY_EXTRACTION_INVALID_RESULT',
      'The selected page returned invalid article content.',
    )
  const value = raw.data,
    risk = rule.id !== 'generic' && /限制本次访问|存在异常|40362/u.test(`${value.title ?? ''}${value.contentMarkdown ?? ''}`)
  const status: LibraryExtractedDocument['status'] =
    value.blocked || risk ? 'blocked' : value.contentMarkdown?.trim() ? 'ok' : value.title ? 'partial' : 'empty'
  return {
    schemaVersion: '1.0',
    url: options.url,
    ruleId: rule.id,
    title: value.title,
    author: value.author,
    publishedTime: value.publishedTime,
    contentMarkdown: status === 'blocked' ? null : value.contentMarkdown,
    images: value.images,
    status,
    reasonCode: value.blocked ? 'login_required' : risk ? 'risk_blocked' : null,
  }
}

/**
 * Serialize the complete captured article and unembedded images as portable Markdown.
 * @param doc - Reviewed extraction result with source metadata.
 * @returns the complete document; callers apply their complete UTF-8 byte limit before writing.
 */
export function toLibraryMarkdown(doc: LibraryExtractedDocument): string {
  const metadata = [
    doc.author ? `作者：${doc.author}` : '',
    doc.publishedTime ? `发布时间：${doc.publishedTime}` : '',
    `链接：${doc.url}`,
  ].filter(Boolean)
  const body = doc.contentMarkdown?.trim() ?? ''
  const remaining = doc.images.filter(url => !body.includes(url))
  return `# ${doc.title ?? ''}\n\n${metadata.join('  |  ')}\n\n---\n\n${body}\n${remaining.length ? `\n\n## 图片\n\n${remaining.map(url => `![](${url})`).join('\n\n')}\n` : ''}`
}

/**
 * Read supported article containers without changing the DOM; this evaluator is self-contained.
 * @param payload - Specific rule already admitted by the host URL selector.
 * @returns detached article fields; it neither fetches resources nor accesses browser credentials.
 */
export function extractLibraryDom(payload: { ruleId: LibraryExtractionRuleId }): RawDocument {
  const { ruleId } = payload
  const generic = ruleId === 'generic'
  const text = (value: string | null | undefined): string => (value ?? '').replace(/\s+/gu, ' ').trim()
  const valueOf = (element: Element | null | undefined): string | null =>
    element ? text(element.textContent) || null : null
  const images: string[] = []
  const href = (raw: string | null): string => {
    if (!raw) return ''
    try {
      const url = new URL(raw, location.href)
      if (generic) return url.protocol === 'http:' || url.protocol === 'https:' ? url.href : ''
      const target = url.searchParams.get('target')
      return target ? decodeURIComponent(target) : url.href
    } catch (_error) {
      return generic ? '' : raw
    }
  }
  const skipClass = generic
    ? /\b(?:comment|comments|actions|toolbar|popover|modal|pagination|share|ad|ads|advertisement)\b/iu
    : /comment|actions|toolbar|vote|popover|modal|pagination|share|reward|ad/iu
  const skip = (element: Element): boolean =>
    /^(SCRIPT|STYLE|NOSCRIPT|ASIDE|NAV|HEADER|FOOTER|FORM|BUTTON|SVG)$/iu.test(element.tagName) ||
    (generic && (element.hasAttribute('hidden') || element.getAttribute('aria-hidden') === 'true'
      || /^(INPUT|TEXTAREA|SELECT|IFRAME)$/iu.test(element.tagName))) ||
    skipClass.test(`${element.id} ${element.className}`)
  const image = (element: HTMLImageElement): string | null => {
    const candidates = [
      element.getAttribute('data-original'),
      element.getAttribute('data-src'),
      element.getAttribute('data-actualsrc'),
      element.getAttribute('data-lazy-src'),
      element.currentSrc,
      element.getAttribute('src'),
      (element.getAttribute('srcset') ?? element.getAttribute('data-srcset'))?.split(',')[0]?.trim().split(/\s+/u)[0],
    ]
    const raw = candidates.find(candidate => candidate?.trim())
    if (!raw || raw.startsWith('data:')) return null
    try {
      const url = new URL(raw.trim(), location.href)
      if (generic && !(url.protocol === 'http:' || url.protocol === 'https:')) return null
      return url.href
    } catch (_error) {
      return null
    }
  }
  const inline = (node: Node): string => {
    if (node.nodeType === Node.TEXT_NODE) return (node.textContent ?? '').replace(/\s+/gu, ' ')
    if (!(node instanceof Element) || skip(node)) return ''
    const tag = node.tagName.toUpperCase()
    if (tag === 'BR') return '\n'
    if (node instanceof HTMLImageElement) {
      const url = image(node)
      if (!url) return ''
      if (!images.includes(url)) images.push(url)
      return `\n\n![](${url})\n\n`
    }
    const inner = [...node.childNodes]
      .map(inline)
      .join('')
      .replace(/[ \t]+\n/gu, '\n')
      .replace(/\n[ \t]+/gu, '\n')
    if (!inner.trim()) return ''
    if (tag === 'STRONG' || tag === 'B') return `**${inner.trim()}**`
    if (tag === 'EM' || tag === 'I') return `*${inner.trim()}*`
    if (tag === 'CODE' && node.parentElement?.tagName.toUpperCase() !== 'PRE')
      return `\`${inner.trim().replace(/`/gu, '\\`')}\``
    if (tag === 'A') {
      const target = href(node.getAttribute('href'))
      return target ? `[${text(inner) || target}](${target})` : text(inner)
    }
    return inner
  }
  const content = (container: Element): string | null => {
    const blocks: string[] = []
    for (const element of container.children) {
      if (skip(element)) continue
      const tag = element.tagName.toUpperCase()
      if (!generic &&
        /^(BLOCKQUOTE|H2|H3|H4|P)$/iu.test(tag) &&
        /^(参考来源|参考资料|参考链接)\s*[:：]?$/u.test(text(element.textContent))
      )
        break
      const block = render(element)
      if (block) blocks.push(block)
    }
    if (blocks.length) return blocks.join('\n\n').trim()
    return (generic ? inline(container).trim() : text(container.textContent)) || null
  }
  const render = (element: Element): string | null => {
    const tag = element.tagName.toUpperCase()
    if (skip(element)) return null
    if (tag === 'PRE') {
      const code = element.textContent.replace(/\n+$/gu, '')
      return code ? `\`\`\`\n${code}\n\`\`\`` : null
    }
    if (tag === 'BLOCKQUOTE')
      return (content(element) ?? (generic ? '' : text(element.textContent)))
        .split('\n')
        .map(line => `>${line ? ` ${line}` : ''}`)
        .join('\n')
    if (tag === 'UL' || tag === 'OL')
      return (
        [...element.children]
          .filter(child => child.tagName.toUpperCase() === 'LI')
          .map((child, index) => {
            const value = (content(child) ?? inline(child)).trim()
            return value
              ? `${tag === 'OL' ? `${index + 1}. ` : '- '}${value.replace(/\n/gu, tag === 'OL' ? '\n   ' : '\n  ')}`
              : ''
          })
          .filter(Boolean)
          .join('\n') || null
      )
    if (
      tag === 'DIV' &&
      [...element.children].some(child =>
        /^(P|H1|H2|H3|H4|UL|OL|LI|BLOCKQUOTE|PRE|FIGURE|DIV)$/iu.test(child.tagName),
      )
    )
      return content(element)
    const value = inline(element)
      .replace(/\n{3,}/gu, '\n\n')
      .trim()
    const heading = generic ? /^H[1-6]$/u.test(tag) : /^H[1-4]$/u.test(tag)
    if (!value || (value.length < 6 && !(generic && heading) && !value.includes('![]('))) return null
    return heading ? `${'#'.repeat(Number(tag[1]))} ${text(value)}` : value
  }
  if (generic) {
    const meta = (selector: string): string => text(document.querySelector(selector)?.getAttribute('content'))
    const article = document.querySelector('article')
    const main = document.querySelector('main, [role="main"]')
    let selected: Element | undefined
    let paragraphs = 0
    if (!article && !main) {
      for (const candidate of document.querySelectorAll('div[class], div[id], section[class], section[id]')) {
        if (skip(candidate) || !/\b(?:article|post|content|main|entry|正文)\b/iu.test(`${candidate.id} ${candidate.className}`)) continue
        const count = candidate.querySelectorAll('p').length
        if (count > paragraphs) {
          selected = candidate
          paragraphs = count
        }
      }
    }
    const root = article ?? main ?? selected ?? document.body
    const passwordInput = root.querySelector('form input[type="password"]:not([hidden])')
    const blocked = passwordInput !== null && !passwordInput.closest('[hidden], [aria-hidden="true"]')
      && (article === null || !article.querySelector('p'))
    const markdown = blocked ? null : content(root)
    const contentMarkdown = markdown?.replace(/^#{1,6}\s+.*$/gmu, '').trim() ? markdown : null
    const title = meta('meta[property="og:title"]') || text(document.title) || valueOf(root.querySelector('h1'))
      || (contentMarkdown ? location.hostname : '')
    const time = root.querySelector('time')
    const publishedMeta = 'meta[property="article:published_time"], meta[property="og:published_time"], '
      + 'meta[name="pubdate"], meta[name="publishdate"], meta[name="date"], meta[name="dc.date"]'
    return {
      title: title.slice(0, 255) || null,
      author: meta('meta[name="author"]') || valueOf(root.querySelector('[rel="author"], .byline, .author')),
      publishedTime: meta(publishedMeta) || text(time?.getAttribute('datetime')) || valueOf(time),
      contentMarkdown,
      images,
      blocked,
    }
  }
  if (ruleId === 'zhihu-daily') {
    const root = document.querySelector('.DailyRichText .RichText .content')
    return {
      title: valueOf(document.querySelector('.DailyHeader-title')) ?? document.title,
      author:
        valueOf(document.querySelector('.ZhihuDaily-Author'))
          ?.replace(/^作者\s*[/／\-:：]\s*/u, '')
          .trim() ?? null,
      publishedTime: null,
      contentMarkdown: root ? content(root) : null,
      images,
      blocked: false,
    }
  }
  const title =
    (
      valueOf(document.querySelector('.QuestionHeader-title')) ??
      valueOf(document.querySelector('h1')) ??
      document.querySelector('meta[property="og:title"]')?.getAttribute('content') ??
      document.title
    )
      .replace(/\s+-\s*知乎.*$/u, '')
      .trim() || null
  const answers = [...document.querySelectorAll('.List-item .AnswerItem, .AnswerItem, .ContentItem')].filter(
    (element) => {
      const bounds = element.getBoundingClientRect()
      return bounds.width > 0 && bounds.height > 0 && element.querySelector('.RichText') !== null
    },
  )
  const answer = answers[0] ?? document.querySelector('.AnswerItem, .ContentItem')
  const root = answer?.querySelector('.RichText') ?? document.querySelector('.RichText')
  const blocked =
    (!answers.length || root === null) &&
    /打开知乎App|验证码登录|登录\/注册|下载知乎App/u.test(document.body.innerText || '')
  return {
    title,
    author:
      valueOf(answer?.querySelector('.AuthorInfo-name')) ??
      valueOf(answer?.querySelector('.UserLink-link')) ??
      valueOf(answer?.querySelector('[class*="author"], [class*="Author"]')),
    publishedTime: null,
    contentMarkdown: blocked ? null : root ? content(root) : null,
    images,
    blocked,
  }
}
