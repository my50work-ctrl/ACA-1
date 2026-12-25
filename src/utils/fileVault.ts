import * as XLSX from 'xlsx';

export interface StoredBinaryFile {
  id: string;
  fileName: string;
  mimeType: string;
  size: number;
  data: ArrayBuffer;
  savedAt: string;
}

const DB_NAME = 'oms_file_vault_v1';
const DB_VERSION = 1;
const STORE_NAME = 'files';

// Fallback memory store when IndexedDB is unavailable (e.g. unit tests / restricted contexts)
const memoryFallbackStore = new Map<string, StoredBinaryFile>();

function hasIndexedDB(): boolean {
  return typeof indexedDB !== 'undefined' && indexedDB !== null;
}

function openVaultDB(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: 'id' });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('无法打开本地文件归档库'));
  });
}

export async function saveBinaryFile(
  id: string,
  fileName: string,
  buffer: ArrayBuffer,
  mimeType = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
): Promise<StoredBinaryFile> {
  const copy = buffer.slice(0);
  const record: StoredBinaryFile = {
    id,
    fileName,
    mimeType: mimeType || 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    size: copy.byteLength,
    data: copy,
    savedAt: new Date().toISOString(),
  };

  memoryFallbackStore.set(id, record);

  if (!hasIndexedDB()) {
    return record;
  }

  try {
    const db = await openVaultDB();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).put(record);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error('保存文件到归档库失败'));
    });
    db.close();
  } catch {
    // Keep memoryFallbackStore copy so current session continues working smoothly
  }

  return record;
}

export async function getBinaryFile(id: string): Promise<StoredBinaryFile | null> {
  if (!id) return null;
  const cached = memoryFallbackStore.get(id);
  if (cached) return cached;

  if (!hasIndexedDB()) {
    return null;
  }

  try {
    const db = await openVaultDB();
    const record = await new Promise<StoredBinaryFile | null>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).get(id);
      req.onsuccess = () => resolve((req.result as StoredBinaryFile | undefined) ?? null);
      req.onerror = () => reject(req.error ?? new Error('读取归档文件失败'));
    });
    db.close();
    if (record) {
      memoryFallbackStore.set(id, record);
    }
    return record;
  } catch {
    return null;
  }
}

export async function deleteBinaryFile(id: string): Promise<void> {
  if (!id) return;
  memoryFallbackStore.delete(id);
  if (!hasIndexedDB()) return;

  try {
    const db = await openVaultDB();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).delete(id);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  } catch {
    // Ignore storage delete errors
  }
}

export function triggerBinaryDownload(
  buffer: ArrayBuffer,
  fileName: string,
  mimeType = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
): void {
  const blob = new Blob([buffer], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  window.setTimeout(() => URL.revokeObjectURL(url), 1500);
}

export function formatFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '—';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function buildWorkbookArrayBufferFromMatrix(
  matrix: unknown[][],
  sheetName = 'Sheet1'
): ArrayBuffer {
  const wb = XLSX.utils.book_new();
  const ws = XLSX.utils.aoa_to_sheet(matrix);
  XLSX.utils.book_append_sheet(wb, ws, sheetName.slice(0, 31) || 'Sheet1');
  const out = XLSX.write(wb, { bookType: 'xlsx', type: 'array' }) as ArrayBuffer | Uint8Array;
  if (out instanceof ArrayBuffer) return out;
  return new Uint8Array(out.buffer, out.byteOffset, out.byteLength).slice().buffer;
}

export interface SerializedVaultFile {
  id: string;
  fileName: string;
  mimeType: string;
  size: number;
  savedAt: string;
  base64: string;
}

export function arrayBufferToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  if (typeof Buffer !== 'undefined' && typeof Buffer.from === 'function') {
    return Buffer.from(bytes).toString('base64');
  }
  const chunkSize = 0x8000;
  const chunks: string[] = [];
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, Math.min(i + chunkSize, bytes.length));
    let binary = '';
    for (let j = 0; j < slice.length; j += 1) {
      binary += String.fromCharCode(slice[j]);
    }
    chunks.push(binary);
  }
  return btoa(chunks.join(''));
}

export function base64ToArrayBuffer(base64: string): ArrayBuffer {
  if (!base64) return new ArrayBuffer(0);
  if (typeof Buffer !== 'undefined' && typeof Buffer.from === 'function') {
    const buf = Buffer.from(base64, 'base64');
    return buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
  }
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes.buffer;
}

export async function listAllBinaryFiles(): Promise<StoredBinaryFile[]> {
  const map = new Map<string, StoredBinaryFile>();
  for (const [id, rec] of memoryFallbackStore.entries()) {
    map.set(id, rec);
  }
  if (!hasIndexedDB()) {
    return Array.from(map.values());
  }
  try {
    const db = await openVaultDB();
    const records = await new Promise<StoredBinaryFile[]>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).getAll();
      req.onsuccess = () => resolve((req.result as StoredBinaryFile[] | undefined) ?? []);
      req.onerror = () => reject(req.error ?? new Error('读取归档文件列表失败'));
    });
    db.close();
    for (const rec of records) {
      if (rec && rec.id) {
        map.set(rec.id, rec);
        memoryFallbackStore.set(rec.id, rec);
      }
    }
  } catch {
    // Fallback to memory records
  }
  return Array.from(map.values());
}

export async function exportAllBinaryFiles(
  referencedIds?: Set<string>
): Promise<SerializedVaultFile[]> {
  const all = await listAllBinaryFiles();
  const target =
    referencedIds && referencedIds.size > 0
      ? all.filter((f) => referencedIds.has(f.id))
      : all;
  return target
    .filter((f) => f && f.id && f.data instanceof ArrayBuffer)
    .map((f) => ({
      id: f.id,
      fileName: f.fileName,
      mimeType: f.mimeType,
      size: f.size || f.data.byteLength,
      savedAt: f.savedAt || new Date().toISOString(),
      base64: arrayBufferToBase64(f.data),
    }));
}

export async function importBinaryFiles(
  files: SerializedVaultFile[]
): Promise<{ imported: number; totalBytes: number }> {
  if (!Array.isArray(files) || files.length === 0) {
    return { imported: 0, totalBytes: 0 };
  }
  let imported = 0;
  let totalBytes = 0;
  for (const item of files) {
    if (!item || !item.id || typeof item.base64 !== 'string') continue;
    try {
      const buffer = base64ToArrayBuffer(item.base64);
      await saveBinaryFile(
        item.id,
        item.fileName || `${item.id}.bin`,
        buffer,
        item.mimeType || 'application/octet-stream'
      );
      imported += 1;
      totalBytes += buffer.byteLength;
    } catch {
      // Skip malformed binary entry without aborting restore
    }
  }
  return { imported, totalBytes };
}

export async function getVaultStorageStats(): Promise<{
  fileCount: number;
  totalBytes: number;
}> {
  const all = await listAllBinaryFiles();
  let totalBytes = 0;
  for (const f of all) {
    totalBytes += f.size || (f.data ? f.data.byteLength : 0);
  }
  return { fileCount: all.length, totalBytes };
}

