import { pluginResourceUri, type CommandResult } from '@true-north/plugin-contract';
import { revisionOf } from '@true-north/plugin-sdk';

export function tripUri(id: string) {
  return pluginResourceUri('travel', 'trips', id);
}

export function actionUri(id: string) {
  return pluginResourceUri('travel', 'actions', id);
}

export function parseActionId(uri?: string) {
  const prefix = 'tn://travel/actions/';
  if (!uri?.startsWith(prefix)) return null;
  return uri.slice(prefix.length) || null;
}

export type ActionSnapshot = {
  id: string;
  status: string;
  revision?: number | null;
  todoUri?: string;
  effectSnapshot?: unknown;
};

export function decideCompleteAction(
  current: ActionSnapshot | null,
  input: { todoId?: string },
): CommandResult | { proceed: true; id: string } {
  if (!input.todoId) return { status: 'rejected', code: 'validation', reason: 'missing todo id' };
  if (!current) return { status: 'notFound', uri: pluginResourceUri('growth', 'todos', input.todoId) };
  const uri = actionUri(current.id);
  if (current.todoUri && current.todoUri !== pluginResourceUri('growth', 'todos', input.todoId)) {
    return { status: 'rejected', code: 'precondition', reason: 'todo is not linked to this action' };
  }
  if (current.status === 'done') {
    return { status: 'noop', reason: 'alreadyApplied', resource: { uri, revision: revisionOf(current.revision) } };
  }
  if (current.status !== 'pending') {
    return { status: 'rejected', code: 'precondition', reason: `action status is ${current.status}` };
  }
  return { proceed: true, id: current.id };
}

export function decideRestoreAction(
  current: ActionSnapshot | null,
  input: { uri?: string; expectedRevision?: string },
): CommandResult | { proceed: true; id: string } {
  const id = parseActionId(input.uri);
  if (!id) return { status: 'rejected', code: 'validation', reason: 'missing action uri' };
  if (!current) return { status: 'notFound', uri: input.uri };
  const uri = actionUri(id);
  const actual = revisionOf(current.revision);
  if (input.expectedRevision && input.expectedRevision !== actual) {
    return {
      status: 'conflict',
      resource: { uri, revision: actual },
      expectedRevision: input.expectedRevision,
      actualRevision: actual,
      reason: 'revision mismatch',
    };
  }
  if (!current.effectSnapshot) {
    return { status: 'noop', reason: 'alreadyApplied', resource: { uri, revision: actual } };
  }
  if (current.status !== 'done') {
    return { status: 'rejected', code: 'precondition', reason: `action status is ${current.status}` };
  }
  return { proceed: true, id };
}
