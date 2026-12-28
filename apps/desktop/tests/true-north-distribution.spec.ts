import { describe, expect, it } from 'vitest'
import { resolveTrueNorthDirectories } from '../src/true-north-distribution.ts'
import { readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { AppInfo, Packager } from 'app-builder-lib'
import { createElectronBuilderConfig } from '../scripts/electron-builder-config.mjs'
import { localMacOSPackageEnvironment } from '../scripts/desktop-package-environment.mjs'
import { TRUE_NORTH_APP_ID, TRUE_NORTH_DATA_DIRECTORY, TRUE_NORTH_PACKAGE_NAME } from '../src/product-identity.mts'

describe('True North desktop data ownership', () => {
  it('starts in a distinct product directory instead of either existing application home', () => {
    expect(resolveTrueNorthDirectories('/tmp/app-data', {}, '')).toEqual({
      userData: '/tmp/app-data/TrueNorthDSH',
      harnessHome: '/tmp/app-data/TrueNorthDSH/harness',
    })
  })

  it('retains the development launcher data location and explicit Harness home', () => {
    expect(resolveTrueNorthDirectories('/tmp/app-data', { DSH_HOME: '/tmp/development/harness' }, '/tmp/development/electron'))
      .toEqual({ userData: '/tmp/development/electron', harnessHome: '/tmp/development/harness' })
  })

  it('packages an independent application and updater identity without claiming the official login protocol', () => {
    const config = createElectronBuilderConfig(localMacOSPackageEnvironment({}), 'darwin', 'arm64')
    const packager = new Packager({ projectDir: tmpdir() })
    Object.defineProperties(packager, {
      config: { value: config },
      metadata: { value: { ...config.extraMetadata, version: '1.0.0' } },
    })
    const info = new AppInfo(packager, undefined)
    expect(config.appId).toBe(TRUE_NORTH_APP_ID)
    expect(config.extraMetadata.name).toBe(TRUE_NORTH_PACKAGE_NAME)
    expect(info.updaterCacheDirName).toBe('true-north-desktop-updater')
    expect(config.protocols).toBeUndefined()
    expect(config.artifactName).toMatch(/^true-north-/u)
    expect(readFileSync(config.mac.icon)).toEqual(readFileSync(new URL('../resources/true-north/app.icns', import.meta.url)))
    expect(config.extraMetadata.dshDesktopUpdateChannel).toBe('stable')
    expect(config.publish).toBeNull()
  })

  it('keeps the test badge and nightly channel for explicitly requested local test builds', () => {
    const config = createElectronBuilderConfig(localMacOSPackageEnvironment({ DSH_DESKTOP_UPDATE_CHANNEL: 'nightly' }), 'darwin', 'arm64')
    expect(config.extraMetadata.dshDesktopUpdateChannel).toBe('nightly')
    expect(readFileSync(config.mac.icon)).toEqual(readFileSync(new URL('../resources/true-north/app-test.icns', import.meta.url)))
  })

  it('keeps the unmarked compass for production even on the nightly channel', () => {
    const env = { ...localMacOSPackageEnvironment({}), DSH_DESKTOP_AUTO_UPDATE_ENV: 'production', DSH_DESKTOP_UPDATE_CHANNEL: 'nightly' }
    const config = createElectronBuilderConfig(env, 'darwin', 'arm64')
    expect(config.mac.icon).toMatch(/app\.icns$/u)
    expect(config.win.icon).toMatch(/app\.ico$/u)
    expect(config.extraResources.find(resource => resource.to === 'icon.png')?.from).toMatch(/app\.png$/u)
  })

  it('limits uninstall cleanup to its product directory and protects the default nested Harness home', () => {
    const script = readFileSync(new URL('../installer/uninstall.nsh', import.meta.url), 'utf8')
    const builder = readFileSync(new URL('../scripts/windows-directory-installer.mjs', import.meta.url), 'utf8')
    expect(builder).toContain('!define TRUE_NORTH_USER_DATA_DIRECTORY "${userDataDirectory}"')
    expect(TRUE_NORTH_DATA_DIRECTORY).toBe('TrueNorthDSH')
    expect(script).toContain('StrCpy $UnHome "$APPDATA\\${TRUE_NORTH_USER_DATA_DIRECTORY}\\harness"')
    expect(script).toContain('StrCpy $UnTarget "$APPDATA\\${TRUE_NORTH_USER_DATA_DIRECTORY}"')
    expect(script).not.toContain('${PRODUCT_FILENAME}')
    expect(script).not.toContain('${APP_PACKAGE_NAME}')
  })
})
