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
 * Requesting a lock while holding the same one deadlocks. When both are needed, request
 * `persist:localStorage` before `tabTimes`.
 */
export function withStorageLock<T>(key: StorageKey, task: () => Promise<T>): Promise<T> {
  // A timeout would release the lock while the task could still write stale data.
  return navigator.locks.request(key, () => task());
}
