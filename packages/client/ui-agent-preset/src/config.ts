/** Public UI options shared by the Host and Client. */
import z from '@deepseek-ai/schemastery'

/** UI options after schema defaults are applied. */
export interface Config {
  /** Preset ids omitted from user selection and management lists; internal starts remain available. */
  hiddenPresetIds: string[]
}

/** Validate Host configuration and the public page-bootstrap payload. */
export const Config: z<Partial<Config>, Config> = z.object({
  hiddenPresetIds: z.array(z.string()).default([]),
})

/** Page-global key carrying the public UI options. */
export const CONFIG_GLOBAL = '__DSH_AGENT_PRESET_UI__'
