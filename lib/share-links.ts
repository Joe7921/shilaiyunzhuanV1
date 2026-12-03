// Outbound invitations must work even when the sender opened a private preview.
export const publicSiteOrigin = process.env.NEXT_PUBLIC_SITE_URL || 'https://shilaiyunzhuan-v1.vercel.app';

export function shareUrl(kind?: 'recipe' | 'poll', id?: string): string {
  const url = new URL('/', publicSiteOrigin);
  if (kind && id) url.searchParams.set(kind, id);
  return url.href;
}
