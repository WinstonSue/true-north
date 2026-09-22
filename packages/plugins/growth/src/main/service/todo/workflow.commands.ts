import type { CommandResult, WorkflowCommandContext } from '@true-north/plugin-contract';
import type { WorkflowCommandHandler } from '@true-north/plugin-sdk';
import { runPluginCommand, revisionOf } from '@true-north/plugin-sdk/main';
import { TodoRelatedType, TodoStatus } from '@true-north/enum';
import type { CreateTodoVo } from '@true-north/vo';
import { store } from '../../storage';
import { Todo } from './todo.entity';
import { CreateTodoDto, CreateTodoRepeatDto } from './dto';
import { todoRepeatService, todoService } from './todo.service';
import { queueGrowthDueSync, untrackGrowthResource } from '../../context';
import { decideCompleteTodo, decideDeleteTodo, decideUpdateTodo, parseTodoId, todoUri } from './workflow-cas';
import dayjs from 'dayjs';
import type { TodoNotifyRule } from '@true-north/vo';
import { createTodoVoFromCommandInput } from './create-todo-input';

export { createTodoVoFromCommandInput };

export const createTodoCommand: WorkflowCommandHandler = {
  async execute(input, ctx: WorkflowCommandContext): Promise<CommandResult> {
    const result = await store().runInTransaction(async (tx) =>
      runPluginCommand(tx.manager, ctx.idempotencyKey, input, async () => {
        const body = (input || {}) as Record<string, unknown>;
        const vo = createTodoVoFromCommandInput(body);
        const system =
          vo.relatedType === TodoRelatedType.TASK || vo.relatedType === TodoRelatedType.HABIT;
        let todoId: string;
        let todoName: string;
        if (vo.repeatConfig) {
          const repeatDto = new CreateTodoRepeatDto();
          repeatDto.importCreateVo(vo as CreateTodoVo);
          const created = await todoRepeatService.create(repeatDto);
          todoId = created.id;
          todoName = created.name;
        } else {
          const dto = new CreateTodoDto();
          dto.importCreateVo(vo as CreateTodoVo);
          const todo = await todoService.create(dto, { manager: tx.manager, system });
          const entity = await tx.manager.getRepository(Todo).findOneBy({ id: todo.id });
          if (entity && (entity.revision == null || entity.revision < 1)) {
            entity.revision = 1;
            await tx.manager.getRepository(Todo).save(entity);
          }
          todoId = todo.id;
          todoName = todo.name;
        }
        const entity = await tx.manager.getRepository(Todo).findOneBy({ id: todoId });
        const revision = revisionOf(entity?.revision || 1);
        const uri = todoUri(todoId);
        return {
          status: 'applied' as const,
          resource: { uri, revision },
          output: { id: todoId, name: todoName },
          events: [{ localId: 'todoCreated', payload: { title: todoName }, source: { uri, revision } }],
        };
      }),
    );
    if (result.status === 'applied') queueGrowthDueSync();
    return result;
  },
};

export const completeTodoCommand: WorkflowCommandHandler = {
  async execute(input, ctx: WorkflowCommandContext): Promise<CommandResult> {
    const body = (input || {}) as { uri?: string; expectedRevision?: string };
    const result = await store().runInTransaction(async (tx) =>
      runPluginCommand(tx.manager, ctx.idempotencyKey, input, async () => {
        const id = parseTodoId(body.uri);
        const repo = tx.manager.getRepository(Todo);
        const current = id ? await repo.findOneBy({ id }) : null;
        const decision = decideCompleteTodo(current, body);
        if (!('proceed' in decision)) return decision;
        if (!current) return { status: 'notFound', uri: body.uri };
        current.status = TodoStatus.DONE;
        current.doneAt = new Date();
        current.revision = Number(decision.actual) + 1;
        await repo.save(current);
        const revision = revisionOf(current.revision);
        const uri = todoUri(decision.id);
        return {
          status: 'applied',
          resource: { uri, revision },
          events: [{ localId: 'todoCompleted', payload: { todoId: current.id, title: current.name, occurredAt: current.doneAt.toISOString() }, source: { uri, revision } }],
        };
      }),
    );
    if (result.status === 'applied') {
      const id = parseTodoId(body.uri);
      if (id) await untrackGrowthResource('todo', id);
      queueGrowthDueSync();
    }
    return result;
  },
};

export const updateTodoCommand: WorkflowCommandHandler = {
  async execute(input, ctx: WorkflowCommandContext): Promise<CommandResult> {
    const body = (input || {}) as {
      uri?: string;
      expectedRevision?: string;
      name?: string;
      description?: string;
      planDate?: string;
      planStartTime?: string;
      planEndTime?: string;
      notifyRule?: TodoNotifyRule | null;
    };
    const result = await store().runInTransaction(async (tx) =>
      runPluginCommand(tx.manager, ctx.idempotencyKey, input, async () => {
        const id = parseTodoId(body.uri);
        const repo = tx.manager.getRepository(Todo);
        const current = id ? await repo.findOne({ where: { id }, withDeleted: true }) : null;
        const decision = decideUpdateTodo(current, body);
        if (!('proceed' in decision)) return decision;
        if (!current) return { status: 'notFound', uri: body.uri };
        if (typeof body.name === 'string' && body.name.trim()) current.name = body.name.trim();
        if (typeof body.description === 'string') current.description = body.description;
        if (typeof body.planDate === 'string') current.planDate = dayjs(body.planDate).toDate();
        if (typeof body.planStartTime === 'string') current.planStartTime = body.planStartTime;
        if (typeof body.planEndTime === 'string') current.planEndTime = body.planEndTime;
        if (body.notifyRule === null || (body.notifyRule && typeof body.notifyRule === 'object')) current.notifyRule = body.notifyRule;
        current.revision = Number(decision.actual) + 1;
        await repo.save(current);
        const revision = revisionOf(current.revision);
        const uri = todoUri(current.id);
        return {
          status: 'applied',
          resource: { uri, revision },
          output: { id: current.id, name: current.name },
          events: [{ localId: 'todoUpdated', payload: { todoId: current.id, title: current.name }, source: { uri, revision } }],
        };
      }),
    );
    if (result.status === 'applied') queueGrowthDueSync();
    return result;
  },
};

export const deleteTodoCommand: WorkflowCommandHandler = {
  async execute(input, ctx: WorkflowCommandContext): Promise<CommandResult> {
    const body = (input || {}) as { uri?: string; expectedRevision?: string };
    const result = await store().runInTransaction(async (tx) =>
      runPluginCommand(tx.manager, ctx.idempotencyKey, input, async () => {
        const id = parseTodoId(body.uri);
        const repo = tx.manager.getRepository(Todo);
        const current = id ? await repo.findOne({ where: { id }, withDeleted: true }) : null;
        const decision = decideDeleteTodo(current, body);
        if (!('proceed' in decision)) return decision;
        if (!current) return { status: 'notFound', uri: body.uri };
        current.revision = Number(decision.actual) + 1;
        await repo.save(current);
        await repo.softDelete(current.id);
        const revision = revisionOf(current.revision);
        const uri = todoUri(current.id);
        return {
          status: 'applied',
          resource: { uri, revision },
          output: { id: current.id },
          events: [{ localId: 'todoDeleted', payload: { entityId: current.id }, source: { uri, revision } }],
        };
      }),
    );
    if (result.status === 'applied') {
      const id = parseTodoId(body.uri);
      if (id) await untrackGrowthResource('todo', id);
      queueGrowthDueSync();
    }
    return result;
  },
};
