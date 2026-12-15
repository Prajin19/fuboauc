'use client';

import React, { useState } from 'react';
import { useRouter } from 'next/navigation';
import { Mark, Alert, Spinner } from '@/components/icons';
import Link from 'next/link';
import { AuthSide } from '@/components/ui/AuthSide';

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
    <div className="min-h-[75vh] grid lg:grid-cols-2">
      <AuthSide kicker="Private room" title={<>Your code,<br />your seat at<br />the table</>} facts={['Six characters from the room administrator.', 'Join, found a franchise, and ready up.', 'The auction starts when every team is ready.']} />
      <div className="flex items-center justify-center px-4 py-12">
      <div className="max-w-md w-full relative border-t-4 border-ink pt-8 animate-rise">
        <div className="w-10 h-10 bg-arena-green flex items-center justify-center mb-6 notch lg:hidden" style={{ ['--notch' as string]: '10px' }}>
          <div className="flex items-center justify-center">
            <Mark className="w-6 h-6 text-white" />
          </div>
        </div>

        <h2 className="font-display text-5xl leading-[0.9] tracking-wide text-ink">
          JOIN PRIVATE ARENA
        </h2>
        <p className="text-sm text-arena-muted mt-2">
          Enter the 6-character room invitation code provided by the administrator
        </p>

        {error && (
          <div className="mt-6 p-3 border-l-4 border-arena-rose bg-arena-rose/5 flex items-center gap-2 text-arena-rose text-xs">
            <Alert className="w-4 h-4 shrink-0" />
            <span>{error}</span>
          </div>
        )}

        <form onSubmit={handleJoin} className="mt-6 space-y-4">
          <div>
            <label className="block text-xs font-semibold text-arena-muted uppercase tracking-[0.12em] font-cond mb-1.5">
              Room Invitation Code
            </label>
            <input
              type="text"
              required
              maxLength={8}
              value={code}
              onChange={(e) => setCode(e.target.value.toUpperCase())}
              placeholder="e.g. 7X9K2P"
              className="w-full px-4 py-3 text-center text-xl font-cond font-bold tracking-widest rounded-full bg-arena-surface border border-arena-cardBorder text-arena-cyan focus:outline-none focus:border-ink transition-colors uppercase"
            />
          </div>

          <button
            type="submit"
            disabled={loading || !code.trim()}
            className="w-full py-3 px-4 rounded-full bg-arena-green text-white font-bold text-base uppercase tracking-[0.12em] font-cond hover:bg-arena-green-hover transition-colors press flex items-center justify-center gap-2 disabled:opacity-50"
          >
            {loading ? <Spinner className="w-4 h-4 animate-spin" /> : <span>Verify & Join Room</span>}
          </button>
        </form>

        <div className="mt-6 pt-6 border-t border-arena-cardBorder/60 flex items-center justify-between text-xs text-arena-muted">
          <span>Looking for public games?</span>
          <Link href="/rooms/browse" className="text-arena-green hover:underline font-bold">
            Browse Directory
          </Link>
        </div>
      </div>
      </div>
    </div>
  );
}
