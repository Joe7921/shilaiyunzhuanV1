import { redirect } from 'next/navigation';
import { AuthRedirect } from '@/components/auth-redirect';
import { safeReturnPath } from '@/lib/server/auth-paths';
import { getVerifiedIdentity } from '@/lib/server/identity';

export const dynamic = 'force-dynamic';
export default async function SignIn({ searchParams }: { searchParams: Promise<{ return_to?: string | string[] }> }) {
  const value = (await searchParams).return_to;
  const callbackUrl = safeReturnPath(typeof value === 'string' ? value : null);
  if (await getVerifiedIdentity()) redirect(callbackUrl);
  return <AuthRedirect action="sign-in" callbackUrl={callbackUrl}/>;
}
