export interface UserSummary {
  id: string;
  username: string;
  avatarUrl: string | null;
  bio?: string | null;
  isOnline?: boolean;
}

export interface DirectMessageDto {
  id: string;
  conversationId: string;
  senderId: string;
  content: string;
  readAt: string | null;
  createdAt: string;
  sender: UserSummary;
}

export interface ConversationSummary {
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

export interface ConversationDetailResponse {
  conversationId: string;
  otherUser: UserSummary;
  messages: DirectMessageDto[];
}
