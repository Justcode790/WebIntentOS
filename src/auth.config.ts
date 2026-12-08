import type { NextAuthConfig } from 'next-auth';

/**
 * Edge-safe slice of the Auth.js config. Contains no database or bcrypt
 * imports so it can be evaluated inside middleware. The Credentials provider
 * and its Mongo lookup live in `src/auth.ts`, which only runs on Node.
 */
export const authConfig = {
  pages: { signIn: '/login', error: '/login' },
  session: { strategy: 'jwt', maxAge: 60 * 60 * 8 },
  trustHost: true,
  providers: [],
  callbacks: {
    authorized({ auth }) {
      return Boolean(auth?.user);
    },
    jwt({ token, user }) {
      if (user) {
        token.userId = user.id as string;
        token.role = (user as { role?: string }).role;
        token.refundLimit = (user as { refundLimit?: number }).refundLimit;
        token.canApproveOwnRequests = (user as { canApproveOwnRequests?: boolean })
          .canApproveOwnRequests;
      }
      return token;
    },
    session({ session, token }) {
      if (session.user) {
        session.user.id = token.userId as string;
        session.user.role = token.role as never;
        session.user.refundLimit = token.refundLimit as number;
        session.user.canApproveOwnRequests = token.canApproveOwnRequests as boolean;
      }
      return session;
    },
  },
} satisfies NextAuthConfig;
