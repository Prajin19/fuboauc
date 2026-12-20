import { prisma } from '@/lib/prisma';
import { Player, PlayerCategory, PlayerPosition, RoomStatus, Prisma, StartingPriceMode } from '@prisma/client';
import { FLAT_STARTING_PRICE } from '../players/rating-pricing';
import {
  DEFAULT_ROUND_COMPOSITION,
  DEFAULT_CATEGORY_WEIGHTS,
  RoundCompositionConfig,
  CategoryWeightsConfig,
  PositionGroup,
  GROUP_TO_POSITIONS,
} from '../players/types';
import {
  assignPositions,
  canPlayPosition,
  elevenPerTeamPositions,
  guaranteedPoolPositions,
  POOL_SPARE_PER_TEAM,
} from '../squad/squad-positions';

/**
 * Seeded PRNG (SplitMix32) providing 100% deterministic, reproducible pseudo-random numbers.
 */
export function createPrng(seedStr: string): () => number {
  let hash = 1779033703 ^ seedStr.length;
  for (let i = 0; i < seedStr.length; i++) {
    hash = Math.imul(hash ^ seedStr.charCodeAt(i), 3432918353);
    hash = (hash << 13) | (hash >>> 19);
  }
  let s = hash >>> 0;

  return function nextFloat(): number {
    s |= 0;
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export interface RandomizationOptions {
  totalRounds?: number;
  playersPerRound?: number;
  seed?: string;
  roundComposition?: Partial<RoundCompositionConfig>;
  categoryWeights?: Partial<CategoryWeightsConfig>;
}

export interface PoolPreviewData {
  roomId: string;
  roomName: string;
  isPoolLocked: boolean;
  totalPlayers: number;
  totalRounds: number;
  playersPerRound: number;
  randomSeed: string;
  positionalBreakdown: Record<string, number>;
  categoryBreakdown?: Record<string, number>;
  averageRating?: number;
  rounds: Array<{
    roundNumber: number;
    players: Array<{
      id: string;
      name: string;
      position: string;
      category?: string;
      overallRating?: number;
      basePrice: number;
      selectionOrder: number;
      status?: string;
    }>;
  }>;
}

/**
 * Intelligent Weighted Randomization Engine
 * Selects an isolated, balanced player pool for a specific auction room without touching other rooms.
 */
/**
 * Starting price of a pool player (single source of truth for pool generation). Rooms set up
 * with system prices (the default) open each player at his catalog price, the same figure the
 * auction screen shows as "Catalog Price", in every auction mode and for any purse or squad
 * target; rooms set up with flat prices open every player at FLAT_STARTING_PRICE.
 */
export function poolStartingPrice(
  player: Pick<Player, 'basePrice'>,
  mode: StartingPriceMode = StartingPriceMode.CATALOG
): number {
  return mode === StartingPriceMode.FLAT ? FLAT_STARTING_PRICE : player.basePrice;
}

/** poolStartingPrice for one room's starting-price setting. */
function roomStartingPrice(settings: { startingPriceMode?: StartingPriceMode | null } | null | undefined) {
  const mode = settings?.startingPriceMode ?? StartingPriceMode.CATALOG;
  return (player: Player) => poolStartingPrice(player, mode);
}

/**
 * Fixed order for every catalog read a seeded draw walks: without it Postgres returns rows in
 * physical order, which changes whenever rows are updated (for example by a re-seed), so the
 * same seed could draw a different pool.
 */
const CATALOG_ORDER: Prisma.PlayerOrderByWithRelationInput = { id: 'asc' };

type RoundsData = Array<{
  roundNumber: number;
  players: Array<{ player: Player; selectionOrder: number; basePrice: number }>;
}>;

function poolRecord(roomId: string, player: Player, selectionOrder: number, assignedRound: number, basePrice: number) {
  return {
    roomId,
    playerId: player.id,
    selectionOrder,
    assignedRound,
    status: 'SCHEDULED' as const,
    isEligibleForReintroduction: true,
    basePriceSnapshot: basePrice,
    playerSnapshot: {
      name: player.name,
      position: player.primaryPosition,
      category: player.performanceCategory,
      rating: player.overallRating,
      nationality: player.nationality,
    },
  };
}

/** Category-weighted random pick (same weighting as the per-round generator). */
function weightedPick(cands: Player[], weights: CategoryWeightsConfig, prng: () => number): Player | null {
  if (cands.length === 0) return null;
  let total = 0;
  for (const p of cands) total += weights[p.performanceCategory] || 15;
  let r = prng() * total;
  for (const p of cands) {
    r -= weights[p.performanceCategory] || 15;
    if (r <= 0) return p;
  }
  return cands[cands.length - 1];
}

/** One player per position: a player whose main position it is when possible, else one who can cover it. */
function pickForPositions(
  catalog: Player[],
  positions: PlayerPosition[],
  used: Set<string>,
  weights: CategoryWeightsConfig,
  prng: () => number
): { picked: Player[]; shortfall: PlayerPosition[] } {
  const picked: Player[] = [];
  const shortfall: PlayerPosition[] = [];
  for (const pos of positions) {
    const exact = catalog.filter((p) => !used.has(p.id) && p.primaryPosition === pos);
    const cands = exact.length ? exact : catalog.filter((p) => !used.has(p.id) && canPlayPosition(p, pos));
    const pick = weightedPick(cands, weights, prng);
    if (!pick) {
      shortfall.push(pos);
      continue;
    }
    used.add(pick.id);
    picked.push(pick);
  }
  return { picked, shortfall };
}

/** Spare outfield players (goalkeepers come only from the guarantees: a team may hold two). */
function pickSpares(
  catalog: Player[],
  count: number,
  used: Set<string>,
  weights: CategoryWeightsConfig,
  prng: () => number
): Player[] {
  const out: Player[] = [];
  while (out.length < count) {
    const pick = weightedPick(
      catalog.filter((p) => !used.has(p.id) && p.primaryPosition !== PlayerPosition.GK),
      weights,
      prng
    );
    if (!pick) break;
    used.add(pick.id);
    out.push(pick);
  }
  return out;
}

/**
 * The default pool: for every team the positions of a legal eleven plus depth
 * (squad-positions POOL_GUARANTEE_TIERS), then spare outfield players up to
 * (squad target + POOL_SPARE_PER_TEAM) players per team.
 */
export function pickPlayablePool(
  catalog: Player[],
  teams: number,
  squadSize: number,
  weights: CategoryWeightsConfig,
  prng: () => number
): { players: Player[]; shortfall: PlayerPosition[] } {
  const used = new Set<string>();
  const { picked, shortfall } = pickForPositions(catalog, guaranteedPoolPositions(teams), used, weights, prng);
  const spares = pickSpares(
    catalog,
    Math.max(0, teams * (squadSize + POOL_SPARE_PER_TEAM) - picked.length),
    used,
    weights,
    prng
  );
  return { players: [...picked, ...spares], shortfall };
}

/** Shuffles the players and deals them into rounds of `playersPerRound` (the last round may be shorter). */
function dealIntoRounds(
  players: Player[],
  playersPerRound: number,
  prng: () => number,
  price: (p: Player) => number,
  firstRound = 1,
  firstOrder = 1
): RoundsData {
  const order = [...players];
  for (let i = order.length - 1; i > 0; i--) {
    const j = Math.floor(prng() * (i + 1));
    [order[i], order[j]] = [order[j], order[i]];
  }
  const rounds: RoundsData = [];
  order.forEach((player, idx) => {
    const r = Math.floor(idx / playersPerRound);
    if (!rounds[r]) rounds[r] = { roundNumber: firstRound + r, players: [] };
    rounds[r].players.push({ player, selectionOrder: firstOrder + idx, basePrice: price(player) });
  });
  return rounds;
}

/**
 * Called when the auction is initialized (teams are final) for a pool that was not
 * locked: adds whatever the pool lacks for every team to field a legal eleven
 * (guaranteed positions and spare players), as extra rounds at the end. Players already
 * in the pool are kept. Returns the number of players added.
 */
export async function topUpPoolForTeams(tx: Tx, roomId: string, teamCount: number): Promise<number> {
  const room = await tx.room.findUnique({ where: { id: roomId }, include: { settings: true } });
  if (!room) throw new Error('Room not found');
  const existing = await tx.roomAuctionPlayer.findMany({
    where: { roomId },
    include: { player: true },
    orderBy: [{ selectionOrder: 'asc' }, { playerId: 'asc' }],
  });
  const missing = assignPositions(guaranteedPoolPositions(teamCount), existing.map((e) => e.player)).ownUnfilled;
  const target = teamCount * ((room.settings?.squadSize ?? 15) + POOL_SPARE_PER_TEAM);
  if (missing.length === 0 && existing.length >= target) return 0;

  const catalog = await tx.player.findMany({ orderBy: CATALOG_ORDER });
  const used = new Set(existing.map((e) => e.playerId));
  const prng = createPrng(`${room.settings?.randomSeed ?? roomId}-top-up`);
  const { picked } = pickForPositions(catalog, missing, used, DEFAULT_CATEGORY_WEIGHTS, prng);
  const spares = pickSpares(
    catalog,
    Math.max(0, target - existing.length - picked.length),
    used,
    DEFAULT_CATEGORY_WEIGHTS,
    prng
  );
  const added = [...picked, ...spares];
  if (added.length === 0) return 0;

  const lastRound = existing.reduce((m, e) => Math.max(m, e.assignedRound), 0);
  const lastOrder = existing.reduce((m, e) => Math.max(m, e.selectionOrder), 0);
  const rounds = dealIntoRounds(
    added,
    Math.max(1, room.settings?.playersPerRound ?? 7),
    prng,
    roomStartingPrice(room.settings),
    lastRound + 1,
    lastOrder + 1
  );
  await tx.roomAuctionPlayer.createMany({
    data: rounds.flatMap((rd) =>
      rd.players.map((it) => poolRecord(roomId, it.player, it.selectionOrder, rd.roundNumber, it.basePrice))
    ),
  });
  return added.length;
}

/**
 * Positions the catalog cannot supply when every one of `teams` teams needs a complete
 * eleven (empty when it can supply them all).
 */
export async function catalogShortfallForTeams(client: Tx, teams: number): Promise<PlayerPosition[]> {
  const catalog = await client.player.findMany({
    select: { id: true, primaryPosition: true, secondaryPosition: true },
    orderBy: CATALOG_ORDER,
  });
  return Array.from(new Set(assignPositions(elevenPerTeamPositions(teams), catalog).ownUnfilled));
}

/**
 * Raised when the pool cannot change in the room's current state (auction initialized,
 * room past AUCTION_READY, or pool locked). Routes map it to HTTP 409.
 */
export class PoolStateError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PoolStateError';
  }
}

