const TIMEOUT_MS = 5_000;

type StorageKey =
  | "lockedIds"
  | "lockedWindowIds"
  | "persist:localStorage"
  | "persist:settings"
  | "tabTimes";

/**
 * Runs `task` once nothing else holds the lock for storage key `key`, whether in the background or
 * another extension page. Storage has no transactions, so any code that reads a key and writes back a
 * change to it must hold the lock, or two changes made at the same time overwrite each other.
 *
 * Firefox gives pages in private windows their own locks, so those only wait for each other.
 *
 * Never request a lock while already holding the same one: the request waits for itself until it
 * times out. To hold both, request `persist:localStorage` before `tabTimes`.
 */
export function withStorageLock<T>(key: StorageKey, task: () => Promise<T>): Promise<T> {
  return navigator.locks.request(key, async () => {
    let timeout: ReturnType<typeof setTimeout> | undefined;
    try {
      // A browser call that never finishes must not hold the lock forever.
      return await Promise.race([
        task(),
        new Promise<never>((_resolve, reject) => {
          timeout = setTimeout(
            () => reject(new Error(`[withStorageLock]: "${key}" timed out`)),
            TIMEOUT_MS,
          );
        }),
      ]);
    } finally {
      clearTimeout(timeout);
    }
  });
}
