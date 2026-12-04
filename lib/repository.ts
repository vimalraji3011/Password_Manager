import 'server-only';
import { usersBySource } from '@/lib/access';
import { query } from '@/lib/db';
import { Table, fromRow } from '@/lib/table';
import { contains } from '@/lib/utils';
import type {
  AssignedSource,
  Organization,
  OrganizationWithCount,
  ResetRequest,
  SafeSource,
  Source,
  User,
} from '@/types';

/**
 * Data-access layer for the vault.
 *
 * Every read that returns organizations or sources takes the requesting user and
 * filters in SQL: admins see everything, everyone else sees only the sources
 * assigned to them (and only the organizations containing one). Making the user
 * a required argument means a caller cannot forget to authorise.
 */

export const organizations = new Table<Organization>('organizations', [
  'name',
  'description',
  'createdAt',
  'updatedAt',
  'updatedBy',
]);

export const sources = new Table<Source>('sources', [
  'organizationId',
  'source',
  'username',
  'password',
  'url',
  'notes',
  'createdAt',
  'updatedAt',
  'updatedBy',
]);

export const resetRequests = new Table<ResetRequest>('reset_requests', [
  'kind',
  'userId',
  'userName',
  'userEmail',
  'status',
  'reason',
  'tokenHash',
  'expiresAt',
  'attempts',
  'requestedAt',
  'decidedAt',
  'decidedBy',
  'completedAt',
]);

/**
 * Strip the AES envelope before a source crosses the network. Ciphertext never
 * leaves the server; plaintext only through the reveal endpoint.
 */
export function toSafeSource(source: Source): SafeSource {
  const { password, ...rest } = source;
  return { ...rest, hasPassword: Boolean(password?.data) };
}

/** Sources the viewer is allowed to see. */
function visibleSources(viewer: User): Promise<Source[]> {
  if (viewer.role === 'admin') return sources.all();
  return sources.where(
    'WHERE id IN (SELECT source_id FROM user_source_access WHERE user_id = $1) ORDER BY id',
    [viewer.id],
  );
}

function visibleOrganizations(viewer: User): Promise<Organization[]> {
  if (viewer.role === 'admin') return organizations.all();
  return organizations.where(
    `WHERE id IN (SELECT s.organization_id FROM sources s
                    JOIN user_source_access a ON a.source_id = s.id
                   WHERE a.user_id = $1)
     ORDER BY id`,
    [viewer.id],
  );
}

/** A source the viewer may see, or undefined — indistinguishable from "no such source". */
export async function getSourceFor(viewer: User, id: number): Promise<Source | undefined> {
  return (await visibleSources(viewer)).find((source) => source.id === id);
}

export async function getOrganizationFor(
  viewer: User,
  id: number,
): Promise<Organization | undefined> {
  return (await visibleOrganizations(viewer)).find((org) => org.id === id);
}

/** Attach the "who has access" list, which only admins are shown. */
export async function withAssignedUsers(viewer: User, list: SafeSource[]): Promise<SafeSource[]> {
  if (viewer.role !== 'admin') return list;
  const map = await usersBySource(list.map((s) => s.id));
  return list.map((s) => ({ ...s, assignedUsers: map.get(s.id) ?? [] }));
}

export type SortKey = 'name' | 'updatedAt' | 'createdAt' | 'sourceCount';
export type SortDirection = 'asc' | 'desc';

export async function listOrganizations(
  viewer: User,
  options?: { search?: string; sort?: SortKey; direction?: SortDirection },
): Promise<OrganizationWithCount[]> {
  const [orgs, allowed] = await Promise.all([visibleOrganizations(viewer), visibleSources(viewer)]);

  const counts = new Map<number, number>();
  for (const source of allowed) {
    counts.set(source.organizationId, (counts.get(source.organizationId) ?? 0) + 1);
  }

  const search = options?.search?.trim() ?? '';
  const enriched: OrganizationWithCount[] = orgs
    .map((org) => ({ ...org, sourceCount: counts.get(org.id) ?? 0 }))
    .filter((org) => contains(org.name, search) || contains(org.description, search));

  const sort = options?.sort ?? 'name';
  const factor = (options?.direction ?? 'asc') === 'asc' ? 1 : -1;

  enriched.sort((a, b) => {
    if (sort === 'sourceCount') return (a.sourceCount - b.sourceCount) * factor;
    if (sort === 'name') return a.name.localeCompare(b.name) * factor;
    return a[sort].localeCompare(b[sort]) * factor;
  });

  return enriched;
}

