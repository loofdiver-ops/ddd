'use strict';
// 계정 저장소: DATABASE_URL 이 있으면 Postgres, 없으면 data-store/users.json 파일
const fs = require('fs');
const path = require('path');

class FileStore {
  constructor(dir) {
    this.file = path.join(dir, 'users.json');
    fs.mkdirSync(dir, { recursive: true });
    try { this.users = JSON.parse(fs.readFileSync(this.file, 'utf8')); } catch (e) { this.users = {}; }
    this.metaFile = path.join(dir, 'meta.json');
    try { this.meta = JSON.parse(fs.readFileSync(this.metaFile, 'utf8')); } catch (e) { this.meta = {}; }
    this.timer = null;
    this.kind = '파일(' + this.file + ')';
  }
  async init() {}
  async get(id) { return this.users[id] || null; }
  async put(u) { this.users[u.key] = u; this.flush(); }
  async top(field, n) {
    return Object.values(this.users).sort((a, b) => (b[field] || 0) - (a[field] || 0)).slice(0, n);
  }
  async count() { return Object.keys(this.users).length; }
  async getMeta(k) { return this.meta[k] ?? null; }
  async putMeta(k, v) {
    this.meta[k] = v; const tmp = this.metaFile + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(this.meta)); fs.renameSync(tmp, this.metaFile);
  }
  flush() {
    if (this.timer) return;
    this.timer = setTimeout(() => {
      this.timer = null;
      const tmp = this.file + '.tmp';
      fs.writeFileSync(tmp, JSON.stringify(this.users));
      fs.renameSync(tmp, this.file);
    }, 500);
  }
}

class PgStore {
  constructor(url) {
    const { Pool } = require('pg');
    const local = /localhost|127\.0\.0\.1/.test(url);
    this.pool = new Pool({ connectionString: url, ssl: local ? false : { rejectUnauthorized: false }, max: 4, idleTimeoutMillis: 30000 });
    // 데이터베이스가 쉬는 동안 끊긴 연결 때문에 서버가 멈추지 않게
    this.pool.on('error', e => console.error('DB 연결이 끊겼어요(다시 이어요):', e.message));
    this.cache = new Map();
    this.kind = 'Postgres';
  }
  async init() {
    await this.pool.query('CREATE TABLE IF NOT EXISTS users (id TEXT PRIMARY KEY, data JSONB NOT NULL)');
    await this.pool.query('CREATE TABLE IF NOT EXISTS meta (k TEXT PRIMARY KEY, v JSONB NOT NULL)');
  }
  async get(id) {
    if (this.cache.has(id)) return this.cache.get(id);
    const r = await this.pool.query('SELECT data FROM users WHERE id = $1', [id]);
    const u = r.rows[0] ? r.rows[0].data : null;
    if (u) this.cache.set(id, u);
    return u;
  }
  async put(u) {
    this.cache.set(u.key, u);
    await this.pool.query('INSERT INTO users (id, data) VALUES ($1, $2) ON CONFLICT (id) DO UPDATE SET data = EXCLUDED.data', [u.key, u]);
  }
  async top(field, n) {
    if (!/^[a-z]+$/.test(field)) return [];
    const r = await this.pool.query(`SELECT data FROM users ORDER BY COALESCE((data->>'${field}')::bigint, 0) DESC LIMIT $1`, [n]);
    return r.rows.map(x => this.cache.get(x.data.key) || x.data);
  }
  async count() { const r = await this.pool.query('SELECT COUNT(*)::int AS n FROM users'); return r.rows[0].n; }
  async getMeta(k) { const r = await this.pool.query('SELECT v FROM meta WHERE k = $1', [k]); return r.rows[0] ? r.rows[0].v : null; }
  async putMeta(k, v) { await this.pool.query('INSERT INTO meta (k, v) VALUES ($1, $2) ON CONFLICT (k) DO UPDATE SET v = EXCLUDED.v', [k, JSON.stringify(v)]); }
}

module.exports = function makeStore() {
  return process.env.DATABASE_URL ? new PgStore(process.env.DATABASE_URL) : new FileStore(path.join(__dirname, 'data-store'));
};
