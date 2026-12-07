'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { resetClientSocket } from '@/lib/socket-client';
import { Trophy, AlertCircle, Loader2 } from 'lucide-react';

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
    <div className="min-h-[85vh] flex items-center justify-center px-4 py-12">
      <div className="max-w-md w-full bg-arena-card border border-arena-cardBorder rounded-2xl p-8 shadow-card-depth relative">
        <div className="w-12 h-12 rounded-xl bg-gradient-to-tr from-arena-cyan to-arena-green flex items-center justify-center p-[2px] mb-6 shadow-cyan-glow mx-auto">
          <div className="w-full h-full bg-arena-dark rounded-[10px] flex items-center justify-center">
            <Trophy className="w-6 h-6 text-arena-cyan" />
          </div>
        </div>

        <h2 className="text-2xl font-black text-white text-center uppercase font-display tracking-wide">
          CREATE ARENA ACCOUNT
        </h2>
        <p className="text-xs text-arena-muted text-center mt-1">
          Join the platform and launch your auction franchise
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
              Email Address
            </label>
            <input
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="manager@arena.com"
              className="w-full px-4 py-2.5 rounded-lg bg-arena-surface border border-arena-cardBorder text-white text-sm focus:outline-none focus:border-arena-cyan transition-colors"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-arena-muted uppercase tracking-wider mb-1.5">
              Username (Unique)
            </label>
            <input
              type="text"
              required
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              placeholder="e.g. PepGuardiola"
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
              placeholder="At least 6 characters"
              className="w-full px-4 py-2.5 rounded-lg bg-arena-surface border border-arena-cardBorder text-white text-sm focus:outline-none focus:border-arena-cyan transition-colors"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-arena-muted uppercase tracking-wider mb-1.5">
              Short Bio (Optional)
            </label>
            <input
              type="text"
              value={bio}
              onChange={(e) => setBio(e.target.value)}
              placeholder="Tactical visionary & squad builder"
              className="w-full px-4 py-2.5 rounded-lg bg-arena-surface border border-arena-cardBorder text-white text-sm focus:outline-none focus:border-arena-cyan transition-colors"
            />
          </div>

          <button
            type="submit"
            disabled={loading}
            className="w-full mt-2 py-3 px-4 rounded-xl bg-gradient-to-r from-arena-cyan to-arena-green text-arena-dark font-black text-sm uppercase tracking-wider hover:opacity-95 transition-all shadow-cyan-glow flex items-center justify-center gap-2 disabled:opacity-50"
          >
            {loading ? <Loader2 className="w-4 h-4 animate-spin" /> : <span>Register & Enter</span>}
          </button>
        </form>

        <p className="text-xs text-center text-arena-muted mt-6">
          Already have an account?{' '}
          <Link href="/login" className="text-arena-cyan hover:underline font-bold">
            Sign In Here
          </Link>
        </p>
      </div>
    </div>
  );
}
