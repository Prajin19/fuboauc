import crypto from 'crypto';
import { z } from 'zod';
import {
  AiPersonality,
  AuctionMode,
  PlayerPosition,
  RoomMemberRole,
  RoomStatus,
  RoomVisibility,
  TeamMemberRole,
} from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { hashPassword } from '@/lib/auth';
import { generateRoomCode } from '@/modules/rooms/service';
import { AI_TEAM_NAMES, botUsername, MAX_AI_TEAMS, PERSONALITY_ORDER, PERSONALITY_PROFILES } from './ai-personalities';
import { rankByStrength, squadStrength } from './squad-strength';

/**
 * Practice auctions against AI teams. A practice auction is an ordinary room run by the usual
 * auction engine (Rush rules, the usual pool draw, bidding rules and lot timer), marked isDemo:
 * private, hidden from browsing, the dashboard and join-by-code, and finished when its auction
 * ends (no trading or tournament). Its AI teams are captained by shared bot users that never
 * sign in (their usernames contain a hyphen, which registration does not allow) and bid through
 * the demo driver on the server. A person has at most one practice auction: starting a new one
 * deletes the old one.
 */

export const DEMO_MIN_BUDGET = 100;
export const DEMO_MAX_BUDGET = 1000;

/** The rules of every practice auction. */
export const DEMO_ROOM_SETTINGS = {
  auctionMode: AuctionMode.RUSH,
  squadSize: 15,
  minPlayers: 11,
  maxPlayers: 18,
  baseCountdownSeconds: 15,
  antiSnipingSeconds: 5,
  antiSnipingExtensionSeconds: 8,
  bidIncrement: 0.5,
  allowUnsoldReturn: true,
} as const;

export const createDemoSchema = z.object({
  aiTeams: z.number().int().min(1).max(MAX_AI_TEAMS),
  budget: z.number().int().min(DEMO_MIN_BUDGET).max(DEMO_MAX_BUDGET),
  teamName: z
    .string()
    .trim()
    .min(2, 'Team name must be at least 2 characters')
    .max(30, 'Team name cannot exceed 30 characters'),
});
export type CreateDemoInput = z.infer<typeof createDemoSchema>;

/** The bot users for AI slots 1..count (created the first time they are needed). */
async function ensureBotUsers(count: number): Promise<string[]> {
  const ids: string[] = [];
  for (let slot = 1; slot <= count; slot++) {
    const username = botUsername(slot);
    const existing = await prisma.user.findUnique({ where: { username }, select: { id: true, isBot: true } });
    if (existing) {
      if (!existing.isBot) throw new Error(`The username ${username} is taken by a person's account.`);
      ids.push(existing.id);
      continue;
    }
    // A password nobody knows: the bot never signs in.
    const passwordHash = await hashPassword(crypto.randomBytes(32).toString('hex'));
    const bot = await prisma.user.upsert({
      where: { username },
      create: { username, email: `${username}@bots.fuboauc.invalid`, passwordHash, isBot: true },
      update: {},
      select: { id: true, isBot: true },
    });
    if (!bot.isBot) throw new Error(`The username ${username} is taken by a person's account.`);
    ids.push(bot.id);
  }
  return ids;
}

/** Deletes the person's practice auctions (all of a room's data goes with it). Returns their ids. */
export async function deleteDemoRooms(userId: string, onlyRoomId?: string): Promise<string[]> {
  const rooms = await prisma.room.findMany({
    where: { adminId: userId, isDemo: true, ...(onlyRoomId ? { id: onlyRoomId } : {}) },
    select: { id: true },
  });
  if (rooms.length === 0) return [];
  const ids = rooms.map((r) => r.id);
  // A sale that was closing when the room was stopped can still be moving on to the next player
  // (the engine's result pause): the cascade then deadlocks with it once. Try again.
  for (let attempt = 1; ; attempt++) {
    try {
      await prisma.room.deleteMany({ where: { id: { in: ids }, adminId: userId, isDemo: true } });
      return ids;
    } catch (err) {
      if (attempt >= 3 || !/deadlock|40P01|P2034/i.test(String((err as Error)?.message ?? err))) throw err;
      await new Promise((r) => setTimeout(r, 200 * attempt));
    }
  }
}

/**
 * Creates a practice auction for the person: their team and `aiTeams` AI teams, each with
 * `budget`, in a room ready to start (the caller starts it). The AI personalities go round in a
 * random order, so every room has a mix.
 */