/** Refusal for every hand control of the pool (preview, re-roll, lock, exclude). */
export const POOL_IS_AUTOMATIC =
  'The server draws and locks the player pool when the auction starts. It cannot be previewed or changed; each player is revealed when their lot comes up.';

/** The only room statuses in which the player pool may be generated or edited. */
export const POOL_EDITABLE_ROOM_STATUSES: RoomStatus[] = [
  RoomStatus.WAITING,
  RoomStatus.REGISTRATION_CLOSED,
  RoomStatus.AUCTION_READY,
];

type Tx = Prisma.TransactionClient;

/**
 * Locks the room row for a pool change and returns the room. FOR NO KEY UPDATE
 * serializes pool changes with each other, with auction initialization (Room FOR UPDATE)
 * and with room status changes, without blocking FK checks.
 */
async function lockRoomForPoolChange(tx: Tx, roomId: string) {
  await tx.$queryRaw`SELECT "id" FROM "Room" WHERE "id" = ${roomId} FOR NO KEY UPDATE`;
  const room = await tx.room.findUnique({ where: { id: roomId }, include: { settings: true } });
  if (!room) {
    throw new Error('Room not found');
  }
  return room;
}

/** Throws PoolStateError unless the room is pre-auction and no auction data exists. */
async function assertPoolEditable(tx: Tx, room: { id: string; status: RoomStatus }) {
  if (!POOL_EDITABLE_ROOM_STATUSES.includes(room.status)) {
    throw new PoolStateError(
      `The auction pool cannot change after the auction has been initialized (room status: ${room.status}).`
    );
  }
  const auction = await tx.auction.findUnique({ where: { roomId: room.id }, select: { id: true } });
  const lots = await tx.auctionLot.count({ where: { roomId: room.id } });
  if (auction || lots > 0) {
    throw new PoolStateError('The auction pool cannot change after the auction has been initialized.');
  }
}

