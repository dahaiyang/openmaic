'use client';

/**
 * Sign in or register (this fork's account mode, `HOST_ACCOUNTS_ENABLED`).
 *
 * The proxy sends every signed-out request here with the path it wanted in
 * `next`, so the page reads that parameter itself and returns there once the
 * session cookie is set. It reads it from `window.location.search` in an
 * effect rather than through `useSearchParams`, which would need a Suspense
 * boundary around the whole page.
 *
 * The workspace's own entries (the mistake book among them) live behind this
 * page: nothing here links to them.
 */

import { useCallback, useEffect, useState } from 'react';
import { ArrowRight, LoaderCircle, ShieldCheck } from 'lucide-react';

import { useI18n } from '@/lib/hooks/use-i18n';

/** Where to go once signed in: a local path only, never an absolute URL. */
function safeNext(raw: string | null): string {
  if (!raw || !raw.startsWith('/') || raw.startsWith('//') || /[\\\t\r\n]/.test(raw)) return '/';
  try {
    if (new URL(raw, 'https://localhost').pathname.startsWith('//')) return '/';
  } catch {
    return '/';
  }
  return raw;
}

type Mode = 'login' | 'register';

const COPY = {
  zh: {
    subtitle: '登录后使用你的课程与错题集',
    login: '登录',
    register: '注册',
    email: '邮箱',
    password: '密码',
    passwordHint: '密码 8-200 位',
    submitLogin: '登录',
    submitRegister: '创建账号',
    invalidEmail: '请输入有效的邮箱地址',
    shortPassword: '密码至少 8 位',
    emailTaken: '该邮箱已注册，请直接登录',
    badCredential: '邮箱或密码不正确',
    rateLimited: '尝试过于频繁，请稍后再试',
    failed: '出错了，请稍后重试',
  },
  en: {
    subtitle: 'Sign in to reach your courses and mistake book',
    login: 'Sign in',
    register: 'Register',
    email: 'Email',
    password: 'Password',
    passwordHint: '8-200 characters',
    submitLogin: 'Sign in',
    submitRegister: 'Create account',
    invalidEmail: 'Enter a valid email address',
    shortPassword: 'Password must be at least 8 characters',
    emailTaken: 'That email already has an account — sign in instead',
    badCredential: 'Incorrect email or password',
    rateLimited: 'Too many attempts. Try again in a minute',
    failed: 'Something went wrong. Please try again',
  },
} as const;

