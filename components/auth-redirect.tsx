'use client';
import { useEffect, useRef } from 'react';
import { signIn, signOut } from 'next-auth/react';

/** Use the SDK's public CSRF-protected actions without adding a kitchen login form. */
export function AuthRedirect({ action, callbackUrl }: { action: 'sign-in' | 'sign-out'; callbackUrl: string }) {
  const started = useRef(false);
  useEffect(() => {
    if (started.current) return;
    started.current = true;
    const request = action === 'sign-in' ? signIn('descope', { callbackUrl }) : signOut({ callbackUrl });
    void request.catch(() => { window.location.assign('/api/auth/error?error=Configuration'); });
  }, [action, callbackUrl]);
  return null;
}
