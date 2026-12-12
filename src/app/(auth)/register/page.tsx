'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { AuthSide } from '@/components/ui/AuthSide';
import { useRouter } from 'next/navigation';
import { resetClientSocket } from '@/lib/socket-client';
import { Mark, Alert, Spinner } from '@/components/icons';

export default function RegisterPage() {
  const router = useRouter();
  const [email, setEmail] = useState('');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [bio, setBio] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setLoading(true);

    try {
      const res = await fetch('/api/auth/register', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, username, password, bio }),
      });

      const data = await res.json();
      if (!res.ok || !data.success) {
        throw new Error(data.error || 'Registration failed');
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
    <div className="min-h-[85vh] grid lg:grid-cols-2">
      <AuthSide kicker="New manager" title={<>Build your<br />club from<br />the first bid</>} facts={['Create or join a room, solo or with friends.', 'Bid on legends and current stars, lot by lot.', 'Win the league with the eleven you put together.']} />
      <div className="flex items-center justify-center px-4 py-12">
      <div className="max-w-md w-full relative border-t-4 border-ink pt-8 animate-rise">
        <div className="w-10 h-10 bg-arena-green flex items-center justify-center mb-6 notch lg:hidden" style={{ ['--notch' as string]: '10px' }}>
          <div className="flex items-center justify-center">
            <Mark className="w-6 h-6 text-white" />
          </div>
        </div>

        <h2 className="font-display text-5xl leading-[0.9] tracking-wide text-ink">
          CREATE ARENA ACCOUNT
        </h2>
        <p className="text-sm text-arena-muted mt-2">
          Join the platform and launch your auction franchise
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
              Email Address
            </label>
            <input
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="manager@arena.com"
              className="w-full px-4 py-2.5 rounded-full bg-arena-surface border border-arena-cardBorder text-ink text-sm focus:outline-none focus:border-ink transition-colors"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-arena-muted uppercase tracking-[0.12em] font-cond mb-1.5">
              Username (Unique)
            </label>
            <input
              type="text"
              required
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              placeholder="e.g. PepGuardiola"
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
              placeholder="At least 6 characters"
              className="w-full px-4 py-2.5 rounded-full bg-arena-surface border border-arena-cardBorder text-ink text-sm focus:outline-none focus:border-ink transition-colors"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-arena-muted uppercase tracking-[0.12em] font-cond mb-1.5">
              Short Bio (Optional)
            </label>
            <input
              type="text"
              value={bio}
              onChange={(e) => setBio(e.target.value)}
              placeholder="Tactical visionary & squad builder"
              className="w-full px-4 py-2.5 rounded-full bg-arena-surface border border-arena-cardBorder text-ink text-sm focus:outline-none focus:border-ink transition-colors"
            />
          </div>

          <button
            type="submit"
            disabled={loading}
            className="w-full mt-2 py-3 px-4 rounded-full bg-arena-cyan text-arena-dark font-black text-sm uppercase tracking-[0.12em] font-cond hover:opacity-95 transition-all shadow-cyan-glow flex items-center justify-center gap-2 disabled:opacity-50"
          >
            {loading ? <Spinner className="w-4 h-4 animate-spin" /> : <span>Register & Enter</span>}
          </button>
        </form>

        <p className="text-xs text-center text-arena-muted mt-6">
          Already have an account?{' '}
          <Link href="/login" className="text-arena-green hover:underline font-bold">
            Sign In Here
          </Link>
        </p>
      </div>
      </div>
    </div>
  );
}
