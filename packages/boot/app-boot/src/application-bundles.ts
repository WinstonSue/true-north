/** Read-only application availability checks shared by launchers and profile migrations. */

const removedApplicationBundles = new Set([
  '@deepseek-ai/dsh-web-app', '@deepseek-ai/dsh-headless',
  '@deepseek-ai/dsh-sdk-app', '@deepseek-ai/dsh-sdk-minimal',
])

/**
 * Reject removed application selections before resolving packages or modifying profile files.
 * @param binName - Diagnostic prefix for the owning launcher.
 * @param profileName - Profile whose selected bundles are being checked.
 * @param bundles - Selected package names, including packages that cannot currently resolve.
 * @throws when a removed application bundle is selected; package maintenance remains available.
 */
export function assertAvailableProfileBundles(binName: string, profileName: string, bundles: readonly string[]): void {
  for (const bundle of bundles) {
    if (!removedApplicationBundles.has(bundle)) continue
    const surface = bundle === '@deepseek-ai/dsh-web-app' ? 'browser' : 'application'
    throw new Error(`${binName}: profile ${JSON.stringify(profileName)} selects removed ${surface} bundle ${JSON.stringify(bundle)}; `
      + 'use \'dsh acp\' for automation or open True North Desktop; '
      + `remove the bundle with 'dsh plugin --profile ${profileName} remove ${bundle}'`)
  }
}
