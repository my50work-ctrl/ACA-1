import dotenv from 'dotenv';
import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  closeDatabase,
  describeDbTarget,
  getPool,
  initDatabase,
  isDbReady,
  markDatabaseUnavailable,
} from './db.js';

dotenv.config({ quiet: true });

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');
const DIST_DIR = path.join(ROOT_DIR, 'dist');
const PORT = Number(process.env.PORT || process.env.SERVER_PORT || 3001);
const HOST = process.env.HOST || '0.0.0.0';
const JSON_BODY_LIMIT = process.env.JSON_BODY_LIMIT || '128mb';
const FILE_BODY_LIMIT = process.env.FILE_BODY_LIMIT || '64mb';
const CORS_ORIGIN = process.env.CORS_ORIGIN || '*';

const app = express();
app.disable('x-powered-by');

app.use('/api', (req, res, next) => {
  res.setHeader('Access-Control-Allow-Origin', CORS_ORIGIN);
  res.setHeader('Access-Control-Allow-Methods', 'GET,PUT,POST,DELETE,OPTIONS');
  res.setHeader(
    'Access-Control-Allow-Headers',
    'Content-Type, X-File-Name, X-Mime-Type'
  );
  res.setHeader(
    'Access-Control-Expose-Headers',
    'X-File-Name, X-Mime-Type, X-File-Size, X-Saved-At'
  );
  if (req.method === 'OPTIONS') {
    res.sendStatus(204);
    return;
  }
  const startedAt = Date.now();
  res.on('finish', () => {
    console.log(
      `[api] ${req.method} ${req.originalUrl} -> ${res.statusCode} ${Date.now() - startedAt}ms`
    );
  });
  next();
});

const jsonParser = express.json({ limit: JSON_BODY_LIMIT });
const rawParser = express.raw({ type: () => true, limit: FILE_BODY_LIMIT });

async function ensureDb() {
  if (isDbReady()) return getPool();
  try {
    return await initDatabase();
  } catch (err) {
    const wrapped = new Error(`MySQL 数据库暂不可用：${err?.message || err}`);
    wrapped.status = 503;
    wrapped.cause = err;
    throw wrapped;
  }
}

const DB_CONNECTIVITY_ERROR_CODES = new Set([
  'ECONNREFUSED',
  'ECONNRESET',
  'ENOTFOUND',
  'ETIMEDOUT',
  'EHOSTUNREACH',
  'EPIPE',
  'PROTOCOL_CONNECTION_LOST',
  'PROTOCOL_ENQUEUE_AFTER_FATAL_ERROR',
  'ER_SERVER_SHUTDOWN',
  'ER_CON_COUNT_ERROR',
]);

function isDbConnectivityError(err) {
  const code = err?.code || err?.cause?.code;
  return typeof code === 'string' && DB_CONNECTIVITY_ERROR_CODES.has(code);
}

function firstQueryValue(value) {
  if (Array.isArray(value)) return typeof value[0] === 'string' ? value[0] : '';
  return typeof value === 'string' ? value : '';
}

