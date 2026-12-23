/** Remote content has no access to the local workspace bridge. */
import { installDevicePicker } from './device-picker.ts'

if (process.isMainFrame) installDevicePicker(true)
