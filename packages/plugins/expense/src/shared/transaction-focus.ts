export function transactionFocusId(location: Record<string, string | undefined>) {
  if (location.view && location.view !== 'transaction') return undefined;
  return location.id || undefined;
}
