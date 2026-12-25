import { DatabaseSync } from 'node:sqlite';
import { existsSync, mkdirSync, openSync, closeSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { validateMutationLedger } from './mutation.mjs';

const SCHEMA_VERSION = 1;
const fail = message => { throw Error(message); };
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const validRevision = value => Number.isSafeInteger(value) && value >= 0;
export function validateState(state) {
  if (!object(state)) fail('Некорректный снимок состояния');
  if (!validRevision(state.version)) fail('Некорректная ревизия состояния');
  if (typeof state.instance !== 'string' || !state.instance) fail('Некорректный идентификатор состояния');
  for (const key of ['tables', 'tickets', 'receipts', 'orders', 'shifts', 'attendance', 'managedCatalog']) {
    if (!Array.isArray(state[key]) || !state[key].every(object)) fail('Некорректная структура состояния: ' + key);
  }
  const ids = new Set();
  for (const table of state.tables) {
    if (!Number.isSafeInteger(table.id) || ids.has(table.id) || !Array.isArray(table.items) || !Array.isArray(table.sales) || !table.items.every(object) || !table.sales.every(object)) fail('Некорректная структура состояния: tables');
    ids.add(table.id);
  }
  for (const product of state.managedCatalog) if (!Array.isArray(product.variants) || !product.variants.every(object)) fail('Некорректная структура состояния: managedCatalog');
  validateMutationLedger(state);
  return structuredClone(state);
}
export function createSqliteStorage(file, { create = true } = {}) {
  if (typeof file !== 'string' || !file.trim()) fail('Для SQLite требуется явный путь к базе данных');
  const path = resolve(file);
  let fresh = false, db;
  try {
    if (!existsSync(path)) {
      if (!create) fail('База SQLite не найдена');
      mkdirSync(dirname(path), { recursive: true });
      // An existing (even empty) file is never silently initialized.
      closeSync(openSync(path, 'wx'));
      fresh = true;
    }
    db = new DatabaseSync(path);
    db.exec('PRAGMA busy_timeout=2000;');
    if (!fresh) {
      const row = db.prepare('SELECT value FROM schema_meta WHERE key = ?').get('schema_version');
      if (row?.value !== String(SCHEMA_VERSION)) fail('Неподдерживаемая версия SQLite-схемы');
      db.prepare('SELECT persistence_revision, state_json, saved_at FROM desk_snapshots WHERE id = 1').get();
    }
    const mode = db.prepare('PRAGMA journal_mode=DELETE').get();
    if (mode.journal_mode !== 'delete') fail('Не удалось установить DELETE journal');
    db.exec('PRAGMA synchronous=FULL; PRAGMA foreign_keys=ON;');
    if (fresh) {
      db.exec('BEGIN IMMEDIATE');
      db.exec('CREATE TABLE schema_meta (key TEXT PRIMARY KEY, value TEXT NOT NULL); CREATE TABLE desk_snapshots (id INTEGER PRIMARY KEY CHECK (id = 1), persistence_revision INTEGER NOT NULL, state_json TEXT NOT NULL, saved_at INTEGER NOT NULL);');
      db.prepare('INSERT INTO schema_meta(key, value) VALUES(?, ?)').run('schema_version', String(SCHEMA_VERSION));
      db.exec('COMMIT');
    }
  } catch (error) {
    try { db?.close(); } catch {}
    throw Error('Не удалось открыть SQLite хранилище: ' + error.message);
  }
  let closed = false;
  const ensureOpen = () => { if (closed) fail('SQLite хранилище закрыто'); };
  const load = () => {
    ensureOpen();
    try {
      const row = db.prepare('SELECT persistence_revision, state_json FROM desk_snapshots WHERE id = 1').get();
      if (!row) {
        if (!fresh) fail('Отсутствует снимок существующей базы SQLite');
        return { state: null, revision: 0 };
      }
      if (!validRevision(row.persistence_revision) || row.persistence_revision === 0) fail('Некорректная ревизия сохранения');
      let state; try { state = JSON.parse(row.state_json); } catch { fail('Повреждённый снимок состояния'); }
      return { state: validateState(state), revision: row.persistence_revision };
    } catch (error) { throw Error('Не удалось загрузить SQLite состояние: ' + error.message); }
  };
  const save = (state, expectedRevision) => {
    ensureOpen();
    const valid = validateState(state);
    if (!validRevision(expectedRevision)) fail('Требуется ревизия сохранения');
    let begun = false;
    try {
      db.exec('BEGIN IMMEDIATE'); begun = true;
      // Read and compare under the same write transaction as the update.
      const current = load().revision;
      if (expectedRevision !== current) fail('Устаревшая ревизия сохранения');
      const next = current + 1;
      if (!validRevision(next)) fail('Переполнение ревизии сохранения');
      db.prepare('INSERT INTO desk_snapshots(id, persistence_revision, state_json, saved_at) VALUES(1, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET persistence_revision=excluded.persistence_revision, state_json=excluded.state_json, saved_at=excluded.saved_at').run(next, JSON.stringify(valid), Date.now());
      db.exec('COMMIT'); begun = false; fresh = false; return next;
    } catch (error) {
      if (begun) try { db.exec('ROLLBACK'); } catch {}
      throw Error('Не удалось сохранить SQLite состояние: ' + error.message);
    }
  };
  const close = () => { if (!closed) { db.close(); closed = true; } };
  return { path, schemaVersion: SCHEMA_VERSION, load, save, close, validateState };
}
export const openSqliteStorage = createSqliteStorage;
