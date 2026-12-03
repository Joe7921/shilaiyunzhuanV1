import { getServerSession } from 'next-auth';
import { database } from './database';
import { getAuthOptions } from './auth-options';

export type VerifiedKitchenIdentity = {
  id: string;
  name: string;
  provider: 'descope';
  subject: string;
  verifiedEmail: string;
  fullName: string | null;
};

/** Official database sessions and the verified OIDC account are the only identity source. */
export async function getVerifiedIdentity(): Promise<VerifiedKitchenIdentity | null> {
  const session = await getServerSession(getAuthOptions());
  if (!session?.user?.id) return null;
  const account = await database().prepare('SELECT a.provider_account_id AS subject, u.name, u.email, u.email_verified FROM auth_accounts a JOIN auth_users u ON u.id = a.user_id WHERE a.user_id = ? AND a.provider = ?')
    .bind(session.user.id, 'descope').first<{ subject: string; name: string | null; email: string; email_verified: number | null }>();
  if (!account?.subject || typeof account.email_verified !== 'number' || !Number.isFinite(account.email_verified)
    || account.email_verified <= 0 || !account.email || account.email !== session.user.email?.trim().toLowerCase()) return null;
  const fullName = account.name?.trim() || null;
  const displayName = fullName || '饭友';
  const name = displayName.includes('@') ? '饭友' : displayName.slice(0, 60);
  // A legacy user can only be attached through a separately verified, explicit link.
  const link = await database().prepare('SELECT user_id FROM kitchen_identity_links WHERE provider = ? AND subject = ?')
    .bind('descope', account.subject).first<{ user_id: string }>();
  return { id: link?.user_id ?? 'descope:' + account.subject, name, provider: 'descope', subject: account.subject,
    verifiedEmail: account.email, fullName };
}
