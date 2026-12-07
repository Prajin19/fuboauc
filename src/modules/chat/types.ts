export interface RoomMessageUser {
  id: string;
  username: string;
  avatarUrl: string | null;
}

export interface RoomMessageDto {
  id: string;
  roomId: string;
  userId: string;
  content: string;
  createdAt: string;
  user: RoomMessageUser;
}

export interface RoomChatHistoryResponse {
  messages: RoomMessageDto[];
  totalCount: number;
  hasMore: boolean;
  nextCursor?: string;
}

export interface RoomChatUnreadDto {
  roomId: string;
  roomCode: string;
  unreadCount: number;
}
