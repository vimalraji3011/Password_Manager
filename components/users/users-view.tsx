'use client';

import * as React from 'react';
import { Eye, Pencil, Plus, Search, UserCheck, UserX } from 'lucide-react';
import { ConfirmDialog } from '@/components/shared/confirm-dialog';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { Hint } from '@/components/ui/tooltip';
import { UserDialog } from '@/components/users/user-dialog';
import { apiFetch, useMutation } from '@/hooks/use-api';
import { contains, formatDate, formatDateTime } from '@/lib/utils';
import type { AssignedSource, UserWithAccess } from '@/types';

/** Names shown in a row before collapsing into "+N more". */
const SHOWN = 3;

export function UsersView({
  initialUsers,
  sourceOptions,
  currentUserId,
}: {
  initialUsers: UserWithAccess[];
  sourceOptions: AssignedSource[];
  currentUserId: number;
}) {
  const [users, setUsers] = React.useState(initialUsers);
  const [search, setSearch] = React.useState('');
  const [createOpen, setCreateOpen] = React.useState(false);
  const [editing, setEditing] = React.useState<UserWithAccess | null>(null);
  const [viewing, setViewing] = React.useState<UserWithAccess | null>(null);
  const [toggling, setToggling] = React.useState<UserWithAccess | null>(null);

  const refresh = React.useCallback(async () => {
    setUsers(await apiFetch<UserWithAccess[]>('/api/users'));
  }, []);

  const setActive = useMutation((target: UserWithAccess) =>
    apiFetch<UserWithAccess>(`/api/users/${target.id}`, {
      method: 'PATCH',
      json: { isActive: !target.isActive },
    }),
  );

  const visible = users.filter(
    (user) => contains(user.name, search) || contains(user.email, search),
  );

  return (
    <>
      <div className="mb-5 flex flex-col gap-3 sm:flex-row sm:items-center">
        <div className="relative flex-1 sm:max-w-sm">
          <Input
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder="Search name or email…"
            aria-label="Search users"
            icon={<Search />}
          />
        </div>
        <Button variant="gradient" onClick={() => setCreateOpen(true)} className="sm:ml-auto">
          <Plus />
          Add user
        </Button>
      </div>

      <div className="overflow-x-auto rounded-xl border border-border bg-card/60">
        <Table>
          <TableHeader>
            <TableRow className="hover:bg-transparent">
              <TableHead>User name</TableHead>
              <TableHead>Email address</TableHead>
              <TableHead>Assigned sources</TableHead>
              <TableHead className="text-right">Access count</TableHead>
              <TableHead>Status</TableHead>
              <TableHead>Created</TableHead>
              <TableHead className="text-right">Actions</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {visible.map((user) => (
              <TableRow key={user.id}>
                <TableCell className="font-medium">
                  <span className="whitespace-nowrap">{user.name}</span>
                  {user.role === 'admin' ? <Badge className="ml-2">Admin</Badge> : null}
                </TableCell>
                <TableCell className="text-muted-foreground">{user.email}</TableCell>
                <TableCell>
                  {user.role === 'admin' ? (
                    <span className="text-sm text-muted-foreground">All sources</span>
                  ) : user.sources.length === 0 ? (
                    <span className="text-sm text-muted-foreground">None</span>
                  ) : (
                    <div className="flex flex-wrap gap-1">
                      {user.sources.slice(0, SHOWN).map((source) => (
                        <Badge key={source.id} variant="neutral" title={source.organization}>
                          {source.source}
                        </Badge>
                      ))}
                      {user.sources.length > SHOWN ? (
                        <Badge variant="outline">+{user.sources.length - SHOWN} more</Badge>
                      ) : null}
                    </div>
                  )}
                </TableCell>
                <TableCell className="text-right tabular-nums">
                  {user.role === 'admin' ? 'All' : user.accessCount}
                </TableCell>
                <TableCell>
                  <Badge variant={user.isActive ? 'success' : 'danger'}>
                    {user.isActive ? 'Active' : 'Inactive'}
                  </Badge>
                </TableCell>
                <TableCell className="whitespace-nowrap text-sm text-muted-foreground">
                  {formatDate(user.createdAt)}
                </TableCell>
                <TableCell>
                  <div className="flex justify-end gap-1">
                    <Hint label="View">
                      <Button
                        variant="ghost"
                        size="icon-sm"
                        aria-label={`View ${user.name}`}
                        onClick={() => setViewing(user)}
                      >
                        <Eye />
                      </Button>
                    </Hint>
                    <Hint label="Edit">
                      <Button
                        variant="ghost"
                        size="icon-sm"
                        aria-label={`Edit ${user.name}`}
                        onClick={() => setEditing(user)}
                      >
                        <Pencil />
                      </Button>
                    </Hint>
                    {user.id === currentUserId ? null : (
                      <Hint label={user.isActive ? 'Deactivate' : 'Activate'}>
                        <Button
                          variant="ghost"
                          size="icon-sm"
                          aria-label={`${user.isActive ? 'Deactivate' : 'Activate'} ${user.name}`}
                          onClick={() => setToggling(user)}
                        >
                          {user.isActive ? <UserX /> : <UserCheck />}
                        </Button>
                      </Hint>
                    )}
                  </div>
                </TableCell>
              </TableRow>
            ))}
            {visible.length === 0 ? (
              <TableRow>
                <TableCell colSpan={7} className="py-8 text-center text-muted-foreground">
                  No users match your search.
                </TableCell>
              </TableRow>
            ) : null}
          </TableBody>
        </Table>
      </div>

      <UserDialog
        open={createOpen}
        onOpenChange={setCreateOpen}
        currentUserId={currentUserId}
        sourceOptions={sourceOptions}
        onSaved={refresh}
      />
      <UserDialog
        open={Boolean(editing)}
        onOpenChange={(open) => !open && setEditing(null)}
        user={editing}
        currentUserId={currentUserId}
        sourceOptions={sourceOptions}
        onSaved={refresh}
      />

      <Dialog open={Boolean(viewing)} onOpenChange={(open) => !open && setViewing(null)}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>{viewing?.name}</DialogTitle>
            <DialogDescription>{viewing?.email}</DialogDescription>
          </DialogHeader>
          {viewing ? (
            <DialogBody className="space-y-4 text-sm">
              <dl className="grid grid-cols-[8rem_1fr] gap-y-2">
                <dt className="text-muted-foreground">Role</dt>
                <dd>{viewing.role === 'admin' ? 'System Admin' : 'Viewer'}</dd>
                <dt className="text-muted-foreground">Status</dt>
                <dd>{viewing.isActive ? 'Active' : 'Inactive'}</dd>
                <dt className="text-muted-foreground">Mobile</dt>
                <dd>{viewing.mobile || '—'}</dd>
                <dt className="text-muted-foreground">Created</dt>
                <dd>{formatDateTime(viewing.createdAt)}</dd>
                <dt className="text-muted-foreground">Last sign-in</dt>
                <dd>{formatDateTime(viewing.lastLogin)}</dd>
              </dl>
              <div>
                <p className="mb-2 font-medium">
                  {viewing.role === 'admin'
                    ? 'Access to all sources'
                    : `Assigned sources (${viewing.accessCount})`}
                </p>
                <ul className="space-y-1">
                  {viewing.sources.map((source) => (
                    <li key={source.id}>
                      {source.source}
                      <span className="text-muted-foreground"> · {source.organization}</span>
                    </li>
                  ))}
                </ul>
              </div>
            </DialogBody>
          ) : null}
        </DialogContent>
      </Dialog>

      <ConfirmDialog
        open={Boolean(toggling)}
        onOpenChange={(open) => !open && setToggling(null)}
        title={`${toggling?.isActive ? 'Deactivate' : 'Activate'} ${toggling?.name ?? 'user'}?`}
        confirmLabel={toggling?.isActive ? 'Deactivate' : 'Activate'}
        tone="caution"
        loading={setActive.submitting}
        description={
          toggling?.isActive
            ? 'They are signed out immediately and cannot sign in until reactivated.'
            : 'They will be able to sign in again with their existing access.'
        }
        onConfirm={async () => {
          if (!toggling) return;
          await setActive.run(toggling, {
            successMessage: toggling.isActive ? 'User deactivated' : 'User activated',
            onSuccess: async () => {
              setToggling(null);
              await refresh();
            },
          });
        }}
      />
    </>
  );
}
