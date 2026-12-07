import 'server-only';
import { query } from '@/lib/db';

/**
 * A small typed repository over one SQL table with an integer `id`.
 *
 * Columns are the snake_case form of the entity's camelCase fields. Only keys
 * listed in `fields` are ever written, so column names never come from a caller.
 */

const toColumn = (field: string) => field.replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`);
const toField = (column: string) => column.replace(/_([a-z])/g, (_, c: string) => c.toUpperCase());

export function fromRow<T>(row: Record<string, unknown>): T {
  return Object.fromEntries(
    Object.entries(row).map(([column, value]) => [
      toField(column),
      value instanceof Date ? value.toISOString() : value,
    ]),
  ) as T;
}

export class Table<T extends { id: number }> {
  constructor(
    private readonly table: string,
    private readonly fields: ReadonlyArray<Exclude<keyof T & string, 'id'>>,
  ) {}

  /** Rows matching a trusted SQL clause; values must go through `params`. */
  async where(clause: string, params: unknown[] = []): Promise<T[]> {
    const rows = await query(`SELECT * FROM ${this.table} ${clause}`, params);
    return rows.map((row) => fromRow<T>(row));
  }

  all(): Promise<T[]> {
    return this.where('ORDER BY id');
  }

  async byId(id: number): Promise<T | undefined> {
    if (!Number.isInteger(id) || id <= 0 || id > 2_147_483_647) return undefined;
    return (await this.where('WHERE id = $1', [id]))[0];
  }

  async filter(predicate: (item: T) => boolean): Promise<T[]> {
    return (await this.all()).filter(predicate);
  }

  async find(predicate: (item: T) => boolean): Promise<T | undefined> {
    return (await this.all()).find(predicate);
  }

  private entries(values: Partial<T>): Array<[string, unknown]> {
    return this.fields
      .filter((field) => values[field] !== undefined)
      .map((field) => [toColumn(field), values[field]]);
  }

  async insert(draft: Omit<T, 'id'>): Promise<T> {
    const entries = this.entries(draft as unknown as Partial<T>);
    const rows = await query(
      `INSERT INTO ${this.table} (${entries.map(([c]) => c).join(', ')})
       VALUES (${entries.map((_, i) => `$${i + 1}`).join(', ')}) RETURNING *`,
      entries.map(([, v]) => v),
    );
    return fromRow<T>(rows[0]!);
  }

  async update(id: number, patch: Partial<T>): Promise<T | null> {
    const entries = this.entries(patch);
    if (entries.length === 0) return (await this.byId(id)) ?? null;
    const rows = await query(
      `UPDATE ${this.table} SET ${entries.map(([c], i) => `${c} = $${i + 1}`).join(', ')}
       WHERE id = $${entries.length + 1} RETURNING *`,
      [...entries.map(([, v]) => v), id],
    );
    return rows[0] ? fromRow<T>(rows[0]) : null;
  }

  async remove(id: number): Promise<boolean> {
    return (await query(`DELETE FROM ${this.table} WHERE id = $1 RETURNING id`, [id])).length > 0;
  }
}
