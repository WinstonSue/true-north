/** The presentation face is separate from page navigation and terminal disposal. */
export interface BrowserPresentation {
  /**
   * Attach the page inside a committed content container.
   * @param viewportId - content element id.
   * @returns ends physical attachment without disposing navigation; the carrier restores presentation on a later mount.
   */
  mount(viewportId: string): () => void
}
