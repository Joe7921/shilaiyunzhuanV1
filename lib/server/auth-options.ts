import type { AuthOptions } from 'next-auth';
import type { Adapter } from 'next-auth/adapters';
import { DrizzleAdapter } from '@auth/drizzle-adapter';
import { getDb } from '@/db';
import { authUsers, authAccounts, authSessions, authVerificationTokens } from '@/db/schema';

type DescopeIdentity = { subject: string; email: string; name: string | null; image: string | null };

/** The profile comes from Auth.js/openid-client's verified OIDC result, never a browser body. */
export function verifiedDescopeProfile(profile: unknown): DescopeIdentity | null {
  if (!profile || typeof profile !== 'object') return null;
  const value = profile as Record<string, unknown>;
  if (value.email_verified !== true || typeof value.sub !== 'string' || !value.sub.trim()
    || typeof value.email !== 'string' || !value.email.trim() || !value.email.includes('@')) return null;
  return { subject: value.sub, email: value.email.trim().toLowerCase(),
    name: typeof value.name === 'string' ? value.name.trim().slice(0, 60) || null : null,
    image: typeof value.picture === 'string' ? value.picture : null };
}

export function getAuthOptions(): AuthOptions {
  const projectId = process.env.DESCOPE_PROJECT_ID?.trim();
  const secret = process.env.NEXTAUTH_SECRET || process.env.AUTH_SECRET;
  if (!projectId || !/^[A-Za-z0-9_-]+$/.test(projectId) || !secret) throw new Error('Authentication is not configured.');
  const base = new URL(process.env.DESCOPE_BASE_URL || process.env.NEXT_PUBLIC_DESCOPE_BASE_URL || 'https://api.descope.com');
  if (base.protocol !== 'https:' || base.username || base.password || base.search || base.hash)
    throw new Error('Authentication issuer is not configured correctly.');
  const issuer = base.origin + '/' + projectId;
  const adapter = DrizzleAdapter(getDb(), { usersTable: authUsers, accountsTable: authAccounts,
    sessionsTable: authSessions, verificationTokensTable: authVerificationTokens }) as Adapter;
  // One fresh options object per SDK request; never share verified profile state globally.
  let verifiedSignIn: DescopeIdentity | null = null;
  return {
    secret, adapter, session: { strategy: 'database' },
    providers: [{
      id: 'descope', name: '邮箱验证码', type: 'oauth',
      wellKnown: issuer + '/.well-known/openid-configuration', issuer, clientId: projectId,
      // Descope's legacy default app accepts PKCE instead of an Access Key.
      // The official SDK still owns code exchange, issuer/JWKS validation and all checks.
      client: { token_endpoint_auth_method: 'none' },
      checks: ['pkce', 'state', 'nonce'], authorization: { params: { scope: 'openid profile email' } }, idToken: true,
      profile(raw) {
        const identity = verifiedDescopeProfile(raw);
        if (!identity) throw new Error('A verified email address is required.');
        return { id: identity.subject, email: identity.email, name: identity.name, image: identity.image };
      },
    }],
    callbacks: {
      async signIn({ account, profile }) {
        const identity = verifiedDescopeProfile(profile);
        verifiedSignIn = identity && account?.provider === 'descope' && account.providerAccountId === identity.subject ? identity : null;
        return verifiedSignIn !== null;
      },
      async session({ session, user }) {
        // Provider credentials and the database session token never enter client session data.
        return { expires: session.expires, user: { id: user.id, name: user.name ?? null,
          email: user.email ?? null, image: user.image ?? null } };
      },
    },
    events: {
      async signIn({ user, account, profile }) {
        const identity = verifiedSignIn;
        verifiedSignIn = null;
        const mapped = profile && typeof profile === 'object' ? profile as Record<string, unknown> : null;
        // v4's event receives the mapped profile, not the raw OIDC claims.
        if (!identity || account?.provider !== 'descope' || account.providerAccountId !== identity.subject
          || !mapped || mapped.id !== identity.subject || typeof mapped.email !== 'string'
          || mapped.email.trim().toLowerCase() !== identity.email)
          throw new Error('A verified Descope identity is required.');
        const linkedUser = await adapter.getUserByAccount!({ provider: 'descope', providerAccountId: identity.subject });
        if (linkedUser?.id !== user.id) throw new Error('The authenticated account does not match this user.');
        // v4 creates OAuth users with emailVerified:null. This awaited event uses
        // this request's verified profile, before the successful callback response.
        await adapter.updateUser!({ id: user.id, email: identity.email, name: identity.name, emailVerified: new Date() });
      },
    },
    logger: { error(code) { console.error('Authentication request failed:', code); },
      warn(code) { console.warn('Authentication warning:', code); }, debug() {} },
    debug: false,
  };
}
