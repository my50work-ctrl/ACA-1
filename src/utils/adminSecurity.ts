import type { AdminPasswordConfig } from '../types';

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

export function generateSalt(length = 16): string {
  const arr = new Uint8Array(length);
  if (typeof globalThis.crypto !== 'undefined' && globalThis.crypto.getRandomValues) {
    globalThis.crypto.getRandomValues(arr);
  } else {
    for (let i = 0; i < length; i += 1) {
      arr[i] = Math.floor(Math.random() * 256);
    }
  }
  return bytesToHex(arr);
}

/**
 * Deterministic fallback hash used only if SubtleCrypto is unavailable
 * (e.g., restricted insecure origins). Uses dual mixing lanes for basic obfuscation.
 */
function fallbackHash(input: string): string {
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let i = 0; i < input.length; i += 1) {
    const ch = input.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return `fb_${(h2 >>> 0).toString(16).padStart(8, '0')}${(h1 >>> 0).toString(16).padStart(8, '0')}`;
}

export async function hashPasswordWithSalt(password: string, salt: string): Promise<string> {
  const raw = `${salt}::${password}`;
  if (typeof globalThis.crypto !== 'undefined' && globalThis.crypto.subtle) {
    const data = new TextEncoder().encode(raw);
    const digest = await globalThis.crypto.subtle.digest('SHA-256', data);
    return `s256_${bytesToHex(new Uint8Array(digest))}`;
  }
  return fallbackHash(raw);
}

export async function createAdminPasswordConfig(
  password: string,
  nowIso = new Date().toISOString()
): Promise<AdminPasswordConfig> {
  const clean = password.trim();
  if (clean.length < 4) {
    throw new Error('密码至少需要 4 位字符。');
  }
  const salt = generateSalt();
  const hash = await hashPasswordWithSalt(clean, salt);
  return { salt, hash, updatedAt: nowIso };
}

export async function verifyAdminPassword(
  password: string,
  config: AdminPasswordConfig | null | undefined
): Promise<boolean> {
  if (!config || !config.salt || !config.hash) return false;
  const computed = await hashPasswordWithSalt(password.trim(), config.salt);
  return computed === config.hash;
}

export function formatVersionLabel(version?: number): string {
  const v = Number.isFinite(version) && Number(version) > 0 ? Math.floor(Number(version)) : 1;
  return `v${v}`;
}

export function formatDateTimeFull(date: Date = new Date()): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  const hh = String(date.getHours()).padStart(2, '0');
  const mm = String(date.getMinutes()).padStart(2, '0');
  const ss = String(date.getSeconds()).padStart(2, '0');
  return `${y}-${m}-${d} ${hh}:${mm}:${ss}`;
}

export function formatIsoDateTime(val: unknown): string {
  if (!val) return '—';
  if (typeof val === 'string') {
    const dt = new Date(val);
    if (Number.isNaN(dt.getTime())) return val;
    return formatDateTimeFull(dt);
  }
  if (
    typeof val === 'object' &&
    val &&
    'toDate' in val &&
    typeof (val as { toDate: () => Date }).toDate === 'function'
  ) {
    return formatDateTimeFull((val as { toDate: () => Date }).toDate());
  }
  return '—';
}
