import { AuthRedirect } from '@/components/auth-redirect';
import { safeReturnPath } from '@/lib/server/auth-paths';

export const dynamic = 'force-dynamic';
export default async function SignOut({ searchParams }: { searchParams: Promise<{ return_to?: string | string[] }> }) {
  const value = (await searchParams).return_to;
  return <AuthRedirect action="sign-out" callbackUrl={safeReturnPath(typeof value === 'string' ? value : null)}/>;
}
