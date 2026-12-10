/** Product-owned identity and data locations for the True North desktop distribution. */
import { join, resolve } from 'node:path'
import { TRUE_NORTH_DATA_DIRECTORY } from './product-identity.mts'
export { TRUE_NORTH_PRODUCT_NAME } from './product-identity.mts'

/** Data roots kept separate from the former application and the official DSH home. */
export interface TrueNorthDirectories {
  readonly userData: string
  readonly harnessHome: string
}

/** Resolve explicit development locations or the independent product data directory.
 * @param appData - Operating-system application-data directory.
 * @param env - Desktop process environment.
 * @param commandLineUserData - Electron's explicit user-data-dir argument, if present.
 * @returns absolute product and Harness data directories.
 */
export function resolveTrueNorthDirectories(
  appData: string,
  env: NodeJS.ProcessEnv,
  commandLineUserData: string,
): TrueNorthDirectories {
  const userData = resolve(env.DSH_DESKTOP_USER_DATA_DIR?.trim() || commandLineUserData || join(appData, TRUE_NORTH_DATA_DIRECTORY))
  return { userData, harnessHome: resolve(env.DSH_HOME?.trim() || join(userData, 'harness')) }
}
