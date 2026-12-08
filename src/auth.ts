import NextAuth from 'next-auth';
import Credentials from 'next-auth/providers/credentials';
import bcrypt from 'bcryptjs';
import { z } from 'zod';
import { authConfig } from './auth.config';
import { connectDB } from '@/lib/db/connect';
import { User } from '@/models';
import { buildPrincipal } from '@/lib/auth/principal';
import type { Principal } from '@/types/registry';
import type { Role } from '@/types/domain';
import { IntentOSError } from '@/types/errors';

const credentialsSchema = z.object({
  email: z.string().email().max(200),
  password: z.string().min(1).max(200),
});

export const { handlers, auth, signIn, signOut } = NextAuth({
  ...authConfig,
  providers: [
    Credentials({
      credentials: { email: {}, password: {} },
      async authorize(raw) {
        const parsed = credentialsSchema.safeParse(raw);
        if (!parsed.success) return null;

        await connectDB();
        const user = await User.findOne({ email: parsed.data.email.toLowerCase(), active: true })
          .select('+passwordHash')
          .lean();
        if (!user) return null;

        const ok = await bcrypt.compare(parsed.data.password, user.passwordHash);
        if (!ok) return null;

        await User.updateOne({ _id: user._id }, { $set: { lastLoginAt: new Date() } });

        return {
          id: String(user._id),
          email: user.email,
          name: user.name,
          role: user.role as Role,
          refundLimit: user.refundLimit,
          canApproveOwnRequests: user.canApproveOwnRequests,
        };
      },
    }),
  ],
});

/**
 * The single server-side entry point for identity. Every protected route
 * handler and server component goes through this - client-supplied role
 * information is never trusted anywhere in the system.
 */
export async function requirePrincipal(): Promise<Principal> {
  const session = await auth();
  if (!session?.user?.id) {
    throw new IntentOSError({
      kind: 'PERMISSION_DENIED',
      message: 'No authenticated session',
      userMessage: 'You need to sign in to do that.',
    });
  }
  return buildPrincipal({
    userId: session.user.id,
    email: session.user.email ?? '',
    name: session.user.name ?? 'Unknown',
    role: session.user.role,
    refundLimit: session.user.refundLimit,
    canApproveOwnRequests: session.user.canApproveOwnRequests,
  });
}

export async function getPrincipal(): Promise<Principal | null> {
  try {
    return await requirePrincipal();
  } catch {
    return null;
  }
}
