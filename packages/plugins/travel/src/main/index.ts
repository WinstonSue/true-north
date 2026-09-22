export async function createMain() {
  const { createTravelMain } = await import('./contribution');
  return createTravelMain();
}