function safeDecode(value) {
  if (typeof value !== 'string') return '';
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

function mapFileMeta(row) {
  return {
    id: row.id,
    fileName: row.file_name,
    mimeType: row.mime_type,
    size: Number(row.size) || 0,
    savedAt: row.saved_at,
  };
}

app.get('/api', (req, res) => {
  res.json({
    ok: true,
    service: 'oms-backend',
    database: isDbReady() ? 'connected' : 'connecting',
    endpoints: [
      'GET /api/health',
      'GET /api/state',
      'PUT /api/state',
      'GET /api/files',
      'GET /api/files/:id',
      'PUT /api/files/:id',
      'DELETE /api/files/:id',
    ],
  });
});

app.get('/api/health', async (req, res) => {
  try {
    const pool = await ensureDb();
    await pool.query('SELECT 1');
    res.json({
      ok: true,
      database: 'connected',
      target: describeDbTarget(),
      time: new Date().toISOString(),
    });
  } catch (err) {
    if (isDbConnectivityError(err) || err?.status === 503) {
      markDatabaseUnavailable();
    }
    res.status(503).json({
      ok: false,
      database: 'unavailable',
      target: describeDbTarget(),
      error: err?.message || '数据库不可用',
      time: new Date().toISOString(),
    });
  }
});

// === 业务数据（整库状态） ===
app.get('/api/state', async (req, res, next) => {
  try {
    const pool = await ensureDb();
    const [rows] = await pool.query(
      'SELECT state_json, version, last_updated_at FROM app_state WHERE workspace_id = ? LIMIT 1',
      ['main']
    );
    if (rows.length === 0) {
      res.json({
        ok: true,
        exists: false,
        state: null,
        version: 0,
        lastUpdatedAt: null,
      });
      return;
    }
    const row = rows[0];
    let state = null;
    try {
      state = JSON.parse(row.state_json);
    } catch {
      state = null;
    }
    res.json({
      ok: true,
      exists: Boolean(state),
      state,
      version: Number(row.version) || 0,
      lastUpdatedAt: row.last_updated_at || null,
    });
  } catch (err) {
    next(err);
  }
});

app.put('/api/state', jsonParser, async (req, res, next) => {
  try {
    const state = req.body;
    if (!state || typeof state !== 'object' || Array.isArray(state)) {
      res.status(400).json({ ok: false, error: '请求体必须是 JSON 对象' });
      return;
    }
    const pool = await ensureDb();
    const version =
      Number.isFinite(Number(state.version)) && Number(state.version) > 0
        ? Math.floor(Number(state.version))
        : 1;
    const lastUpdatedAt =
      typeof state.lastUpdatedAt === 'string' && state.lastUpdatedAt
        ? state.lastUpdatedAt.slice(0, 40)
        : new Date().toISOString();
    const payload = JSON.stringify(state);
    await pool.query(
      `INSERT INTO app_state (workspace_id, state_json, version, last_updated_at)
       VALUES (?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE
         state_json = VALUES(state_json),
         version = VALUES(version),
         last_updated_at = VALUES(last_updated_at)`,
      ['main', payload, version, lastUpdatedAt]
    );
    res.json({ ok: true, version, lastUpdatedAt, bytes: Buffer.byteLength(payload) });
  } catch (err) {
    next(err);
  }
});

// === 归档二进制文件（原始 Excel / PDF / 图片） ===
app.get('/api/files', async (req, res, next) => {
  try {
    const pool = await ensureDb();
    const [rows] = await pool.query(
      'SELECT id, file_name, mime_type, size, saved_at FROM vault_files ORDER BY saved_at DESC'
    );
    res.json({ ok: true, files: rows.map(mapFileMeta) });
  } catch (err) {
    next(err);
  }
});

app.get('/api/files/:id', async (req, res, next) => {
  try {
    const pool = await ensureDb();
    const [rows] = await pool.query(
      'SELECT id, file_name, mime_type, size, data, saved_at FROM vault_files WHERE id = ? LIMIT 1',
      [req.params.id]
    );
    if (rows.length === 0) {
      res.status(404).json({ ok: false, error: '文件不存在' });
      return;
    }
    const row = rows[0];
    const data = Buffer.isBuffer(row.data) ? row.data : Buffer.from(row.data || []);
    const size = Number(row.size) || data.length;
    res.setHeader('Content-Type', row.mime_type || 'application/octet-stream');
    res.setHeader('Content-Length', String(data.length));
    res.setHeader('X-File-Name', encodeURIComponent(row.file_name || row.id));
    res.setHeader('X-Mime-Type', encodeURIComponent(row.mime_type || 'application/octet-stream'));
    res.setHeader('X-File-Size', String(size));
    res.setHeader('X-Saved-At', encodeURIComponent(row.saved_at || ''));
    res.setHeader('Cache-Control', 'no-store');
    res.end(data);
  } catch (err) {
    next(err);
  }
});

app.put('/api/files/:id', rawParser, async (req, res, next) => {
  try {
    const id = String(req.params.id || '').trim().slice(0, 191);
    if (!id) {
      res.status(400).json({ ok: false, error: '缺少文件 ID' });
      return;
    }
    const body = req.body;
    if (!Buffer.isBuffer(body)) {
      res.status(400).json({ ok: false, error: '请以二进制请求体上传文件' });
      return;
    }
    const fileName =
      firstQueryValue(req.query.fileName) ||
      safeDecode(String(req.headers['x-file-name'] || '')) ||
      id;
    const mimeType =
      firstQueryValue(req.query.mimeType) ||
      safeDecode(String(req.headers['x-mime-type'] || '')) ||
      'application/octet-stream';
    const savedAt = new Date().toISOString();
    const pool = await ensureDb();
    await pool.query(
      `INSERT INTO vault_files (id, file_name, mime_type, size, data, saved_at)
       VALUES (?, ?, ?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE
         file_name = VALUES(file_name),
         mime_type = VALUES(mime_type),
         size = VALUES(size),
         data = VALUES(data),
         saved_at = VALUES(saved_at)`,
      [id, fileName.slice(0, 255), mimeType.slice(0, 191), body.length, body, savedAt]
    );
    res.json({
      ok: true,
      file: { id, fileName: fileName.slice(0, 255), mimeType: mimeType.slice(0, 191), size: body.length, savedAt },
    });
  } catch (err) {
    next(err);
  }
});

app.delete('/api/files/:id', async (req, res, next) => {
  try {
    const pool = await ensureDb();
    await pool.query('DELETE FROM vault_files WHERE id = ?', [req.params.id]);
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

app.use('/api', (req, res) => {
  res.status(404).json({ ok: false, error: `接口不存在：${req.method} ${req.originalUrl}` });
});

// === 生产环境托管前端构建产物 ===
if (fs.existsSync(DIST_DIR)) {
  app.use(express.static(DIST_DIR));
  app.get('*', (req, res, next) => {
    if (req.path.startsWith('/api')) {
      next();
      return;
    }
    res.sendFile(path.join(DIST_DIR, 'index.html'));
  });
}

app.use((err, req, res, next) => {
  if (res.headersSent) {
    next(err);
    return;
  }
  if (err?.type === 'entity.too.large') {
    res.status(413).json({ ok: false, error: '请求体超过服务端限制，请调大 JSON_BODY_LIMIT / FILE_BODY_LIMIT。' });
    return;
  }
  if (isDbConnectivityError(err)) {
    markDatabaseUnavailable();
    console.error('[api:db]', req.method, req.originalUrl, err?.code, err?.message);
    res.status(503).json({ ok: false, error: `MySQL 数据库暂不可用：${err?.message || err}` });
    return;
  }
  const status = Number(err?.status) || 500;
  if (status >= 500) {
    console.error('[api:error]', req.method, req.originalUrl, err);
  }
  res.status(status).json({ ok: false, error: err?.message || '服务器内部错误' });
});

const server = app.listen(PORT, HOST, async () => {
  console.log(`[server] HTTP 服务已启动：http://localhost:${PORT}`);
  if (fs.existsSync(DIST_DIR)) {
    console.log(`[server] 已检测到前端构建产物，可直接访问 http://localhost:${PORT}`);
  }
  try {
    await ensureDb();
    console.log(`[server] MySQL 已连接：${describeDbTarget()}`);
  } catch (err) {
    console.warn(`[server] ${err.message}`);
    console.warn(
      '[server] 请确认 MySQL 已启动（可执行 docker compose up -d mysql），或检查 .env 中的 DB_HOST / DB_PORT / DB_USER / DB_PASSWORD / DB_NAME 配置。'
    );
  }
});

const retryTimer = setInterval(async () => {
  if (isDbReady()) return;
  try {
    await ensureDb();
    console.log(`[server] MySQL 连接已恢复：${describeDbTarget()}`);
  } catch {
    // 等待下一次重试
  }
}, 5000);
retryTimer.unref?.();

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => {
    clearInterval(retryTimer);
    server.close(async () => {
      await closeDatabase();
      process.exit(0);
    });
    setTimeout(() => process.exit(0), 2000).unref?.();
  });
}
