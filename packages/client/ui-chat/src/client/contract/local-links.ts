/** Client-owned destinations represented by links in settled Chat Markdown. */
export interface ChatLocalLinkResolver {
  /**
   * Recognize an address synchronously during rendering.
   * @param href - Authored link destination.
   * @returns Whether the owner handles this address.
   */
  matches(href: string): boolean
  /**
   * Activate a recognized destination after explicit selection.
   * @param href - Authored link selected by the user.
   */
  open(href: string): void
}

/** Reversible ownership of Chat-local link navigation. */
export interface ChatLocalLinks {
  /**
   * Publish a resolver in registration order to all mounted Chat views.
   * @param resolver - Product-owned match and activation callbacks.
   * @returns An idempotent disposer that withdraws this resolver.
   */
  register(resolver: ChatLocalLinkResolver): () => void
}

declare module '@deepseek-ai/cordis' {
  interface Context {
    /** Local destinations are dispatched only inside Chat. */
    chatLocalLinks: ChatLocalLinks
  }
}
