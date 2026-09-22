import type { CommandResult, WorkflowCommandContext } from '@true-north/plugin-contract';
import type { WorkflowCommandHandler } from '@true-north/plugin-sdk';
import { revisionOf, runPluginCommand } from '@true-north/plugin-sdk/main';
import type { CreateTripDraftVo } from '@true-north/vo';
import { store } from '../storage';
import { travelService } from './travel.service';
import { actionUri, decideCompleteAction, decideRestoreAction, parseActionId, tripUri } from './workflow-cas';

export const createTripCommand: WorkflowCommandHandler = {
  async execute(input, ctx: WorkflowCommandContext): Promise<CommandResult> {
    return store().runInTransaction(async (tx) =>
      runPluginCommand(tx.manager, ctx.idempotencyKey, input, async () => {
        const created = await travelService.create((input || {}) as CreateTripDraftVo, tx.manager);
        const uri = tripUri(created.id);
        const revision = revisionOf(created.revision);
        return {
          status: 'applied',
          resource: { uri, revision },
          output: { id: created.id, title: created.title },
          events: [{ localId: 'tripCreated', payload: { title: created.title }, source: { uri, revision } }],
        };
      }),
    );
  },
};

export const completeActionFromTodoCommand: WorkflowCommandHandler = {
  async execute(input, ctx: WorkflowCommandContext): Promise<CommandResult> {
    const body = (input || {}) as { todoId?: string; completedAt?: string };
    return store().runInTransaction(async (tx) =>
      runPluginCommand(tx.manager, ctx.idempotencyKey, input, async () => {
        const current = body.todoId ? await travelService.findActionByTodo(body.todoId, tx.manager) : null;
        const decision = decideCompleteAction(current, body);
        if (!('proceed' in decision)) return decision;
        if (!current) return { status: 'notFound' };
        const saved = await travelService.applyCompletion(current, body.completedAt || new Date().toISOString(), tx.manager);
        const uri = actionUri(saved.id);
        const revision = revisionOf(saved.revision);
        return {
          status: 'applied',
          resource: { uri, revision },
          output: { id: saved.id },
          events: [{ localId: 'actionCompleted', payload: { actionId: saved.id, todoId: body.todoId }, source: { uri, revision } }],
        };
      }),
    );
  },
};

export const restoreActionFromTodoCommand: WorkflowCommandHandler = {
  async execute(input, ctx: WorkflowCommandContext): Promise<CommandResult> {
    const body = (input || {}) as { uri?: string; expectedRevision?: string };
    return store().runInTransaction(async (tx) =>
      runPluginCommand(tx.manager, ctx.idempotencyKey, input, async () => {
        const id = parseActionId(body.uri);
        const current = id ? await travelService.findAction(id, tx.manager) : null;
        const decision = decideRestoreAction(current, body);
        if (!('proceed' in decision)) return decision;
        if (!current) return { status: 'notFound', uri: body.uri };
        const saved = await travelService.restoreCompletion(current, tx.manager);
        const uri = actionUri(saved.id);
        const revision = revisionOf(saved.revision);
        return {
          status: 'applied',
          resource: { uri, revision },
          output: { id: saved.id },
          events: [{ localId: 'actionRestored', payload: { actionId: saved.id }, source: { uri, revision } }],
        };
      }),
    );
  },
};
