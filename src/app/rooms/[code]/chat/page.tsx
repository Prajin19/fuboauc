'use client';

import React, { useState, useEffect, useRef } from 'react';
import { useParams, useRouter } from 'next/navigation';
import Link from 'next/link';
import { getClientSocket } from '@/lib/socket-client';
import { useRoomPhase } from '@/components/common/PhaseBanner';
import { resolveRoomMembers, RawRoomMember } from '@/modules/chat/chat-member.helper';
import {
  MessageSquare,
  Send,
  Loader2,
  Users,
  Shield,
  ArrowLeft,
  Gavel,
  CheckCircle2,
  AlertCircle,
  Sparkles,
} from 'lucide-react';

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
  // Leaves for the dashboard if the room is closed meanwhile.
  useRoomPhase(code, roomId || null);
  const [inputValue, setInputValue] = useState('');
  const [loading, setLoading] = useState(true);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [typingUsers, setTypingUsers] = useState<string[]>([]);
  const [onlineUserIds, setOnlineUserIds] = useState<Set<string>>(new Set());

  const messagesEndRef = useRef<HTMLDivElement>(null);
  const typingTimeoutRef = useRef<NodeJS.Timeout | null>(null);

  const scrollToBottom = (smooth = true) => {
    messagesEndRef.current?.scrollIntoView({ behavior: smooth ? 'smooth' : 'auto' });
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
    <div className="min-h-screen bg-arena-dark text-white flex flex-col">
      {/* Top Banner Navigation */}
      <div className="h-16 border-b border-arena-cardBorder/80 bg-arena-card/60 backdrop-blur-md px-4 sm:px-8 flex items-center justify-between shrink-0">
        <div className="flex items-center space-x-4">
          <Link
            href={`/rooms/${code}`}
            className="flex items-center space-x-2 text-xs sm:text-sm font-semibold text-arena-muted hover:text-white transition-colors"
          >
            <ArrowLeft className="w-4 h-4" />
            <span>Back to Lobby</span>
          </Link>
          <div className="h-4 w-px bg-arena-cardBorder hidden sm:block" />
          <div className="flex items-center space-x-2.5">
            <div className="w-8 h-8 rounded-lg bg-arena-cyan/15 border border-arena-cyan/30 flex items-center justify-center text-arena-cyan">
              <MessageSquare className="w-4 h-4" />
            </div>
            <div>
              <h1 className="text-sm font-bold text-white flex items-center gap-2">
                <span>{roomName || 'Room Chat'}</span>
                <span className="text-[10px] font-mono uppercase px-1.5 py-0.5 rounded bg-arena-cyan/15 text-arena-cyan border border-arena-cyan/30">
                  {code}
                </span>
              </h1>
              <p className="text-[11px] text-arena-muted flex items-center gap-1.5">
                <span className="w-1.5 h-1.5 rounded-full bg-arena-green animate-pulse"></span>
                Official Arena Channel
              </p>
            </div>
          </div>
        </div>

        <div className="flex items-center space-x-3">
          <Link
            href={`/rooms/${code}/auction`}
            className="px-3 py-1.5 rounded-lg bg-arena-cardBorder/60 hover:bg-arena-cardBorder text-arena-cyan text-xs font-bold flex items-center gap-1.5 transition-colors border border-arena-cardBorder"
          >
            <Gavel className="w-3.5 h-3.5" />
            <span>Auction Arena</span>
          </Link>
          <Link
            href={`/rooms/${code}/squad`}
            className="px-3 py-1.5 rounded-lg bg-arena-cardBorder/60 hover:bg-arena-cardBorder text-arena-gold text-xs font-bold flex items-center gap-1.5 transition-colors border border-arena-cardBorder hidden sm:flex"
          >
            <Shield className="w-3.5 h-3.5" />
            <span>Squad HQ</span>
          </Link>
        </div>
      </div>

      {/* Main Container */}
      <div className="flex-1 flex overflow-hidden max-w-7xl w-full mx-auto p-4 sm:p-6 gap-6">
        {/* Chat Feed Column */}
        <div className="flex-1 bg-arena-card border border-arena-cardBorder rounded-2xl flex flex-col overflow-hidden shadow-xl">
          {/* Messages Viewport */}
          <div className="flex-1 overflow-y-auto p-4 sm:p-6 space-y-4 bg-arena-dark/30">
            {loading && (
              <div className="flex flex-col items-center justify-center h-64 space-y-3 text-arena-muted">
                <Loader2 className="w-8 h-8 animate-spin text-arena-cyan" />
                <span className="text-sm">Connecting to room broadcast...</span>
              </div>
            )}

            {!loading && error && (
              <div className="p-4 rounded-xl bg-red-950/30 border border-red-500/30 text-red-400 text-sm flex items-center gap-2">
                <AlertCircle className="w-5 h-5 shrink-0" />
                <span>{error}</span>
              </div>
            )}

            {!loading && messages.length === 0 && !error && (
              <div className="flex flex-col items-center justify-center h-80 text-center text-arena-muted px-4">
                <div className="w-14 h-14 rounded-2xl bg-arena-card border border-arena-cardBorder flex items-center justify-center mb-3 text-arena-cyan">
                  <Sparkles className="w-7 h-7" />
                </div>
                <h3 className="text-base font-bold text-white">The Floor is Open</h3>
                <p className="text-xs sm:text-sm text-arena-muted max-w-md mt-1">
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
                    <span className="text-xs font-bold text-white/90">
                      {isMe ? 'You' : msg.user?.username ?? 'Unknown User'}
                    </span>
                    <span className="text-[10px] text-arena-muted">{timeStr}</span>
                  </div>
                  <div
                    className={`max-w-[80%] sm:max-w-[70%] px-4 py-3 rounded-2xl text-sm leading-relaxed break-words shadow-sm ${
                      isMe
                        ? 'bg-arena-cyan/20 text-white border border-arena-cyan/40 rounded-tr-none'
                        : 'bg-arena-card border border-arena-cardBorder text-arena-text rounded-tl-none'
                    }`}
                  >
                    {msg.content}
                  </div>
                </div>
              );
            })}

            {typingUsers.length > 0 && (
              <div className="flex items-center gap-2 text-xs text-arena-cyan italic px-2 pt-2 animate-pulse">
                <div className="flex space-x-1">
                  <span className="w-1.5 h-1.5 bg-arena-cyan rounded-full animate-bounce"></span>
                  <span className="w-1.5 h-1.5 bg-arena-cyan rounded-full animate-bounce [animation-delay:0.2s]"></span>
                  <span className="w-1.5 h-1.5 bg-arena-cyan rounded-full animate-bounce [animation-delay:0.4s]"></span>
                </div>
                <span>Another manager is typing a message...</span>
              </div>
            )}

            <div ref={messagesEndRef} />
          </div>

          {/* Composer Footer */}
          <div className="p-4 border-t border-arena-cardBorder bg-arena-dark">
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
                  className="flex-1 bg-arena-card border border-arena-cardBorder rounded-xl px-4 py-2.5 text-sm text-white placeholder-arena-muted resize-none focus:outline-none focus:border-arena-cyan transition-colors"
                />
                <button
                  type="submit"
                  disabled={!inputValue.trim() || sending}
                  className="px-5 rounded-xl bg-arena-cyan hover:bg-arena-cyan/90 disabled:opacity-40 disabled:cursor-not-allowed text-arena-dark font-bold text-sm flex items-center justify-center gap-2 transition-all shadow-cyan-glow shrink-0"
                >
                  {sending ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
                  <span className="hidden sm:inline">Send</span>
                </button>
              </div>
              <div className="flex items-center justify-between text-[11px] text-arena-muted px-1">
                <span>Shift+Enter for newline</span>
                <span>{inputValue.length}/1000 characters</span>
              </div>
            </form>
          </div>
        </div>

        {/* Right Sidebar: Members & Teams */}
        <div className="w-80 bg-arena-card border border-arena-cardBorder rounded-2xl flex flex-col overflow-hidden hidden lg:flex shadow-xl">
          <div className="p-4 border-b border-arena-cardBorder bg-arena-dark/70 flex items-center justify-between">
            <div className="flex items-center space-x-2">
              <Users className="w-4 h-4 text-arena-cyan" />
              <h2 className="text-sm font-bold text-white uppercase tracking-wider">
                Room Managers
              </h2>
            </div>
            <span className="text-xs px-2 py-0.5 rounded-full bg-arena-cardBorder text-arena-muted font-mono">
              {validMembers.length}
            </span>
          </div>

          <div className="flex-1 overflow-y-auto p-3 space-y-2">
            {validMembers.map((member) => {
              const isOnline = onlineUserIds.has(member.resolvedId);
              const isCurrent = currentUser?.id === member.resolvedId;

              return (
                  <div
                    key={member.id || member.resolvedId}
                    className="p-3 rounded-xl bg-arena-dark/40 border border-arena-cardBorder/60 flex items-center justify-between hover:border-arena-cyan/40 transition-colors"
                  >
                    <div className="flex items-center space-x-3 min-w-0">
                      <div className="relative">
                        <div className="w-9 h-9 rounded-xl bg-gradient-to-tr from-arena-cardBorder to-arena-card flex items-center justify-center font-bold text-xs text-arena-cyan border border-arena-cardBorder uppercase">
                          {member.resolvedUsername.slice(0, 2)}
                        </div>
                        <span
                          className={`absolute -bottom-0.5 -right-0.5 w-2.5 h-2.5 rounded-full border-2 border-arena-card ${
                            isOnline ? 'bg-arena-green' : 'bg-arena-muted/40'
                          }`}
                        />
                      </div>
                      <div className="min-w-0">
                        <div className="text-xs font-bold text-white truncate flex items-center gap-1.5">
                          <span>{member.resolvedUsername}</span>
                          {isCurrent && (
                            <span className="text-[9px] px-1 rounded bg-arena-cyan/20 text-arena-cyan font-normal">
                              You
                            </span>
                          )}
                        </div>
                        <p className="text-[10px] text-arena-muted truncate">
                          {member.role === 'ADMIN' ? 'Room Admin' : 'Manager'}
                        </p>
                      </div>
                    </div>

                    {!isCurrent && (
                      <Link
                        href={`/messages?user=${member.resolvedId}`}
                        className="p-1.5 rounded-lg text-arena-muted hover:text-arena-cyan hover:bg-arena-cyan/10 transition-colors"
                        title="Direct Message"
                      >
                        <MessageSquare className="w-4 h-4" />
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
