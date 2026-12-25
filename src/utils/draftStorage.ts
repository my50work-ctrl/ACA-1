import { useCallback, useEffect, useState } from 'react';

const DRAFT_PREFIX = 'oms_draft_v1:';

export interface DraftStorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

const memoryFallback = new Map<string, string>();

function getStorage(custom?: DraftStorageLike): DraftStorageLike {
  if (custom) return custom;
  if (typeof window !== 'undefined' && window.localStorage) {
    return window.localStorage;
  }
  return {
    getItem: (k) => memoryFallback.get(k) ?? null,
    setItem: (k, v) => {
      memoryFallback.set(k, v);
    },
    removeItem: (k) => {
      memoryFallback.delete(k);
    },
  };
}

export function makeDraftKey(key: string): string {
  return `${DRAFT_PREFIX}${key}`;
}

export function loadDraft<T>(key: string, fallback: T, storage?: DraftStorageLike): T {
  try {
    const raw = getStorage(storage).getItem(makeDraftKey(key));
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export function saveDraft<T>(key: string, value: T, storage?: DraftStorageLike): void {
  try {
    getStorage(storage).setItem(makeDraftKey(key), JSON.stringify(value));
  } catch {
    // Ignore storage quota errors gracefully
  }
}

export function clearDraft(key: string, storage?: DraftStorageLike): void {
  try {
    getStorage(storage).removeItem(makeDraftKey(key));
  } catch {
    // Ignore
  }
}

export function hasDraft(key: string, storage?: DraftStorageLike): boolean {
  try {
    return getStorage(storage).getItem(makeDraftKey(key)) !== null;
  } catch {
    return false;
  }
}

/**
 * React state hook that automatically persists unfinished form/edit drafts to localStorage
 * so switching tabs, closing modals, or reloading never loses user input.
 */
export function usePersistedDraft<T>(
  key: string,
  initialValue: T
): [T, React.Dispatch<React.SetStateAction<T>>, () => void, boolean] {
  const [value, setValue] = useState<T>(() => loadDraft<T>(key, initialValue));
  const [hasSavedDraft, setHasSavedDraft] = useState<boolean>(() => hasDraft(key));

  // Re-sync when the draft key itself changes (e.g., switching editing record)
  useEffect(() => {
    setValue(loadDraft<T>(key, initialValue));
    setHasSavedDraft(hasDraft(key));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  const setDraftValue: React.Dispatch<React.SetStateAction<T>> = useCallback(
    (updater) => {
      setValue((prev) => {
        const next =
          typeof updater === 'function' ? (updater as (p: T) => T)(prev) : updater;
        saveDraft(key, next);
        setHasSavedDraft(true);
        return next;
      });
    },
    [key]
  );

  const resetDraft = useCallback(() => {
    clearDraft(key);
    setValue(initialValue);
    setHasSavedDraft(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  return [value, setDraftValue, resetDraft, hasSavedDraft];
}
