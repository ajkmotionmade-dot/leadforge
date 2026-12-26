import { useState, type FormEvent } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { post } from '../lib/api';
import { ErrorBox, Spinner } from '../components/ui';

export function AuthScreen({ mode }: { mode: 'setup' | 'login' }) {
  const qc = useQueryClient();
  const [username, setUsername] = useState(mode === 'setup' ? 'AJ' : '');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    if (mode === 'setup' && password !== confirm) {
      setError(new Error('The two passwords do not match'));
      return;
    }
    setBusy(true);
    try {
      await post(mode === 'setup' ? '/auth/setup' : '/auth/login', { username, password });
      await qc.invalidateQueries({ queryKey: ['auth'] });
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex min-h-full items-center justify-center px-4 py-10">
      <div className="w-full max-w-sm">
        <div className="mb-8 flex items-center justify-center gap-3">
          <Logo />
          <span className="text-xl font-semibold tracking-tight">LeadForge</span>
        </div>
        <form onSubmit={submit} className="card space-y-4 p-6">
          <div>
            <h1 className="text-lg font-semibold">{mode === 'setup' ? 'Create your account' : 'Welcome back'}</h1>
            <p className="mt-1 text-sm text-ink-400">
              {mode === 'setup'
                ? 'First time here. Pick a username and password — only this account can open LeadForge.'
                : 'Log in to see your leads.'}
            </p>
          </div>
          <div>
            <label className="label" htmlFor="username">Username</label>
            <input id="username" className="input" autoComplete="username" value={username} onChange={(e) => setUsername(e.target.value)} required />
          </div>
          <div>
            <label className="label" htmlFor="password">Password</label>
            <input
              id="password"
              type="password"
              className="input"
              autoComplete={mode === 'setup' ? 'new-password' : 'current-password'}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              minLength={mode === 'setup' ? 8 : undefined}
              required
            />
          </div>
          {mode === 'setup' && (
            <div>
              <label className="label" htmlFor="confirm">Confirm password</label>
              <input id="confirm" type="password" className="input" autoComplete="new-password" value={confirm} onChange={(e) => setConfirm(e.target.value)} required />
              <p className="mt-1.5 text-xs text-ink-400">At least 8 characters.</p>
            </div>
          )}
          {error != null && <ErrorBox error={error} />}
          <button className="btn-primary w-full" disabled={busy}>
            {busy && <Spinner />}
            {mode === 'setup' ? 'Create account' : 'Log in'}
          </button>
        </form>
      </div>
    </div>
  );
}

export function Logo({ className = 'h-8 w-8' }: { className?: string }) {
  return (
    <svg viewBox="0 0 32 32" className={className} aria-hidden>
      <rect width="32" height="32" rx="8" fill="#f59e0b" />
      <path d="M9 8h4v12h9v4H9z" fill="#0b0d12" />
    </svg>
  );
}
