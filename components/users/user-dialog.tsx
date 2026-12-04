'use client';

import * as React from 'react';
import { AtSign, Phone, User as UserIcon } from 'lucide-react';
import { toast } from 'sonner';
import { CheckList } from '@/components/shared/check-list';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Field } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { PasswordInput } from '@/components/ui/password-input';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { apiFetch, useMutation } from '@/hooks/use-api';
import {
  PasswordKdfUnavailableError,
  derivePasswordProof,
  kdfSupported,
  passwordPolicyError,
} from '@/lib/password-kdf';
import type { AssignedSource, Role, UserWithAccess } from '@/types';

/** Create/edit dialog for a user, including which sources they may see. */
export function UserDialog({
  open,
  onOpenChange,
  user,
  currentUserId,
  sourceOptions,
  onSaved,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  user?: UserWithAccess | null;
  currentUserId: number;
  sourceOptions: AssignedSource[];
  onSaved: () => void | Promise<void>;
}) {
  const isEdit = Boolean(user);
  const isSelf = user?.id === currentUserId;

  const [name, setName] = React.useState('');
  const [email, setEmail] = React.useState('');
  const [mobile, setMobile] = React.useState('');
  const [role, setRole] = React.useState<Role>('viewer');
  const [password, setPassword] = React.useState('');
  const [sourceIds, setSourceIds] = React.useState<number[]>([]);

  React.useEffect(() => {
    if (!open) return;
    setName(user?.name ?? '');
    setEmail(user?.email ?? '');
    setMobile(user?.mobile ?? '');
    setRole(user?.role ?? 'viewer');
    setSourceIds(user?.sources.map((source) => source.id) ?? []);
    setPassword('');
  }, [open, user]);

  const save = useMutation(async () => {
    if (user) {
      return apiFetch<UserWithAccess>(`/api/users/${user.id}`, {
        method: 'PATCH',
        json: { name, mobile, role, ...(role === 'admin' ? {} : { sourceIds }) },
      });
    }
    return apiFetch<UserWithAccess>('/api/users', {
      method: 'POST',
      json: {
        name,
        email,
        mobile,
        role,
        // The temporary password is derived here and never sent in the clear.
        password: await derivePasswordProof(password, email),
        sourceIds: role === 'admin' ? [] : sourceIds,
      },
    });
  });

  async function onSubmit(event: React.FormEvent) {
    event.preventDefault();

    if (!isEdit) {
      if (!kdfSupported()) {
        toast.error(new PasswordKdfUnavailableError().message);
        return;
      }
      const policy = passwordPolicyError(password);
      if (policy) {
        save.setFieldErrors({ password: policy });
        return;
      }
    }

    await save.run(undefined, {
      successMessage: isEdit ? 'User updated' : 'User created',
      onSuccess: async () => {
        setPassword('');
        onOpenChange(false);
        await onSaved();
      },
    });
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-xl">
        <form onSubmit={onSubmit} noValidate className="flex min-h-0 flex-col">
          <DialogHeader>
            <DialogTitle>{isEdit ? `Edit ${user?.name}` : 'Add user'}</DialogTitle>
            <DialogDescription>
              {isEdit
                ? 'Passwords are changed through "Reset user password".'
                : 'Share the temporary password privately. The user is asked to change it after signing in.'}
            </DialogDescription>
          </DialogHeader>

          <DialogBody className="space-y-5">
            <div className="grid gap-5 sm:grid-cols-2">
              <Field label="User name" htmlFor="user-name" required error={save.fieldErrors.name}>
                <Input
                  id="user-name"
                  autoFocus
                  icon={<UserIcon />}
                  value={name}
                  invalid={Boolean(save.fieldErrors.name)}
                  onChange={(event) => setName(event.target.value)}
                />
              </Field>

              <Field label="Mobile" htmlFor="user-mobile" error={save.fieldErrors.mobile}>
                <Input
                  id="user-mobile"
                  inputMode="tel"
                  icon={<Phone />}
                  value={mobile}
                  invalid={Boolean(save.fieldErrors.mobile)}
                  onChange={(event) => setMobile(event.target.value)}
                />
              </Field>
            </div>

            <Field
              label="Email address"
              htmlFor="user-email"
              required
              error={save.fieldErrors.email}
              hint={isEdit ? 'The sign-in address cannot be changed.' : 'Used to sign in.'}
            >
              <Input
                id="user-email"
                type="email"
                autoComplete="off"
                icon={<AtSign />}
                value={email}
                disabled={isEdit}
                invalid={Boolean(save.fieldErrors.email)}
                onChange={(event) => setEmail(event.target.value)}
              />
            </Field>

            {isEdit ? null : (
              <Field
                label="Temporary password"
                htmlFor="user-password"
                required
                error={save.fieldErrors.password}
              >
                <PasswordInput
                  id="user-password"
                  autoComplete="new-password"
                  showStrength
                  value={password}
                  invalid={Boolean(save.fieldErrors.password)}
                  onChange={(event) => setPassword(event.target.value)}
                />
              </Field>
            )}

            <Field
              label="Role"
              htmlFor="user-role"
              required
              hint={isSelf ? 'You cannot change your own role.' : undefined}
            >
              <Select value={role} onValueChange={(v) => setRole(v as Role)} disabled={isSelf}>
                <SelectTrigger id="user-role">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="viewer">Viewer — assigned sources only</SelectItem>
                  <SelectItem value="admin">System Admin — full access</SelectItem>
                </SelectContent>
              </Select>
            </Field>

            <Field label="Source access" error={save.fieldErrors.sourceIds}>
              {role === 'admin' ? (
                <p className="text-sm text-muted-foreground">
                  System Admins have access to every source.
                </p>
              ) : (
                <CheckList
                  noun="sources"
                  selected={sourceIds}
                  onChange={setSourceIds}
                  items={sourceOptions.map((option) => ({
                    id: option.id,
                    label: option.source,
                    sub: option.organization,
                  }))}
                />
              )}
            </Field>
          </DialogBody>

          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => onOpenChange(false)}
              disabled={save.submitting}
            >
              Cancel
            </Button>
            <Button type="submit" variant="gradient" loading={save.submitting}>
              {isEdit ? 'Save changes' : 'Create user'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
