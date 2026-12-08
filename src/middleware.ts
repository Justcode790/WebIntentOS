import NextAuth from 'next-auth';
import { NextResponse } from 'next/server';
import { authConfig } from './auth.config';

const { auth } = NextAuth(authConfig);

const PUBLIC_PATHS = ['/login', '/api/auth'];

export default auth((req) => {
  const { pathname } = req.nextUrl;

  if (PUBLIC_PATHS.some((p) => pathname.startsWith(p))) return NextResponse.next();
  if (req.auth) return NextResponse.next();

  // API routes get a JSON 401 rather than an HTML redirect.
  if (pathname.startsWith('/api/')) {
    return NextResponse.json(
      { error: { kind: 'PERMISSION_DENIED', message: 'You need to sign in to do that.' } },
      { status: 401 },
    );
  }

  const url = new URL('/login', req.nextUrl.origin);
  url.searchParams.set('callbackUrl', pathname);
  return NextResponse.redirect(url);
});

export const config = {
  matcher: ['/((?!_next/static|_next/image|favicon.ico|.*\.(?:svg|png|jpg|jpeg|gif|webp)$).*)'],
};
