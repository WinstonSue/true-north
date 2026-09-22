export async function createMain() {
  const { createAccountsMain } = await import('./contribution');
  return createAccountsMain();
}
