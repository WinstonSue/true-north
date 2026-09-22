export function todoCreateKey(actionId: string) {
  return `travel:action:${actionId}:growth.createTodo`;
}

export function todoUpdateKey(actionId: string, revision: number) {
  return `travel:action:${actionId}:growth.updateTodo:r${revision}`;
}

export function todoCompleteKey(actionId: string, revision: string) {
  return `travel:action:${actionId}:growth.completeTodo:r${revision}`;
}

export function todoDeleteKey(actionId: string, revision: string) {
  return `travel:action:${actionId}:growth.deleteTodo:r${revision}`;
}

export function expenseCreateKey(costId: string) {
  return `travel:cost:${costId}:expense.createTransaction`;
}

export function expenseTags(tripId: string, costId: string) {
  return ['source:travel', `trip:${tripId}`, `cost:${costId}`];
}