/**
 * Generates (or re-rolls) a room's pool atomically under a room lock.
 * Only allowed before the auction is initialized; respects the pool lock unless
 * `forceRegenerate` (internal pre-auction use only; never bypasses the status gate).
 * With `onlyIfEmpty`, an existing pool is left untouched (used by GET auto-generation).
 */
export async function generateRoomAuctionPool(
  roomId: string,
  options: RandomizationOptions = {},
  forceRegenerate: boolean = false,
  behaviour: { onlyIfEmpty?: boolean } = {}
): Promise<PoolPreviewData> {
  await prisma.$transaction(
    async (tx) => {
      await buildAndPersistPool(tx, roomId, options, forceRegenerate, behaviour.onlyIfEmpty ?? false);
    },
    { timeout: 20000, maxWait: 10000 }
  );
  return readPoolPreview(roomId);
}

async function buildAndPersistPool(
  tx: Tx,
  roomId: string,
  options: RandomizationOptions,
  forceRegenerate: boolean,
  onlyIfEmpty: boolean
): Promise<void> {
  const room = await lockRoomForPoolChange(tx, roomId);

  if (onlyIfEmpty) {
    const existing = await tx.roomAuctionPlayer.count({ where: { roomId } });
    if (existing > 0) return; // a concurrent request already generated the pool
  }

  await assertPoolEditable(tx, room);

  if (room.settings?.isPoolLocked && !forceRegenerate) {
    throw new PoolStateError('Cannot regenerate auction pool: Pool sequence is locked for auction');
  }

  // 1. Determine configuration parameters
  const seed = options.seed || room.settings?.randomSeed || `seed_${roomId}_${Date.now()}`;
  const prng = createPrng(seed);

  const playersPerRound = options.playersPerRound ?? room.settings?.playersPerRound ?? 7;

  // Default: a pool from which every team can field a legal eleven. An explicit round
  // count or round composition keeps the fixed per-round layout below.
  if (options.totalRounds === undefined && options.roundComposition === undefined) {
    const teamCount = await tx.team.count({ where: { roomId } });
    // While registration is open more teams can still join, so plan for the room's capacity;
    // once it is closed, plan for the teams that actually joined.
    const plannedTeams = room.status === RoomStatus.WAITING ? Math.max(room.maxTeams, teamCount) : Math.max(2, teamCount);
    const catalog = await tx.player.findMany({ orderBy: CATALOG_ORDER });
    if (catalog.length < 50) {
      throw new Error('Player catalog contains insufficient players. Please run seed script first.');
    }
    const weights: CategoryWeightsConfig = { ...DEFAULT_CATEGORY_WEIGHTS, ...(options.categoryWeights || {}) };
    const { players } = pickPlayablePool(catalog, plannedTeams, room.settings?.squadSize ?? 15, weights, prng);
    const rounds = dealIntoRounds(players, Math.max(1, playersPerRound), prng, roomStartingPrice(room.settings));
    await replacePool(tx, roomId, rounds, seed);
    return;
  }

  // Calculate total rounds based on maxTeams: e.g. for 8 teams, default 8-10 rounds (56-70 players)
  const estimatedRoundsNeeded = Math.max(3, Math.ceil((room.maxTeams * 14) / playersPerRound));
  const totalRounds = options.totalRounds ?? estimatedRoundsNeeded;

  const roundComp: RoundCompositionConfig = {
    ...DEFAULT_ROUND_COMPOSITION,
    ...(options.roundComposition || {}),
  };

  // Validate composition sum matches playersPerRound
  const compSum = roundComp.goalkeepers + roundComp.defenders + roundComp.midfielders + roundComp.attackers;
  if (compSum !== playersPerRound) {
    // Gracefully adjust attackers/midfielders to fit
    roundComp.attackers = Math.max(1, playersPerRound - (roundComp.goalkeepers + roundComp.defenders + roundComp.midfielders));
  }

  // 2. Fetch all global players from catalog
  const allPlayers = await tx.player.findMany({ orderBy: CATALOG_ORDER });
  if (allPlayers.length < 50) {
    throw new Error('Player catalog contains insufficient players. Please run seed script first.');
  }

  // 3. Partition players by position groups based on primary position
  const poolByGroup: Record<PositionGroup, Player[]> = {
    GOALKEEPER: allPlayers.filter((p) => p.primaryPosition === 'GK'),
    DEFENDER: allPlayers.filter((p) => GROUP_TO_POSITIONS.DEFENDER.includes(p.primaryPosition)),
    MIDFIELDER: allPlayers.filter((p) => GROUP_TO_POSITIONS.MIDFIELDER.includes(p.primaryPosition)),
    ATTACKER: allPlayers.filter((p) => GROUP_TO_POSITIONS.ATTACKER.includes(p.primaryPosition)),
  };

  const weights: CategoryWeightsConfig = {
    ...DEFAULT_CATEGORY_WEIGHTS,
    ...(options.categoryWeights || {}),
  };

  // Helper for category-weighted sampling
  function sampleFromGroup(group: PositionGroup, excludedIds: Set<string>): Player | null {
    const candidates = poolByGroup[group].filter((p) => !excludedIds.has(p.id));
    if (candidates.length === 0) return null;

    // Calculate dynamic weights for remaining candidates
    let totalWeight = 0;
    const weightedCandidates = candidates.map((p) => {
      const catWeight = weights[p.performanceCategory] || 15;
      totalWeight += catWeight;
      return { player: p, weight: catWeight };
    });

    let r = prng() * totalWeight;
    for (const item of weightedCandidates) {
      r -= item.weight;
      if (r <= 0) {
        return item.player;
      }
    }
    return weightedCandidates[weightedCandidates.length - 1].player;
  }

  // 4. Generate balanced rounds
  const selectedPlayerIds = new Set<string>();
  const roundsData: Array<{
    roundNumber: number;
    players: Array<{
      player: Player;
      selectionOrder: number;
      basePrice: number;
    }>;
  }> = [];

  let overallOrder = 1;

  for (let r = 1; r <= totalRounds; r++) {
    const roundPlayers: Array<{ player: Player; selectionOrder: number; basePrice: number }> = [];

    // Starting price: the player's catalog price, or the flat price the room was set up with
    const computeBasePrice = roomStartingPrice(room.settings);

    // Select Goalkeepers
    for (let i = 0; i < roundComp.goalkeepers; i++) {
      const p = sampleFromGroup('GOALKEEPER', selectedPlayerIds);
      if (p) {
        selectedPlayerIds.add(p.id);
        const basePrice = computeBasePrice(p);
        roundPlayers.push({ player: p, selectionOrder: overallOrder++, basePrice });
      }
    }

    // Select Defenders
    for (let i = 0; i < roundComp.defenders; i++) {
      const p = sampleFromGroup('DEFENDER', selectedPlayerIds);
      if (p) {
        selectedPlayerIds.add(p.id);
        const basePrice = computeBasePrice(p);
        roundPlayers.push({ player: p, selectionOrder: overallOrder++, basePrice });
      }
    }

    // Select Midfielders
    for (let i = 0; i < roundComp.midfielders; i++) {
      const p = sampleFromGroup('MIDFIELDER', selectedPlayerIds);
      if (p) {
        selectedPlayerIds.add(p.id);
        const basePrice = computeBasePrice(p);
        roundPlayers.push({ player: p, selectionOrder: overallOrder++, basePrice });
      }
    }

    // Select Attackers
    for (let i = 0; i < roundComp.attackers; i++) {
      const p = sampleFromGroup('ATTACKER', selectedPlayerIds);
      if (p) {
        selectedPlayerIds.add(p.id);
        const basePrice = computeBasePrice(p);
        roundPlayers.push({ player: p, selectionOrder: overallOrder++, basePrice });
      }
    }

    // Shuffle within the round using PRNG so positional lots are mixed naturally
    for (let i = roundPlayers.length - 1; i > 0; i--) {
      const j = Math.floor(prng() * (i + 1));
      const temp = roundPlayers[i];
      roundPlayers[i] = roundPlayers[j];
      roundPlayers[j] = temp;
    }

    roundsData.push({
      roundNumber: r,
      players: roundPlayers,
    });
  }

  await replacePool(tx, roomId, roundsData, seed);
}

