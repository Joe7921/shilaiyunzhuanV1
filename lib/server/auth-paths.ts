const authPaths = ['/signin-with-chatgpt', '/signout-with-chatgpt', '/sign-in', '/sign-up', '/callback', '/api/auth'];

/** Only return to an application path, never to a host or another auth entry. */
export function safeReturnPath(value: string | null | undefined): string {
  if (!value?.startsWith('/') || value.startsWith('//') || /[\\\u0000-\u001f\u007f]/.test(value)) return '/';
  try {
    const url = new URL(value, 'https://return.invalid');
    if (url.origin !== 'https://return.invalid') return '/';
    let path = url.pathname;
    for (let index = 0; index < 4; index++) {
      const decoded = decodeURIComponent(path);
      if (decoded.startsWith('//') || /[\\\u0000-\u001f\u007f]/.test(decoded)) return '/';
      path = decoded;
      const normalized = (path.replace(/\/+$/, '') || '/').toLowerCase();
      if (authPaths.some(auth => normalized === auth || normalized.startsWith(auth + '/'))) return '/';
    }
    return url.pathname + url.search + url.hash;
  } catch { return '/'; }
}
