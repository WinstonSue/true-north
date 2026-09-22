import type { CommandResult, PluginIpcPort } from '@true-north/plugin-sdk';
import type { TodoCommandSnapshot, TravelActionVo } from '@true-north/vo';
import { TODO_COMPLETION_TEMPLATE } from '../../contract/index.ts';
import { TravelController } from '../../client';
import { todoCompleteKey, todoDeleteKey, todoUpdateKey } from '../../shared/keys.ts';
import { growthTodoBody } from '../../shared/schedule.ts';

type PublishedDefinition = { id: string; title: string; status: string; sourceTemplateKey?: string };

export async function runHostCommand(
  ipc: PluginIpcPort,
  pluginId: string,
  localId: string,
  input: unknown,
  idempotencyKey: string,
) {
  return ipc.post<CommandResult>('/workflow/commands/run', {
    pluginId,
    localId,
    input,
    idempotencyKey,
  });
}

async function publishedDefinitionId(ipc: PluginIpcPort) {
  const result = await ipc.get<{ list?: PublishedDefinition[] }>('/workflow/definitions');
  return (result.list || []).find(
    (item) => item.status === 'published' && item.sourceTemplateKey === TODO_COMPLETION_TEMPLATE,
  )?.id;
}

export async function ensureTodoCompletionLink(ipc: PluginIpcPort, todoId: string) {
  const definitionId = await publishedDefinitionId(ipc);
  if (!definitionId) return { linked: false as const, reason: 'missing-definition' };
  const existing = await ipc.get<{ list?: Array<{ definitionId: string }> }>('/workflow/associations', {
    ownerPluginId: 'growth',
    ownerKind: 'todo',
    ownerId: todoId,
  });
  const current = existing.list?.[0];
  if (current && current.definitionId !== definitionId) return { linked: false as const, reason: 'occupied' };
  if (!current) {
    await ipc.put('/workflow/associations', {
      ownerPluginId: 'growth',
      ownerKind: 'todo',
      ownerId: todoId,
      definitionId,
      versionPolicy: 'latest_published',
    });
  }
  return { linked: true as const };
}

function todoIdOf(uri?: string) {
  const prefix = 'tn://growth/todos/';
  return uri?.startsWith(prefix) ? uri.slice(prefix.length) : undefined;
}

function reasonOf(result: CommandResult) {
  if (result.status === 'rejected' || result.status === 'conflict' || result.status === 'unavailable') return result.reason;
  return result.status;
}

export async function pushActionTodo(ipc: PluginIpcPort, action: TravelActionVo, timeZone: string) {
  if (!action.todoUri) {
    const prepared = await TravelController.prepareTodo(action.id);
    if (!prepared || prepared.alreadyLinked) return { ok: true as const, linked: Boolean(prepared?.action.todoUri) };
    const result = await runHostCommand(ipc, 'growth', 'createTodo', prepared.input, prepared.key || action.id);
    if (result.status !== 'applied' && result.status !== 'noop') {
      await TravelController.syncAction(action.id, {
        syncState: result.status === 'conflict' ? 'conflict' : 'error',
        lastSyncError: reasonOf(result),
        conflictRevision: result.status === 'conflict' ? result.actualRevision : undefined,
      });
      return { ok: false as const, result };
    }
    const uri = result.resource?.uri;
    await TravelController.syncAction(action.id, {
      syncState: 'synced',
      lastSyncError: null,
      conflictRevision: null,
      todoUri: uri,
      todoRevision: result.resource?.revision,
      syncedSnapshot: prepared.input,
    });
    const todoId = todoIdOf(uri);
    const link = todoId ? await ensureTodoCompletionLink(ipc, todoId) : { linked: false as const, reason: 'missing-definition' };
    const fresh = growthTodoBody(action, timeZone);
    if (fresh && prepared.input && (fresh.name !== prepared.input.name || fresh.planDate !== prepared.input.planDate || fresh.planStartTime !== prepared.input.planStartTime)) {
      const linked = prepared.action.todoUri ? prepared.action : { ...action, todoUri: uri, todoRevision: result.resource?.revision, syncedSnapshot: prepared.input };
      await updateLinkedTodo(ipc, linked, fresh);
    }
    return { ok: true as const, linked: link.linked, reason: 'reason' in link ? link.reason : undefined };
  }
  const fresh = growthTodoBody(action, timeZone);
  if (!fresh) return { ok: false as const, result: { status: 'rejected' as const, code: 'validation' as const, reason: 'travel.error.date' } };
  return updateLinkedTodo(ipc, action, fresh);
}

