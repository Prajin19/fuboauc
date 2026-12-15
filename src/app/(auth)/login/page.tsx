'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { AuthSide } from '@/components/ui/AuthSide';
import { useRouter } from 'next/navigation';
import { resetClientSocket } from '@/lib/socket-client';
import { Mark, Alert, Spinner } from '@/components/icons';

export default function LoginPage() {
  const router = useRouter();
  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setLoading(true);

    try {
      const res = await fetch('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ identifier, password }),
      });

      const data = await res.json();
      if (!res.ok || !data.success) {
        throw new Error(data.error || 'Login failed');
      }

      // Ensure live connections re-authenticate with the new session cookie.
      resetClientSocket();
      router.push('/dashboard');
      router.refresh();
    } catch (err: any) {
      setError(err.message || 'Something went wrong');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-[80vh] grid lg:grid-cols-2">
      <AuthSide kicker="Matchday access" title={<>Back to<br />the auction<br />room</>} facts={['Your rooms, squads and bids are waiting.', 'Live auctions run on a shared server clock.', 'Trade, pick your eleven, and play the tournament.']} />
      <div className="flex items-center justify-center px-4 py-12">
      <div className="max-w-md w-full relative border-t-4 border-ink pt-8 animate-rise">
        <div className="w-10 h-10 bg-arena-green flex items-center justify-center mb-6 notch lg:hidden" style={{ ['--notch' as string]: '10px' }}>
          <div className="flex items-center justify-center">
            <Mark className="w-6 h-6 text-white" />
          </div>
        </div>

        <h2 className="font-display text-5xl leading-[0.9] tracking-wide text-ink">
          SIGN IN TO ARENA
        </h2>
        <p className="text-sm text-arena-muted mt-2">
          Enter your football credentials to manage your bids & squads
        </p>

        {error && (
          <div className="mt-6 p-3 border-l-4 border-arena-rose bg-arena-rose/5 flex items-center gap-2 text-arena-rose text-xs">
            <Alert className="w-4 h-4 shrink-0" />
            <span>{error}</span>
          </div>
        )}

        <form onSubmit={handleSubmit} className="mt-6 space-y-4">
          <div>
            <label className="block text-xs font-semibold text-arena-muted uppercase tracking-[0.12em] font-cond mb-1.5">
              Email or Username
            </label>
            <input
              type="text"
              required
              value={identifier}
              onChange={(e) => setIdentifier(e.target.value)}
              placeholder="e.g. manager7 or manager@arena.com"
              className="w-full px-4 py-2.5 rounded-full bg-arena-surface border border-arena-cardBorder text-ink text-sm focus:outline-none focus:border-ink transition-colors"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-arena-muted uppercase tracking-[0.12em] font-cond mb-1.5">
              Password
            </label>
            <input
              type="password"
              required
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="••••••••"
              className="w-full px-4 py-2.5 rounded-full bg-arena-surface border border-arena-cardBorder text-ink text-sm focus:outline-none focus:border-ink transition-colors"
            />
          </div>

          <button
            type="submit"
            disabled={loading}
            className="w-full mt-2 py-3 px-4 rounded-full bg-arena-green text-white font-bold text-base uppercase tracking-[0.12em] font-cond hover:bg-arena-green-hover transition-colors press flex items-center justify-center gap-2 disabled:opacity-50"
          >
            {loading ? <Spinner className="w-4 h-4 animate-spin" /> : <span>Sign In</span>}
          </button>
        </form>

        <p className="text-xs text-center text-arena-muted mt-6">
          Don&apos;t have an account yet?{' '}
          <Link href="/register" className="text-arena-green hover:underline font-bold">
            Create Free Account
          </Link>
        </p>
      </div>
      </div>
    </div>
  );
}
