/** Product navigation helpers exercise the same directory used by desktop users. */
import type { Locator, Page } from 'playwright'

/**
 * Open one built-in business page through the English plugin directory.
 * @param page - Authenticated application page with its native sidebar.
 * @param name - Localized English card name.
 */
export async function openTrueNorthPlugin(page: Page, name: string): Promise<void> {
  if (name === 'Assets') {
    await page.getByRole('navigation', { name: 'Global panels' }).getByRole('button', { name, exact: true }).click()
    return
  }
  if (name === 'Workflows') {
    await page.getByRole('button', { name: 'Automation', exact: true }).click()
    await page.getByRole('navigation', { name: 'Automation', exact: true }).getByRole('button', { name: 'Workflows', exact: true }).click()
    return
  }
  await page.getByRole('navigation', { name: 'Global panels' }).getByRole('button', { name: 'Modules', exact: true }).click()
  await page.getByRole('region', { name: 'Modules', exact: true }).getByRole('button', { name, exact: true }).click()
}

/**
 * Select one visible option from a `@w-sue/design-web-react` Select combobox.
 * @param page - Authenticated Playwright page owning the portalled dropdown.
 * @param combobox - Combobox locator returned by `getByRole('combobox', ...)`.
 * @param label - Exact visible option label to pick.
 */
export async function pickDesignOption(page: Page, combobox: Locator, label: string): Promise<void> {
  const root = combobox.locator('xpath=ancestor::div[contains(concat(" ", normalize-space(@class), " "), " sue-select ")][1]')
  await root.click()
  const dropdown = page.locator('.sue-select-dropdown:not(.sue-select-dropdown-hidden)').last()
  await dropdown.waitFor({ state: 'visible' })
  const exact = dropdown.locator('.sue-select-item-option').filter({ hasText: label })
  if ((await exact.count()) === 0) {
    await combobox.fill(label)
  }
  await dropdown.locator('.sue-select-item-option').filter({ hasText: label }).first().click()
}

/**
 * Read the displayed selection label from a `@w-sue/design-web-react` Select combobox.
 * @param combobox - Combobox locator returned by `getByRole('combobox', ...)`.
 * @returns Trimmed label currently shown in the select box.
 */
export async function readDesignSelectLabel(combobox: Locator): Promise<string> {
  const root = combobox.locator('xpath=ancestor::div[contains(concat(" ", normalize-space(@class), " "), " sue-select ")][1]')
  return ((await root.textContent()) ?? '').trim()
}
