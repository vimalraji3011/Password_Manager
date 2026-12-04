import 'server-only';
import { query, transaction } from '@/lib/db';
import type { AssignedSource, AssignedUser } from '@/types';

/**
 * User ↔ Source mapping. One table (`user_source_access`) backs both the user
 * screens and the source screens, so the two can never disagree.
 *
 * Admins have access to every source by role and need no rows here. The read
 * filtering that enforces access lives in `lib/repository.ts`.
 */

/** Explicit grants, grouped by user id. */
export async function sourcesByUser(userId?: number): Promise<Map<number, AssignedSource[]>> {
  const rows = await query<{ user_id: number; id: number; source: string; organization: string }>(
    `SELECT a.user_id, s.id, s.source, o.name AS organization
       FROM user_source_access a
       JOIN sources s ON s.id = a.source_id
       JOIN organizations o ON o.id = s.organization_id
      ${userId ? 'WHERE a.user_id = $1' : ''}
      ORDER BY lower(s.source), lower(o.name)`,
    userId ? [userId] : [],
  );
  const map = new Map<number, AssignedSource[]>();
  for (const { user_id, ...source } of rows) {
    map.set(user_id, [...(map.get(user_id) ?? []), source]);
  }
  return map;
}

/** Explicit grants, grouped by source id. */
export async function usersBySource(sourceIds: number[]): Promise<Map<number, AssignedUser[]>> {
  const rows = await query<{ source_id: number; id: number; name: string; email: string }>(
    `SELECT a.source_id, u.id, u.name, u.email
       FROM user_source_access a
       JOIN users u ON u.id = a.user_id
      WHERE a.source_id = ANY($1::int[]) AND u.role <> 'admin'
      ORDER BY lower(u.name)`,
    [sourceIds],
  );
  const map = new Map<number, AssignedUser[]>();
  for (const { source_id, ...user } of rows) {
    map.set(source_id, [...(map.get(source_id) ?? []), user]);
  }
  return map;
}

/** Ids from `ids` that do not exist in the table. */
export async function missingIds(table: 'users' | 'sources', ids: number[]): Promise<number[]> {
  if (ids.length === 0) return [];
  const rows = await query<{ id: number }>(`SELECT id FROM ${table} WHERE id = ANY($1::int[])`, [ids]);
  const found = new Set(rows.map((row) => row.id));
  return ids.filter((id) => !found.has(id));
}

/** Replace one side of the mapping atomically, keeping unchanged grants' audit fields. */
async function replace(
  keyColumn: 'user_id' | 'source_id',
  key: number,
  ids: number[],
  grantedBy: string,
): Promise<void> {
  const other = keyColumn === 'user_id' ? 'source_id' : 'user_id';
  const unique = [...new Set(ids)];

  await transaction(async (client) => {
    await client.query(
      `DELETE FROM user_source_access WHERE ${keyColumn} = $1 AND NOT (${other} = ANY($2::int[]))`,
      [key, unique],
    );
    await client.query(
      `INSERT INTO user_source_access (${keyColumn}, ${other}, granted_by)
       SELECT $1::int, item, $3::text FROM unnest($2::int[]) AS item
       ON CONFLICT DO NOTHING`,
      [key, unique, grantedBy],
    );
  });
}

export const setUserSources = (userId: number, sourceIds: number[], by: string) =>
  replace('user_id', userId, sourceIds, by);

export const setSourceUsers = (sourceId: number, userIds: number[], by: string) =>
  replace('source_id', sourceId, userIds, by);
