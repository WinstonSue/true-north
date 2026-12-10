// Keyless geometry for the Automation tasks header and retained task rows.
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright'
import { expect, it } from 'vitest'
import { compareOrRefreshGolden, launchWebScaffold, watchConsole, webSnapshotMode } from './scaffold.ts'

it('keeps the automation title intact before moving New to another line', async () => {
  const scaffold = await launchWebScaffold()
  try {
    const browser = await chromium.launch()
    try {
      const facts: string[] = []
      for (const language of ['en', 'zh'] as const) {
        const context = await browser.newContext({
          viewport: { width: 1680, height: 1000 },
          locale: language === 'en' ? 'en-US' : 'zh-CN',
          reducedMotion: 'reduce',
        })
        try {
          const page = await context.newPage()
          const consoleWatch = watchConsole(page)
          await page.goto(scaffold.authenticatedUrl, { waitUntil: 'load' })
          const title = language === 'en' ? 'Automation tasks' : '自动化任务'
          await page.getByRole('button', { name: title, exact: true }).click()
          const panel = page.getByTestId('task-manager-page')
          const heading = panel.getByRole('heading', { name: title, exact: true })
          await heading.waitFor()
          const header = heading.locator('..')
          const create = header.getByRole('button', { name: language === 'en' ? 'New' : '新建', exact: true })
          await page.evaluate(() => document.fonts.ready)
          await create.focus()
          for (const width of [1680, 800, 520, 440, 390, 430, 1024]) {
            await page.setViewportSize({ width, height: 1000 })
            // The title keeps its natural width at every viewport width, so New
            // stays beside it here; the squeeze case below is what moves it down.
            await expect.poll(() => header.evaluate((element) => {
              const title = element.querySelector('h1')!
              const button = element.querySelector('button')!
              const titleRect = title.getBoundingClientRect()
              const buttonRect = button.getBoundingClientRect()
              const headerRect = element.getBoundingClientRect()
              const range = document.createRange()
              range.selectNodeContents(title)
              const titleLines = Array.from(range.getClientRects())
              return {
                titleSingleLine: titleLines.length === 1,
                buttonSingleLine: button.scrollHeight <= button.clientHeight,
                placement: buttonRect.left >= titleRect.right - 1
                  ? 'beside' as const
                  : buttonRect.top >= titleRect.bottom - 1 ? 'below' as const : 'overlapping' as const,
                contained: titleRect.left >= headerRect.left - 1 && titleRect.right <= headerRect.right + 1
                  && buttonRect.left >= headerRect.left - 1 && buttonRect.right <= headerRect.right + 1,
                focused: document.activeElement === button,
              }
            })).toEqual({
              titleSingleLine: true, buttonSingleLine: true, placement: 'beside', contained: true, focused: true,
            })
            facts.push(`${language} ${width}px: title and New single-line, New beside the title; contained; New retains focus`)
          }
          if (language === 'en') {
            // Constrain this page independently of the shell's drawer breakpoint.
            await header.evaluate((element) => { element.style.width = '220px' })
            await expect.poll(() => header.evaluate((element) => {
              const title = element.querySelector('h1')!
              const button = element.querySelector('button')!
              const titleRect = title.getBoundingClientRect()
              const buttonRect = button.getBoundingClientRect()
              const range = document.createRange()
              range.selectNodeContents(title)
              return {
                titleSingleLine: range.getClientRects().length === 1,
                placement: buttonRect.left >= titleRect.right - 1
                  ? 'beside' as const
                  : buttonRect.top >= titleRect.bottom - 1 ? 'below' as const : 'overlapping' as const,
              }
            })).toEqual({ titleSingleLine: true, placement: 'below' })
            facts.push('en 220px page column: title single-line; New moves below the title')
          }
          expect(consoleWatch.pageErrors).toEqual([])
        } finally {
          await context.close()
        }
      }
      await compareOrRefreshGolden(
        fileURLToPath(new URL('./expected/schedule-header.expected.md', import.meta.url)),
        `# Automation tasks header\n\n${facts.join('\n')}`,
        webSnapshotMode(),
      )
    } finally {
      await browser.close()
    }
  } finally {
    await scaffold.close()
  }
})

