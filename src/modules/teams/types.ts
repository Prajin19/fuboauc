export interface CreateTeamInput {
  name: string;
  badge?: string;
}

export interface TransferCaptaincyInput {
  targetUserId: string;
}

export interface TeamSummary {
  id: string;
  roomId: string;
  name: string;
  badge: string | null;
  purse: number;
  initialPurse: number;
  captainId: string;
  memberCount: number;
  maxMembers: number;
  isCurrentUserCaptain: boolean;
  isCurrentUserMember: boolean;
}
