import type { Supplier } from '../types';

/**
 * Scores a supplier against a user query using:
 * 1. Exact or prefix match (highest score)
 * 2. Case-insensitive substring match on name, contact, or note
 * 3. Ordered subsequence fuzzy match (e.g. "创厂" matches "创想工厂")
 */
export function fuzzyMatchSupplierScore(supplier: Supplier, rawQuery: string): number {
  const q = rawQuery.trim().toLowerCase().replace(/\s+/g, '');
  if (!q) return 1;

  const name = (supplier.name || '').toLowerCase();
  const contact = (supplier.contact || '').toLowerCase();
  const note = (supplier.note || '').toLowerCase();

  if (name === q) return 100;
  if (name.startsWith(q)) return 90;
  if (name.includes(q)) return 75;
  if (contact && contact.includes(q)) return 55;
  if (note && note.includes(q)) return 40;

  // Ordered subsequence match on name
  let qi = 0;
  for (let i = 0; i < name.length && qi < q.length; i += 1) {
    if (name[i] === q[qi]) qi += 1;
  }
  if (qi === q.length) return 25;

  // Ordered subsequence match on name + contact
  const combined = `${name}${contact}`;
  let ci = 0;
  for (let i = 0; i < combined.length && ci < q.length; i += 1) {
    if (combined[i] === q[ci]) ci += 1;
  }
  if (ci === q.length) return 15;

  return 0;
}

export function filterSuppliersFuzzy(suppliers: Supplier[], rawQuery: string): Supplier[] {
  const q = rawQuery.trim();
  if (!q) return suppliers;

  return suppliers
    .map((supplier, idx) => ({
      supplier,
      idx,
      score: fuzzyMatchSupplierScore(supplier, q),
    }))
    .filter((entry) => entry.score > 0)
    .sort((a, b) => b.score - a.score || a.idx - b.idx)
    .map((entry) => entry.supplier);
}
