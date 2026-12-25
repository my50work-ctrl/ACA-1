import test from 'node:test';
import assert from 'node:assert/strict';
import {
  clearDraft,
  hasDraft,
  loadDraft,
  saveDraft,
  type DraftStorageLike,
} from './draftStorage';

function createMemoryStorage(): DraftStorageLike {
  const map = new Map<string, string>();
  return {
    getItem: (k) => map.get(k) ?? null,
    setItem: (k, v) => {
      map.set(k, v);
    },
    removeItem: (k) => {
      map.delete(k);
    },
  };
}

test('draft storage persists, restores, and clears unfinished form state cleanly', () => {
  const storage = createMemoryStorage();
  const fallback = { month: '2026-10', prices: {} as Record<string, string> };

  assert.equal(hasDraft('reconcile_draft', storage), false);
  assert.deepEqual(loadDraft('reconcile_draft', fallback, storage), fallback);

  saveDraft('reconcile_draft', { month: '2026-11', prices: { 'BU6201.TR': '30.51' } }, storage);
  assert.equal(hasDraft('reconcile_draft', storage), true);
  assert.deepEqual(loadDraft('reconcile_draft', fallback, storage), {
    month: '2026-11',
    prices: { 'BU6201.TR': '30.51' },
  });

  clearDraft('reconcile_draft', storage);
  assert.equal(hasDraft('reconcile_draft', storage), false);
  assert.deepEqual(loadDraft('reconcile_draft', fallback, storage), fallback);
});
