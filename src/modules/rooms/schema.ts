import { z } from 'zod';
import { RoomVisibility, RoomStatus, TournamentFormat, AuctionMode, StartingPriceMode } from '@prisma/client';

export const createRoomSchema = z.object({
  name: z.string().min(3, 'Room name must be at least 3 characters').max(50, 'Room name cannot exceed 50 characters'),
  description: z.string().max(250, 'Description cannot exceed 250 characters').optional(),
  visibility: z.nativeEnum(RoomVisibility).default(RoomVisibility.PUBLIC),
  maxTeams: z.number().int().min(2, 'Must have at least 2 teams').max(20, 'Max 20 teams allowed').default(8),
  maxMembersPerTeam: z.number().int().min(1, 'At least 1 member per team').max(10, 'Max 10 members per team').default(1),
  initialPurse: z.number().positive('Purse must be positive').max(1000, 'Purse cannot exceed 1000M').default(100.0),
  squadSize: z.number().int().min(11, 'Squad size must be at least 11').max(25, 'Max squad size is 25').default(15),
  minPlayers: z.number().int().min(11, 'Minimum players must be at least 11').default(11),
  maxPlayers: z.number().int().min(11).max(25).default(18),
  playersPerRound: z.number().int().min(1).max(20).default(7),
  baseCountdownSeconds: z.number().int().min(5).max(120).default(30),
  bidIncrement: z.number().positive().default(0.5),
  antiSnipingSeconds: z.number().int().min(0).max(30).default(5),
  antiSnipingExtensionSeconds: z.number().int().min(0).max(60).default(10),
  allowUnsoldReturn: z.boolean().default(true),
  tradingDurationMinutes: z.number().int().min(1).max(120).default(15),
  tournamentFormat: z.nativeEnum(TournamentFormat).default(TournamentFormat.LEAGUE_PLAYOFF),
  randomSeed: z.string().optional(),
  auctionMode: z.nativeEnum(AuctionMode).default(AuctionMode.RUSH),
  startingPriceMode: z.nativeEnum(StartingPriceMode).default(StartingPriceMode.CATALOG),
});

export const updateRoomSettingsSchema = z.object({
  name: z.string().min(3).max(50).optional(),
  description: z.string().max(250).optional(),
  maxTeams: z.number().int().min(2).max(20).optional(),
  maxMembersPerTeam: z.number().int().min(1).max(10).optional(),
  initialPurse: z.number().positive().max(1000).optional(),
  squadSize: z.number().int().min(11).max(25).optional(),
  minPlayers: z.number().int().min(11).optional(),
  maxPlayers: z.number().int().min(11).max(25).optional(),
  playersPerRound: z.number().int().min(1).max(20).optional(),
  baseCountdownSeconds: z.number().int().min(5).max(120).optional(),
  bidIncrement: z.number().positive().optional(),
  antiSnipingSeconds: z.number().int().min(0).max(30).optional(),
  antiSnipingExtensionSeconds: z.number().int().min(0).max(60).optional(),
  allowUnsoldReturn: z.boolean().optional(),
  tradingDurationMinutes: z.number().int().min(1).max(120).optional(),
  tournamentFormat: z.nativeEnum(TournamentFormat).optional(),
  auctionMode: z.nativeEnum(AuctionMode).optional(),
  startingPriceMode: z.nativeEnum(StartingPriceMode).optional(),
});

export const updateRoomStatusSchema = z.object({
  status: z.nativeEnum(RoomStatus),
});

export const joinRoomCodeSchema = z.object({
  code: z.string().min(4).max(12).trim().toUpperCase(),
});
