import { betterAuth } from 'better-auth';
import { drizzleAdapter } from '@better-auth/drizzle-adapter';
import { eq } from 'drizzle-orm';
import type { Database } from '@saithoon/database';
import type { Mailer } from '@saithoon/integrations';
import { ApplicationError } from '@saithoon/shared-kernel';
import * as schema from './schema.js';

export interface IdentityUser {
  id: string;
  email: string;
  name: string;
  emailVerified: boolean;
  role: 'customer' | 'admin';
}
export interface IdentityService {
  handle(request: Request): Promise<Response>;
  getUser(headers: Headers): Promise<IdentityUser | null>;
  requireAdmin(headers: Headers): Promise<IdentityUser>;
  grantAdmin(email: string): Promise<void>;
  googleEnabled: boolean;
}

export function createIdentity(options: {
  database: Database;
  mailer: Mailer;
  secret: string;
  publicUrl: string;
  google?: { clientId: string; clientSecret: string };
  logError?: () => void;
}): IdentityService {
  const auth = betterAuth({
    appName: 'Saithoon.store',
    baseURL: options.publicUrl,
    basePath: '/api/auth',
    secret: options.secret,
    database: drizzleAdapter(options.database, {
      provider: 'pg',
      schema,
      transaction: true,
    }),
    trustedOrigins: [new URL(options.publicUrl).origin],
    emailAndPassword: {
      enabled: true,
      requireEmailVerification: true,
      minPasswordLength: 12,
      maxPasswordLength: 128,
      revokeSessionsOnPasswordReset: true,
      sendResetPassword: async ({ user, url }) =>
        options.mailer.send({
          to: user.email,
          subject: 'Reset your Saithoon.store password',
          text: url,
        }),
    },
    emailVerification: {
      sendOnSignUp: true,
      sendOnSignIn: true,
      autoSignInAfterVerification: false,
      sendVerificationEmail: async ({ user, url }) =>
        options.mailer.send({
          to: user.email,
          subject: 'Verify your Saithoon.store email',
          text: url,
        }),
    },
    user: {
      additionalFields: {
        role: {
          type: 'string',
          defaultValue: 'customer',
          required: false,
          input: false,
        },
      },
    },
    session: {
      expiresIn: 60 * 60 * 24 * 7,
      updateAge: 60 * 60 * 24,
      cookieCache: { enabled: false },
    },
    account: { accountLinking: { enabled: false } },
    socialProviders: options.google ? { google: options.google } : {},
    advanced: {
      disableOriginCheck: false,
      disableCSRFCheck: false,
      useSecureCookies: options.publicUrl.startsWith('https://'),
      defaultCookieAttributes: { httpOnly: true, sameSite: 'lax', path: '/' },
    },
    rateLimit: {
      enabled: true,
      window: 60,
      max: 60,
      customRules: {
        '/sign-in/email': { window: 60, max: 10 },
        '/sign-up/email': { window: 60, max: 10 },
        '/request-password-reset': { window: 60, max: 5 },
      },
    },
    logger: { level: 'error', log: () => options.logError?.() },
  });

  async function getUser(headers: Headers): Promise<IdentityUser | null> {
    const result = await auth.api.getSession({
      headers,
      query: { disableCookieCache: true },
    });
    if (!result?.user.emailVerified) return null;
    return {
      id: result.user.id,
      name: result.user.name,
      email: result.user.email,
      emailVerified: result.user.emailVerified,
      role: result.user.role === 'admin' ? 'admin' : 'customer',
    };
  }

  return {
    handle: (request) => auth.handler(request),
    googleEnabled: Boolean(options.google),
    getUser,
    async requireAdmin(headers) {
      const user = await getUser(headers);
      if (!user)
        throw new ApplicationError(
          'UNAUTHENTICATED',
          'Sign in with a verified email first.',
        );
      if (user.role !== 'admin')
        throw new ApplicationError(
          'FORBIDDEN',
          'Administrator access is required.',
        );
      return user;
    },
    async grantAdmin(email) {
      const [user] = await options.database
        .select()
        .from(schema.user)
        .where(eq(schema.user.email, email.trim().toLowerCase()));
      if (!user)
        throw new ApplicationError(
          'NOT_FOUND',
          'Create the account before granting access.',
        );
      if (!user.emailVerified)
        throw new ApplicationError(
          'VALIDATION',
          'Verify the account email before granting access.',
        );
      await options.database
        .update(schema.user)
        .set({ role: 'admin', updatedAt: new Date() })
        .where(eq(schema.user.id, user.id));
    },
  };
}
