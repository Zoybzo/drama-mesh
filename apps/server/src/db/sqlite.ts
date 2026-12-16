import { DatabaseSync, type StatementSync } from 'node:sqlite';

/**
 * Values accepted by `node:sqlite` bindings.
 * Booleans are never passed directly — callers convert them to 0/1.
 */
export type SqlValue = null | number | bigint | string | NodeJS.ArrayBufferView;

export type SqlRow = Record<string, unknown>;

export interface SqlRunResult {
  changes: number;
  lastInsertRowid: number;
}

/**
 * Thin typed wrapper around Node 23's built-in `node:sqlite` (`DatabaseSync`).
 * Keeps every SQLite call synchronous, typed and transaction-safe while
 * avoiding the need for any native C++ addon.
 */
export class SqliteDatabase {
  private readonly db: DatabaseSync;
  private readonly statements = new Map<string, StatementSync>();
  private txDepth = 0;
  private closed = false;

  constructor(filePath: string) {
    this.db = new DatabaseSync(filePath);
    // WAL gives us concurrent readers + crash-safe writes on the LAN host.
    this.db.exec('PRAGMA journal_mode = WAL;');
    this.db.exec('PRAGMA foreign_keys = ON;');
    this.db.exec('PRAGMA synchronous = NORMAL;');
    this.db.exec('PRAGMA busy_timeout = 5000;');
  }

  private statement(sql: string): StatementSync {
    let stmt = this.statements.get(sql);
    if (!stmt) {
      stmt = this.db.prepare(sql);
      this.statements.set(sql, stmt);
    }
    return stmt;
  }

  exec(sql: string): void {
    this.db.exec(sql);
  }

  run(sql: string, ...params: SqlValue[]): SqlRunResult {
    const result = this.statement(sql).run(...params);
    return {
      changes: Number(result.changes),
      lastInsertRowid: Number(result.lastInsertRowid),
    };
  }

  get<T extends SqlRow = SqlRow>(sql: string, ...params: SqlValue[]): T | undefined {
    const row = this.statement(sql).get(...params);
    return row as unknown as T | undefined;
  }

  all<T extends SqlRow = SqlRow>(sql: string, ...params: SqlValue[]): T[] {
    const rows = this.statement(sql).all(...params);
    return rows as unknown as T[];
  }

  /**
   * Runs `fn` inside a transaction. Supports nesting via SQLite savepoints.
   */
  transaction<T>(fn: () => T): T {
    if (this.txDepth > 0) {
      const savepoint = `dm_sp_${this.txDepth}`;
      this.db.exec(`SAVEPOINT ${savepoint}`);
      this.txDepth += 1;
      try {
        const result = fn();
        this.db.exec(`RELEASE ${savepoint}`);
        return result;
      } catch (error) {
        try {
          this.db.exec(`ROLLBACK TO ${savepoint}`);
          this.db.exec(`RELEASE ${savepoint}`);
        } catch {
          // Ignore rollback failures for nested savepoints.
        }
        throw error;
      } finally {
        this.txDepth -= 1;
      }
    }

    this.db.exec('BEGIN IMMEDIATE');
    this.txDepth += 1;
    try {
      const result = fn();
      this.db.exec('COMMIT');
      return result;
    } catch (error) {
      try {
        this.db.exec('ROLLBACK');
      } catch {
        // Ignore rollback failures.
      }
      throw error;
    } finally {
      this.txDepth -= 1;
    }
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    this.statements.clear();
    this.db.close();
  }

  get isClosed(): boolean {
    return this.closed;
  }
}