export default function LoginPage() {
  const { locale } = useI18n();
  const copy = COPY[locale.startsWith('zh') ? 'zh' : 'en'];

  const [next, setNext] = useState('/');
  const [mode, setMode] = useState<Mode>('login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);
  // Until the session check answers, neither the form nor a redirect is shown:
  // a browser that is already signed in should not see a sign-in form flash.
  const [checking, setChecking] = useState(true);

  useEffect(() => {
    const destination = safeNext(new URLSearchParams(window.location.search).get('next'));
    setNext(destination);
    let cancelled = false;
    void (async () => {
      try {
        const response = await fetch('/api/auth/me', { cache: 'no-store' });
        const body = (await response.json()) as { signedIn?: boolean };
        if (!cancelled && body?.signedIn) {
          window.location.href = destination;
          return;
        }
      } catch {
        // Offline or a server error: show the form and let the submit report it.
      }
      if (!cancelled) setChecking(false);
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const messageFor = useCallback(
    (errorCode: string | undefined) => {
      if (errorCode === 'EMAIL_TAKEN') return copy.emailTaken;
      if (errorCode === 'INVALID_CREDENTIAL') return copy.badCredential;
      if (errorCode === 'RATE_LIMITED') return copy.rateLimited;
      if (errorCode === 'INVALID_REQUEST') return copy.invalidEmail;
      return copy.failed;
    },
    [copy],
  );

  async function handleSubmit(event: React.FormEvent) {
    event.preventDefault();
    if (submitting) return;
    if (!/^[^\s@]+@[^\s@.]+(\.[^\s@.]+)+$/.test(email.trim())) {
      setError(copy.invalidEmail);
      return;
    }
    if (password.length < 8) {
      setError(copy.shortPassword);
      return;
    }
    setError('');
    setSubmitting(true);
    try {
      const response = await fetch(`/api/auth/${mode}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: email.trim(), password }),
      });
      if (response.ok) {
        window.location.href = next;
        return;
      }
      const body = (await response.json().catch(() => ({}))) as { errorCode?: string };
      setError(messageFor(body?.errorCode));
    } catch {
      setError(copy.failed);
    } finally {
      setSubmitting(false);
    }
  }

  function switchMode(target: Mode) {
    setMode(target);
    setError('');
  }

  return (
    <div className="relative flex min-h-dvh items-center justify-center overflow-hidden bg-background px-4">
      <div
        className="pointer-events-none absolute inset-0 opacity-30 dark:opacity-20"
        style={{
          backgroundImage: `
            radial-gradient(ellipse 80% 60% at 20% 40%, var(--primary) 0%, transparent 60%),
            radial-gradient(ellipse 60% 80% at 80% 20%, oklch(0.6 0.15 280) 0%, transparent 50%),
            radial-gradient(ellipse 50% 50% at 60% 80%, oklch(0.5 0.12 300) 0%, transparent 50%)
          `,
        }}
      />
      <div className="relative z-10 w-full max-w-sm">
        <div className="rounded-2xl border border-border/50 bg-card/80 p-8 shadow-xl shadow-black/5 backdrop-blur-xl dark:bg-card/60 dark:shadow-black/20">
          <div className="mx-auto mb-6 flex h-14 w-14 items-center justify-center rounded-full bg-primary/10">
            <ShieldCheck className="h-7 w-7 text-primary" strokeWidth={1.5} />
          </div>
          <h1 className="mb-1 text-center text-lg font-semibold tracking-tight text-foreground">
            OpenMAIC
          </h1>
          <p className="mb-6 text-center text-sm text-muted-foreground">{copy.subtitle}</p>

          <div className="mb-5 grid grid-cols-2 gap-1 rounded-xl bg-muted/50 p-1">
            {(['login', 'register'] as const).map((target) => (
              <button
                key={target}
                type="button"
                onClick={() => switchMode(target)}
                aria-pressed={mode === target}
                className={`rounded-lg px-3 py-2 text-sm transition-colors ${
                  mode === target
                    ? 'bg-background text-foreground shadow-sm'
                    : 'text-muted-foreground hover:text-foreground'
                }`}
              >
                {target === 'login' ? copy.login : copy.register}
              </button>
            ))}
          </div>

          <form onSubmit={handleSubmit} className="space-y-3">
            <input
              type="email"
              name="email"
              autoComplete="email"
              placeholder={copy.email}
              value={email}
              onChange={(event) => {
                setEmail(event.target.value);
                if (error) setError('');
              }}
              disabled={checking || submitting}
              className="w-full rounded-xl border border-border/60 bg-background/60 px-4 py-3 text-sm outline-none transition-all duration-200 placeholder:text-muted-foreground/50 focus:border-primary/40 focus:ring-2 focus:ring-primary/10"
            />
            <input
              type="password"
              name="password"
              autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
              placeholder={copy.password}
              value={password}
              onChange={(event) => {
                setPassword(event.target.value);
                if (error) setError('');
              }}
              disabled={checking || submitting}
              className="w-full rounded-xl border border-border/60 bg-background/60 px-4 py-3 text-sm outline-none transition-all duration-200 placeholder:text-muted-foreground/50 focus:border-primary/40 focus:ring-2 focus:ring-primary/10"
            />
            {mode === 'register' ? (
              <p className="px-1 text-xs text-muted-foreground">{copy.passwordHint}</p>
            ) : null}

            <button
              type="submit"
              disabled={checking || submitting || !email || !password}
              className={`flex w-full items-center justify-center gap-2 rounded-xl px-4 py-3 text-sm font-medium transition-all duration-200 ${
                checking || submitting || !email || !password
                  ? 'cursor-default bg-muted text-muted-foreground/60'
                  : 'cursor-pointer bg-primary text-primary-foreground hover:opacity-90'
              }`}
            >
              {submitting || checking ? (
                <LoaderCircle className="h-4 w-4 animate-spin" />
              ) : (
                <>
                  <span>{mode === 'login' ? copy.submitLogin : copy.submitRegister}</span>
                  <ArrowRight className="h-4 w-4" />
                </>
              )}
            </button>

            {error ? <p className="text-center text-sm text-destructive">{error}</p> : null}
          </form>
        </div>
      </div>
    </div>
  );
}
