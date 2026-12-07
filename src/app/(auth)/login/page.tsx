'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { resetClientSocket } from '@/lib/socket-client';
import { Trophy, Shield, ArrowRight, AlertCircle, Loader2 } from 'lucide-react';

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
    <div className="min-h-[80vh] flex items-center justify-center px-4 py-12">
      <div className="max-w-md w-full bg-arena-card border border-arena-cardBorder rounded-2xl p-8 shadow-card-depth relative">
        <div className="w-12 h-12 rounded-xl bg-gradient-to-tr from-arena-cyan to-arena-green flex items-center justify-center p-[2px] mb-6 shadow-cyan-glow mx-auto">
          <div className="w-full h-full bg-arena-dark rounded-[10px] flex items-center justify-center">
            <Trophy className="w-6 h-6 text-arena-cyan" />
          </div>
        </div>

        <h2 className="text-2xl font-black text-white text-center uppercase font-display tracking-wide">
          SIGN IN TO ARENA
        </h2>
        <p className="text-xs text-arena-muted text-center mt-1">
          Enter your football credentials to manage your bids & squads
        </p>

        {error && (
          <div className="mt-6 p-3 rounded-lg bg-arena-rose/10 border border-arena-rose/30 flex items-center gap-2 text-arena-rose text-xs">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>{error}</span>
          </div>
        )}

        <form onSubmit={handleSubmit} className="mt-6 space-y-4">
          <div>
            <label className="block text-xs font-semibold text-arena-muted uppercase tracking-wider mb-1.5">
              Email or Username
            </label>
            <input
              type="text"
              required
              value={identifier}
              onChange={(e) => setIdentifier(e.target.value)}
              placeholder="e.g. manager7 or manager@arena.com"
              className="w-full px-4 py-2.5 rounded-lg bg-arena-surface border border-arena-cardBorder text-white text-sm focus:outline-none focus:border-arena-cyan transition-colors"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-arena-muted uppercase tracking-wider mb-1.5">
              Password
            </label>
            <input
              type="password"
              required
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="••••••••"
              className="w-full px-4 py-2.5 rounded-lg bg-arena-surface border border-arena-cardBorder text-white text-sm focus:outline-none focus:border-arena-cyan transition-colors"
            />
          </div>

          <button
            type="submit"
            disabled={loading}
            className="w-full mt-2 py-3 px-4 rounded-xl bg-arena-cyan text-arena-dark font-black text-sm uppercase tracking-wider hover:bg-white transition-all shadow-cyan-glow flex items-center justify-center gap-2 disabled:opacity-50"
          >
            {loading ? <Loader2 className="w-4 h-4 animate-spin" /> : <span>Sign In</span>}
          </button>
        </form>

        <p className="text-xs text-center text-arena-muted mt-6">
          Don&apos;t have an account yet?{' '}
          <Link href="/register" className="text-arena-cyan hover:underline font-bold">
            Create Free Account
          </Link>
        </p>
      </div>
    </div>
  );
}
