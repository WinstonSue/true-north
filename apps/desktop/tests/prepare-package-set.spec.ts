import { afterEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  DESKTOP_HOST_RUNTIME_FILES,
  DESKTOP_PACKAGES_DIR,
  verifyDesktopCorePackageSet,
} from '../src/core-package-set.ts'
import {
  assertDesktopHostPackageFiles,
  prepareDesktopPackageSet,
  selectDesktopPackageClosure,
  type PackedDesktopPackage,
} from '../scripts/prepare-package-set.ts'

function packed(name: string, manifest: Record<string, unknown> = {}): PackedDesktopPackage {
  return { tarball: `${name}.tgz`, manifest: { name, version: '1.0.0', ...manifest } }
}

describe('desktop package-set selection', () => {
  afterEach(() => {
    vi.unstubAllEnvs()
  })

  it('does not select a packaging target when imported as a library', async () => {
    vi.stubEnv('DSH_DESKTOP_TARGET_PLATFORM', 'linux')
    vi.stubEnv('DSH_DESKTOP_TARGET_ARCH', 'x64')
    vi.resetModules()
    await expect(import('../scripts/prepare-package-set.ts')).resolves.toHaveProperty('prepareDesktopPackageSet')
  })

  it('includes only the available internal production closure', () => {
    const available = new Map<string, PackedDesktopPackage>([
      [
        '@deepseek-ai/dsh',
        packed('@deepseek-ai/dsh', {
          dependencies: { '@deepseek-ai/dsh-base': '^1.0.0', external: '^2.0.0' },
          optionalDependencies: { '@deepseek-ai/platform-package': '1.0.0', '@deepseek-ai/missing-platform': '1.0.0' },
        }),
      ],
      [
        '@deepseek-ai/dsh-desktop-host',
        packed('@deepseek-ai/dsh-desktop-host', {
          dependencies: { '@deepseek-ai/dsh': '^1.0.0' },
        }),
      ],
      [
        '@deepseek-ai/dsh-base',
        packed('@deepseek-ai/dsh-base', {
          peerDependencies: { '@deepseek-ai/cordis': '^1.0.0' },
        }),
      ],
      ['@deepseek-ai/cordis', packed('@deepseek-ai/cordis')],
      ['@deepseek-ai/platform-package', packed('@deepseek-ai/platform-package')],
      ['@deepseek-ai/unused', packed('@deepseek-ai/unused')],
    ])
    expect(
      selectDesktopPackageClosure(available, { platform: 'win32', arch: 'x64' }).map(entry => entry.manifest.name),
    ).toEqual([
      '@deepseek-ai/cordis',
      '@deepseek-ai/dsh',
      '@deepseek-ai/dsh-base',
      '@deepseek-ai/dsh-desktop-host',
      '@deepseek-ai/platform-package',
    ])
  })

  it.each(['@deepseek-ai/dsh-base', '@deepseek-ai/cordis', '@deepseek-ai/node-addon-system'])(
    'rejects required prepared package %s absent from the packed release inputs',
    (dependency) => {
      const available = new Map<string, PackedDesktopPackage>([
        [
          '@deepseek-ai/dsh',
          packed('@deepseek-ai/dsh', {
            dependencies: { [dependency]: '^1.0.0' },
          }),
        ],
        [
          '@deepseek-ai/dsh-desktop-host',
          packed('@deepseek-ai/dsh-desktop-host', {
            dependencies: { '@deepseek-ai/dsh': '^1.0.0' },
          }),
        ],
      ])
      expect(() => selectDesktopPackageClosure(available, { platform: 'win32', arch: 'x64' })).toThrow(
        /unpacked package/u,
      )
      expect(() =>
        selectDesktopPackageClosure(new Map([['@deepseek-ai/dsh', packed('@deepseek-ai/dsh')]]), {
          platform: 'win32',
          arch: 'x64',
        }),
      ).toThrow(/omit @deepseek-ai\/dsh-desktop-host/u)
    },
  )

  it('leaves independently published Office packages to npm resolution', () => {
    const available = new Map<string, PackedDesktopPackage>([
      [
        '@deepseek-ai/dsh',
        packed('@deepseek-ai/dsh', {
          dependencies: {
            '@deepseek-ai/libreoffice-kit': '0.0.1',
            '@deepseek-ai/libreoffice-kit-wasm': '0.0.1',
          },
        }),
      ],
      ['@deepseek-ai/dsh-desktop-host', packed('@deepseek-ai/dsh-desktop-host')],
    ])
    expect(
      selectDesktopPackageClosure(available, { platform: 'win32', arch: 'x64' }).map(entry => entry.manifest.name),
    ).toEqual(['@deepseek-ai/dsh', '@deepseek-ai/dsh-desktop-host'])
  })

  it('requires both Desktop Host and public CLI entries', () => {
    const files = ['package/lib/index.js', 'package/lib/cli.js']
    expect(() => {
      assertDesktopHostPackageFiles(files)
    }).not.toThrow()
    expect(() => {
      assertDesktopHostPackageFiles(files.slice(1))
    }).toThrow(/lib\/index\.js/u)
    expect(() => {
      assertDesktopHostPackageFiles(files.slice(0, 1))
    }).toThrow(/lib\/cli\.js/u)
  })
})