it('aligns task content with the page and extends its hover surface equally on both sides', async () => {
  const scaffold = await launchWebScaffold()
  try {
    const title = 'Review a deployment with a long task title and a wrapping schedule summary'
    await scaffold.ctx.schedule.create({
      title, prompt: 'Check deployment logs',
      timing: { kind: 'at', at: '2099-08-25T12:08:00.000Z' }, target: { kind: 'new_once' },
    })
    const browser = await chromium.launch()
    try {
      const page = await browser.newPage({ viewport: { width: 1280, height: 844 }, locale: 'en-US', reducedMotion: 'reduce' })
      const consoleWatch = watchConsole(page)
      await page.goto(scaffold.authenticatedUrl, { waitUntil: 'load' })
      await page.getByRole('button', { name: 'Automation tasks', exact: true }).click()
      const panel = page.getByTestId('task-manager-page')
      const row = panel.getByRole('button', { name: title, exact: true })
      await row.waitFor()
      await page.getByRole('button', { name: 'Collapse sidebar', exact: true }).click()
      await page.evaluate(() => document.fonts.ready)
      for (const width of [1280, 768, 767, 375]) {
        await page.setViewportSize({ width, height: 844 })
        for (const colorScheme of ['light', 'dark'] as const) {
          await page.emulateMedia({ colorScheme })
          await row.hover()
          await expect.poll(() => row.evaluate((element) => {
            const panel = element.closest('[data-testid="task-manager-page"]')!
            const heading = panel.querySelector('h1')!.getBoundingClientRect()
            const search = panel.querySelector('[class*="_searchField"]')!
            const field = search.getBoundingClientRect()
            const glyph = element.querySelector('svg')!.getBoundingClientRect()
            const title = element.querySelector('[class*="_rowTitle"]')!
            const bounds = element.getBoundingClientRect()
            const style = getComputedStyle(element)
            const radius = style.getPropertyValue('--dsw-radius-md').trim()
            const bleed = Number.parseFloat(style.getPropertyValue('--dsh-list-bleed'))
            const create = panel.querySelector('[class*="_headerAction"]')!
            const same = (left: number, right: number) => Math.abs(left - right) <= 0.5
            return {
              bleed,
              iconAligned: same(glyph.left, heading.left) && same(glyph.left, field.left),
              titleAligned: same(title.getBoundingClientRect().left, glyph.right + Number.parseFloat(style.columnGap)),
              leftBleed: same(bounds.left, field.left - bleed),
              rightBleed: same(bounds.right, field.right + bleed),
              controlHeights: [field.height, create.getBoundingClientRect().height],
              radii: [style.borderTopLeftRadius, getComputedStyle(search).borderTopLeftRadius, getComputedStyle(create).borderTopLeftRadius]
                .every(value => value === radius),
              rowFits: bounds.height >= element.scrollHeight && element.scrollWidth <= element.clientWidth,
              titleStep: [getComputedStyle(title).fontSize, getComputedStyle(title).lineHeight],
              searchForeground: getComputedStyle(search.querySelector('input')!, '::placeholder').color === getComputedStyle(search.querySelector('svg')!).color,
              hover: element.matches(':hover') && style.backgroundColor !== 'rgba(0, 0, 0, 0)',
            }
          })).toEqual({
            bleed: 4, iconAligned: true, titleAligned: true, leftBleed: true, rightBleed: true,
            controlHeights: [32, 32], radii: true, rowFits: true, titleStep: ['14px', '20px'], searchForeground: true, hover: true,
          })
        }
      }
      expect(consoleWatch.pageErrors).toEqual([])
    } finally {
      await browser.close()
    }
  } finally {
    await scaffold.close()
  }
})