export async function createDemoRoom(
  userId: string,
  input: CreateDemoInput
): Promise<{ id: string; code: string }> {
  const { aiTeams, budget, teamName } = createDemoSchema.parse(input);
  const user = await prisma.user.findUnique({ where: { id: userId }, select: { id: true, isBot: true } });
  if (!user || user.isBot) throw new Error('User not found');

  const botIds = await ensureBotUsers(aiTeams);
  const names = AI_TEAM_NAMES.filter((n) => n.toLowerCase() !== teamName.toLowerCase())
    .map((n) => ({ n, k: crypto.randomInt(1_000_000) }))
    .sort((a, b) => a.k - b.k)
    .slice(0, aiTeams)
    .map((x) => x.n);
  const offset = crypto.randomInt(PERSONALITY_ORDER.length);
  const personalities = Array.from({ length: aiTeams }, (_, i) => PERSONALITY_ORDER[(offset + i) % PERSONALITY_ORDER.length]);

  let code = generateRoomCode();
  for (let attempt = 0; attempt < 10 && (await prisma.room.findUnique({ where: { code } })); attempt++) {
    code = generateRoomCode();
  }

  const room = await prisma.$transaction(async (tx) => {
    const created = await tx.room.create({
      data: {
        code,
        name: 'Practice auction',
        description: `${teamName} against ${aiTeams} AI team${aiTeams === 1 ? '' : 's'}`,
        adminId: userId,
        visibility: RoomVisibility.PRIVATE,
        status: RoomStatus.AUCTION_READY,
        maxTeams: aiTeams + 1,
        isDemo: true,
      },
    });
    await tx.roomSettings.create({
      data: { roomId: created.id, initialPurse: budget, maxMembersPerTeam: 1, ...DEMO_ROOM_SETTINGS },
    });
    await tx.roomMembership.create({ data: { roomId: created.id, userId, role: RoomMemberRole.ADMIN } });

    const teams = [
      { name: teamName, captainId: userId, aiPersonality: null as AiPersonality | null },
      ...personalities.map((p, i) => ({ name: names[i], captainId: botIds[i], aiPersonality: p })),
    ];
    for (const t of teams) {
      const team = await tx.team.create({
        data: {
          roomId: created.id,
          name: t.name,
          purse: budget,
          initialPurse: budget,
          captainId: t.captainId,
          aiPersonality: t.aiPersonality,
        },
      });
      await tx.teamMember.create({ data: { teamId: team.id, userId: t.captainId, role: TeamMemberRole.CAPTAIN } });
    }
    return created;
  });
  return { id: room.id, code: room.code };
}

/** The person's current practice auction, if any. */
export async function getCurrentDemo(userId: string) {
  return prisma.room.findFirst({
    where: { adminId: userId, isDemo: true },
    orderBy: { createdAt: 'desc' },
    select: { id: true, code: true, status: true, createdAt: true },
  });
}

/** The person's practice auction by its code (null: none of theirs has that code). */
export async function findOwnDemo(userId: string, code: string) {
  return prisma.room.findFirst({
    where: { code: code.toUpperCase(), adminId: userId, isDemo: true },
    select: { id: true, code: true, status: true },
  });
}

export interface DemoTeamInfo {
  teamId: string;
  name: string;
  isYou: boolean;
  personality: AiPersonality | null;
  personalityLabel: string | null;
  personalityBlurb: string | null;
}

/** Who is who in the room: the person's team and the AI teams with their personalities. */
export async function getDemoTeams(roomId: string, userId: string): Promise<DemoTeamInfo[]> {
  const teams = await prisma.team.findMany({
    where: { roomId },
    orderBy: { createdAt: 'asc' },
    select: { id: true, name: true, captainId: true, aiPersonality: true },
  });
  return teams.map((t) => {
    const profile = t.aiPersonality ? PERSONALITY_PROFILES[t.aiPersonality] : null;
    return {
      teamId: t.id,
      name: t.name,
      isYou: t.captainId === userId,
      personality: t.aiPersonality,
      personalityLabel: profile?.label ?? null,
      personalityBlurb: profile?.blurb ?? null,
    };
  });
}

export interface DemoResultTeam extends DemoTeamInfo {
  /** Place by squad strength (squadStrength). The strength itself is never sent: it comes from
   * player ratings, and a one-player squad's strength would give his rating away. */
  rank: number;
  formation: string;
  canFieldEleven: boolean;
  players: number;
  spent: number;
  purseLeft: number;
  initialPurse: number;
  /** The best eleven by slot: position and player (null: nobody for that slot). */
  eleven: Array<{ position: PlayerPosition; player: { id: string; name: string; price: number } | null }>;
  bench: Array<{ id: string; name: string; position: PlayerPosition; price: number }>;
}

/**
 * Final standings: squads ranked by strength (their best eleven by the hidden ratings, worked out
 * on the server), strongest first; equal strength goes to the team with more money left. Only the
 * rank is returned, never the strength.
 */
export async function getDemoResults(roomId: string, userId: string): Promise<DemoResultTeam[]> {
  const [info, teams] = await Promise.all([
    getDemoTeams(roomId, userId),
    prisma.team.findMany({
      where: { roomId },
      select: {
        id: true,
        purse: true,
        initialPurse: true,
        purchases: { where: { roomId }, select: { playerId: true, price: true } },
        squad: {
          select: {
            player: {
              select: { id: true, name: true, primaryPosition: true, secondaryPosition: true, overallRating: true },
            },
          },
        },
      },
    }),
  ]);
  const rows = teams.map((t) => {
    const players = t.squad.map((s) => ({ ...s.player, rating: s.player.overallRating }));
    const price = new Map(t.purchases.map((p) => [p.playerId, p.price]));
    const s = squadStrength(players);
    const meta = info.find((i) => i.teamId === t.id)!;
    const brief = (i: number) => ({ id: players[i].id, name: players[i].name, price: price.get(players[i].id) ?? 0 });
    return {
      ...meta,
      rank: 0,
      score: s.score,
      formation: s.formation,
      canFieldEleven: s.canFieldEleven,
      players: players.length,
      spent: Math.round((t.initialPurse - t.purse) * 100) / 100,
      purseLeft: t.purse,
      initialPurse: t.initialPurse,
      eleven: s.eleven.map((slot) => ({ position: slot.position, player: slot.index >= 0 ? brief(slot.index) : null })),
      bench: s.bench.map((i) => ({ ...brief(i), position: players[i].primaryPosition })),
    };
  });
  return rankByStrength(rows).map(({ score: _score, ...r }, i) => ({ ...r, rank: i + 1 }));
}
