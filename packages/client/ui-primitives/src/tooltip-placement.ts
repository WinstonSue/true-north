/** Deterministic tooltip placement using measured border boxes and viewport coordinates. */
/** Bubble placement relative to the anchor. */
export type TooltipSide = 'right' | 'left' | 'bottom' | 'top'

interface PlacementInput {
  anchor: { left: number; right: number; top: number; bottom: number }
  width: number
  height: number
  viewportWidth: number
  viewportHeight: number
  side: TooltipSide
  align: 'center' | 'end'
  gap: number
  allowPlacement?: ((placement: TooltipPlacement) => boolean) | undefined
}

/** Measured tooltip position in viewport coordinates. */
export interface TooltipPlacement {
  left: number
  top: number
  width: number
  height: number
  side: TooltipSide
  /** No complete side fits, so placement is bounded by the viewport instead. */
  overflow: boolean
}

const opposite: Record<TooltipSide, TooltipSide> = { right: 'left', left: 'right', top: 'bottom', bottom: 'top' }

/**
 * Prefer the requested side, its opposite, then perpendicular sides without covering the anchor.
 * @param input - Observed dimensions, anchor edges, viewport, requested side and optional placement filter.
 * @returns Border-box coordinates for the first accepted fit or a viewport-bounded fallback marked as overflow.
 */
export function placeTooltip(input: PlacementInput): TooltipPlacement {
  const { anchor, viewportWidth, viewportHeight, side, align, gap, allowPlacement } = input
  let { width, height } = input
  const margin = 12
  const maxWidth = Math.max(0, viewportWidth - margin * 2)
  const maxHeight = Math.max(0, viewportHeight - margin * 2)
  width = Math.min(width, maxWidth)
  height = Math.min(height, maxHeight)
  const clampX = (x: number) => Math.max(margin, Math.min(x, viewportWidth - margin - width))
  const clampY = (y: number) => Math.max(margin, Math.min(y, viewportHeight - margin - height))
  const horizontal = side === 'right' || side === 'left'
  const candidates: TooltipSide[] = [side, opposite[side], ...horizontal ? ['bottom', 'top'] as const : ['right', 'left'] as const]
  const positions = {
    right: { left: anchor.right + 10, top: clampY((anchor.top + anchor.bottom - height) / 2) },
    left: { left: anchor.left - 10 - width, top: clampY((anchor.top + anchor.bottom - height) / 2) },
    bottom: { left: clampX(align === 'end' ? anchor.right - width : (anchor.left + anchor.right - width) / 2), top: anchor.bottom + gap },
    top: { left: clampX(align === 'end' ? anchor.right - width : (anchor.left + anchor.right - width) / 2), top: anchor.top - gap - height },
  }
  for (const candidate of candidates) {
    const position = positions[candidate]
    if (position.left >= margin && position.top >= margin
      && position.left + width <= viewportWidth - margin && position.top + height <= viewportHeight - margin) {
      const placement = { ...position, side: candidate, width, height, overflow: false }
      if (allowPlacement?.(placement) !== false) return placement
    }
  }
  const position = positions[side]
  return { left: clampX(position.left), top: clampY(position.top), side, width, height, overflow: true }
}
