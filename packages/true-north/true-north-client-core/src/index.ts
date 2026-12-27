/** UI-free shared client core for True North desktop and mobile companion apps. */
export {
  caFingerprintSchema,
  formatFingerprint,
  isPrivateIpv4Origin,
  normalizeFingerprint,
  pairedHostDirectorySchema,
  pairedHostSchema,
  parsePairingInput,
  type PairedHost,
  type PairedHostDirectory,
  type ParsedPairingInput,
} from './pairing.ts'
export {
  formatTrueNorthEntity,
  parseTrueNorthEntity,
  workbenchAccent,
  type TrueNorthEntityId,
  type TrueNorthEntityTarget,
  type TrueNorthWorkbenchRecord,
  type WorkbenchAccent,
} from './navigation.ts'
