/** Identity and Session ownership of an in-window Sidebar surface. */
import type { SessionId } from '@deepseek-ai/dsh-session/types'

/** The application workbench has a layout identity independent of any Session. */
export const WORKBENCH = ':workbench'

/** A dock layout belongs to a Session or to the window workbench. */
export type SidebarSurfaceId = SessionId | typeof WORKBENCH

const SESSION_CONTENT = 'sidebar-session://'

/**
 * Include the owning Session in a workbench tab's layout identity.
 * @param sessionId - actual originating Session.
 * @param contentId - the original resource or page address.
 * @returns the layout identity of the Session-owned record.
 */
export function workbenchContent(sessionId: SessionId, contentId: string): string {
  return `${SESSION_CONTENT}${encodeURIComponent(sessionId)}/${contentId}`
}

/**
 * Read the original address and Session from a layout record.
 * @param contentId - the record's layout identity.
 * @returns the address and its explicit Session, when present.
 */
export function sidebarContent(contentId: string): { sessionId?: SessionId; address: string } {
  if (!contentId.startsWith(SESSION_CONTENT)) return { address: contentId }
  const start = SESSION_CONTENT.length
  const end = contentId.indexOf('/', start)
  return { sessionId: decodeURIComponent(contentId.slice(start, end)) as SessionId, address: contentId.slice(end + 1) }
}
