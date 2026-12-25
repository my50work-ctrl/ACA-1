import type { AppDataState } from '../types';

function readEnvApiBase(): string {
  try {
    const env = import.meta.env as Record<string, string | undefined> | undefined;
    return (env?.VITE_API_BASE_URL || '').trim();
  } catch {
    return '';
  }
}

export function getApiBase(): string {
  return readEnvApiBase().replace(/\/+$/, '');
}

export function apiUrl(path: string): string {
  const normalized = path.startsWith('/') ? path : `/${path}`;
  return `${getApiBase()}${normalized}`;
}

export interface RemoteStateSnapshot {
  exists: boolean;
  state: Partial<AppDataState> | null;
  version?: number;
  lastUpdatedAt?: string | null;
}

const STATE_FETCH_TIMEOUT_MS = 15000;

/**
 * 从后端 MySQL 读取整库状态。
 * 返回 null 表示后端不可达或返回异常，调用方应回退到本机缓存。
 */
export async function fetchRemoteState(): Promise<RemoteStateSnapshot | null> {
  if (typeof fetch !== 'function') return null;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), STATE_FETCH_TIMEOUT_MS);
  try {
    const res = await fetch(apiUrl('/api/state'), {
      method: 'GET',
      headers: { Accept: 'application/json' },
      signal: controller.signal,
      cache: 'no-store',
    });
    if (!res.ok) return null;
    const json = (await res.json()) as {
      ok?: boolean;
      exists?: boolean;
      state?: Partial<AppDataState> | null;
      version?: number;
      lastUpdatedAt?: string | null;
    };
    if (!json || json.ok === false) return null;
    return {
      exists: Boolean(json.exists),
      state: json.state && typeof json.state === 'object' ? json.state : null,
      version: typeof json.version === 'number' ? json.version : undefined,
      lastUpdatedAt: json.lastUpdatedAt ?? null,
    };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * 将整库状态写入后端 MySQL。返回是否写入成功。
 */
export async function saveRemoteState(state: AppDataState): Promise<boolean> {
  if (typeof fetch !== 'function') return false;
  try {
    const res = await fetch(apiUrl('/api/state'), {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(state),
    });
    if (!res.ok) return false;
    const json = (await res.json().catch(() => null)) as { ok?: boolean } | null;
    return Boolean(json && json.ok !== false);
  } catch {
    return false;
  }
}
