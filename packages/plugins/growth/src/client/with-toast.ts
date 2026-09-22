import { Message } from './message';
import type { MethodOptions } from './type';

export async function withToast<T>(
  run: () => Promise<T>,
  success?: string,
  options?: MethodOptions,
): Promise<T> {
  try {
    const res = await run();
    if (success && !options?.silent) {
      Message.success(success);
    }
    return res;
  } catch (error: unknown) {
    if (!options?.silent) {
      Message.error(error);
    }
    throw error;
  }
}