const macProvider = '@deepseek-ai/dsh-experimental-cua-macos'
const cuaBundle = '@deepseek-ai/dsh-cua-bundle'
const targetManifests = () =>
  new Map<string, PackedDesktopPackage>([
    ['@deepseek-ai/dsh', packed('@deepseek-ai/dsh', { dependencies: { [cuaBundle]: '1.0.0' } })],
    ['@deepseek-ai/dsh-desktop-host', packed('@deepseek-ai/dsh-desktop-host')],
    [
      cuaBundle,
      packed(cuaBundle, {
        optionalDependencies: { [macProvider]: '1.0.0' },
        dependencies: { '@deepseek-ai/dsh-cua': '1.0.0' },
      }),
    ],
    ['@deepseek-ai/dsh-cua', packed('@deepseek-ai/dsh-cua')],
    [macProvider, packed(macProvider, { os: ['darwin'] })],
  ])

it.each([
  ['darwin', 'arm64', true],
  ['darwin', 'x64', true],
  ['win32', 'x64', false],
] as const)('selects the CUA native tarball for target %s/%s independently of the host', (platform, arch, included) => {
  const selected = selectDesktopPackageClosure(targetManifests(), { platform, arch }).map(
    entry => entry.manifest.name,
  )
  expect(selected.includes(macProvider)).toBe(included)
  expect(selected).toContain('@deepseek-ai/dsh-cua')
  expect(selected).toContain(cuaBundle)
})

it.each([
  [{ cpu: ['arm64'] }, false],
  [{ os: ['!win32'] }, false],
  [{ os: ['!linux'] }, true],
  [{ os: [] }, true],
  [{ os: ['any'] }, true],
  [{ os: ['any', '!win32'] }, false],
  [{ cpu: ['x64'] }, true],
])('honors optional package platform constraints %j', (constraints, included) => {
  const packages = targetManifests()
  packages.set(macProvider, packed(macProvider, constraints))
  expect(
    selectDesktopPackageClosure(packages, { platform: 'win32', arch: 'x64' }).some(
      entry => entry.manifest.name === macProvider,
    ),
  ).toBe(included)
})

it.each([{ os: 'darwin' }, { cpu: [42] }])('rejects malformed platform constraints %j', (constraints) => {
  const packages = targetManifests()
  packages.set(macProvider, packed(macProvider, constraints))
  expect(() => selectDesktopPackageClosure(packages, { platform: 'win32', arch: 'x64' })).toThrow(/has invalid/u)
})

