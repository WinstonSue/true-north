/** Metadata and service for document implementations registered under keyed body slots. */

/** Shared text or byte reads, or content loading owned by the renderer. */
export type DocumentLoadMode = 'text-pages' | 'bytes-complete' | 'renderer'

/** One renderer implementation, independent of its component registration. */
export interface DocumentPreviewDefinition {
  /** Unique implementation name, also used as the document slot key. */
  readonly id: string
  /** File suffixes without a leading dot; compound suffixes such as tar.gz are accepted. */
  readonly extensions: readonly string[]
  /**
   * Suffixes among `extensions` whose bytes are not readable text; a file
   * matching one loses the plain-text fallback among its viewer choices.
   * Every entry must appear in `extensions`; `register` rejects strays.
   */
  readonly binaryExtensions?: readonly string[]
  /** External implementations win over product implementations; defaults to extension. */
  readonly priority?: 'builtin' | 'extension'
  /** Localized implementation label, evaluated when the toolbar renders. @returns the visible name. */
  readonly title: () => string
  /** Content delivery mode supplied by the document owner. */
  readonly loading: DocumentLoadMode
  /** Whether the implementation consumes the document's wrap preference. */
  readonly wrap?: boolean
  /**
   * Whether a `text-pages` body exposes source-line anchors for line navigation;
   * without it, a navigation to a line is answered without moving the body.
   */
  readonly sourceLines?: boolean
}

/** Live registry of renderer metadata, independent of the registered components. */
export interface DocumentPreviews {
  /** @returns the same snapshot until a registration changes. */
  readonly getSnapshot: () => readonly DocumentPreviewDefinition[]
  /** @param listener - registration-change observer. @returns its disposer. */
  readonly subscribe: (listener: () => void) => () => void
  /**
   * Register a renderer's metadata under its keyed body id.
   * @param definition - unique implementation and recognized suffixes; every binary suffix must appear in `extensions`.
   * @returns an idempotent disposer; duplicate live ids and binary suffixes outside `extensions` throw.
   */
  register(definition: DocumentPreviewDefinition): () => void
  /**
   * List every matching implementation in automatic-selection order.
   * @param path - decoded file path; matching never resolves filesystem access.
   * @returns extension band first, then longest suffix, then registration order.
   */
  candidates(path: string): readonly DocumentPreviewDefinition[]
}

declare module '@deepseek-ai/cordis' {
  interface Context {
    /** File-extension renderer registrations, independent from their keyed document bodies. */
    documentPreviews: DocumentPreviews
  }
}
