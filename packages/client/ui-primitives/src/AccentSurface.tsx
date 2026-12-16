/** Keep portaled controls in the same palette as their owning feature. */
import { createContext, forwardRef, useContext, type HTMLAttributes } from 'react'

type Accent = 'pine' | 'gold' | 'violet' | 'blue' | 'teal' | 'slate' | 'indigo'
const AccentContext = createContext<Accent | undefined>(undefined)

/**
 * @returns The nearest feature color, absent for neutral application surfaces.
 */
export function useAccent(): Accent | undefined {
  return useContext(AccentContext)
}

/**
 * Render the feature landmark without adding a layout wrapper.
 * @param props.accent - Theme palette used by the landmark and its portals.
 * @param props.as - Semantic landmark, a section by default.
 * @param ref - Native landmark for focus and sizing.
 * @returns A locally themed landmark.
 */
export const AccentSurface = forwardRef<HTMLElement, HTMLAttributes<HTMLElement> & {
  accent: Accent
  as?: 'section' | 'main'
}>(function AccentSurface({ accent, as: Element = 'section', ...props }, ref) {
  return (
    <AccentContext.Provider value={accent}>
      <Element {...props} data-dsw-accent={accent} ref={ref} />
    </AccentContext.Provider>
  )
})