it('omits unselected optional bundles from the actual CLI tarball and retains required ACP packages on both targets', () => {
  const root = mkdtempSync(join(tmpdir(), 'desktop-platform-packages-'))
  onTestFinished(() => {
    rmSync(root, { recursive: true, force: true })
  })
  const inputs = join(root, 'inputs')
  mkdirSync(inputs)
  const packages = targetManifests()
  const acp = '@deepseek-ai/dsh-acp-app',
    base = '@deepseek-ai/dsh-base'
  packages.set(
    '@deepseek-ai/dsh',
    packed('@deepseek-ai/dsh', {
      dependencies: { [cuaBundle]: '1.0.0', [acp]: '1.0.0', [base]: '1.0.0' },
      bin: { dsh: 'lib/bin.js' },
    }),
  )
  packages.set(acp, packed(acp))
  packages.set(base, packed(base))
  for (const [name, entry] of packages) {
    const stem = name.replace('@deepseek-ai/', '')
    const folder = join(root, stem, 'package')
    mkdirSync(folder, { recursive: true })
    writeFileSync(join(folder, 'package.json'), JSON.stringify(entry.manifest))
    if (name === '@deepseek-ai/dsh') {
      mkdirSync(join(folder, 'lib'))
      writeFileSync(join(folder, 'lib', 'bin.js'), 'export const entry = "retained"\n')
    }
    if (name === '@deepseek-ai/dsh-desktop-host') {
      for (const file of DESKTOP_HOST_RUNTIME_FILES) {
        mkdirSync(join(folder, file, '..'), { recursive: true })
        writeFileSync(join(folder, file), '')
      }
    }
    execFileSync('tar', ['-czf', join(inputs, `${stem}.tgz`), '-C', join(folder, '..'), 'package'])
  }
  const originalCli = readFileSync(join(inputs, 'dsh.tgz'))
  const output = join(root, 'output')
  for (const target of [
    { platform: 'win32', arch: 'x64' },
    { platform: 'darwin', arch: 'arm64' },
  ] as const) {
    prepareDesktopPackageSet([inputs], output, target)
    const directory = join(output, DESKTOP_PACKAGES_DIR)
    expect(readdirSync(directory)).not.toContain('dsh-experimental-cua-macos.tgz')
    expect(readdirSync(directory)).not.toContain('dsh-cua-bundle.tgz')
    const manifest: unknown = JSON.parse(
      execFileSync('tar', ['-xOzf', join(directory, 'dsh.tgz'), 'package/package.json'], { encoding: 'utf8' }),
    )
    expect(manifest).toEqual({
      ...packages.get('@deepseek-ai/dsh')!.manifest,
      dependencies: { [acp]: '1.0.0', [base]: '1.0.0' },
    })
    expect(execFileSync('tar', ['-xOzf', join(directory, 'dsh.tgz'), 'package/lib/bin.js'], { encoding: 'utf8' })).toBe(
      'export const entry = "retained"\n',
    )
    expect(readFileSync(join(directory, 'dsh-acp-app.tgz'))).toEqual(readFileSync(join(inputs, 'dsh-acp-app.tgz')))
    expect(readFileSync(join(directory, 'dsh-base.tgz'))).toEqual(
      readFileSync(join(inputs, 'dsh-base.tgz')),
    )
    expect(verifyDesktopCorePackageSet(output, '1.0.0').packages.map(entry => entry.name)).toEqual([
      '@deepseek-ai/dsh',
      acp,
      base,
      '@deepseek-ai/dsh-desktop-host',
    ])
    expect(readFileSync(join(inputs, 'dsh.tgz'))).toEqual(originalCli)
  }
  writeFileSync(join(root, 'dsh-acp-app', 'package', 'package.json'), JSON.stringify({
    ...packages.get(acp)!.manifest, dependencies: { [cuaBundle]: '1.0.0' },
  }))
  execFileSync('tar', ['-czf', join(inputs, 'dsh-acp-app.tgz'), '-C', join(root, 'dsh-acp-app'), 'package'])
  prepareDesktopPackageSet([inputs], output, { platform: 'darwin', arch: 'arm64' })
  expect(readFileSync(join(output, DESKTOP_PACKAGES_DIR, 'dsh-experimental-cua-macos.tgz')))
    .toEqual(readFileSync(join(inputs, 'dsh-experimental-cua-macos.tgz')))
  expect(verifyDesktopCorePackageSet(output, '1.0.0').packages.some(entry => entry.name === cuaBundle)).toBe(true)
  const previousOutput = readFileSync(join(output, DESKTOP_PACKAGES_DIR, 'dsh.tgz'))
  writeFileSync(
    join(root, 'dsh', 'package', 'package.json'),
    JSON.stringify({
      ...packages.get('@deepseek-ai/dsh')!.manifest,
      dependencies: { [cuaBundle]: null },
    }),
  )
  execFileSync('tar', ['-czf', join(inputs, 'dsh.tgz'), '-C', join(root, 'dsh'), 'package'])
  expect(() => {
    prepareDesktopPackageSet([inputs], output, { platform: 'darwin', arch: 'arm64' })
  }).toThrow(/has invalid dependency/u)
  expect(readFileSync(join(output, DESKTOP_PACKAGES_DIR, 'dsh.tgz'))).toEqual(previousOutput)
})
