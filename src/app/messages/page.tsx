'use client';

import React, { useState, useEffect, useRef, Suspense } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import Link from 'next/link';
import { getClientSocket } from '@/lib/socket-client';
import {
  MessageSquare,
  Search,
  Send,
  Loader2,
  User,
  Check,
  CheckCheck,
  PlusCircle,
  X,
  Sparkles,
  ArrowLeft,
  Circle,
  Shield,
  Clock,
} from 'lucide-react';

interface UserSummary {
  id: string;
  username: string;
  avatarUrl: string | null;
  bio?: string | null;
  isOnline?: boolean;
}

interface ConversationSummary {
  id: string;
  otherUser: UserSummary;
  lastMessage: {
    id: string;
    content: string;
    createdAt: string;
    senderId: string;
    isRead: boolean;
  } | null;
  unreadCount: number;
  updatedAt: string;
}

interface DirectMessage {
  id: string;
  conversationId: string;
  senderId: string;
  content: string;
  readAt: string | null;
  createdAt: string;
  sender: UserSummary;
}

function MessagesContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const queryUserId = searchParams.get('user');
  const queryConversationId = searchParams.get('conversationId');

  const [currentUser, setCurrentUser] = useState<any>(null);
  const [conversations, setConversations] = useState<ConversationSummary[]>([]);
  const [activeConversationId, setActiveConversationId] = useState<string | null>(null);
  const [activeOtherUser, setActiveOtherUser] = useState<UserSummary | null>(null);
  const [messages, setMessages] = useState<DirectMessage[]>([]);
  const [inputValue, setInputValue] = useState('');
  const [loadingConversations, setLoadingConversations] = useState(true);
  const [loadingMessages, setLoadingMessages] = useState(false);
  const [sending, setSending] = useState(false);
  const [isTyping, setIsTyping] = useState(false);

  // User search modal / state
  const [showSearchModal, setShowSearchModal] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState<UserSummary[]>([]);
  const [searching, setSearching] = useState(false);

  const messagesEndRef = useRef<HTMLDivElement>(null);
  const typingTimeoutRef = useRef<NodeJS.Timeout | null>(null);

  const scrollToBottom = (smooth = true) => {
    messagesEndRef.current?.scrollIntoView({ behavior: smooth ? 'smooth' : 'auto' });
  };

  // 1. Fetch current user & conversation list
  useEffect(() => {
    let isMounted = true;

    fetch('/api/auth/me')
      .then((res) => res.json())
      .then((data) => {
        if (!isMounted) return;
        if (data.success && data.user) {
          setCurrentUser(data.user);
        } else {
          router.push('/login?redirect=/messages');
        }
      })
      .catch(() => {});

    loadConversations();

    return () => {
      isMounted = false;
    };
  }, [router]);

  const loadConversations = async () => {
    try {
      setLoadingConversations(true);
      const res = await fetch('/api/messages/conversations');
      const data = await res.json();
      if (data.success) {
        setConversations(data.conversations || []);
      }
    } catch (err) {
      console.error('Failed to load conversations', err);
    } finally {
      setLoadingConversations(false);
    }
  };

  // 2. Handle starting a conversation via query parameter (?user=... or ?conversationId=...)
  useEffect(() => {
    if (!currentUser) return;

    if (queryUserId && queryUserId !== currentUser.id) {
      // Start or select conversation with user
      fetch('/api/messages/conversations', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ targetUserId: queryUserId }),
      })
        .then((res) => res.json())
        .then((data) => {
          if (data.success && data.conversation) {
            setActiveConversationId(data.conversation.id);
            setActiveOtherUser(data.conversation.otherUser);
            loadConversations();
          }
        })
        .catch(() => {});
    } else if (queryConversationId) {
      setActiveConversationId(queryConversationId);
    }
  }, [queryUserId, queryConversationId, currentUser]);

  // 3. Load messages when active conversation changes
  useEffect(() => {
    if (!activeConversationId) return;

    let isMounted = true;
    setLoadingMessages(true);

    fetch(`/api/messages/conversations/${activeConversationId}`)
      .then((res) => res.json())
      .then((data) => {
        if (!isMounted) return;
        if (data.success) {
          setMessages(data.messages || []);
          setActiveOtherUser(data.otherUser);
          setTimeout(() => scrollToBottom(false), 50);

          // Mark conversation read
          markConversationRead(activeConversationId);
        }
      })
      .catch((err) => console.error('Failed to load messages', err))
      .finally(() => {
        if (isMounted) setLoadingMessages(false);
      });

    return () => {
      isMounted = false;
    };
  }, [activeConversationId]);

  const markConversationRead = async (convId: string) => {
    try {
      await fetch(`/api/messages/conversations/${convId}/read`, { method: 'POST' });
      const socket = getClientSocket();
      socket.emit('dm:mark-read', { conversationId: convId });

      // Update local unread counter in list
      setConversations((prev) =>
        prev.map((c) => (c.id === convId ? { ...c, unreadCount: 0 } : c))
      );
    } catch {}
  };

  // 4. Socket.IO integration
  useEffect(() => {
    if (!currentUser?.id) return;

    const socket = getClientSocket();

    const registerUser = () => {
      socket.emit('join_user', currentUser.id);
    };

    if (socket.connected) {
      registerUser();
    } else {
      socket.on('connect', registerUser);
    }

    const handleNewMessage = (newMsg: DirectMessage) => {
      if (newMsg.conversationId === activeConversationId) {
        setMessages((prev) => {
          if (prev.some((m) => m.id === newMsg.id)) return prev;
          return [...prev, newMsg];
        });
        setTimeout(() => scrollToBottom(true), 50);

        if (newMsg.senderId !== currentUser.id) {
          markConversationRead(activeConversationId);
        }
      }

      // Update conversations list with latest message
      setConversations((prev) => {
        const existingIndex = prev.findIndex((c) => c.id === newMsg.conversationId);
        if (existingIndex > -1) {
          const updated = [...prev];
          const conv = updated[existingIndex];
          const unreadIncrement =
            newMsg.conversationId === activeConversationId || newMsg.senderId === currentUser.id
              ? 0
              : 1;

          updated[existingIndex] = {
            ...conv,
            lastMessage: {
              id: newMsg.id,
              content: newMsg.content,
              createdAt: newMsg.createdAt,
              senderId: newMsg.senderId,
              isRead: Boolean(newMsg.readAt),
            },
            unreadCount: conv.unreadCount + unreadIncrement,
            updatedAt: newMsg.createdAt,
          };
          return updated.sort(
            (a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime()
          );
        } else {
          loadConversations();
          return prev;
        }
      });
    };

    const handleMessageRead = (data: { conversationId: string; readerId: string }) => {
      if (data.conversationId === activeConversationId) {
        setMessages((prev) =>
          prev.map((m) =>
            m.senderId === currentUser.id && !m.readAt
              ? { ...m, readAt: new Date().toISOString() }
              : m
          )
        );
      }
    };

    const handleUserTyping = (data: { conversationId: string; senderId: string; isTyping: boolean }) => {
      if (data.conversationId === activeConversationId && data.senderId !== currentUser.id) {
        setIsTyping(data.isTyping);
      }
    };

    const handlePresenceUpdate = (data: { userId: string; isOnline: boolean }) => {
      setConversations((prev) =>
        prev.map((c) =>
          c.otherUser.id === data.userId
            ? { ...c, otherUser: { ...c.otherUser, isOnline: data.isOnline } }
            : c
        )
      );
      if (activeOtherUser?.id === data.userId) {
        setActiveOtherUser((prev) => (prev ? { ...prev, isOnline: data.isOnline } : null));
      }
    };

    socket.on('dm:new-message', handleNewMessage);
    socket.on('dm:message-read', handleMessageRead);
    socket.on('dm:user-typing', handleUserTyping);
    socket.on('presence:update', handlePresenceUpdate);

    return () => {
      socket.off('connect', registerUser);
      socket.off('dm:new-message', handleNewMessage);
      socket.off('dm:message-read', handleMessageRead);
      socket.off('dm:user-typing', handleUserTyping);
      socket.off('presence:update', handlePresenceUpdate);
    };
  }, [currentUser?.id, activeConversationId, activeOtherUser?.id]);

  const handleInputChange = (e: React.ChangeEvent<HTMLTextAreaElement>) => {
    setInputValue(e.target.value);
    const socket = getClientSocket();

    if (activeConversationId && activeOtherUser?.id) {
      socket.emit('dm:typing', {
        conversationId: activeConversationId,
        recipientId: activeOtherUser.id,
        isTyping: true,
      });

      if (typingTimeoutRef.current) {
        clearTimeout(typingTimeoutRef.current);
      }

      typingTimeoutRef.current = setTimeout(() => {
        socket.emit('dm:typing', {
          conversationId: activeConversationId,
          recipientId: activeOtherUser.id,
          isTyping: false,
        });
      }, 1500);
    }
  };

  const handleSendMessage = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    const trimmed = inputValue.trim();
    if (!trimmed || sending || !activeConversationId) return;

    setSending(true);

    const socket = getClientSocket();
    if (socket.connected) {
      socket.emit('dm:send-message', {
        conversationId: activeConversationId,
        content: trimmed,
      });
      setInputValue('');
      setSending(false);

      if (activeOtherUser?.id) {
        socket.emit('dm:typing', {
          conversationId: activeConversationId,
          recipientId: activeOtherUser.id,
          isTyping: false,
        });
      }
    } else {
      try {
        const res = await fetch(`/api/messages/conversations/${activeConversationId}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ content: trimmed }),
        });
        const data = await res.json();
        if (data.success && data.message) {
          setMessages((prev) => [...prev, data.message]);
          setInputValue('');
          setTimeout(() => scrollToBottom(true), 50);
        }
      } catch (err) {
        console.error('Failed to send DM', err);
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

  // Search users modal logic
  const handleSearchUsers = async (query: string) => {
    setSearchQuery(query);
    if (!query.trim()) {
      setSearchResults([]);
      return;
    }
    setSearching(true);
    try {
      const res = await fetch(`/api/users/search?q=${encodeURIComponent(query)}`);
      const data = await res.json();
      if (data.success) {
        setSearchResults(data.users || []);
      }
    } catch {}
    finally {
      setSearching(false);
    }
  };

  const startConversationWith = async (targetUser: UserSummary) => {
    setShowSearchModal(false);
    setSearchQuery('');
    setSearchResults([]);

    try {
      const res = await fetch('/api/messages/conversations', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ targetUserId: targetUser.id }),
      });
      const data = await res.json();
      if (data.success && data.conversation) {
        setActiveConversationId(data.conversation.id);
        setActiveOtherUser(targetUser);
        loadConversations();
      }
    } catch (err) {
      console.error('Error starting conversation', err);
    }
  };

  return (
    <div className="min-h-screen bg-arena-dark text-white flex flex-col">
      {/* Top Banner Navigation */}
      <div className="h-16 border-b border-arena-cardBorder/80 bg-arena-card/60 backdrop-blur-md px-4 sm:px-8 flex items-center justify-between shrink-0">
        <div className="flex items-center space-x-4">
          <Link
            href="/dashboard"
            className="flex items-center space-x-2 text-xs sm:text-sm font-semibold text-arena-muted hover:text-white transition-colors"
          >
            <ArrowLeft className="w-4 h-4" />
            <span>Dashboard</span>
          </Link>
          <div className="h-4 w-px bg-arena-cardBorder hidden sm:block" />
          <div className="flex items-center space-x-2.5">
            <div className="w-8 h-8 rounded-lg bg-arena-cyan/15 border border-arena-cyan/30 flex items-center justify-center text-arena-cyan">
              <MessageSquare className="w-4 h-4" />
            </div>
            <div>
              <h1 className="text-sm font-bold text-white flex items-center gap-2">
                <span>Tactical Hotline</span>
                <span className="text-[10px] font-mono uppercase px-1.5 py-0.5 rounded bg-arena-cyan/15 text-arena-cyan border border-arena-cyan/30">
                  1-on-1 Direct Messages
                </span>
              </h1>
              <p className="text-[11px] text-arena-muted">
                Private negotiations, scout intel & manager communications
              </p>
            </div>
          </div>
        </div>

        <div>
          <button
            onClick={() => setShowSearchModal(true)}
            className="px-3.5 py-1.5 rounded-lg bg-arena-cyan hover:bg-arena-cyan/90 text-arena-dark font-bold text-xs flex items-center gap-1.5 transition-all shadow-cyan-glow"
          >
            <PlusCircle className="w-4 h-4" />
            <span>New Chat</span>
          </button>
        </div>
      </div>

      {/* Main Messenger Grid */}
      <div className="flex-1 flex overflow-hidden max-w-7xl w-full mx-auto p-4 sm:p-6 gap-6">
        {/* Left Column: Conversations List */}
        <div className="w-full sm:w-80 md:w-96 bg-arena-card border border-arena-cardBorder rounded-2xl flex flex-col overflow-hidden shadow-xl shrink-0">
          <div className="p-3.5 border-b border-arena-cardBorder bg-arena-dark/70">
            <button
              onClick={() => setShowSearchModal(true)}
              className="w-full bg-arena-card border border-arena-cardBorder/80 rounded-xl px-3 py-2 text-xs text-arena-muted flex items-center gap-2 hover:border-arena-cyan/40 transition-colors text-left"
            >
              <Search className="w-3.5 h-3.5 text-arena-muted" />
              <span>Search managers or find user...</span>
            </button>
          </div>

          <div className="flex-1 overflow-y-auto p-2 space-y-1">
            {loadingConversations && (
              <div className="flex flex-col items-center justify-center h-48 space-y-2 text-arena-muted">
                <Loader2 className="w-6 h-6 animate-spin text-arena-cyan" />
                <span className="text-xs">Loading conversations...</span>
              </div>
            )}

            {!loadingConversations && conversations.length === 0 && (
              <div className="p-6 text-center text-arena-muted space-y-2">
                <MessageSquare className="w-8 h-8 mx-auto text-arena-muted/40" />
                <p className="text-xs font-semibold text-white">No active chats</p>
                <p className="text-[11px] text-arena-muted">
                  Click &quot;New Chat&quot; to reach out to any manager in the Arena.
                </p>
              </div>
            )}

            {conversations.map((conv) => {
              const isActive = conv.id === activeConversationId;
              const hasUnread = conv.unreadCount > 0;

              return (
                <button
                  key={conv.id}
                  onClick={() => {
                    setActiveConversationId(conv.id);
                    setActiveOtherUser(conv.otherUser);
                  }}
                  className={`w-full p-3 rounded-xl flex items-center space-x-3 text-left transition-all ${
                    isActive
                      ? 'bg-arena-cyan/15 border border-arena-cyan/40 shadow-sm'
                      : 'hover:bg-arena-dark/60 border border-transparent'
                  }`}
                >
                  <div className="relative shrink-0">
                    <div className="w-10 h-10 rounded-xl bg-gradient-to-tr from-arena-cardBorder to-arena-card flex items-center justify-center font-bold text-xs text-arena-cyan border border-arena-cardBorder uppercase">
                      {conv.otherUser.username.slice(0, 2)}
                    </div>
                    <span
                      className={`absolute -bottom-0.5 -right-0.5 w-2.5 h-2.5 rounded-full border-2 border-arena-card ${
                        conv.otherUser.isOnline ? 'bg-arena-green' : 'bg-arena-muted/40'
                      }`}
                    />
                  </div>

                  <div className="flex-1 min-w-0">
                    <div className="flex items-center justify-between mb-0.5">
                      <span className="text-xs font-bold text-white truncate">
                        {conv.otherUser.username}
                      </span>
                      {conv.lastMessage && (
                        <span className="text-[10px] text-arena-muted shrink-0">
                          {new Date(conv.lastMessage.createdAt).toLocaleTimeString([], {
                            hour: '2-digit',
                            minute: '2-digit',
                          })}
                        </span>
                      )}
                    </div>

                    <div className="flex items-center justify-between">
                      <p className="text-[11px] text-arena-muted truncate max-w-[180px]">
                        {conv.lastMessage?.content || 'No messages yet'}
                      </p>
                      {hasUnread && (
                        <span className="w-4 h-4 rounded-full bg-arena-cyan text-arena-dark font-extrabold text-[10px] flex items-center justify-center shrink-0">
                          {conv.unreadCount}
                        </span>
                      )}
                    </div>
                  </div>
                </button>
              );
            })}
          </div>
        </div>

        {/* Right Column: Active Conversation */}
        <div className="flex-1 bg-arena-card border border-arena-cardBorder rounded-2xl flex flex-col overflow-hidden shadow-xl">
          {activeConversationId && activeOtherUser ? (
            <>
              {/* Header */}
              <div className="px-6 py-3.5 border-b border-arena-cardBorder bg-arena-dark/80 flex items-center justify-between">
                <div className="flex items-center space-x-3">
                  <div className="relative">
                    <div className="w-10 h-10 rounded-xl bg-arena-card flex items-center justify-center font-bold text-xs text-arena-cyan border border-arena-cardBorder uppercase">
                      {activeOtherUser.username.slice(0, 2)}
                    </div>
                    <span
                      className={`absolute -bottom-0.5 -right-0.5 w-2.5 h-2.5 rounded-full border-2 border-arena-card ${
                        activeOtherUser.isOnline ? 'bg-arena-green' : 'bg-arena-muted/40'
                      }`}
                    />
                  </div>
                  <div>
                    <h2 className="text-sm font-bold text-white flex items-center gap-2">
                      {activeOtherUser.username}
                    </h2>
                    <p className="text-[11px] text-arena-muted flex items-center gap-1.5">
                      <span
                        className={`w-1.5 h-1.5 rounded-full ${
                          activeOtherUser.isOnline ? 'bg-arena-green animate-pulse' : 'bg-arena-muted/40'
                        }`}
                      />
                      <span>{activeOtherUser.isOnline ? 'Active Now' : 'Offline'}</span>
                    </p>
                  </div>
                </div>
              </div>

              {/* Messages Viewport */}
              <div className="flex-1 overflow-y-auto p-4 sm:p-6 space-y-4 bg-arena-dark/30">
                {loadingMessages && (
                  <div className="flex flex-col items-center justify-center h-48 space-y-2 text-arena-muted">
                    <Loader2 className="w-6 h-6 animate-spin text-arena-cyan" />
                    <span className="text-xs">Loading message history...</span>
                  </div>
                )}

                {!loadingMessages && messages.length === 0 && (
                  <div className="flex flex-col items-center justify-center h-64 text-center text-arena-muted px-4">
                    <div className="w-12 h-12 rounded-2xl bg-arena-card border border-arena-cardBorder flex items-center justify-center mb-3 text-arena-cyan">
                      <Sparkles className="w-6 h-6" />
                    </div>
                    <h3 className="text-sm font-bold text-white">Direct Channel Established</h3>
                    <p className="text-xs text-arena-muted mt-1 max-w-sm">
                      Send your initial trade inquiry or strategic proposal to {activeOtherUser.username}.
                    </p>
                  </div>
                )}

                {messages.map((msg, idx) => {
                  const isMe = currentUser?.id === msg.senderId;
                  const timeStr = new Date(msg.createdAt).toLocaleTimeString([], {
                    hour: '2-digit',
                    minute: '2-digit',
                  });

                  return (
                    <div
                      key={msg.id || idx}
                      className={`flex flex-col ${isMe ? 'items-end' : 'items-start'} group`}
                    >
                      <div
                        className={`max-w-[80%] sm:max-w-[70%] px-4 py-2.5 rounded-2xl text-xs sm:text-sm leading-relaxed break-words shadow-sm ${
                          isMe
                            ? 'bg-arena-cyan/20 text-white border border-arena-cyan/40 rounded-tr-none'
                            : 'bg-arena-card border border-arena-cardBorder text-arena-text rounded-tl-none'
                        }`}
                      >
                        {msg.content}
                      </div>
                      <div className="flex items-center gap-1.5 mt-1 px-1">
                        <span className="text-[10px] text-arena-muted">{timeStr}</span>
                        {isMe && (
                          <span title={msg.readAt ? 'Read' : 'Delivered'}>
                            {msg.readAt ? (
                              <CheckCheck className="w-3.5 h-3.5 text-arena-cyan" />
                            ) : (
                              <Check className="w-3.5 h-3.5 text-arena-muted" />
                            )}
                          </span>
                        )}
                      </div>
                    </div>
                  );
                })}

                {isTyping && (
                  <div className="flex items-center gap-2 text-xs text-arena-cyan italic px-2 pt-1 animate-pulse">
                    <div className="flex space-x-1">
                      <span className="w-1.5 h-1.5 bg-arena-cyan rounded-full animate-bounce"></span>
                      <span className="w-1.5 h-1.5 bg-arena-cyan rounded-full animate-bounce [animation-delay:0.2s]"></span>
                      <span className="w-1.5 h-1.5 bg-arena-cyan rounded-full animate-bounce [animation-delay:0.4s]"></span>
                    </div>
                    <span>{activeOtherUser.username} is typing...</span>
                  </div>
                )}

                <div ref={messagesEndRef} />
              </div>

              {/* Composer */}
              <div className="p-4 border-t border-arena-cardBorder bg-arena-dark">
                <form onSubmit={handleSendMessage} className="space-y-2">
                  <div className="flex gap-3">
                    <textarea
                      value={inputValue}
                      onChange={handleInputChange}
                      onKeyDown={handleKeyDown}
                      placeholder={`Message ${activeOtherUser.username}... (Press Enter to send)`}
                      maxLength={1000}
                      rows={2}
                      disabled={sending}
                      className="flex-1 bg-arena-card border border-arena-cardBorder rounded-xl px-4 py-2 text-xs sm:text-sm text-white placeholder-arena-muted resize-none focus:outline-none focus:border-arena-cyan transition-colors"
                    />
                    <button
                      type="submit"
                      disabled={!inputValue.trim() || sending}
                      className="px-5 rounded-xl bg-arena-cyan hover:bg-arena-cyan/90 disabled:opacity-40 disabled:cursor-not-allowed text-arena-dark font-bold text-xs sm:text-sm flex items-center justify-center gap-2 transition-all shadow-cyan-glow shrink-0"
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
            </>
          ) : (
            <div className="flex-1 flex flex-col items-center justify-center text-center p-8 text-arena-muted space-y-4">
              <div className="w-16 h-16 rounded-3xl bg-arena-card border border-arena-cardBorder flex items-center justify-center text-arena-cyan">
                <MessageSquare className="w-8 h-8" />
              </div>
              <div>
                <h3 className="text-base font-bold text-white">No Conversation Selected</h3>
                <p className="text-xs text-arena-muted max-w-sm mt-1">
                  Select an existing conversation from the list or start a new direct channel to begin messaging.
                </p>
              </div>
              <button
                onClick={() => setShowSearchModal(true)}
                className="px-4 py-2 rounded-xl bg-arena-cyan/15 hover:bg-arena-cyan/25 text-arena-cyan border border-arena-cyan/40 text-xs font-bold transition-all"
              >
                Find Managers
              </button>
            </div>
          )}
        </div>
      </div>

      {/* User Search Modal */}
      {showSearchModal && (
        <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="w-full max-w-md bg-arena-card border border-arena-cardBorder rounded-2xl p-5 shadow-2xl space-y-4 animate-in zoom-in-95 duration-150">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold text-white flex items-center gap-2">
                <Search className="w-4 h-4 text-arena-cyan" />
                Find a Manager
              </h3>
              <button
                onClick={() => setShowSearchModal(false)}
                className="text-arena-muted hover:text-white p-1 rounded-lg"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="relative">
              <Search className="w-4 h-4 text-arena-muted absolute left-3.5 top-3" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => handleSearchUsers(e.target.value)}
                placeholder="Search by username..."
                autoFocus
                className="w-full bg-arena-dark border border-arena-cardBorder rounded-xl pl-10 pr-4 py-2 text-xs sm:text-sm text-white placeholder-arena-muted focus:outline-none focus:border-arena-cyan"
              />
            </div>

            <div className="max-h-60 overflow-y-auto space-y-1">
              {searching && (
                <div className="p-4 text-center text-xs text-arena-muted flex items-center justify-center gap-2">
                  <Loader2 className="w-4 h-4 animate-spin text-arena-cyan" />
                  <span>Searching arena database...</span>
                </div>
              )}

              {!searching && searchResults.length === 0 && searchQuery && (
                <p className="p-4 text-center text-xs text-arena-muted">
                  No registered managers matching &quot;{searchQuery}&quot;
                </p>
              )}

              {searchResults.map((user) => (
                <button
                  key={user.id}
                  onClick={() => startConversationWith(user)}
                  className="w-full p-2.5 rounded-xl hover:bg-arena-dark border border-transparent hover:border-arena-cyan/30 flex items-center justify-between transition-colors text-left"
                >
                  <div className="flex items-center space-x-3">
                    <div className="w-8 h-8 rounded-lg bg-arena-card border border-arena-cardBorder flex items-center justify-center font-bold text-xs text-arena-cyan uppercase">
                      {user.username.slice(0, 2)}
                    </div>
                    <div>
                      <span className="text-xs font-bold text-white block">
                        {user.username}
                      </span>
                      {user.bio && (
                        <span className="text-[10px] text-arena-muted block truncate max-w-[200px]">
                          {user.bio}
                        </span>
                      )}
                    </div>
                  </div>
                  <span className="text-[11px] text-arena-cyan font-bold">Chat</span>
                </button>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export default function PrivateMessagingPage() {
  return (
    <Suspense
      fallback={
        <div className="min-h-screen bg-arena-dark flex items-center justify-center space-y-3">
          <Loader2 className="w-8 h-8 animate-spin text-arena-cyan" />
        </div>
      }
    >
      <MessagesContent />
    </Suspense>
  );
}
