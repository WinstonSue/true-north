/** Release metadata for the Desktop Host lifecycle protocol. */

/**
 * Exact IPC generation shared by the Electron shell and bundled Host.
 * Increment when new messages require a matching receiver. Whole-application
 * updates replace both peers and do not compare the target's IPC generation.
 */
export const DESKTOP_HOST_PROTOCOL_VERSION = 6 as const
