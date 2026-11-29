import { useEffect, useState } from 'react';

// Returns `value` once it has stopped changing for `delayMs`.
// delayMs <= 0 disables debouncing (used only by the benchmark's baseline).
export function useDebouncedValue<T>(value: T, delayMs: number): T {
  const [debounced, setDebounced] = useState<T>(value);

  useEffect(() => {
    if (delayMs <= 0) return;
    const timer = setTimeout(() => setDebounced(value), delayMs);
    return () => clearTimeout(timer);
  }, [value, delayMs]);

  return delayMs <= 0 ? value : debounced;
}
