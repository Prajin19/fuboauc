'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter, usePathname } from 'next/navigation';
import { Trophy, Shield, User, LogOut, Compass, PlusCircle, LayoutDashboard, MessageSquare } from 'lucide-react';
import { getClientSocket, resetClientSocket } from '@/lib/socket-client';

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

  return (
    <header className="sticky top-0 z-50 border-b border-hairline-soft bg-canvas">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 h-16 flex items-center justify-between">
        {/* Brand Logo */}
        <Link href="/" className="flex items-center space-x-3 group">
          <div className="w-10 h-10 bg-ink flex items-center justify-center">
            <Trophy className="w-5 h-5 text-white" />
          </div>
          <div>
            <span className="text-xl sm:text-2xl leading-none tracking-wide text-ink uppercase font-display block whitespace-nowrap">
              AUCTION ARENA
            </span>
            <span className="text-[10px] tracking-widest text-arena-muted hidden sm:block uppercase font-semibold whitespace-nowrap">
              Fantasy Football
            </span>
          </div>
        </Link>

        {/* Center Navigation */}
        <nav className="hidden md:flex items-stretch self-stretch space-x-6 text-sm font-medium">
          <Link
            href="/dashboard"
            className={`flex items-center space-x-1.5 border-b-2 transition-colors ${
              pathname === '/dashboard' ? 'border-ink text-ink' : 'border-transparent text-arena-muted hover:text-ink'
            }`}
          >
            <LayoutDashboard className="w-4 h-4" />
            <span>Dashboard</span>
          </Link>
          <Link
            href="/players"
            className={`flex items-center space-x-1.5 border-b-2 transition-colors ${
              pathname === '/players' ? 'border-ink text-ink' : 'border-transparent text-arena-muted hover:text-ink'
            }`}
          >
            <Shield className="w-4 h-4" />
            <span>Players</span>
          </Link>
          <Link
            href="/rooms/browse"
            className={`flex items-center space-x-1.5 border-b-2 transition-colors ${
              pathname?.startsWith('/rooms/browse') ? 'border-ink text-ink' : 'border-transparent text-arena-muted hover:text-ink'
            }`}
          >
            <Compass className="w-4 h-4" />
            <span>Public Rooms</span>
          </Link>
          <Link
            href="/rooms/create"
            className={`flex items-center space-x-1.5 border-b-2 transition-colors ${
              pathname === '/rooms/create' ? 'border-ink text-ink' : 'border-transparent text-arena-muted hover:text-ink'
            }`}
          >
            <PlusCircle className="w-4 h-4" />
            <span>Create Room</span>
          </Link>
          <Link
            href="/messages"
            className={`flex items-center space-x-1.5 border-b-2 transition-colors relative ${
              pathname?.startsWith('/messages') ? 'border-ink text-ink' : 'border-transparent text-arena-muted hover:text-ink'
            }`}
          >
            <MessageSquare className="w-4 h-4" />
            <span>Messages</span>
            {unreadCount > 0 && (
              <span className="w-4 h-4 rounded-full bg-arena-cyan text-arena-dark text-[10px] font-extrabold flex items-center justify-center shadow-cyan-glow animate-pulse">
                {unreadCount > 9 ? '9+' : unreadCount}
              </span>
            )}
          </Link>
        </nav>

        {/* User Right Section */}
        <div className="flex items-center space-x-4">
          {!loading && currentUser ? (
            <div className="flex items-center space-x-3">
              <Link
                href="/messages"
                className="relative p-2 text-arena-muted hover:text-arena-cyan hover:bg-arena-card border border-transparent hover:border-arena-cardBorder transition-colors rounded-lg md:hidden"
                title="Messages"
              >
                <MessageSquare className="w-4 h-4" />
                {unreadCount > 0 && (
                  <span className="absolute -top-0.5 -right-0.5 w-4 h-4 rounded-full bg-arena-cyan text-arena-dark text-[9px] font-extrabold flex items-center justify-center">
                    {unreadCount > 9 ? '9+' : unreadCount}
                  </span>
                )}
              </Link>
              <Link
                href="/profile"
                className="flex items-center space-x-2 bg-arena-card border border-arena-cardBorder px-3 py-1.5 rounded-full hover:border-arena-cyan transition-colors"
              >
                <div className="w-7 h-7 rounded-full bg-arena-cyan/30 flex items-center justify-center text-xs font-bold text-arena-cyan">
                  {currentUser.username.substring(0, 2).toUpperCase()}
                </div>
                <span className="text-xs font-semibold text-ink max-w-[100px] truncate">
                  {currentUser.username}
                </span>
              </Link>
              <button
                onClick={handleLogout}
                className="p-2 text-arena-muted hover:text-arena-rose transition-colors rounded-full hover:bg-arena-surface"
                title="Logout"
              >
                <LogOut className="w-4 h-4" />
              </button>
            </div>
          ) : !loading ? (
            <div className="flex items-center space-x-3">
              <Link
                href="/login"
                className="text-sm font-semibold text-arena-muted hover:text-ink px-3 py-1.5 transition-colors whitespace-nowrap"
              >
                Log In
              </Link>
              <Link
                href="/register"
                className="text-sm font-bold bg-arena-cyan text-arena-dark px-4 py-2 rounded-full hover:opacity-80 transition-all whitespace-nowrap"
              >
                Join Arena
              </Link>
            </div>
          ) : null}
        </div>
      </div>
    </header>
  );
}
