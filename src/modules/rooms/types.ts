import { RoomStatus, RoomVisibility, RoomMemberRole, TournamentFormat, AuctionMode, StartingPriceMode } from '@prisma/client';

export interface CreateRoomInput {
  name: string;
  description?: string;
  visibility: RoomVisibility;
  maxTeams?: number;
  maxMembersPerTeam?: number;
  initialPurse?: number;
  squadSize?: number;
  minPlayers?: number;
  maxPlayers?: number;
  playersPerRound?: number;
  baseCountdownSeconds?: number;
  bidIncrement?: number;
  antiSnipingSeconds?: number;
  antiSnipingExtensionSeconds?: number;
  allowUnsoldReturn?: boolean;
  tradingDurationMinutes?: number;
  tournamentFormat?: TournamentFormat;
  randomSeed?: string;
  auctionMode?: AuctionMode | null;
  startingPriceMode?: StartingPriceMode;
}

export interface UpdateRoomSettingsInput {
  name?: string;
  description?: string;
  maxTeams?: number;
  maxMembersPerTeam?: number;
  initialPurse?: number;
  squadSize?: number;
  minPlayers?: number;
  maxPlayers?: number;
  playersPerRound?: number;
  baseCountdownSeconds?: number;
  bidIncrement?: number;
  antiSnipingSeconds?: number;
  antiSnipingExtensionSeconds?: number;
  allowUnsoldReturn?: boolean;
  tradingDurationMinutes?: number;
  tournamentFormat?: TournamentFormat;
  auctionMode?: AuctionMode | null;
  startingPriceMode?: StartingPriceMode;
}

/** The public directory lists only lobbies waiting for players (see getPublicRooms). */
export interface PublicRoomsFilter {
  search?: string;
  /** Only rooms with an open team place. */
  onlyAvailable?: boolean;
}

export interface RoomMemberDetails {
  id: string;
  userId: string;
  username: string;
  avatarUrl: string | null;
  role: RoomMemberRole;
  joinedAt: Date;
  teamId: string | null;
  teamName: string | null;
  user: {
    id: string;
    username: string;
    avatarUrl: string | null;
  } | null;
}

export interface RoomDetails {
  id: string;
  code: string;
  name: string;
  description: string | null;
  adminId: string;
  adminUsername: string;
  visibility: RoomVisibility;
  status: RoomStatus;
  maxTeams: number;
  createdAt: Date;
  settings: {
    initialPurse: number;
    squadSize: number;
    minPlayers: number;
    maxPlayers: number;
    maxMembersPerTeam: number;
    playersPerRound: number;
    baseCountdownSeconds: number;
    bidIncrement: number;
    antiSnipingSeconds: number;
    antiSnipingExtensionSeconds: number;
    allowUnsoldReturn: boolean;
    tradingDurationMinutes: number;
    tournamentFormat: TournamentFormat;
    randomSeed: string | null;
    auctionMode: AuctionMode | null;
    startingPriceMode: StartingPriceMode;
  } | null;
  members: RoomMemberDetails[];
  teams: Array<{
    id: string;
    name: string;
    badge: string | null;
    purse: number;
    initialPurse: number;
    captainId: string;
    captainUsername: string;
    members: Array<{
      userId: string;
      username: string;
      role: string;
      joinedAt: Date;
      user: {
        id: string;
        username: string;
        avatarUrl: string | null;
      } | null;
    }>;
  }>;
  isCurrentUserAdmin: boolean;
  currentUserMembership: {
    role: RoomMemberRole;
    teamId: string | null;
  } | null;
}