/**
 * Atomic persistence (same transaction and room lock as the status gate): replaces the
 * room's pool and records the seed used. Pre-auction only (see assertPoolEditable).
 */
async function replacePool(tx: Tx, roomId: string, roundsData: RoundsData, seed: string) {
  await tx.roomAuctionPlayer.deleteMany({ where: { roomId } });
  await tx.roomAuctionPlayer.createMany({
    data: roundsData.flatMap((rd) =>
      rd.players.map((item) => poolRecord(roomId, item.player, item.selectionOrder, rd.roundNumber, item.basePrice))
    ),
  });
  await tx.roomSettings.update({
    where: { roomId },
    data: {
      randomSeed: seed,
      isPoolLocked: false,
    },
  });
}

/**
 * Returns the room's pool, generating it on first view when the room has none.
 * Never generates once the pool is locked or the auction has been initialized:
 * it then returns an empty preview without writing anything.
 */
export async function getRoomAuctionPool(roomId: string): Promise<PoolPreviewData> {
  const preview = await readPoolPreview(roomId);
  if (preview.totalPlayers > 0 || preview.isPoolLocked) {
    return preview;
  }

  try {
    return await generateRoomAuctionPool(roomId, {}, false, { onlyIfEmpty: true });
  } catch (err) {
    if (err instanceof PoolStateError) {
      return readPoolPreview(roomId);
    }
    throw err;
  }
}

