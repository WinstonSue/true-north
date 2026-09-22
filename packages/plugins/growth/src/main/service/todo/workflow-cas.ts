import { pluginResourceUri, type CommandResult } from '@true-north/plugin-contract';
import { revisionOf } from '@true-north/plugin-sdk';

export type TodoSnapshot = {
  id: string;
  name: string;
  status: string;
  revision?: number | null;
};

export function todoUri(id: string) {
  return pluginResourceUri('growth', 'todos', id);
}

export function parseTodoId(uri?: string) {
  const prefix = 'tn://growth/todos/';
  if (!uri?.startsWith(prefix)) return null;
  return uri.slice(prefix.length);
}

const SYSTEM_TODO_RELATIONS = new Set(['habit', 'task', 'repeat', 'is-repeat']);

export function isSystemTodo(relatedType?: string | null) {
  return Boolean(relatedType && SYSTEM_TODO_RELATIONS.has(relatedType));
}

export function decideUpdateTodo(
  current: (TodoSnapshot & { deletedAt?: Date | null; relatedType?: string | null }) | null,
  input: { uri?: string; expectedRevision?: string; name?: string; description?: string; planDate?: string; planStartTime?: string; planEndTime?: string; notifyRule?: unknown },
): CommandResult | { proceed: true; id: string; actual: string } {
  const id = parseTodoId(input.uri);
  if (!id) return { status: 'rejected', code: 'validation', reason: 'missing todo uri' };
  const hasField = ['name', 'description', 'planDate', 'planStartTime', 'planEndTime', 'notifyRule'].some((key) => input[key as keyof typeof input] !== undefined);
  if (!hasField) return { status: 'rejected', code: 'validation', reason: 'nothing to update' };
  if (!input.expectedRevision) return { status: 'rejected', code: 'validation', reason: 'missing revision' };
  if (!current || current.deletedAt) return { status: 'notFound', uri: input.uri };
  if (isSystemTodo(current.relatedType)) {
    return { status: 'rejected', code: 'precondition', reason: 'system todo cannot be updated' };
  }
  const actual = revisionOf(current.revision);
  if (input.expectedRevision !== actual) {
    return {
      status: 'conflict',
      resource: { uri: todoUri(id), revision: actual },
      expectedRevision: input.expectedRevision,
      actualRevision: actual,
      current: { status: current.status, name: current.name },
      reason: 'revision mismatch',
    };
  }
  return { proceed: true, id, actual };
}

export function decideDeleteTodo(
  current: (TodoSnapshot & { deletedAt?: Date | null; relatedType?: string | null }) | null,
  input: { uri?: string; expectedRevision?: string },
): CommandResult | { proceed: true; id: string; actual: string } {
  const id = parseTodoId(input.uri);
  if (!id) return { status: 'rejected', code: 'validation', reason: 'missing todo uri' };
  if (!input.expectedRevision) return { status: 'rejected', code: 'validation', reason: 'missing revision' };
  if (!current) return { status: 'notFound', uri: input.uri };
  const actual = revisionOf(current.revision);
  if (current.deletedAt) {
    return { status: 'noop', reason: 'alreadyApplied', resource: { uri: todoUri(id), revision: actual } };
  }
  if (isSystemTodo(current.relatedType)) {
    return { status: 'rejected', code: 'precondition', reason: 'system todo cannot be deleted' };
  }
  if (input.expectedRevision !== actual) {
    return {
      status: 'conflict',
      resource: { uri: todoUri(id), revision: actual },
      expectedRevision: input.expectedRevision,
      actualRevision: actual,
      current: { status: current.status, name: current.name },
      reason: 'revision mismatch',
    };
  }
  return { proceed: true, id, actual };
}

export function decideCompleteTodo(
  current: TodoSnapshot | null,
  input: { uri?: string; expectedRevision?: string },
): CommandResult | { proceed: true; id: string; actual: string } {
  const id = parseTodoId(input.uri);
  if (!id) return { status: 'rejected', code: 'validation', reason: 'missing todo uri' };
  if (!current) return { status: 'notFound', uri: input.uri };
  const actual = revisionOf(current.revision);
  if (input.expectedRevision && input.expectedRevision !== actual) {
    return {
      status: 'conflict',
      resource: { uri: todoUri(id), revision: actual },
      expectedRevision: input.expectedRevision,
      actualRevision: actual,
      current: { status: current.status, name: current.name },
      reason: 'revision mismatch',
    };
  }
  if (current.status === 'done') {
    return {
      status: 'noop',
      reason: 'alreadyApplied',
      resource: { uri: todoUri(id), revision: actual },
    };
  }
  if (current.status !== 'todo') {
    return {
      status: 'rejected',
      code: 'precondition',
      reason: `todo status is ${current.status}`,
    };
  }
  return { proceed: true, id, actual };
}
