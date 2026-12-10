/** Reviewed native browser captures; browser credentials never enter these values. */
import type { LibraryCaptureAsset, LibraryExtractedDocument } from '@deepseek-ai/dsh-true-north-library/types'

/** Limits read from the current Library service before starting a capture. */
export interface LibraryCaptureLimits { maxDocumentBytes: number; maxCaptureBytes: number; maxCaptureAssets: number }
/** Failed images retain their source URL in the document. */
export interface LibraryCaptureImageFailure {
  url: string
  reason: 'unsupported-url' | 'cross-origin' | 'redirect' | 'http' | 'mime' | 'invalid-image' | 'byte-limit' | 'count-limit' | 'network'
}
/** Complete extraction and bounded image bytes awaiting explicit human confirmation. */
export interface LibraryBrowserCapture {
  document: LibraryExtractedDocument
  assets: LibraryCaptureAsset[]
  failures: LibraryCaptureImageFailure[]
  totalBytes: number
}
import type { Branded } from '@deepseek-ai/dsh-brand'
import type { LibraryCommandId, LibraryVideoReview } from '@deepseek-ai/dsh-true-north-library/types'

/** Main-issued identity of a single staged or active acquisition. */
export type VideoCaptureId = Branded<'LibraryVideoCaptureId'>
/** Reviewed save submitted to the native owner. An uncertain reply locks this exact input for retry. */
export interface VideoCaptureSubmission {
  commandId: LibraryCommandId
  review: LibraryVideoReview
}
/** Native acquisition status; media bytes and playback credentials remain outside the renderer. */
export type VideoCaptureStatus = {
  id: VideoCaptureId
  title: string
  sourceUrl: string
} & (
  | { phase: 'downloading'; received: number; total?: number }
  | { phase: 'verifying' }
  | { phase: 'failed'; code: string }
  | { phase: 'ready'; durationMs: number; byteLength: number; pending?: VideoCaptureSubmission }
  | { phase: 'saved'; uri: string }
)
/** Acknowledged save, explicit refusal, or an outcome that must be retried unchanged. */
export type VideoCaptureSaveResult =
  | { status: 'saved'; uri: string }
  | { status: 'rejected'; code: string }
  | { status: 'unknown' }

/** Product renderer's owner-scoped stage controls. Source admission uses the fixed Browser reader. */
export interface DesktopLibraryVideoBridge {
  /** @returns The current window's acquisition, if any. */
  status(): Promise<VideoCaptureStatus | null>
  /** @param id - Current stage identity. @returns Whether cleanup settled or the stage was already gone. */
  discard(id: VideoCaptureId): Promise<boolean>
  /** @param id - Current completed stage. @param submitted - Exact reviewed metadata. @returns Save result. */
  save(id: VideoCaptureId, submitted: VideoCaptureSubmission): Promise<VideoCaptureSaveResult>
}