/** Read-only pool preview (never generates). */
async function readPoolPreview(roomId: string): Promise<PoolPreviewData> {
  const room = await prisma.room.findUnique({
    where: { id: roomId },
    include: {
      settings: true,
      auctionPlayers: {
        include: { player: true },
        orderBy: [{ assignedRound: 'asc' }, { selectionOrder: 'asc' }],
      },
    },
  });

  if (!room) {
    throw new Error('Room not found');
  }

  const positionalBreakdown: Record<string, number> = {};

  const roundsMap = new Map<number, any[]>();

  room.auctionPlayers.forEach((ap) => {
    const pos = ap.player.primaryPosition;

    positionalBreakdown[pos] = (positionalBreakdown[pos] || 0) + 1;

    if (!roundsMap.has(ap.assignedRound)) {
      roundsMap.set(ap.assignedRound, []);
    }

    roundsMap.get(ap.assignedRound)!.push({
      id: ap.player.id,
      name: ap.player.name,
      position: ap.player.primaryPosition,
      basePrice: ap.basePriceSnapshot,
      selectionOrder: ap.selectionOrder,
      status: ap.status,
    });
  });

  const totalPlayers = room.auctionPlayers.length;

  const rounds = Array.from(roundsMap.entries()).map(([roundNumber, players]) => ({
    roundNumber,
    players,
  }));

  return {
    roomId: room.id,
    roomName: room.name,
    isPoolLocked: room.settings?.isPoolLocked ?? false,
    totalPlayers,
    totalRounds: rounds.length,
    playersPerRound: room.settings?.playersPerRound ?? 7,
    randomSeed: room.settings?.randomSeed || 'default',
    positionalBreakdown,
    rounds,
  };
}

