/** Public presentation choice shared by the Host and Browser halves. */
import { z } from 'zod'

/** Right Sidebar settings supplied by the Host. */
export interface Config {
  /** Share one Workbench across pages in this application profile. */
  workbench: boolean
}

/** Validate the layout owner for one application profile. */
export const Config: z.ZodType<Config> = z.object({
  workbench: z.boolean().default(false),
}).default({ workbench: false })

/** Page-bootstrap key for the workbench feature. */
export const WORKBENCH_GLOBAL = '__DSH_WORKBENCH__'
