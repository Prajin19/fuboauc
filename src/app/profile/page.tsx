'use client';

import React, { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { User, AlertCircle, CheckCircle2, Loader2, Save } from 'lucide-react';

export default function ProfilePage() {
  const router = useRouter();
  const [currentUser, setCurrentUser] = useState<any>(null);
  const [username, setUsername] = useState('');
  const [avatarUrl, setAvatarUrl] = useState('');
  const [bio, setBio] = useState('');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  useEffect(() => {
    fetch('/api/auth/me')
      .then((res) => {
        if (!res.ok) {
          router.push('/login');
          return null;
        }
        return res.json();
      })
      .then((data) => {
        if (data && data.success && data.user) {
          setCurrentUser(data.user);
          setUsername(data.user.username);
          setAvatarUrl(data.user.avatarUrl || '');
          setBio(data.user.bio || '');
        }
      })
      .catch(() => router.push('/login'))
      .finally(() => setLoading(false));
  }, [router]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setMessage(null);

    try {
      const res = await fetch('/api/users/profile', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username, avatarUrl, bio }),
      });

      const data = await res.json();
      if (!res.ok || !data.success) {
        throw new Error(data.error || 'Failed to update profile');
      }

      setCurrentUser(data.user);
      setMessage({ type: 'success', text: 'Profile updated successfully!' });
    } catch (err: any) {
      setMessage({ type: 'error', text: err.message || 'Error updating profile' });
    } finally {
      setSaving(false);
    }
  };

  if (loading) {
    return (
      <div className="min-h-[60vh] flex items-center justify-center">
        <Loader2 className="w-8 h-8 text-arena-cyan animate-spin" />
      </div>
    );
  }

  return (
    <div className="max-w-2xl mx-auto px-4 py-12">
      <div className="bg-arena-card border border-arena-cardBorder rounded-2xl p-8 shadow-card-depth">
        <div className="flex items-center space-x-4 mb-8 pb-6 border-b border-arena-cardBorder">
          <div className="w-16 h-16 rounded-2xl bg-gradient-to-tr from-arena-cyan to-arena-green p-[2px] shadow-cyan-glow">
            <div className="w-full h-full bg-arena-dark rounded-[14px] flex items-center justify-center text-xl font-black text-arena-cyan">
              {currentUser?.username?.substring(0, 2).toUpperCase()}
            </div>
          </div>
          <div>
            <h1 className="text-2xl font-black text-white font-display uppercase">MANAGER PROFILE</h1>
            <p className="text-xs text-arena-muted">Account Email: {currentUser?.email}</p>
          </div>
        </div>

        {message && (
          <div
            className={`mb-6 p-4 rounded-xl flex items-center gap-2 text-xs font-semibold ${
              message.type === 'success'
                ? 'bg-arena-green/10 border border-arena-green/30 text-arena-green'
                : 'bg-arena-rose/10 border border-arena-rose/30 text-arena-rose'
            }`}
          >
            {message.type === 'success' ? (
              <CheckCircle2 className="w-4 h-4 shrink-0" />
            ) : (
              <AlertCircle className="w-4 h-4 shrink-0" />
            )}
            <span>{message.text}</span>
          </div>
        )}

        <form onSubmit={handleSave} className="space-y-5">
          <div>
            <label className="block text-xs font-semibold text-arena-muted uppercase tracking-wider mb-1.5">
              Username
            </label>
            <input
              type="text"
              required
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              className="w-full px-4 py-2.5 rounded-lg bg-arena-surface border border-arena-cardBorder text-white text-sm focus:outline-none focus:border-arena-cyan"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-arena-muted uppercase tracking-wider mb-1.5">
              Avatar Image URL (Optional)
            </label>
            <input
              type="text"
              value={avatarUrl}
              onChange={(e) => setAvatarUrl(e.target.value)}
              placeholder="https://..."
              className="w-full px-4 py-2.5 rounded-lg bg-arena-surface border border-arena-cardBorder text-white text-sm focus:outline-none focus:border-arena-cyan"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-arena-muted uppercase tracking-wider mb-1.5">
              Tactical Bio
            </label>
            <textarea
              rows={3}
              value={bio}
              onChange={(e) => setBio(e.target.value)}
              placeholder="Describe your managerial philosophy..."
              className="w-full px-4 py-2.5 rounded-lg bg-arena-surface border border-arena-cardBorder text-white text-sm focus:outline-none focus:border-arena-cyan"
            />
          </div>

          <button
            type="submit"
            disabled={saving}
            className="w-full py-3 rounded-xl bg-arena-cyan text-arena-dark font-black text-xs uppercase tracking-wider hover:bg-white transition-all shadow-cyan-glow flex items-center justify-center gap-2 disabled:opacity-50"
          >
            {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
            <span>Save Profile</span>
          </button>
        </form>
      </div>
    </div>
  );
}
