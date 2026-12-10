/** Plain injected operations for explicit capture review and save. */
import type { RemoteResult } from '@deepseek-ai/dsh-typert-protocol'
import type { LibraryCommand, LibraryCommandId, LibraryCommandResult, LibrarySnapshot } from '@deepseek-ai/dsh-true-north-library/types'
import type { TrueNorthNavigationResult } from '@deepseek-ai/dsh-true-north-ui/client/navigation'

/** Capture reads and Library writes retain separate authorization and retry identities. */
export interface CaptureActions {
  /**
   * Read current Library capture limits before admitting native reads.
   * @returns the service snapshot or transport failure.
   */
  limits(this: void): Promise<RemoteResult<LibrarySnapshot>>
  /**
   * Submit the explicitly confirmed Library command.
   * @param command - frozen reviewed payload.
   * @param id - stable identity retained for unknown outcomes.
   * @returns a durable command result or transport failure.
   */
  execute(this: void, command: LibraryCommand, id: LibraryCommandId): Promise<RemoteResult<LibraryCommandResult>>
  /** Display the root-owned frozen review. */
  showReview(this: void): void
  /** Open the Library collection. */
  openLibrary(this: void): void
  /**
   * Locate a committed Library document without repeating its write.
   * @param uri - exact resource URI from the command receipt.
   * @returns the navigation outcome.
   */
  openResource(this: void, uri: string): Promise<TrueNorthNavigationResult>
}
