/** Native domain mutations and explicit Workflow association operations. */
import type { HostObservable } from '@deepseek-ai/dsh-client-ui-slots'
import type { TrueNorthNavigationResult } from '@deepseek-ai/dsh-true-north-ui/client/navigation'
/** Plain callbacks injected by the owning travel Client plugin. */
export interface TravelActions {
  /** Return to the built-in plugin directory without applying a command. */
  backToPlugins: () => void
  submit: () => Promise<boolean>
  paste: (text: string) => void
  navigate: (uri: string) => Promise<TrueNorthNavigationResult>
  hooks: {
    language: HostObservable<string>
  }
}
