'use client';

import React, { useState, useEffect, useRef } from 'react';
import { getClientSocket } from '@/lib/socket-client';
import {
  MessageSquare,
  X,
  Send,
  Loader2,
  Users,
  Smile,
  AlertCircle,
  Clock,
  Sparkles,
} from 'lucide-react';

interface RoomMessage {
  id: string;
  roomId: string;
  userId: string;
  content: string;
  createdAt: string;
  user: {
    id: string;
    username: string;
    avatarUrl: string | null;
  };
}

interface RoomChatDrawerProps {
  roomCode: string;
  roomId?: string;
  isOpen: boolean;
  onClose: () => void;
  currentUserId?: string;
}

export default function RoomChatDrawer({
  roomCode,
  roomId: initialRoomId,
  isOpen,
  onClose,
  currentUserId,
}: RoomChatDrawerProps) {
  const [messages, setMessages] = useState<RoomMessage[]>([]);
  const [inputValue, setInputValue] = useState('');
  const [loading, setLoading] = useState(false);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [roomId, setRoomId] = useState<string | undefined>(initialRoomId);
  const [typingUsers, setTypingUsers] = useState<string[]>([]);

  const messagesEndRef = useRef<HTMLDivElement>(null);
  const typingTimeoutRef = useRef<NodeJS.Timeout | null>(null);

  const scrollToBottom = (smooth = true) => {
    messagesEndRef.current?.scrollIntoView({ behavior: smooth ? 'smooth' : 'auto' });
  };

  // 1. Fetch message history & room details
  useEffect(() => {
    if (!isOpen || !roomCode) return;

    let isMounted = true;
    setLoading(true);
    setError(null);

    fetch(`/api/rooms/${roomCode}/chat?limit=50`)
      .then((res) => res.json())
      .then((data) => {
        if (!isMounted) return;
        if (data.success) {
          setMessages(data.messages || []);
          if (data.messages && data.messages.length > 0 && !roomId) {
            setRoomId(data.messages[0].roomId);
          }
          setTimeout(() => scrollToBottom(false), 50);
        } else {
          setError(data.error || 'Failed to load chat history');
        }
      })
      .catch((err) => {
        if (isMounted) setError(err.message || 'Failed to connect to chat');
      })
      .finally(() => {
        if (isMounted) setLoading(false);
      });

    // Mark as read
    fetch(`/api/rooms/${roomCode}/chat/read`, { method: 'POST' }).catch(() => {});

    return () => {
      isMounted = false;
    };
  }, [isOpen, roomCode]);

  // 2. Set up Socket.IO listeners
  useEffect(() => {
    if (!isOpen) return;

    const socket = getClientSocket();

    const joinRoomChannel = () => {
      socket.emit('chat:join-room', { roomId: roomId || roomCode });
    };

    if (socket.connected) {
      joinRoomChannel();
    } else {
      socket.on('connect', joinRoomChannel);
    }

    const handleNewMessage = (newMsg: RoomMessage) => {
      setMessages((prev) => {
        if (prev.some((m) => m.id === newMsg.id)) return prev;
        return [...prev, newMsg];
      });
      setTimeout(() => scrollToBottom(true), 50);
      // Mark as read if user is viewing the drawer
      fetch(`/api/rooms/${roomCode}/chat/read`, { method: 'POST' }).catch(() => {});
    };

    const handleUserTyping = (data: { userId: string; username?: string; isTyping: boolean }) => {
      if (data.userId === currentUserId) return;
      setTypingUsers((prev) => {
        if (data.isTyping) {
          return prev.includes(data.userId) ? prev : [...prev, data.userId];
        } else {
          return prev.filter((id) => id !== data.userId);
        }
      });
    };

    socket.on('chat:new-message', handleNewMessage);
    socket.on('chat:user-typing', handleUserTyping);

    return () => {
      socket.off('connect', joinRoomChannel);
      socket.off('chat:new-message', handleNewMessage);
      socket.off('chat:user-typing', handleUserTyping);
      if (roomId) {
        socket.emit('chat:leave-room', { roomId });
      }
    };
  }, [isOpen, roomId, roomCode, currentUserId]);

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
      // Fallback via REST API
      try {
        const res = await fetch(`/api/rooms/${roomCode}/chat`, {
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
        setError(err.message || 'Error delivering message');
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

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 overflow-hidden bg-black/60 backdrop-blur-sm flex justify-end transition-opacity animate-in fade-in">
      <div className="w-full max-w-md bg-arena-card border-l border-arena-cardBorder h-full flex flex-col shadow-2xl animate-in slide-in-from-right duration-300">
        {/* Header */}
        <div className="px-5 py-4 border-b border-arena-cardBorder bg-arena-dark flex items-center justify-between">
          <div className="flex items-center space-x-3">
            <div className="w-9 h-9 rounded-xl bg-arena-cyan/10 border border-arena-cyan/30 flex items-center justify-center text-arena-cyan">
              <MessageSquare className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-sm font-bold text-ink tracking-wide flex items-center gap-2">
                Room Arena Chat
                <span className="text-[10px] uppercase font-mono px-1.5 py-0.5 rounded-full bg-arena-cyan/20 text-arena-cyan border border-arena-cyan/40">
                  {roomCode}
                </span>
              </h2>
              <p className="text-xs text-arena-muted flex items-center gap-1.5 mt-0.5">
                <span className="w-2 h-2 rounded-full bg-arena-green animate-pulse"></span>
                Live Room Broadcast
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="p-1.5 rounded-full text-arena-muted hover:text-ink hover:bg-arena-cardBorder/60 transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Message Feed */}
        <div className="flex-1 overflow-y-auto p-4 space-y-3.5 bg-arena-dark/50">
          {loading && (
            <div className="flex flex-col items-center justify-center h-48 space-y-2 text-arena-muted">
              <Loader2 className="w-6 h-6 animate-spin text-arena-cyan" />
              <span className="text-xs">Loading room chat...</span>
            </div>
          )}

          {!loading && error && (
            <div className="p-3 rounded-xl bg-arena-rose/10 border border-arena-rose/30 text-arena-rose text-xs flex items-center gap-2">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          {!loading && messages.length === 0 && !error && (
            <div className="flex flex-col items-center justify-center h-56 text-center text-arena-muted px-4">
              <div className="w-12 h-12 rounded-2xl bg-arena-card border border-arena-cardBorder flex items-center justify-center mb-3 text-arena-cyan/60">
                <Sparkles className="w-6 h-6" />
              </div>
              <p className="text-sm font-semibold text-ink">No messages yet</p>
              <p className="text-xs text-arena-muted mt-1">
                Be the first manager to kick off the banter for this room!
              </p>
            </div>
          )}

          {messages.map((msg, idx) => {
            const isMe = currentUserId ? msg.userId === currentUserId : false;
            const timeStr = new Date(msg.createdAt).toLocaleTimeString([], {
              hour: '2-digit',
              minute: '2-digit',
            });

            return (
              <div
                key={msg.id || idx}
                className={`flex flex-col ${isMe ? 'items-end' : 'items-start'} group`}
              >
                <div className="flex items-center gap-1.5 mb-1 px-1">
                  <span className="text-[11px] font-semibold text-ink/80">
                    {isMe ? 'You' : msg.user?.username ?? 'Unknown User'}
                  </span>
                  <span className="text-[10px] text-arena-muted">{timeStr}</span>
                </div>
                <div
                  className={`max-w-[85%] px-3.5 py-2.5 rounded-2xl text-xs sm:text-sm leading-relaxed break-words shadow-sm ${
                    isMe
                      ? 'bg-arena-cyan/15 text-ink border border-arena-cyan/40 rounded-tr-none'
                      : 'bg-arena-card text-arena-text border border-arena-cardBorder rounded-tl-none'
                  }`}
                >
                  {msg.content}
                </div>
              </div>
            );
          })}

          {typingUsers.length > 0 && (
            <div className="flex items-center gap-1.5 text-xs text-arena-cyan italic px-2 pt-1 animate-pulse">
              <div className="flex space-x-1">
                <span className="w-1.5 h-1.5 bg-arena-cyan rounded-full animate-bounce"></span>
                <span className="w-1.5 h-1.5 bg-arena-cyan rounded-full animate-bounce [animation-delay:0.2s]"></span>
                <span className="w-1.5 h-1.5 bg-arena-cyan rounded-full animate-bounce [animation-delay:0.4s]"></span>
              </div>
              <span>Manager is typing...</span>
            </div>
          )}

          <div ref={messagesEndRef} />
        </div>

        {/* Input Bar */}
        <div className="p-3.5 border-t border-arena-cardBorder bg-arena-dark">
          <form onSubmit={handleSendMessage} className="space-y-2">
            <div className="relative flex items-center">
              <textarea
                value={inputValue}
                onChange={handleInputChange}
                onKeyDown={handleKeyDown}
                placeholder="Type room message... (Enter to send)"
                maxLength={1000}
                rows={2}
                disabled={sending}
                className="w-full bg-arena-card border border-arena-cardBorder rounded-xl px-3.5 py-2 text-xs sm:text-sm text-ink placeholder-arena-muted resize-none focus:outline-none focus:border-arena-cyan transition-colors"
              />
            </div>
            <div className="flex items-center justify-between text-[11px] text-arena-muted px-1">
              <span>{inputValue.length}/1000 characters</span>
              <button
                type="submit"
                disabled={!inputValue.trim() || sending}
                className="px-3.5 py-1.5 rounded-full bg-arena-cyan hover:bg-arena-cyan/90 disabled:opacity-40 disabled:cursor-not-allowed text-arena-dark font-bold text-xs flex items-center gap-1.5 transition-all shadow-cyan-glow"
              >
                {sending ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Send className="w-3.5 h-3.5" />}
                <span>Send</span>
              </button>
            </div>
          </form>
        </div>
      </div>
    </div>
  );
}
