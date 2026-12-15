'use client';

import React, { useState, useEffect, useRef, Suspense } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import Link from 'next/link';
import { getClientSocket } from '@/lib/socket-client';
import { ArrowLeft, Close, Check, CheckDouble, Spinner, Plus, Search, Send } from '@/components/icons';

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

  // Scrolls the message list only; scrollIntoView also scrolled the whole page.
  const scrollToBottom = (smooth = true) => {
    const list = messagesEndRef.current?.parentElement;
    if (!list) return;
    const behavior = smooth ? 'smooth' : 'auto';
    list.scrollTo({ top: list.scrollHeight, behavior });
    // The server's copy of a sent message lands a moment later and can add a few pixels.
    setTimeout(() => list.scrollTo({ top: list.scrollHeight, behavior }), 400);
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

  // On phones there is room for one column: the inbox, or the open conversation (with a way back).
  const threadOpen = !!(activeConversationId && activeOtherUser);
  const backToInbox = () => {
    setActiveConversationId(null);
    setActiveOtherUser(null);
  };

  return (
    <div className="h-[calc(100dvh_-_114px_-_env(safe-area-inset-bottom))] md:h-[calc(100dvh_-_57px)] min-h-[26rem] bg-canvas text-ink flex flex-col">
      {/* Top Banner Navigation (hidden on phones while a conversation is open) */}
      <div className={`${threadOpen ? 'hidden sm:block' : ''} band shrink-0`}>
        <div className="relative max-w-7xl w-full mx-auto px-4 sm:px-6 lg:px-8 py-5 flex items-end justify-between gap-4">
          <div className="min-w-0">
            <Link
              href="/dashboard"
              className="kicker inline-flex items-center gap-1.5 mb-2 hover:!text-white transition-colors"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span>Dashboard</span>
            </Link>
            <h1 className="font-display text-4xl sm:text-5xl leading-[0.9] tracking-wide flex flex-wrap items-baseline gap-x-3">
              <span>Tactical Hotline</span>
              <span className="font-cond text-xs font-bold uppercase tracking-[0.16em] text-signal">
                1-on-1 Direct Messages
              </span>
            </h1>
            <p className="text-xs text-white/60 mt-1.5 hidden sm:block">
              Private negotiations, scout intel & manager communications
            </p>
          </div>

          <button
            onClick={() => setShowSearchModal(true)}
            className="h-10 px-4 shrink-0 rounded-full bg-arena-green hover:bg-arena-green-hover text-white font-cond font-bold text-sm uppercase tracking-[0.12em] flex items-center gap-1.5 transition-colors press"
          >
            <Plus className="w-4 h-4" />
            <span>New Chat</span>
          </button>
        </div>
      </div>

      {/* Main Messenger Grid */}
      <div className="flex-1 min-h-0 flex overflow-hidden max-w-7xl w-full mx-auto sm:px-6 lg:px-8 sm:py-6">
        {/* Left Column: Conversations List */}
        <div className={`${threadOpen ? 'hidden sm:flex' : 'flex'} w-full sm:w-80 md:w-96 border border-hairline-soft sm:border-r-0 flex-col overflow-hidden shrink-0`}>
          <div className="p-3 border-b-2 border-ink">
            <button
              onClick={() => setShowSearchModal(true)}
              className="w-full h-10 bg-arena-surface border border-transparent rounded-full px-4 text-sm text-arena-muted flex items-center gap-2 hover:border-ink transition-colors text-left"
            >
              <Search className="w-3.5 h-3.5 text-arena-muted" />
              <span>Search managers or find user...</span>
            </button>
          </div>

          <div className="flex-1 overflow-y-auto divide-y divide-hairline-soft">
            {loadingConversations && (
              <div className="flex flex-col items-center justify-center h-48 space-y-2 text-arena-muted">
                <Spinner className="w-6 h-6 animate-spin text-arena-green" />
                <span className="text-xs">Loading conversations...</span>
              </div>
            )}

            {!loadingConversations && conversations.length === 0 && (
              <div className="p-6 text-center text-arena-muted space-y-2">
                <p className="font-display text-2xl leading-none tracking-wide text-ink">No active chats</p>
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
                  className={`w-full px-4 py-3 flex items-center space-x-3 text-left border-l-4 transition-colors ${
                    isActive
                      ? 'bg-mint border-arena-green'
                      : 'border-transparent hover:bg-arena-surface hover:border-hairline'
                  }`}
                >
                  <div className="relative shrink-0">
                    <div className="w-10 h-10 rounded-full bg-ink flex items-center justify-center font-display text-lg text-white uppercase">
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
                      <span className="font-cond text-base font-semibold uppercase tracking-[0.04em] text-ink truncate">
                        {conv.otherUser.username}
                      </span>
                      {conv.lastMessage && (
                        <span className="font-cond text-xs text-arena-muted shrink-0">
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
                        <span className="min-w-5 h-5 px-1 rounded-full bg-arena-green text-white font-cond font-bold text-xs flex items-center justify-center shrink-0">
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
        <div className={`${threadOpen ? 'flex' : 'hidden sm:flex'} flex-1 min-w-0 border border-hairline-soft flex-col overflow-hidden`}>
          {activeConversationId && activeOtherUser ? (
            <>
              {/* Header */}
              <div className="px-4 sm:px-6 py-3 border-b-2 border-ink flex items-center justify-between">
                <div className="flex items-center space-x-3 min-w-0">
                  <button
                    type="button"
                    onClick={backToInbox}
                    className="sm:hidden w-9 h-9 shrink-0 rounded-full border border-hairline hover:border-ink flex items-center justify-center text-ink transition-colors press"
                    aria-label="Back to conversations"
                    title="Back to conversations"
                  >
                    <ArrowLeft className="w-4 h-4" />
                  </button>
                  <div className="relative shrink-0">
                    <div className="w-11 h-11 rounded-full bg-ink flex items-center justify-center font-display text-xl text-white uppercase">
                      {activeOtherUser.username.slice(0, 2)}
                    </div>
                    <span
                      className={`absolute -bottom-0.5 -right-0.5 w-2.5 h-2.5 rounded-full border-2 border-arena-card ${
                        activeOtherUser.isOnline ? 'bg-arena-green' : 'bg-arena-muted/40'
                      }`}
                    />
                  </div>
                  <div>
                    <h2 className="font-display text-3xl leading-none tracking-wide text-ink flex items-center gap-2">
                      {activeOtherUser.username}
                    </h2>
                    <p className="kicker flex items-center gap-1.5 mt-0.5">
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
              <div className="flex-1 overflow-y-auto p-4 sm:p-6 space-y-4 bg-arena-surface/60">
                {loadingMessages && (
                  <div className="flex flex-col items-center justify-center h-48 space-y-2 text-arena-muted">
                    <Spinner className="w-6 h-6 animate-spin text-arena-green" />
                    <span className="text-xs">Loading message history...</span>
                  </div>
                )}

                {!loadingMessages && messages.length === 0 && (
                  <div className="flex flex-col items-center justify-center h-64 text-center text-arena-muted px-4">
                    <h3 className="font-display text-3xl leading-none tracking-wide text-ink">Direct Channel Established</h3>
                    <p className="text-sm text-arena-muted mt-2 max-w-sm">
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
                        className={`max-w-[80%] sm:max-w-[70%] px-4 py-2.5 rounded-2xl text-xs sm:text-sm leading-relaxed break-words ${
                          isMe
                            ? 'bg-ink text-white rounded-tr-none'
                            : 'bg-canvas border border-hairline-soft text-ink rounded-tl-none'
                        }`}
                      >
                        {msg.content}
                      </div>
                      <div className="flex items-center gap-1.5 mt-1 px-1">
                        <span className="font-cond text-xs text-arena-muted">{timeStr}</span>
                        {isMe && (
                          <span title={msg.readAt ? 'Read' : 'Delivered'}>
                            {msg.readAt ? (
                              <CheckDouble className="w-3.5 h-3.5 text-arena-green" />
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
                  <div className="flex items-center gap-2 text-xs text-arena-muted italic px-2 pt-1">
                    <div className="flex space-x-1">
                      <span className="w-1.5 h-1.5 bg-arena-green rounded-full animate-bounce"></span>
                      <span className="w-1.5 h-1.5 bg-arena-green rounded-full animate-bounce [animation-delay:0.2s]"></span>
                      <span className="w-1.5 h-1.5 bg-arena-green rounded-full animate-bounce [animation-delay:0.4s]"></span>
                    </div>
                    <span>{activeOtherUser.username} is typing...</span>
                  </div>
                )}

                <div ref={messagesEndRef} />
              </div>

              {/* Composer */}
              <div className="p-4 border-t border-hairline-soft bg-canvas">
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
                      className="flex-1 bg-arena-surface border-0 border-l-4 border-hairline px-4 py-2 text-sm text-ink placeholder-arena-muted resize-none focus:outline-none focus:border-arena-green transition-colors"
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
            </>
          ) : (
            <div className="flex-1 dot-grid flex flex-col items-center justify-center text-center p-8 text-arena-muted space-y-5">
              <div>
                <h3 className="font-display text-4xl leading-none tracking-wide text-ink">No Conversation Selected</h3>
                <p className="text-sm text-arena-muted max-w-sm mt-2">
                  Select an existing conversation from the list or start a new direct channel to begin messaging.
                </p>
              </div>
              <button
                onClick={() => setShowSearchModal(true)}
                className="h-10 px-5 rounded-full bg-ink text-white hover:bg-arena-green font-cond font-bold text-sm uppercase tracking-[0.12em] transition-colors press"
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
          <div className="w-full max-w-md bg-canvas border-t-4 border-arena-green p-6 space-y-4 animate-rise">
            <div className="flex items-center justify-between">
              <h3 className="font-display text-3xl leading-none tracking-wide text-ink flex items-center gap-2">
                Find a Manager
              </h3>
              <button
                onClick={() => setShowSearchModal(false)}
                aria-label="Close"
                className="text-arena-muted hover:text-ink p-1 rounded-full"
              >
                <Close className="w-4 h-4" />
              </button>
            </div>

            <div className="relative">
              <Search className="w-4 h-4 text-arena-muted absolute left-4 top-3" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => handleSearchUsers(e.target.value)}
                placeholder="Search by username..."
                autoFocus
                className="w-full h-10 bg-arena-surface border border-transparent rounded-full pl-10 pr-4 text-sm text-ink placeholder-arena-muted focus:outline-none focus:border-ink"
              />
            </div>

            <div className="max-h-60 overflow-y-auto divide-y divide-hairline-soft">
              {searching && (
                <div className="p-4 text-center text-xs text-arena-muted flex items-center justify-center gap-2">
                  <Spinner className="w-4 h-4 animate-spin text-arena-green" />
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
                  className="group w-full px-3 py-2.5 border-l-4 border-transparent hover:border-arena-green hover:bg-arena-surface flex items-center justify-between transition-colors text-left"
                >
                  <div className="flex items-center space-x-3">
                    <div className="w-9 h-9 rounded-full bg-ink flex items-center justify-center font-display text-base text-white uppercase">
                      {user.username.slice(0, 2)}
                    </div>
                    <div>
                      <span className="font-cond text-base font-semibold uppercase tracking-[0.04em] text-ink block">
                        {user.username}
                      </span>
                      {user.bio && (
                        <span className="text-[10px] text-arena-muted block truncate max-w-[200px]">
                          {user.bio}
                        </span>
                      )}
                    </div>
                  </div>
                  <span className="font-cond text-xs font-bold uppercase tracking-[0.14em] text-arena-green group-hover:translate-x-0.5 transition-transform">Chat</span>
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
          <Spinner className="w-8 h-8 animate-spin text-arena-green" />
        </div>
      }
    >
      <MessagesContent />
    </Suspense>
  );
}
