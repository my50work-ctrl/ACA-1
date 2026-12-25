import mysql from 'mysql2/promise';

const DB_NAME_RE = /^[A-Za-z0-9_]+$/;

export function getDbConfig() {
  const database = process.env.DB_NAME || 'oms_db';
  if (!DB_NAME_RE.test(database)) {
    throw new Error('DB_NAME 只能包含字母、数字与下划线');
  }
  return {
    host: process.env.DB_HOST || '127.0.0.1',
    port: Number(process.env.DB_PORT || 3306),
    user: process.env.DB_USER || 'oms',
    password: process.env.DB_PASSWORD ?? 'oms_password',
    database,
  };
}

const SCHEMA_STATEMENTS = [
  `CREATE TABLE IF NOT EXISTS app_state (
    workspace_id VARCHAR(64) NOT NULL,
    state_json LONGTEXT NOT NULL,
    version INT UNSIGNED NOT NULL DEFAULT 1,
    last_updated_at VARCHAR(40) NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    PRIMARY KEY (workspace_id)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
  `CREATE TABLE IF NOT EXISTS vault_files (
    id VARCHAR(191) NOT NULL,
    file_name VARCHAR(255) NOT NULL,
    mime_type VARCHAR(191) NOT NULL,
    size BIGINT UNSIGNED NOT NULL DEFAULT 0,
    data LONGBLOB NOT NULL,
    saved_at VARCHAR(40) NOT NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    PRIMARY KEY (id)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
];

let pool = null;
let initialized = false;
let initPromise = null;

async function createConnectedPool(cfg) {
  const candidate = mysql.createPool({
    ...cfg,
    waitForConnections: true,
    connectionLimit: 10,
    queueLimit: 0,
    charset: 'utf8mb4',
    enableKeepAlive: true,
  });
  try {
    await candidate.query('SELECT 1');
    return candidate;
  } catch (err) {
    await candidate.end().catch(() => {});
    throw err;
  }
}

/**
 * 建立 MySQL 连接池并自动初始化数据库与表结构。
 * 若目标数据库不存在且当前账号有权限，会自动创建。
 */
export async function initDatabase() {
  if (initialized && pool) return pool;
  if (initPromise) return initPromise;

  initPromise = (async () => {
    const cfg = getDbConfig();
    let candidate;
    try {
      candidate = await createConnectedPool(cfg);
    } catch (err) {
      if (err && err.code === 'ER_BAD_DB_ERROR') {
        const admin = await mysql.createConnection({
          host: cfg.host,
          port: cfg.port,
          user: cfg.user,
          password: cfg.password,
        });
        try {
          await admin.query(
            `CREATE DATABASE IF NOT EXISTS \`${cfg.database}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`
          );
        } finally {
          await admin.end().catch(() => {});
        }
        candidate = await createConnectedPool(cfg);
      } else {
        throw err;
      }
    }

    try {
      for (const sql of SCHEMA_STATEMENTS) {
        await candidate.query(sql);
      }
    } catch (err) {
      await candidate.end().catch(() => {});
      throw err;
    }

    pool = candidate;
    initialized = true;
    return pool;
  })();

  try {
    return await initPromise;
  } finally {
    initPromise = null;
  }
}

export async function getPool() {
  if (initialized && pool) return pool;
  return initDatabase();
}

export function isDbReady() {
  return initialized && Boolean(pool);
}

/**
 * 标记数据库连接失效并释放旧连接池，下次请求/重试时自动重新初始化。
 */
export function markDatabaseUnavailable() {
  initialized = false;
  const stale = pool;
  pool = null;
  if (stale) {
    stale.end().catch(() => {});
  }
}

export function describeDbTarget() {
  const host = process.env.DB_HOST || '127.0.0.1';
  const port = process.env.DB_PORT || 3306;
  const user = process.env.DB_USER || 'oms';
  const database = process.env.DB_NAME || 'oms_db';
  return `${user}@${host}:${port}/${database}`;
}

export async function closeDatabase() {
  if (pool) {
    await pool.end().catch(() => {});
  }
  pool = null;
  initialized = false;
}
