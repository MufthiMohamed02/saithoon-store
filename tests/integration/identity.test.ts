import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { sql } from '@saithoon/database';
import { createFixture, testPassword } from './helpers.js';

let fixture: Awaited<ReturnType<typeof createFixture>>;
beforeAll(async () => {
  fixture = await createFixture();
}, 20_000);
afterAll(async () => {
  await fixture?.close();
});

describe('Better Auth with real PostgreSQL sessions', () => {
  it('requires verification and prevents signup role escalation', async () => {
    const email = 'verify@example.test';
    const created = await fixture.signUp(email, { role: 'admin' });
    expect(created.statusCode, created.body).toBe(200);
    expect((await fixture.login(email)).statusCode).toBe(403);
    expect((await fixture.verify(email)).statusCode).toBe(302);
    const signedIn = await fixture.login(email);
    expect(signedIn.statusCode, signedIn.body).toBe(200);
    expect(String(signedIn.headers['set-cookie'])).toMatch(/HttpOnly/i);
    expect(String(signedIn.headers['set-cookie'])).toMatch(/SameSite=Lax/i);
    const session = await fixture.app.inject({
      url: '/api/v1/session',
      headers: { cookie: fixture.cookies(signedIn) },
    });
    expect(session.json().user.role).toBe('customer');
    expect(session.json().user.emailVerified).toBe(true);
    const stored = await fixture.database.db.execute<{ password: string }>(
      sql`select a.password from identity_accounts a join identity_users u on u.id = a.user_id where u.email = ${email}`,
    );
    expect(stored.rows[0]?.password).not.toBe(testPassword);
    expect(stored.rows[0]?.password.length).toBeGreaterThan(40);
  });
  it('uses the current database role and revokes sessions on sign-out', async () => {
    const email = 'role@example.test';
    const cookie = await fixture.user(email);
    expect(
      (
        await fixture.app.inject({
          url: '/api/v1/admin/products',
          headers: { cookie },
        })
      ).statusCode,
    ).toBe(403);
    await fixture.identity.grantAdmin(email);
    await fixture.identity.grantAdmin(email);
    expect(
      (
        await fixture.app.inject({
          url: '/api/v1/admin/products',
          headers: { cookie },
        })
      ).statusCode,
    ).toBe(200);
    await fixture.database.db.execute(
      sql`update identity_users set role = 'customer' where email = ${email}`,
    );
    expect(
      (
        await fixture.app.inject({
          url: '/api/v1/admin/products',
          headers: { cookie },
        })
      ).statusCode,
    ).toBe(403);
    const logout = await fixture.app.inject({
      method: 'POST',
      url: '/api/auth/sign-out',
      headers: { ...fixture.headers, cookie },
      payload: {},
    });
    expect(logout.statusCode).toBe(200);
    expect(
      (
        await fixture.app.inject({
          url: '/api/v1/session',
          headers: { cookie },
        })
      ).json(),
    ).toEqual({ user: null });
  });
  it('captures reset mail, consumes a token once and revokes all prior sessions', async () => {
    const email = 'reset@example.test';
    const cookie = await fixture.user(email);
    const request = await fixture.app.inject({
      method: 'POST',
      url: '/api/auth/request-password-reset',
      headers: fixture.headers,
      payload: {
        email,
        redirectTo: `${fixture.headers.origin}/reset-password`,
      },
    });
    expect(request.statusCode, request.body).toBe(200);
    const message = fixture.messages
      .filter((item) => item.to === email && item.subject.startsWith('Reset'))
      .at(-1)!;
    const link = new URL(message.text);
    const redirect = await fixture.app.inject({
      url: link.pathname + link.search,
      headers: fixture.headers,
    });
    expect(redirect.statusCode).toBe(302);
    const token = new URL(String(redirect.headers.location)).searchParams.get(
      'token',
    );
    expect(token).toBeTruthy();
    const newPassword = 'A-new-local-password-72!';
    const reset = () =>
      fixture.app.inject({
        method: 'POST',
        url: '/api/auth/reset-password',
        headers: fixture.headers,
        payload: { token, newPassword },
      });
    expect((await reset()).statusCode).toBe(200);
    expect((await reset()).statusCode).toBe(400);
    expect(
      (
        await fixture.app.inject({
          url: '/api/v1/session',
          headers: { cookie },
        })
      ).json().user,
    ).toBeNull();
    expect((await fixture.login(email)).statusCode).toBe(401);
    expect((await fixture.login(email, newPassword)).statusCode).toBe(200);
  });
  it('rejects cross-origin authentication and untrusted callback URLs', async () => {
    const result = await fixture.app.inject({
      method: 'POST',
      url: '/api/auth/sign-in/email',
      headers: { origin: 'https://attacker.example' },
      payload: { email: 'verify@example.test', password: testPassword },
    });
    expect(result.statusCode).toBe(403);
    const callback = await fixture.app.inject({
      method: 'POST',
      url: '/api/auth/request-password-reset',
      headers: fixture.headers,
      payload: {
        email: 'reset@example.test',
        redirectTo: 'https://attacker.example/steal',
      },
    });
    expect(callback.statusCode).toBe(403);
    expect((await fixture.app.inject('/api/v1/auth/config')).json()).toEqual({
      googleEnabled: false,
    });
  });
  it('can resend verification after local email delivery fails without duplicating an account', async () => {
    const email = 'retry@example.test';
    fixture.setMailFailure(true);
    expect((await fixture.signUp(email)).statusCode).toBe(200);
    fixture.setMailFailure(false);
    const result = await fixture.app.inject({
      method: 'POST',
      url: '/api/auth/send-verification-email',
      headers: fixture.headers,
      payload: { email, callbackURL: '/sign-in' },
    });
    expect(result.statusCode, result.body).toBe(200);
    expect((await fixture.verify(email)).statusCode).toBe(302);
    expect((await fixture.login(email)).statusCode).toBe(200);
    expect(
      (
        await fixture.database.db.execute(
          sql`select count(*)::integer as count from identity_users where email = ${email}`,
        )
      ).rows,
    ).toEqual([{ count: 1 }]);
  });
  it('rejects expired database sessions', async () => {
    const cookie = await fixture.user('expiry@example.test');
    await fixture.database.db.execute(
      sql`update identity_sessions set expires_at = now() - interval '1 minute' where user_id = (select id from identity_users where email = 'expiry@example.test')`,
    );
    expect(
      (
        await fixture.app.inject({
          url: '/api/v1/session',
          headers: { cookie },
        })
      ).json().user,
    ).toBeNull();
  });
});
