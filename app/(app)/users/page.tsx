import type { Metadata } from 'next';
import { PageHeader } from '@/components/shared/page-header';
import { UsersView } from '@/components/users/users-view';
import { requireAdmin } from '@/lib/auth';
import { listSourceOptions } from '@/lib/repository';
import { listUsersWithAccess } from '@/lib/user-admin';

export const metadata: Metadata = { title: 'User management' };

export default async function UsersPage() {
  const admin = await requireAdmin();
  const [users, sourceOptions] = await Promise.all([listUsersWithAccess(), listSourceOptions()]);

  return (
    <div>
      <PageHeader
        title="User management"
        description="Create accounts, choose which sources each person can see, and activate or deactivate access."
      />
      <UsersView initialUsers={users} sourceOptions={sourceOptions} currentUserId={admin.id} />
    </div>
  );
}
