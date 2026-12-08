import type { DefaultSession } from 'next-auth';
import type { Role } from './domain';

declare module 'next-auth' {
  interface Session {
    user: {
      id: string;
      role: Role;
      refundLimit: number;
      canApproveOwnRequests: boolean;
    } & DefaultSession['user'];
  }
  interface User {
    role: Role;
    refundLimit: number;
    canApproveOwnRequests: boolean;
  }
}

declare module 'next-auth/jwt' {
  interface JWT {
    userId: string;
    role: Role;
    refundLimit: number;
    canApproveOwnRequests: boolean;
  }
}
