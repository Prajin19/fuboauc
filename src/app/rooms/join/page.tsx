'use client';

import React, { useState } from 'react';
import { useRouter } from 'next/navigation';
import { KeyRound, ArrowRight, AlertCircle, Loader2, ShieldCheck } from 'lucide-react';
import Link from 'next/link';

export default function JoinRoomPage() {
  const router = useRouter();
  const [code, setCode] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const handleJoin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!code.trim()) return;

    setError(null);
    setLoading(true);

    try {
      const cleanCode = code.trim().toUpperCase();
      const res = await fetch(`/api/rooms/${cleanCode}/join`, {
        method: 'POST',
      });

      const data = await res.json();
      if (!res.ok || !data.success) {
        throw new Error(data.error || 'Failed to join arena');
      }

      router.push(`/rooms/${cleanCode}`);
    } catch (err: any) {
      setError(err.message || 'Invalid room invitation code');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-[75vh] flex items-center justify-center px-4 py-12">
      <div className="max-w-md w-full bg-arena-card border border-arena-cardBorder rounded-2xl p-8 shadow-card-depth relative">
        <div className="w-12 h-12 rounded-xl bg-gradient-to-tr from-arena-cyan to-arena-green flex items-center justify-center p-[2px] mb-6 shadow-cyan-glow mx-auto">
          <div className="w-full h-full bg-arena-dark rounded-[10px] flex items-center justify-center">
            <KeyRound className="w-6 h-6 text-arena-cyan" />
          </div>
        </div>

        <h2 className="text-2xl font-black text-white text-center uppercase font-display tracking-wide">
          JOIN PRIVATE ARENA
        </h2>
        <p className="text-xs text-arena-muted text-center mt-1">
          Enter the 6-character room invitation code provided by the administrator
        </p>

        {error && (
          <div className="mt-6 p-3 rounded-lg bg-arena-rose/10 border border-arena-rose/30 flex items-center gap-2 text-arena-rose text-xs">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>{error}</span>
          </div>
        )}

        <form onSubmit={handleJoin} className="mt-6 space-y-4">
          <div>
            <label className="block text-xs font-semibold text-arena-muted uppercase tracking-wider mb-1.5">
              Room Invitation Code
            </label>
            <input
              type="text"
              required
              maxLength={8}
              value={code}
              onChange={(e) => setCode(e.target.value.toUpperCase())}
              placeholder="e.g. 7X9K2P"
              className="w-full px-4 py-3 text-center text-xl font-mono font-bold tracking-widest rounded-xl bg-arena-surface border border-arena-cardBorder text-arena-cyan focus:outline-none focus:border-arena-cyan transition-colors uppercase"
            />
          </div>

          <button
            type="submit"
            disabled={loading || !code.trim()}
            className="w-full py-3 px-4 rounded-xl bg-arena-cyan text-arena-dark font-black text-xs uppercase tracking-wider hover:bg-white transition-all shadow-cyan-glow flex items-center justify-center gap-2 disabled:opacity-50"
          >
            {loading ? <Loader2 className="w-4 h-4 animate-spin" /> : <span>Verify & Join Room</span>}
          </button>
        </form>

        <div className="mt-6 pt-6 border-t border-arena-cardBorder/60 flex items-center justify-between text-xs text-arena-muted">
          <span>Looking for public games?</span>
          <Link href="/rooms/browse" className="text-arena-cyan hover:underline font-bold">
            Browse Directory
          </Link>
        </div>
      </div>
    </div>
  );
}
