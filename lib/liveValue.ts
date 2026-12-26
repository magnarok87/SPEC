import { useSyncExternalStore } from "react";

/**
 * A value that changes many times per second (audio features, VU levels...).
 *
 * Keeping such values in React state re-renders the whole page on every change. A LiveValue
 * instead works like a ref (`live.current`) for render loops, while small components can
 * subscribe to exactly the text or number they show through `useLiveValue`.
 */
export type LiveValue<T> = {
  readonly current: T;
  set: (next: T) => void;
  subscribe: (listener: () => void) => () => void;
};

export function createLiveValue<T>(initial: T): LiveValue<T> {
  let value = initial;
  const listeners = new Set<() => void>();
  return {
    get current() {
      return value;
    },
    set(next: T) {
      if (Object.is(next, value)) return;
      value = next;
      for (const listener of listeners) listener();
    },
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}

/**
 * Re-renders the calling component only when `select` returns something new.
 * `select` must return a primitive (string, number, boolean).
 */
export function useLiveValue<T, S extends string | number | boolean>(live: LiveValue<T>, select: (value: T) => S): S {
  const getSnapshot = () => select(live.current);
  return useSyncExternalStore(live.subscribe, getSnapshot, getSnapshot);
}
