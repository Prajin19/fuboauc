'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter, usePathname } from 'next/navigation';
import { Mark, LogOut, Chat, Team, Boot, Search, Plus } from '@/components/icons';
import { getClientSocket, resetClientSocket } from '@/lib/socket-client';

/** The app's sections: the bar's links on wide screens and the tab bar on phones. */
const SECTIONS = [
  { href: '/dashboard', label: 'Dashboard', short: 'Home', icon: Team, match: (p: string) => p === '/dashboard' },
  { href: '/players', label: 'Players', short: 'Players', icon: Boot, match: (p: string) => p.startsWith('/players') },
  { href: '/rooms/browse', label: 'Public Rooms', short: 'Rooms', icon: Search, match: (p: string) => p.startsWith('/rooms/browse') },
  { href: '/rooms/create', label: 'Create Room', short: 'Create', icon: Plus, match: (p: string) => p === '/rooms/create' },
  { href: '/messages', label: 'Messages', short: 'Messages', icon: Chat, match: (p: string) => p.startsWith('/messages') },
];

export default function Navbar() {
  const router = useRouter();
  const pathname = usePathname();
  const [currentUser, setCurrentUser] = useState<any>(null);
  const [unreadCount, setUnreadCount] = useState<number>(0);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    fetch('/api/auth/me')
      .then((res) => (res.ok ? res.json() : { success: false }))
      .then((data) => {
        if (data.success && data.user) {
          setCurrentUser(data.user);
        } else {
          setCurrentUser(null);
        }
      })
      .catch(() => setCurrentUser(null))
      .finally(() => setLoading(false));
  }, [pathname]);

  // Fetch and sync unread direct messages count
  useEffect(() => {
    if (!currentUser?.id) return;

    const fetchUnread = () => {
      fetch('/api/messages/unread-count')
        .then((res) => res.json())
        .then((data) => {
          if (data.success && typeof data.unreadCount === 'number') {
            setUnreadCount(data.unreadCount);
          }
        })
        .catch(() => {});
    };

    fetchUnread();

    const socket = getClientSocket();
    if (socket.connected) {
      socket.emit('join_user', currentUser.id);
    } else {
      socket.on('connect', () => {
        socket.emit('join_user', currentUser.id);
      });
    }

    const handleUnreadUpdate = (data: { totalUnread: number }) => {
      if (typeof data.totalUnread === 'number') {
        setUnreadCount(data.totalUnread);
      } else {
        fetchUnread();
      }
    };

    const handleNewMessage = (newMsg: any) => {
      if (newMsg.senderId !== currentUser.id) {
        fetchUnread();
      }
    };

    socket.on('dm:unread-updated', handleUnreadUpdate);
    socket.on('dm:new-message', handleNewMessage);

    const interval = setInterval(fetchUnread, 30000);

    return () => {
      socket.off('dm:unread-updated', handleUnreadUpdate);
      socket.off('dm:new-message', handleNewMessage);
      clearInterval(interval);
    };
  }, [currentUser?.id, pathname]);

  const handleLogout = async () => {
    try {
      await fetch('/api/auth/logout', { method: 'POST' });
      // Drop the authenticated socket; the next sign-in creates a new handshake.
      resetClientSocket();
      setCurrentUser(null);
      router.push('/login');
      router.refresh();
    } catch (err) {
      console.error('Logout error', err);
    }
  };

  const unreadBadge = (className: string) =>
    unreadCount > 0 ? (
      <span
        className={`min-w-[16px] h-4 px-1 rounded-full bg-arena-green text-white text-[11px] font-bold font-cond flex items-center justify-center ${className}`}
      >
        {unreadCount > 9 ? '9+' : unreadCount}
      </span>
    ) : null;

  return (
    <>
      <header className="slot-nav sticky top-0 z-50 bg-ink text-white border-b border-white/10">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 h-14 flex items-stretch justify-between gap-4">
          {/* Brand */}
          <Link href="/" className="flex items-center gap-2.5 group shrink-0" aria-label="Auction Arena home">
            <span className="slot-on-nav relative w-8 h-8 bg-arena-green flex items-center justify-center notch" style={{ ['--notch' as string]: '8px' }}>
              <Mark className="w-5 h-5 text-white transition-transform duration-300 group-hover:-rotate-6" />
            </span>
            <span className="leading-none">
              <span className="block font-display text-[22px] tracking-wide whitespace-nowrap">Auction Arena</span>
              <span className="hidden sm:block font-cond text-[11px] font-semibold uppercase tracking-[0.22em] text-white/45 -mt-0.5">
                Fantasy Football
              </span>
            </span>
          </Link>

          {/* Sections (wide screens) */}
          <nav className="hidden md:flex items-stretch" aria-label="Main">
            {SECTIONS.map(({ href, label, match }) => {
              const active = match(pathname ?? '');
              return (
                <Link
                  key={href}
                  href={href}
                  aria-current={active ? 'page' : undefined}
                  className={`relative flex items-center gap-1.5 px-3.5 font-cond text-[13px] font-semibold uppercase tracking-[0.12em] transition-colors ${
                    active ? 'text-white' : 'text-white/55 hover:text-white'
                  }`}
                >
                  <span>{label}</span>
                  {href === '/messages' && unreadBadge('')}
                  <span
                    className={`slot-on-nav absolute left-3 right-3 bottom-0 h-[3px] bg-arena-green origin-left transition-transform duration-300 ${
                      active ? 'scale-x-100' : 'scale-x-0'
                    }`}
                  />
                </Link>
              );
            })}
          </nav>

          {/* Account */}
          <div className="flex items-center gap-1.5 shrink-0">
            {!loading && currentUser ? (
              <>
                <Link
                  href="/profile"
                  className="flex items-center gap-2 pl-1 pr-1 sm:pr-3 py-1 rounded-full border border-white/15 hover:border-white/50 transition-colors press"
                  aria-label={`Profile: ${currentUser.username}`}
                >
                  <span className="slot-avatar w-7 h-7 rounded-full bg-arena-green text-white flex items-center justify-center font-cond text-xs font-bold tracking-wider">
                    {currentUser.username.substring(0, 2).toUpperCase()}
                  </span>
                  <span className="hidden sm:block text-xs font-semibold max-w-[110px] truncate">{currentUser.username}</span>
                </Link>
                <button
                  onClick={handleLogout}
                  className="w-9 h-9 flex items-center justify-center rounded-full text-white/55 hover:text-white hover:bg-white/10 transition-colors press"
                  title="Log out"
                  aria-label="Log out"
                >
                  <LogOut className="w-4 h-4" />
                </button>
              </>
            ) : !loading ? (
              <>
                <Link
                  href="/login"
                  className="px-3 py-1.5 font-cond text-[13px] font-semibold uppercase tracking-[0.12em] text-white/70 hover:text-white transition-colors whitespace-nowrap"
                >
                  Log In
                </Link>
                <Link
                  href="/register"
                  className="slot-on-nav px-4 py-1.5 rounded-full bg-arena-green text-white font-cond text-[13px] font-bold uppercase tracking-[0.12em] hover:bg-arena-green-hover transition-colors whitespace-nowrap press"
                >
                  Join Arena
                </Link>
              </>
            ) : null}
          </div>
        </div>
      </header>

      {/* Sections (phones): a tab bar along the bottom */}
      <nav
        className="slot-nav md:hidden fixed bottom-0 inset-x-0 z-50 bg-ink text-white border-t border-white/10 pb-[env(safe-area-inset-bottom)]"
        aria-label="Main"
      >
        <div className="grid grid-cols-5">
          {SECTIONS.map(({ href, short, icon: Icon, match }) => {
            const active = match(pathname ?? '');
            return (
              <Link
                key={href}
                href={href}
                aria-current={active ? 'page' : undefined}
                className={`relative flex flex-col items-center justify-center gap-1 h-14 font-cond text-[11px] font-semibold uppercase tracking-[0.1em] transition-colors ${
                  active ? 'text-white' : 'text-white/50'
                }`}
              >
                <span className={`slot-on-nav absolute top-0 inset-x-4 h-[3px] bg-arena-green transition-opacity ${active ? 'opacity-100' : 'opacity-0'}`} />
                <span className="relative">
                  <Icon className="w-5 h-5" />
                  {href === '/messages' && unreadBadge('absolute -top-1.5 -right-2.5')}
                </span>
                <span>{short}</span>
              </Link>
            );
          })}
        </div>
      </nav>
    </>
  );
}
