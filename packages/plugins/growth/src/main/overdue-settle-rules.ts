import dayjs from 'dayjs';

export function dateKey(value: Date | string): string {
  return dayjs(value).format('YYYY-MM-DD');
}

export function shouldSettleRepeat(currentDate: string | undefined, today: string): boolean {
  return Boolean(currentDate && currentDate < today);
}

export function shouldSettleHabitCycle(
  todo: { status: string; planDate: Date | string } | undefined,
  today: string,
): boolean {
  if (!todo || todo.status !== 'todo') return false;
  return dateKey(todo.planDate) < today;
}