async function updateLinkedTodo(ipc: PluginIpcPort, action: TravelActionVo, input: TodoCommandSnapshot) {
  const result = await runHostCommand(
    ipc,
    'growth',
    'updateTodo',
    {
      uri: action.todoUri,
      expectedRevision: action.conflictRevision || action.todoRevision,
      ...input,
    },
    todoUpdateKey(action.id, action.revision),
  );
  if (result.status === 'applied' || result.status === 'noop') {
    await TravelController.syncAction(action.id, {
      syncState: 'synced',
      lastSyncError: null,
      conflictRevision: null,
      todoRevision: result.resource?.revision || action.todoRevision,
      syncedSnapshot: input,
    });
    return { ok: true as const, linked: true as const };
  }
  await TravelController.syncAction(action.id, {
    syncState: result.status === 'conflict' ? 'conflict' : 'error',
    lastSyncError: reasonOf(result),
    conflictRevision: result.status === 'conflict' ? result.actualRevision : action.conflictRevision,
  });
  return { ok: false as const, result };
}

export async function completeLinkedTodo(ipc: PluginIpcPort, action: TravelActionVo) {
  const result = await runHostCommand(
    ipc,
    'growth',
    'completeTodo',
    { uri: action.todoUri, expectedRevision: action.todoRevision },
    todoCompleteKey(action.id, action.todoRevision || '1'),
  );
  return result;
}

export async function deleteLinkedTodo(ipc: PluginIpcPort, action: TravelActionVo) {
  const result = await runHostCommand(
    ipc,
    'growth',
    'deleteTodo',
    { uri: action.todoUri, expectedRevision: action.conflictRevision || action.todoRevision },
    todoDeleteKey(action.id, action.todoRevision || '1'),
  );
  if (result.status === 'applied' || result.status === 'noop') {
    await TravelController.syncAction(action.id, { syncState: 'detached', lastSyncError: null, conflictRevision: null });
  } else {
    await TravelController.syncAction(action.id, {
      syncState: 'conflict',
      lastSyncError: reasonOf(result),
      conflictRevision: result.status === 'conflict' ? result.actualRevision : action.conflictRevision,
    });
  }
  return result;
}

export async function bookCost(ipc: PluginIpcPort, costId: string) {
  const prepared = await TravelController.prepareExpense(costId);
  if (!prepared || prepared.alreadyLinked) return { ok: true as const };
  const result = await runHostCommand(ipc, 'expense', 'createTransaction', prepared.input, prepared.key || costId);
  if (result.status !== 'applied' && result.status !== 'noop') {
    await TravelController.syncCost(costId, {
      accountingState: result.status === 'conflict' ? 'conflict' : 'error',
      lastSyncError: reasonOf(result),
    });
    return { ok: false as const, result };
  }
  await TravelController.syncCost(costId, {
    accountingState: 'linked',
    lastSyncError: null,
    expenseUri: result.resource?.uri,
    expenseRevision: result.resource?.revision,
  });
  return { ok: true as const };
}

export async function clearTodoAssociation(ipc: PluginIpcPort, todoId: string) {
  await ipc.put('/workflow/associations', {
    ownerPluginId: 'growth',
    ownerKind: 'todo',
    ownerId: todoId,
    definitionId: null,
  });
}
