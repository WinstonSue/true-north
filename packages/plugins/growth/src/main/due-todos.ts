export function mergeDueTodos<T extends { id: string }>(persisted: T[], projections: T[]): T[] {
  const byId = new Map(persisted.map((row) => [row.id, row]));
  for (const row of projections) {
    if (!byId.has(row.id)) byId.set(row.id, row);
  }
  return [...byId.values()];
}
