import type { PluginMainContext, PluginWorkflowPort } from '@true-north/plugin-sdk';

let workflowPort: PluginWorkflowPort | null = null;

export function bindTravelContext(ctx: PluginMainContext) {
  workflowPort = ctx.workflow;
}

export async function emitTravelEvent(
  localId: string,
  payload: Record<string, unknown>,
  source: { uri: string; revision: string },
) {
  try {
    await workflowPort?.emit(localId, payload, source);
  } catch {
    // event log is supplementary
  }
}