export async function lockRoomAuctionPool(userId: string, roomId: string): Promise<boolean> {
  const room = await prisma.room.findUnique({
    where: { id: roomId },
  });

  if (!room) throw new Error('Room not found');
  if (room.adminId !== userId) {
    throw new Error('Unauthorized: Only room administrator can lock the auction pool');
  }

  await prisma.roomSettings.update({
    where: { roomId },
    data: { isPoolLocked: true },
  });

  return true;
}

export async function excludePlayerFromPool(
  userId: string,
  roomId: string,
  playerId: string
): Promise<boolean> {
  await prisma.$transaction(async (tx) => {
    // Same room lock and status gate as generation, so an exclusion can never edit the
    // pool after the auction has been initialized (even if the lock flag were cleared).
    const room = await lockRoomForPoolChange(tx, roomId);

    if (room.adminId !== userId) {
      throw new Error('Unauthorized: Only room administrator can exclude players');
    }

    if (room.settings?.isPoolLocked) {
      throw new PoolStateError('Cannot exclude players after the auction pool is locked');
    }

    await assertPoolEditable(tx, room);

    // Remove player from RoomAuctionPlayer
    await tx.roomAuctionPlayer.deleteMany({
      where: {
        roomId,
        playerId,
      },
    });
  });

  return true;
}