/** Case-insensitive duplicate check, optionally ignoring one record (edit). */
export async function organizationNameTaken(name: string, ignoreId?: number): Promise<boolean> {
  const rows = await query<{ id: number }>(
    'SELECT id FROM organizations WHERE lower(name) = lower($1)',
    [name.trim()],
  );
  return rows.some((row) => row.id !== ignoreId);
}

/** Delete an organization; its sources and their grants cascade. Returns the source count. */
export async function deleteOrganizationCascade(id: number): Promise<number | null> {
  const [row] = await query<{ count: number }>(
    'SELECT count(*)::int AS count FROM sources WHERE organization_id = $1',
    [id],
  );
  return (await organizations.remove(id)) ? (row?.count ?? 0) : null;
}

export async function listSources(
  viewer: User,
  options?: {
    organizationId?: number;
    search?: string;
    sort?: 'source' | 'username' | 'updatedAt';
    direction?: SortDirection;
  },
): Promise<SafeSource[]> {
  const search = options?.search?.trim() ?? '';

  const filtered = (await visibleSources(viewer))
    .filter((s) => !options?.organizationId || s.organizationId === options.organizationId)
    .filter(
      (s) =>
        contains(s.source, search) ||
        contains(s.username, search) ||
        contains(s.url, search) ||
        contains(s.notes, search),
    );

  const sort = options?.sort ?? 'source';
  const factor = (options?.direction ?? 'asc') === 'asc' ? 1 : -1;
  filtered.sort((a, b) => String(a[sort]).localeCompare(String(b[sort])) * factor);

  return withAssignedUsers(viewer, filtered.map(toSafeSource));
}

/** Every source with its organization name, for the access picker (admin screens). */
export async function listSourceOptions(): Promise<AssignedSource[]> {
  const rows = await query(
    `SELECT s.id, s.source, o.name AS organization
       FROM sources s JOIN organizations o ON o.id = s.organization_id
      ORDER BY lower(o.name), lower(s.source)`,
  );
  return rows.map((row) => fromRow<AssignedSource>(row));
}

/** Global search, used by the command palette. */
export async function searchEverything(
  viewer: User,
  term: string,
): Promise<{
  organizations: OrganizationWithCount[];
  sources: Array<SafeSource & { organizationName: string }>;
}> {
  const trimmed = term.trim();
  const [orgs, allowed, allOrgs] = await Promise.all([
    listOrganizations(viewer, { search: trimmed }),
    visibleSources(viewer),
    visibleOrganizations(viewer),
  ]);
  const orgNames = new Map(allOrgs.map((o) => [o.id, o.name]));

  const matched = allowed
    .filter(
      (s) =>
        contains(s.source, trimmed) ||
        contains(s.username, trimmed) ||
        contains(s.url, trimmed) ||
        contains(orgNames.get(s.organizationId), trimmed),
    )
    .map((s) => ({
      ...toSafeSource(s),
      organizationName: orgNames.get(s.organizationId) ?? 'Unknown',
    }));

  return { organizations: orgs, sources: matched };
}

/** A source name must be unique inside its organization, not globally. */
export async function sourceNameTaken(
  organizationId: number,
  name: string,
  ignoreId?: number,
): Promise<boolean> {
  const rows = await query<{ id: number }>(
    'SELECT id FROM sources WHERE organization_id = $1 AND lower(source) = lower($2)',
    [organizationId, name.trim()],
  );
  return rows.some((row) => row.id !== ignoreId);
}

/** Keep the parent organization's `updatedAt`/`updatedBy` in step with its children. */
export async function touchOrganization(id: number, updatedBy: string): Promise<void> {
  await organizations.update(id, { updatedAt: new Date().toISOString(), updatedBy });
}

export interface DashboardStats {
  organizationCount: number;
  sourceCount: number;
  recentlyUpdated: Array<SafeSource & { organizationName: string }>;
  topOrganizations: OrganizationWithCount[];
}

export async function getDashboardStats(viewer: User): Promise<DashboardStats> {
  const [orgs, allowed] = await Promise.all([listOrganizations(viewer), visibleSources(viewer)]);
  const orgNames = new Map(orgs.map((o) => [o.id, o.name]));

  const recentlyUpdated = [...allowed]
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
    // A non-admin gets their whole assigned list here, not just the latest few.
    .slice(0, viewer.role === 'admin' ? 6 : undefined)
    .map((s) => ({
      ...toSafeSource(s),
      organizationName: orgNames.get(s.organizationId) ?? 'Unknown',
    }));

  return {
    organizationCount: orgs.length,
    sourceCount: allowed.length,
    recentlyUpdated,
    topOrganizations: [...orgs].sort((a, b) => b.sourceCount - a.sourceCount).slice(0, 5),
  };
}
