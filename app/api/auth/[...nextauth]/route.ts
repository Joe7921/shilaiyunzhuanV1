import NextAuth from 'next-auth';
import { getAuthOptions } from '@/lib/server/auth-options';
import type { NextRequest } from 'next/server';

export const dynamic = 'force-dynamic';
type Context = { params: Promise<{ nextauth: string[] }> };
async function handler(request: NextRequest, context: Context) {
  return NextAuth(getAuthOptions())(request, context);
}
export { handler as GET, handler as POST };
