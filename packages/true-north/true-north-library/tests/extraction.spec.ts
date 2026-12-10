// @vitest-environment jsdom
/** Real DOM extraction retains article structure without changing the selected page. */
import { afterEach, expect, it, vi } from 'vitest'
import { extractLibraryPage, libraryExtractionRule, toLibraryMarkdown } from '../src/extraction.ts'
import type { LibraryExtractPage } from '../src/types.ts'

const page: LibraryExtractPage = {
  async evaluate(fn, arg) {
    return fn(arg)
  },
}
afterEach(() => {
  document.body.innerHTML = ''
  document.title = ''
  vi.restoreAllMocks()
})

it('uses dedicated rules only for exact supported Zhihu hosts and paths', () => {
  for (const url of [
    'https://www.zhihu.com/question/123',
    'https://zhihu.com/question/123/answer/456/',
  ])
    expect(libraryExtractionRule(url)?.id).toBe('zhihu-question')
  expect(libraryExtractionRule('https://daily.zhihu.com/story/456')?.id).toBe('zhihu-daily')
  for (const url of [
    'https://example.com/',
    'https://evilzhihu.com/question/123',
    'https://www.zhihu.com.evil.test/question/123',
    'https://daily.zhihu.com.evil.test/story/123',
    'https://zhuanlan.zhihu.com/p/123',
    'https://www.zhihu.com/explore',
  ])
    expect(libraryExtractionRule(url)?.id, url).toBe('generic')
})

it('refuses addresses outside the Browser navigation policy', () => {
  for (const url of [
    'https://user:password@example.com/',
    'file:///question/123',
    'javascript:alert(1)',
    'bad',
  ])
    expect(libraryExtractionRule(url), url).toBeNull()
})

it('extracts generic article metadata, Markdown and relative resources without reading page chrome', async () => {
  document.title = 'Browser title'
  document.body.innerHTML = `
    <meta property="og:title" content="Selected article"><meta name="author" content="Writer">
    <nav>Navigation text</nav><main><section>Outer text</section><article>
      <h1>Article heading</h1><p>Article with <strong>bold text</strong> and a mention of error 40362.</p>
      <time datetime="2026-12-07">Published today</time>
      <p><a href="/details?target=retained">More details</a> and <a href="javascript:alert(1)">inert text</a>.</p>
      <img src="/image.png"><div hidden>Hidden text</div>
      <form><label>Form content <input type="password" value="private value"></label></form>
    </article></main>`
  const before = document.body.innerHTML
  const value = await extractLibraryPage(page, { url: 'https://example.com/article' })
  expect(value).toMatchObject({
    ruleId: 'generic', status: 'ok', title: 'Selected article', author: 'Writer',
    publishedTime: '2026-12-07', images: [new URL('/image.png', location.href).href],
  })
  expect(value.contentMarkdown).toContain('**bold text**')
  expect(value.contentMarkdown).toContain(`[More details](${new URL('/details?target=retained', location.href).href})`)
  expect(value.contentMarkdown).toContain('inert text')
  expect(value.contentMarkdown).not.toMatch(/Navigation text|Outer text|Hidden text|Form content|private value|javascript:/u)
  expect(document.body.innerHTML).toBe(before)
})

it('uses main content, the paragraph-rich container, or filtered body text', async () => {
  const read = () => extractLibraryPage(page, { url: 'https://example.com/article' })
  document.body.innerHTML = '<p>Outside main</p><main><p>A readable main paragraph.</p></main>'
  expect((await read()).contentMarkdown).toBe('A readable main paragraph.')
  document.body.innerHTML = '<div class="post"><p>Intro only.</p></div><section class="post-content"><p>First prose paragraph.</p><p>Second prose paragraph.</p></section>'
  expect((await read()).contentMarkdown).toBe('First prose paragraph.\n\nSecond prose paragraph.')
  document.body.innerHTML = 'Body text without a paragraph.<script>Unrelated script text.</script><aside>Sidebar text.</aside>'
  expect((await read()).contentMarkdown).toBe('Body text without a paragraph.')
})

