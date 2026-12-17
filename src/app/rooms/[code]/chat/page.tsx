'use client';

import React, { useState, useEffect, useRef } from 'react';
import { useParams, useRouter } from 'next/navigation';
import Link from 'next/link';
import { getClientSocket } from '@/lib/socket-client';
import { useRoomPhase } from '@/components/common/PhaseBanner';
import { resolveRoomMembers, RawRoomMember } from '@/modules/chat/chat-member.helper';
import { ArrowLeft, Alert, Spinner, Send, Chat } from '@/components/icons';

interface RoomMessage {
  id: string;
  roomId: string;
  userId: string;
  content: string;
  createdAt: string;
  user?: {
    id?: string;
    username?: string;
    avatarUrl?: string | null;
  } | null;
}

export type RoomMember = RawRoomMember;

export default function RoomChatFullPage() {
  const params = useParams();
  const router = useRouter();
  const code = (params.code as string)?.toUpperCase();

  const [currentUser, setCurrentUser] = useState<any>(null);
  const [messages, setMessages] = useState<RoomMessage[]>([]);
  const [members, setMembers] = useState<RoomMember[]>([]);
  const [roomName, setRoomName] = useState<string>('');
  const [roomId, setRoomId] = useState<string>('');
  // Leaves for the dashboard if the room is closed meanwhile; moves to the new phase's screen when it changes.
  useRoomPhase(code, roomId || null, { pagePhases: [], stayIn: 'all' });
  const [inputValue, setInputValue] = useState('');
  const [loading, setLoading] = useState(true);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [typingUsers, setTypingUsers] = useState<string[]>([]);
  const [onlineUserIds, setOnlineUserIds] = useState<Set<string>>(new Set());

  const messagesEndRef = useRef<HTMLDivElement>(null);
  const typingTimeoutRef = useRef<NodeJS.Timeout | null>(null);

  // Scrolls the message list only; scrollIntoView also scrolled the whole page.
  const scrollToBottom = (smooth = true) => {
    const list = messagesEndRef.current?.parentElement;
    if (!list) return;
    const behavior = smooth ? 'smooth' : 'auto';
    list.scrollTo({ top: list.scrollHeight, behavior });
    // The server's copy of a sent message lands a moment later and can add a few pixels.
    setTimeout(() => list.scrollTo({ top: list.scrollHeight, behavior }), 400);
  };

  // 1. Load current user, room data, and messages
  useEffect(() => {
    let isMounted = true;

    // Fetch Auth
    fetch('/api/auth/me')
      .then((res) => res.json())
      .then((data) => {
        if (!isMounted) return;
        if (data.success && data.user) {
          setCurrentUser(data.user);
        } else {
          router.push(`/login?redirect=/rooms/${code}/chat`);
        }
      })
      .catch(() => {});

    // Fetch Room details & members
    fetch(`/api/rooms/${code}`)
      .then((res) => res.json())
      .then((data) => {
        if (!isMounted) return;
        if (data.success && data.room) {
          setRoomName(data.room.name);
          setRoomId(data.room.id);
          setMembers(data.room.members || []);
        }
      })
      .catch(() => {});

    // Fetch Chat history
    fetch(`/api/rooms/${code}/chat?limit=100`)
      .then((res) => res.json())
      .then((data) => {
        if (!isMounted) return;
        if (data.success) {
          setMessages(data.messages || []);
          setTimeout(() => scrollToBottom(false), 50);
        } else {
          setError(data.error || 'Failed to load chat history');
        }
      })
      .catch((err) => {
        if (isMounted) setError(err.message || 'Error connecting to room chat');
      })
      .finally(() => {
        if (isMounted) setLoading(false);
      });

    // Mark as read
    fetch(`/api/rooms/${code}/chat/read`, { method: 'POST' }).catch(() => {});

    return () => {
      isMounted = false;
    };
  }, [code, router]);

  // 2. Socket.IO connection
  useEffect(() => {
    if (!roomId) return;

    const socket = getClientSocket();

    const joinChannel = () => {
      socket.emit('chat:join-room', { roomId });
      if (currentUser?.id) {
        socket.emit('join_user', currentUser.id);
      }
    };

    if (socket.connected) {
      joinChannel();
    } else {
      socket.on('connect', joinChannel);
    }

    const handleNewMessage = (newMsg: RoomMessage) => {
      setMessages((prev) => {
        if (prev.some((m) => m.id === newMsg.id)) return prev;
        return [...prev, newMsg];
      });
      setTimeout(() => scrollToBottom(true), 50);
      fetch(`/api/rooms/${code}/chat/read`, { method: 'POST' }).catch(() => {});
    };

    const handleTyping = (data: { userId: string; isTyping: boolean }) => {
      if (data.userId === currentUser?.id) return;
      setTypingUsers((prev) => {
        if (data.isTyping) {
          return prev.includes(data.userId) ? prev : [...prev, data.userId];
        } else {
          return prev.filter((id) => id !== data.userId);
        }
      });
    };

    const handlePresence = (data: { userId: string; isOnline: boolean }) => {
      setOnlineUserIds((prev) => {
        const next = new Set(prev);
        if (data.isOnline) {
          next.add(data.userId);
        } else {
          next.delete(data.userId);
        }
        return next;
      });
    };

    socket.on('chat:new-message', handleNewMessage);
    socket.on('chat:user-typing', handleTyping);
    socket.on('presence:update', handlePresence);

    return () => {
      socket.off('connect', joinChannel);
      socket.off('chat:new-message', handleNewMessage);
      socket.off('chat:user-typing', handleTyping);
      socket.off('presence:update', handlePresence);
      socket.emit('chat:leave-room', { roomId });
    };
  }, [roomId, code, currentUser?.id]);

  const handleInputChange = (e: React.ChangeEvent<HTMLTextAreaElement>) => {
    setInputValue(e.target.value);
    const socket = getClientSocket();

    if (roomId) {
      socket.emit('chat:typing', { roomId, isTyping: true });

      if (typingTimeoutRef.current) {
        clearTimeout(typingTimeoutRef.current);
      }

      typingTimeoutRef.current = setTimeout(() => {
        socket.emit('chat:typing', { roomId, isTyping: false });
      }, 1500);
    }
  };

  const handleSendMessage = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    const trimmed = inputValue.trim();
    if (!trimmed || sending) return;

    setSending(true);
    setError(null);

    const socket = getClientSocket();
    if (socket.connected && roomId) {
      socket.emit('chat:send-message', { roomId, content: trimmed });
      setInputValue('');
      setSending(false);
      socket.emit('chat:typing', { roomId, isTyping: false });
    } else {
      try {
        const res = await fetch(`/api/rooms/${code}/chat`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ content: trimmed }),
        });
        const data = await res.json();
        if (data.success && data.message) {
          setMessages((prev) => [...prev, data.message]);
          setInputValue('');
          setTimeout(() => scrollToBottom(true), 50);
        } else {
          setError(data.error || 'Failed to send message');
        }
      } catch (err: any) {
        setError(err.message || 'Error sending message');
      } finally {
        setSending(false);
      }
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      handleSendMessage();
    }
  };

  const validMembers = resolveRoomMembers(members);

  return (
    <div className="h-[calc(100dvh_-_114px_-_env(safe-area-inset-bottom))] md:h-[calc(100dvh_-_57px)] min-h-[26rem] bg-canvas text-ink flex flex-col">
      {/* Top Banner Navigation */}
      <div className="band band-pitch pitch-marks shrink-0">
        <div className="relative max-w-7xl w-full mx-auto px-4 sm:px-6 lg:px-8 py-5 flex flex-wrap items-end justify-between gap-4">
          <div className="min-w-0">
            <Link
              href={`/rooms/${code}`}
              className="kicker inline-flex items-center gap-1.5 mb-2 hover:!text-white transition-colors"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span>Back to Lobby</span>
            </Link>
            <h1 className="font-display text-4xl sm:text-5xl leading-[0.9] tracking-wide flex flex-wrap items-baseline gap-x-3 break-words">
              <span>{roomName || 'Room Chat'}</span>
              <span className="font-cond text-sm font-bold tracking-[0.18em] text-signal">
                {code}
              </span>
            </h1>
            <p className="kicker flex items-center gap-2 mt-1.5">
              <span className="relative flex w-2 h-2">
                <span className="absolute inset-0 rounded-full bg-signal animate-ping opacity-60"></span>
                <span className="relative w-2 h-2 rounded-full bg-signal"></span>
              </span>
              Official Arena Channel
            </p>
          </div>

          <div className="flex items-center gap-2">
            <Link
              href={`/rooms/${code}/auction`}
              className="h-9 px-4 rounded-full bg-white text-ink hover:bg-signal font-cond text-xs font-bold uppercase tracking-[0.12em] flex items-center gap-1.5 transition-colors press"
            >
              <span>Auction Arena</span>
            </Link>
            <Link
              href={`/rooms/${code}/squad`}
              className="h-9 px-4 rounded-full border border-white/25 hover:border-white text-white font-cond text-xs font-bold uppercase tracking-[0.12em] items-center gap-1.5 transition-colors hidden sm:flex"
            >
              <span>Squad HQ</span>
            </Link>
          </div>
        </div>
      </div>

      {/* Main Container */}
      <div className="flex-1 min-h-0 flex overflow-hidden max-w-7xl w-full mx-auto sm:px-6 lg:px-8 sm:py-6">
        {/* Chat Feed Column */}
        <div className="flex-1 border border-hairline-soft flex flex-col overflow-hidden">
          {/* Messages Viewport */}
          <div className="flex-1 overflow-y-auto p-4 sm:p-6 space-y-4 bg-arena-surface/60">
            {loading && (
              <div className="flex flex-col items-center justify-center h-64 space-y-3 text-arena-muted">
                <Spinner className="w-8 h-8 animate-spin text-arena-green" />
                <span className="text-sm">Connecting to room broadcast...</span>
              </div>
            )}

            {!loading && error && (
              <div className="p-4 border-l-4 border-arena-rose bg-arena-rose/5 text-arena-rose text-sm flex items-center gap-2">
                <Alert className="w-5 h-5 shrink-0" />
                <span>{error}</span>
              </div>
            )}

            {!loading && messages.length === 0 && !error && (
              <div className="dot-grid flex flex-col items-center justify-center h-80 text-center text-arena-muted px-4">
                <h3 className="font-display text-4xl leading-none tracking-wide text-ink">The Floor is Open</h3>
                <p className="text-sm text-arena-muted max-w-md mt-2">
                  Exchange tactical banter, discuss bidding strategies, or scout rival managers before the auction starts.
                </p>
              </div>
            )}

            {messages.map((msg, idx) => {
              const isMe = currentUser?.id === msg.userId;
              const timeStr = new Date(msg.createdAt).toLocaleTimeString([], {
                hour: '2-digit',
                minute: '2-digit',
              });

              const validMembers = resolveRoomMembers(members);

  return (
                <div
                  key={msg.id || idx}
                  className={`flex flex-col ${isMe ? 'items-end' : 'items-start'} group`}
                >
                  <div className="flex items-center gap-2 mb-1 px-1">
                    <span className="font-cond text-sm font-bold uppercase tracking-[0.06em] text-ink">
                      {isMe ? 'You' : msg.user?.username ?? 'Unknown User'}
                    </span>
                    <span className="font-cond text-xs text-arena-muted">{timeStr}</span>
                  </div>
                  <div
                    className={`max-w-[80%] sm:max-w-[70%] px-4 py-3 rounded-2xl text-sm leading-relaxed break-words ${
                      isMe
                        ? 'bg-ink text-white'
                        : 'bg-canvas border border-hairline-soft border-l-4 border-l-arena-green text-ink'
                    }`}
                  >
                    {msg.content}
                  </div>
                </div>
              );
            })}

            {typingUsers.length > 0 && (
              <div className="flex items-center gap-2 text-xs text-arena-muted italic px-2 pt-2">
                <div className="flex space-x-1">
                  <span className="w-1.5 h-1.5 bg-arena-green rounded-full animate-bounce"></span>
                  <span className="w-1.5 h-1.5 bg-arena-green rounded-full animate-bounce [animation-delay:0.2s]"></span>
                  <span className="w-1.5 h-1.5 bg-arena-green rounded-full animate-bounce [animation-delay:0.4s]"></span>
                </div>
                <span>Another manager is typing a message...</span>
              </div>
            )}

            <div ref={messagesEndRef} />
          </div>

          {/* Composer Footer */}
          <div className="p-4 border-t border-hairline-soft bg-canvas">
            <form onSubmit={handleSendMessage} className="space-y-2">
              <div className="flex gap-3">
                <textarea
                  value={inputValue}
                  onChange={handleInputChange}
                  onKeyDown={handleKeyDown}
                  placeholder="Share tactical insights or auction banter... (Press Enter to send)"
                  maxLength={1000}
                  rows={2}
                  disabled={sending}
                  className="flex-1 bg-arena-surface border-0 border-l-4 border-hairline px-4 py-2.5 text-sm text-ink placeholder-arena-muted resize-none focus:outline-none focus:border-arena-green transition-colors"
                />
                <button
                  type="submit"
                  disabled={!inputValue.trim() || sending}
                  className="px-5 rounded-full bg-arena-green hover:bg-arena-green-hover disabled:opacity-40 disabled:cursor-not-allowed text-white font-cond font-bold text-sm uppercase tracking-[0.12em] flex items-center justify-center gap-2 transition-colors shrink-0 press"
                >
                  {sending ? <Spinner className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
                  <span className="hidden sm:inline">Send</span>
                </button>
              </div>
              <div className="flex items-center justify-between font-cond text-xs uppercase tracking-[0.08em] text-arena-muted px-1">
                <span>Shift+Enter for newline</span>
                <span>{inputValue.length}/1000 characters</span>
              </div>
            </form>
          </div>
        </div>

        {/* Right Sidebar: Members & Teams */}
        <div className="w-80 border border-hairline-soft border-l-0 flex-col overflow-hidden hidden lg:flex">
          <div className="px-4 py-3 border-b-2 border-ink flex items-center justify-between">
            <div className="flex items-center space-x-2">
              <h2 className="font-display text-2xl leading-none tracking-wide text-ink">
                Room Managers
              </h2>
            </div>
            <span className="min-w-6 h-6 px-1.5 rounded-full bg-ink text-white font-cond font-bold text-xs flex items-center justify-center">
              {validMembers.length}
            </span>
          </div>

          <div className="flex-1 overflow-y-auto divide-y divide-hairline-soft">
            {validMembers.map((member) => {
              const isOnline = onlineUserIds.has(member.resolvedId);
              const isCurrent = currentUser?.id === member.resolvedId;

              return (
                  <div
                    key={member.id || member.resolvedId}
                    className="px-4 py-3 border-l-4 border-transparent hover:border-arena-green hover:bg-arena-surface flex items-center justify-between transition-colors"
                  >
                    <div className="flex items-center space-x-3 min-w-0">
                      <div className="relative">
                        <div className="w-9 h-9 rounded-full bg-ink flex items-center justify-center font-display text-base text-white uppercase">
                          {member.resolvedUsername.slice(0, 2)}
                        </div>
                        <span
                          className={`absolute -bottom-0.5 -right-0.5 w-2.5 h-2.5 rounded-full border-2 border-arena-card ${
                            isOnline ? 'bg-arena-green' : 'bg-arena-muted/40'
                          }`}
                        />
                      </div>
                      <div className="min-w-0">
                        <div className="font-cond text-base font-semibold uppercase tracking-[0.04em] text-ink truncate flex items-center gap-1.5">
                          <span>{member.resolvedUsername}</span>
                          {isCurrent && (
                            <span className="text-[11px] px-1.5 rounded-full bg-arena-green text-white font-bold tracking-[0.1em]">
                              You
                            </span>
                          )}
                        </div>
                        <p className="kicker truncate">
                          {member.role === 'ADMIN' ? 'Room Admin' : 'Manager'}
                        </p>
                      </div>
                    </div>

                    {!isCurrent && (
                      <Link
                        href={`/messages?user=${member.resolvedId}`}
                        className="w-8 h-8 rounded-full flex items-center justify-center text-arena-muted hover:text-white hover:bg-ink transition-colors"
                        title="Direct Message"
                        aria-label="Direct Message"
                      >
                        <Chat className="w-4 h-4" />
                      </Link>
                    )}
                  </div>
                );
              })}
          </div>
        </div>
      </div>
    </div>
  );
}
