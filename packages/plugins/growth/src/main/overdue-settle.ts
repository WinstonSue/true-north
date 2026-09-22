import { HabitStatus, TodoRelatedType, TodoRepeatStatus } from '@true-north/enum';
import { store } from './storage';
import { Todo } from './service/todo/todo.entity';
import { Habit } from './service/habit/habit.entity';
import { HabitFilterDto } from './service/habit/dto';
import { TodoRepeatFilterDto } from './service/todo/dto';
import { HabitRepository } from './service/habit/habit.repository';
import { TodoRepeatRepository } from './service/todo/todo-repeat.repository';
import { todoService } from './service/todo/todo.service';
import { dateKey, shouldSettleHabitCycle, shouldSettleRepeat } from './overdue-settle-rules';

export { dateKey, shouldSettleHabitCycle, shouldSettleRepeat } from './overdue-settle-rules';

export async function settleGrowthOverdue(now = new Date()) {
  let runtime;
  try {
    runtime = store();
  } catch {
    return;
  }

  const today = dateKey(now);
  const todoRepeatRepository = new TodoRepeatRepository();
  const habitRepository = new HabitRepository();

  const repeatFilter = new TodoRepeatFilterDto();
  repeatFilter.status = TodoRepeatStatus.ACTIVE;
  const repeats = await todoRepeatRepository.findByFilter(repeatFilter);
  for (const row of repeats) {
    if (!shouldSettleRepeat(row.repeat?.currentDate, today)) continue;
    try {
      await todoService.abandon(TodoRelatedType.IS_REPEAT, row.id);
    } catch {
      // already settled or no longer active
    }
  }

  const habitFilter = new HabitFilterDto();
  habitFilter.status = HabitStatus.ACTIVE;
  const habits = await habitRepository.findByFilter(habitFilter);
  const todoRepo = runtime.getRepository(Todo);
  for (const habit of habits as Habit[]) {
    if (!habit.cycleTodoId) continue;
    const cycleTodo = await todoRepo.findOneBy({ id: habit.cycleTodoId });
    if (!shouldSettleHabitCycle(cycleTodo ?? undefined, today)) continue;
    try {
      await todoService.abandon(TodoRelatedType.HABIT, habit.cycleTodoId);
    } catch {
      // already settled or habit not checkable
    }
  }
}