it('reports login and heading-only generic pages without capturing their markup', async () => {
  const read = () => extractLibraryPage(page, { url: 'https://example.com/article' })
  document.body.innerHTML = '<main><h1>Login</h1><form><input type="password"><button>Sign in</button></form></main>'
  expect(await read()).toMatchObject({ status: 'blocked', reasonCode: 'login_required', contentMarkdown: null, images: [] })
  document.body.innerHTML = '<main><h1>Empty</h1><script>Ignored</script><div hidden>Other text</div></main>'
  expect(await read()).toMatchObject({ status: 'partial', contentMarkdown: null })
})

it('returns a login-required result without reading DOM or waiting for an article', async () => {
  const evaluate = vi.fn(async () => {
    throw new Error('A login page must not read DOM')
  })
  const url = 'https://www.zhihu.com/signin?next=%2Fquestion%2F123'
  expect(libraryExtractionRule(url)?.waitFor).toBeNull()
  expect(await extractLibraryPage({ evaluate }, { url })).toMatchObject({
    status: 'blocked',
    reasonCode: 'login_required',
    contentMarkdown: null,
  })
  expect(evaluate).not.toHaveBeenCalled()
})

it('extracts specific daily article markup, metadata, code, lists, links and lazy images without changing DOM', async () => {
  document.body.innerHTML =
    '<h1 class="DailyHeader-title">A daily article</h1><span class="ZhihuDaily-Author">作者：Someone</span><div class="DailyRichText"><div class="RichText"><div class="content"><p>Article <strong>bold text</strong> and <a href="https://example.com/">a linked reference</a>.</p><ul><li>A first long item</li><li>A second long item</li></ul><pre>const saved = true;</pre><img data-original="https://example.com/picture.jpg"><h2>参考资料</h2><p>Do not keep this reference section</p></div></div></div>'
  const before = document.body.innerHTML
  const value = await extractLibraryPage(page, { url: 'https://daily.zhihu.com/story/123' })
  expect(value).toMatchObject({
    ruleId: 'zhihu-daily',
    status: 'ok',
    title: 'A daily article',
    author: 'Someone',
    images: ['https://example.com/picture.jpg'],
  })
  expect(value.contentMarkdown).toContain('**bold text**')
  expect(value.contentMarkdown).toContain('[a linked reference](https://example.com/)')
  expect(value.contentMarkdown).toContain('- A first long item')
  expect(value.contentMarkdown).toContain('```\nconst saved = true;\n```')
  expect(value.contentMarkdown).not.toContain('Do not keep')
  expect(document.body.innerHTML).toBe(before)
  expect(toLibraryMarkdown(value).match(/picture.jpg/g)).toHaveLength(1)
})

it('reads a question answer and distinguishes an authentication wall from missing content', async () => {
  document.body.innerHTML =
    '<h1 class="QuestionHeader-title">Question title - 知乎</h1><div class="AnswerItem"><span class="AuthorInfo-name">Answer author</span><div class="RichText"><p>A complete answer paragraph.</p></div></div>'
  expect(await extractLibraryPage(page, { url: 'https://www.zhihu.com/question/1/answer/2' })).toMatchObject({
    status: 'ok',
    title: 'Question title',
    author: 'Answer author',
    contentMarkdown: 'A complete answer paragraph.',
  })
  document.body.innerHTML = '<h1 class="QuestionHeader-title">Question title</h1>'
  expect((await extractLibraryPage(page, { url: 'https://zhihu.com/question/1' })).status).toBe('partial')
  document.body.innerHTML = '<h1 class="QuestionHeader-title">限制本次访问 40362</h1>'
  expect(await extractLibraryPage(page, { url: 'https://zhihu.com/question/1' })).toMatchObject({
    status: 'blocked',
    reasonCode: 'risk_blocked',
    contentMarkdown: null,
  })
})

it('rejects unsupported pages before evaluator invocation', async () => {
  const evaluate = vi.fn(async () => {
    throw new Error('must not run')
  })
  await expect(extractLibraryPage({ evaluate }, { url: 'file:///private/article' })).rejects.toMatchObject({
    code: 'LIBRARY_EXTRACTION_UNSUPPORTED',
  })
  expect(evaluate).not.toHaveBeenCalled()
})
