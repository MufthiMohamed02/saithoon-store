'use client';
import { useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { clientApi } from '../lib/client-api';

type Mode = 'sign-in' | 'sign-up' | 'forgot-password' | 'reset-password';
const titles = {
  'sign-in': 'Welcome back.',
  'sign-up': 'Make yourself at home.',
  'forgot-password': 'Let’s get you back in.',
  'reset-password': 'A fresh start.',
};
export function AuthForm({ mode, token = '' }: { mode: Mode; token?: string }) {
  const [message, setMessage] = useState('');
  const router = useRouter();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [googleEnabled, setGoogleEnabled] = useState(false);
  useEffect(() => {
    void clientApi<{ googleEnabled: boolean }>('/api/v1/auth/config')
      .then((data) => setGoogleEnabled(data.googleEnabled))
      .catch(() => {});
  }, []);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError('');
    setMessage('');
    const form = new FormData(event.currentTarget);
    const email = String(form.get('email') ?? '');
    const password = String(form.get('password') ?? '');
    try {
      if (mode === 'sign-in') {
        await clientApi('/api/auth/sign-in/email', {
          method: 'POST',
          body: JSON.stringify({ email, password }),
        });
        await clientApi('/api/v1/cart/merge', { method: 'POST', body: '{}' });
        router.push('/account');
        router.refresh();
      }
      if (mode === 'sign-up') {
        await clientApi('/api/auth/sign-up/email', {
          method: 'POST',
          body: JSON.stringify({
            email,
            password,
            name: form.get('name'),
            callbackURL: '/sign-in?verified=1',
          }),
        });
        setMessage(
          'Check your verification email, then sign in. Local demo emails are captured on this computer.',
        );
      }
      if (mode === 'forgot-password') {
        await clientApi('/api/auth/request-password-reset', {
          method: 'POST',
          body: JSON.stringify({
            email,
            redirectTo: `${window.location.origin}/reset-password`,
          }),
        });
        setMessage(
          'If that address has an account, a password reset email is on its way.',
        );
      }
      if (mode === 'reset-password') {
        if (!token) throw new Error('Open a valid password reset link first.');
        await clientApi('/api/auth/reset-password', {
          method: 'POST',
          body: JSON.stringify({ token, newPassword: password }),
        });
        setMessage('Your password has been reset. You can now sign in.');
      }
    } catch (error) {
      setError(error instanceof Error ? error.message : 'Please try again.');
    } finally {
      setBusy(false);
    }
  }
  async function google() {
    setError('');
    setBusy(true);
    try {
      const result = await clientApi<{ url?: string }>(
        '/api/auth/sign-in/social',
        {
          method: 'POST',
          body: JSON.stringify({ provider: 'google', callbackURL: '/account' }),
        },
      );
      if (result.url) window.location.assign(result.url);
    } catch (error) {
      setError(
        error instanceof Error
          ? error.message
          : 'Unable to continue with Google.',
      );
      setBusy(false);
    }
  }
  return (
    <section className="auth-card">
      <p className="eyebrow">Your Saithoon account</p>
      <h1>{titles[mode]}</h1>
      <p className="muted">
        {mode === 'sign-up'
          ? 'Create an account with your email address.'
          : mode === 'sign-in'
            ? 'Sign in to your little corner of the store.'
            : 'Keep your account safe with a new password.'}
      </p>
      <form onSubmit={submit}>
        {mode === 'sign-up' && (
          <label>
            Your name
            <input name="name" autoComplete="name" required maxLength={80} />
          </label>
        )}
        {mode !== 'reset-password' && (
          <label>
            Email address
            <input
              name="email"
              type="email"
              autoComplete="email"
              required
              maxLength={254}
            />
          </label>
        )}
        {mode !== 'forgot-password' && (
          <label>
            Password
            <input
              name="password"
              type="password"
              autoComplete={
                mode === 'sign-in' ? 'current-password' : 'new-password'
              }
              required
              minLength={mode === 'sign-in' ? 1 : 12}
              maxLength={128}
            />
            {mode !== 'sign-in' && (
              <span className="small muted">At least 12 characters.</span>
            )}
          </label>
        )}
        {error && (
          <p className="form-error" role="alert">
            {error}
          </p>
        )}
        {message && (
          <p className="form-success" role="status">
            {message}
          </p>
        )}
        <button className="button" disabled={busy} type="submit">
          {busy
            ? 'Please wait…'
            : mode === 'sign-in'
              ? 'Sign in'
              : mode === 'sign-up'
                ? 'Create account'
                : mode === 'forgot-password'
                  ? 'Send reset link'
                  : 'Reset password'}
        </button>
      </form>
      {mode === 'sign-in' && (
        <>
          <Link href="/forgot-password" className="clear-link">
            Forgot your password?
          </Link>
          {googleEnabled && (
            <button
              className="button secondary"
              disabled={busy}
              onClick={google}
            >
              Continue with Google
            </button>
          )}
          <p className="auth-switch">
            New here? <Link href="/sign-up">Create an account</Link>
          </p>
        </>
      )}
      {mode !== 'sign-in' && (
        <p className="auth-switch">
          <Link href="/sign-in">Back to sign in</Link>
        </p>
      )}
    </section>
  );
}
