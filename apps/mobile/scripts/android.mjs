/** Recreate native inputs under the ignored Tauri generation directory before each Android build. */
import { execFileSync } from 'node:child_process'
import { copyFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs'
import sharp from 'sharp'

const app = 'src-tauri/gen/android/app'
const main = app + '/src/main'
const [action, ...args] = process.argv.slice(2)
function tauri(...params) {
  execFileSync('tauri', ['android', ...params], { stdio: 'inherit' })
}
if (!existsSync(main)) tauri('init', '--ci')
copyFileSync('android/scanner.pro', app + '/scanner.pro')
for (const file of ['HostVault.kt', 'MainActivity.kt', 'UpdateInstaller.kt']) {
  copyFileSync('android/' + file, main + '/java/ai/truenorth/mobile/' + file)
}
const manifest = main + '/AndroidManifest.xml'
let xml = readFileSync(manifest, 'utf8')
if (!xml.includes('xmlns:tools=')) xml = xml.replace('<manifest ', '<manifest xmlns:tools="http://schemas.android.com/tools" ')

if (!xml.includes('android:allowBackup="false"')) {
  const updated = xml.replace('<application', `<uses-permission android:name="android.permission.CAMERA" />
    <uses-feature android:name="android.hardware.camera" android:required="false" />
    <application android:allowBackup="false"`).replace('<activity', '<activity android:windowSoftInputMode="adjustResize"')
  if (!updated.includes('android:allowBackup="false"')) throw new Error('Unexpected Tauri Android manifest')
  xml = updated
}
if (!xml.includes('android.hardware.camera.any')) {
  xml = xml.replace('<application', '<uses-feature android:name="android.hardware.camera.any" android:required="false" />\n    <application')
}
xml = xml.replace('android:name="android.hardware.camera.any" android:required="false" />', 'android:name="android.hardware.camera.any" android:required="false" tools:replace="android:required" />')
if (!xml.includes('android.permission.REQUEST_INSTALL_PACKAGES')) {
  xml = xml.replace('<application', '<uses-permission android:name="android.permission.REQUEST_INSTALL_PACKAGES" />\n    <application')
}
writeFileSync(manifest, xml)
const build = app + '/build.gradle.kts'
const gradle = readFileSync(build, 'utf8').replace(/(compileSdk|targetSdk) = 37/g, '$1 = 36')
if (!gradle.includes('minSdk = 29')) throw new Error('Regenerate the Android project for API 29')
writeFileSync(build, gradle)
for (const [density, size] of Object.entries({ mdpi: 48, hdpi: 72, xhdpi: 96, xxhdpi: 144, xxxhdpi: 192 })) {
  const icon = main + '/res/mipmap-' + density + '/ic_launcher'
  for (const suffix of ['', '_round', '_foreground']) {
    await sharp('src-tauri/icons/icon.png').resize(size, size).png().toFile(icon + suffix + '.png')
  }
}
if (action === 'build') tauri('build', '--ci', '--apk', ...args)
else if (action === 'dev') tauri('dev', ...args)
else if (action !== 'init') throw new Error('Expected init, build or dev')
