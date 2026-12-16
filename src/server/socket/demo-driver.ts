import { Server as SocketIOServer } from 'socket.io';
import { AuctionStatus, LotStatus, PlayerPosition } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import {
  availablePlayersWithPrices,
  BiddingValidationError,
  calculateMaximumAffordableBid,
  ConcurrencyError,
  placeBid,
} from '@/modules/auction/bidding.service';
import { FinalizeLotResult, getAuctionSnapshot } from '@/modules/auction/auction-state.service';
import { loadRoomPositionState, positionName, positionRuleViolation } from '@/modules/squad/squad-positions';
import { OPENING_WINDOW_MS, PERSONALITY_PROFILES, PersonalityProfile } from '@/modules/demo/ai-personalities';
import {
  AiPlayer,
  appraise,
  Appraisal,
  AuctionRules,
  buildLotContext,
  decide,
  Decision,
  MarketPlayer,
  Motive,
  squadLimit,
  TeamState,
} from '@/modules/demo/ai-strategy';
import { castAuctionVote, clearAuctionVotes, hasSkipVote, onBidPlaced } from './auction-votes';
import { stopLotTimer } from './auction-timer';
import { stopRoomPhaseTimer } from './phase-driver';

/**
 * The AI managers of practice auctions, run in the server process. Woken by the auction's own
 * events (a lot starts, a bid lands, a lot closes), each AI team appraises the player on the
 * block once (ai-strategy appraise, with the engine's own spending cap and squad-position rules),
 * then after a personality-dependent "thinking" pause decides what to do at the current price
 * (decide). Its bids go through placeBid like anyone's, so every bidding rule applies, and are
 * announced to the room as the bid route does. Dropping out is a Skip vote, and the team holding
 * the highest bid votes Skip too ("finish now"), so a player nobody else wants closes early.
 * Everything that happens goes into the room's activity feed (`demo:feed`). Ratings never leave
 * the server: the feed gives reasons, not numbers. State is kept in memory and rebuilt from the
 * database when needed (after a restart, the next lot starts it again).
 */

export type DemoFeedKind = 'lot' | 'bid' | 'pass' | 'sold' | 'unsold' | 'info';

export interface DemoFeedEntry {
  id: number;
  at: string;
  kind: DemoFeedKind;
  teamId: string | null;
  teamName: string | null;
  /** True for an AI team's action. */
  ai: boolean;
  playerName: string | null;
  amount: number | null;
  /** Bid motive (bids only). */
  motive: Motive | null;
  jump: boolean;
  text: string;
}

const FEED_SIZE = 200;
/** Bids an AI team retries on one player when the price moved under it. */
const MAX_RETRIES = 3;
/** Looks an AI team takes, with no bid in between, waiting for a rival to bid it could raise. */
const MAX_WATCHES = 2;
/** How often the AI teams check, while the person has the opening, whether the person passed. */
const OPENING_POLL_MS = 300;
/**
 * After an AI team's bid, the time the others leave the person to answer at that price before
 * they raise again (while the person is on the page and has not passed on him).
 */
const PERSON_TURN_MS = 2500;
/** The longest the AI teams wait on the first player for the person's page to come up. */
const FIRST_LOT_WAIT_MS = 10_000;
/** The lot's timer key for that check (the others are AI team ids). */
const OPENING_TIMER = 'opening';

interface AiTeam {
  teamId: string;
  name: string;
  botUserId: string;
  profile: PersonalityProfile;
}

interface LotRun {
  lotId: string;
  playerName: string;
  basePrice: number;
  /**
   * Until then (epoch ms) only the person may open the bidding: no AI team bids first unless the
   * person bids or passes (0: over, or the person was not on the auction page).
   */
  openUntil: number;
  /** The person is on the auction page (they were when he came up, or came since). */
  watched: boolean;
  /** He is the first player and the person's page is still loading: the opening starts when it is up. */
  awaitingPerson: boolean;
  /** Until then (epoch ms) the AI teams leave the person to answer the last AI bid (0: no wait). */
  answerUntil: number;
  appraisals: Map<string, Appraisal>;
  /** AI teams out of the bidding for him. */
  passed: Set<string>;
  /** AI teams that showed interest (bid on him). */
  bidders: Set<string>;
  pushes: Map<string, number>;
  retries: Map<string, number>;
  /** Looks since the last bid, per AI team waiting for a rival to bid. */
  watches: Map<string, number>;
  timers: Map<string, NodeJS.Timeout>;
}

interface DemoRoom {
  roomId: string;
  ai: Map<string, AiTeam>;
  teamNames: Record<string, string>;
  /** The person's team and their user id. */
  person: { teamId: string; userId: string } | null;
  /** Players put on the block since the driver took the room over. */
  lotsOpened: number;
  lot: LotRun | null;
  /** The lot being opened (onLotChanged may fire again for it before it is ready). */
  opening: string | null;
  feed: DemoFeedEntry[];
  seq: number;
  queue: Promise<unknown>;
  /** The auction is over and the feed says so. */
  finished: boolean;
}

const g = globalThis as unknown as {
  __demoRooms?: Map<string, DemoRoom>;
  __demoRoomsLoading?: Map<string, Promise<DemoRoom | null>>;
  __notDemoRooms?: Set<string>;
};
const rooms = (g.__demoRooms ??= new Map());
const loading = (g.__demoRoomsLoading ??= new Map());
/** Rooms the driver leaves alone: other rooms, and practice auctions closed for deletion. */
const notDemo = (g.__notDemoRooms ??= new Set());

/** The practice auction's runtime (null: not a practice auction, or gone). */
async function demoRoom(roomId: string): Promise<DemoRoom | null> {
  if (notDemo.has(roomId)) return null;
  const known = rooms.get(roomId);
  if (known) return known;
  let pending = loading.get(roomId);
  if (!pending) {
    pending = (async () => {
      const room = await prisma.room.findUnique({
        where: { id: roomId },
        select: { isDemo: true, teams: { select: { id: true, name: true, captainId: true, aiPersonality: true } } },
      });
      if (!room) return null;
      if (!room.isDemo) {
        notDemo.add(roomId);
        return null;
      }
      const ai = new Map<string, AiTeam>();
      for (const t of room.teams) {
        if (t.aiPersonality) {
          ai.set(t.id, { teamId: t.id, name: t.name, botUserId: t.captainId, profile: PERSONALITY_PROFILES[t.aiPersonality] });
        }
      }
      const own = room.teams.find((t) => !t.aiPersonality);
      const created: DemoRoom = {
        roomId,
        ai,
        teamNames: Object.fromEntries(room.teams.map((t) => [t.id, t.name])),
        person: own ? { teamId: own.id, userId: own.captainId } : null,
        lotsOpened: 0,
        lot: null,
        opening: null,
        feed: [],
        seq: 0,
        queue: Promise.resolve(),
        finished: false,
      };
      if (notDemo.has(roomId)) return null; // closed while loading
      rooms.set(roomId, created);
      return created;
    })().finally(() => loading.delete(roomId));
    loading.set(roomId, pending);
  }
  return pending;
}

/** One task at a time per room: decisions see the bids before them. */
function enqueue(room: DemoRoom, task: () => Promise<unknown>) {
  const run = room.queue.then(task).catch((err) => console.error(`[DemoDriver] Room ${room.roomId}:`, err));
  room.queue = run;
  return run;
}

function addFeed(io: SocketIOServer | null, room: DemoRoom, entry: Omit<DemoFeedEntry, 'id' | 'at'>) {
  const full: DemoFeedEntry = { id: ++room.seq, at: new Date().toISOString(), ...entry };
  room.feed.push(full);
  if (room.feed.length > FEED_SIZE) room.feed.splice(0, room.feed.length - FEED_SIZE);
  io?.to(`auction:${room.roomId}`).emit('demo:feed', { roomId: room.roomId, entry: full });
}

/**
 * The player on the block closed without the lot-closed hook: every team skipped him (the votes
 * move on themselves), or the timer's recovery closed him. The feed gets what really happened.
 */
async function noteUnannounced(io: SocketIOServer | null, room: DemoRoom, run: LotRun) {
  const lot = await prisma.auctionLot.findUnique({
    where: { id: run.lotId },
    select: { status: true, soldToTeamId: true, soldPrice: true },
  });
  if (lot?.status === LotStatus.SOLD && lot.soldToTeamId) {
    const team = room.teamNames[lot.soldToTeamId] ?? 'a team';
    addFeed(io, room, {
      kind: 'sold',
      teamId: lot.soldToTeamId,
      teamName: team,
      ai: room.ai.has(lot.soldToTeamId),
      playerName: run.playerName,
      amount: lot.soldPrice ?? null,
      motive: null,
      jump: false,
      text: `${run.playerName} sold to ${team} for ${money(lot.soldPrice ?? 0)}`,
    });
    return;
  }
  addFeed(io, room, {
    kind: 'unsold',
    teamId: null,
    teamName: null,
    ai: false,
    playerName: run.playerName,
    amount: null,
    motive: null,
    jump: false,
    text: `Nobody wanted ${run.playerName}: unsold`,
  });
}

const money = (n: number) => `$${Number.isInteger(n) ? n : n.toFixed(1)}M`;

function clearTimers(lot: LotRun | null) {
  if (!lot) return;
  lot.timers.forEach((t) => clearTimeout(t));
  lot.timers.clear();
}

/** The live lot as the engine has it now (null: no lot is live). */
async function liveLot(roomId: string) {
  const auction = await prisma.auction.findUnique({
    where: { roomId },
    select: { status: true, isPaused: true, currentLotId: true },
  });
  if (!auction || auction.status !== AuctionStatus.LOT_ACTIVE || auction.isPaused || !auction.currentLotId) return null;
  const lot = await prisma.auctionLot.findUnique({
    where: { id: auction.currentLotId },
    select: {
      id: true,
      status: true,
      basePrice: true,
      currentPrice: true,
      currentWinningTeamId: true,
      player: {
        select: {
          id: true,
          name: true,
          primaryPosition: true,
          secondaryPosition: true,
          overallRating: true,
          basePrice: true,
        },
      },
    },
  });
  return lot && lot.status === LotStatus.IN_AUCTION ? lot : null;
}

const toAiPlayer = (p: {
  id: string;
  name: string;
  primaryPosition: PlayerPosition;
  secondaryPosition: PlayerPosition | null;
  overallRating: number;
  basePrice: number;
}): AiPlayer => ({
  id: p.id,
  name: p.name,
  primaryPosition: p.primaryPosition,
  secondaryPosition: p.secondaryPosition,
  rating: p.overallRating,
  catalogPrice: p.basePrice,
});

/** The auction rules the AI plans with. */
async function roomRules(roomId: string): Promise<AuctionRules | null> {
  const s = await prisma.roomSettings.findUnique({
    where: { roomId },
    select: { auctionMode: true, bidIncrement: true, minPlayers: true, squadSize: true, maxPlayers: true },
  });
  return s ? { mode: s.auctionMode, bidIncrement: s.bidIncrement, minPlayers: s.minPlayers, squadSize: s.squadSize, maxPlayers: s.maxPlayers } : null;
}

/** A new player is on the block (or the same one again, after a pause or a late-bid restart). */
async function openLot(io: SocketIOServer, room: DemoRoom) {
  const lot = await liveLot(room.roomId);
  if (!lot) {
    clearTimers(room.lot);
    room.lot = null;
    return;
  }
  if (room.lot?.lotId === lot.id) {
    scheduleAll(io, room, lot.id);
    return;
  }
  // The last player closed without the lot-closed hook.
  const previous = room.lot;
  room.lot = null;
  clearTimers(previous);
  if (previous) await noteUnannounced(io, room, previous);

  const rules = await roomRules(room.roomId);
  if (!rules) return;
  const lotPlayer = toAiPlayer(lot.player);

  // Everything the AI teams know: squads, money, and the players still to come at their next price.
  const [teams, market] = await Promise.all([
    prisma.team.findMany({
      where: { roomId: room.roomId },
      select: {
        id: true,
        name: true,
        purse: true,
        initialPurse: true,
        squad: {
          select: {
            player: {
              select: { id: true, name: true, primaryPosition: true, secondaryPosition: true, overallRating: true, basePrice: true },
            },
          },
        },
      },
    }),
    availablePlayersWithPrices(prisma, room.roomId, rules.mode, [lot.player.id]),
  ]);
  const details = await prisma.player.findMany({
    where: { id: { in: market.map((m) => m.id) } },
    select: { id: true, name: true, primaryPosition: true, secondaryPosition: true, overallRating: true, basePrice: true },
  });
  const byId = new Map(details.map((d) => [d.id, d]));
  const remaining: MarketPlayer[] = market
    .filter((m) => byId.has(m.id))
    .map((m) => ({ ...toAiPlayer(byId.get(m.id)!), price: m.price }));
  const teamStates: TeamState[] = teams.map((t) => ({
    teamId: t.id,
    name: t.name,
    purse: t.purse,
    initialPurse: t.initialPurse,
    squad: t.squad.map((s) => toAiPlayer(s.player)),
  }));
  const ctx = buildLotContext(lotPlayer, lot.basePrice, remaining, teamStates, rules);

  // Each AI team's view of him, within what the engine lets it bid and buy.
  const positions = await loadRoomPositionState(prisma, room.roomId);
  const appraisals = new Map<string, Appraisal>();
  for (const ai of Array.from(room.ai.values())) {
    const cap = (await calculateMaximumAffordableBid(prisma, room.roomId, ai.teamId, lot.player.id)).maxAffordableBid;
    const allowed =
      positionRuleViolation({
        player: { ...lotPlayer },
        teamId: ai.teamId,
        squads: positions.squads,
        available: positions.available,
        maxSlots: squadLimit(rules),
      }) === null;
    appraisals.set(ai.teamId, appraise({ ctx, teamId: ai.teamId, profile: ai.profile, maxAffordableBid: cap, allowed, mood: Math.random() }));
  }

  const watched = await personWatching(io, room);
  // The first player comes up while the person's page is still loading.
  const awaitingPerson = !watched && room.lotsOpened === 0 && room.person !== null;
  room.lotsOpened++;
  room.lot = {
    lotId: lot.id,
    playerName: lot.player.name,
    basePrice: lot.basePrice,
    openUntil: watched ? Date.now() + OPENING_WINDOW_MS : awaitingPerson ? Date.now() + FIRST_LOT_WAIT_MS : 0,
    watched,
    awaitingPerson,
    answerUntil: 0,
    appraisals,
    passed: new Set(),
    bidders: new Set(),
    pushes: new Map(),
    retries: new Map(),
    watches: new Map(),
    timers: new Map(),
  };
  const alt = lot.player.secondaryPosition ? ` / ${positionName(lot.player.secondaryPosition)}` : '';
  addFeed(io, room, {
    kind: 'lot',
    teamId: null,
    teamName: null,
    ai: false,
    playerName: lot.player.name,
    amount: lot.basePrice,
    motive: null,
    jump: false,
    text: `${lot.player.name} (${positionName(lot.player.primaryPosition)}${alt}) is on the block at ${money(lot.basePrice)}`,
  });
  scheduleAll(io, room, lot.id);
}

/** Whether the person has the practice auction open (their move can be waited for). */
async function personWatching(io: SocketIOServer, room: DemoRoom): Promise<boolean> {
  if (!room.person) return false;
  const userId = room.person.userId;
  try {
    const sockets = await io.in(`auction:${room.roomId}`).fetchSockets();
    return sockets.some((s) => (s.data as any)?.auth?.userId === userId);
  } catch {
    return false;
  }
}

/** Time left (ms) in which only the person may open the bidding on him (0: over). */
function openingLeft(room: DemoRoom, lot: LotRun): number {
  if (lot.openUntil <= 0) return 0;
  const left = lot.openUntil - Date.now();
  if (left > 0 && !(room.person && hasSkipVote(room.roomId, lot.lotId, room.person.teamId))) return left;
  // Over, or the person passed on him.
  lot.openUntil = 0;
  return 0;
}

/** While the person has the opening, a pass by them lets the AI teams start thinking at once. */
function watchOpening(io: SocketIOServer, room: DemoRoom, lotId: string) {
  const lot = room.lot;
  if (!lot || lot.lotId !== lotId || lot.timers.has(OPENING_TIMER)) return;
  const tick = async () => {
    lot.timers.delete(OPENING_TIMER);
    if (room.lot !== lot || lot.openUntil <= 0) return;
    // Out of time: the waiting AI teams' turns are already timed for it.
    if (Date.now() >= lot.openUntil) return;
    if (lot.awaitingPerson && (await personWatching(io, room))) {
      // The page is up: the opening is theirs from now.
      lot.awaitingPerson = false;
      lot.watched = true;
      lot.openUntil = Math.min(lot.openUntil, Date.now() + OPENING_WINDOW_MS);
      if (room.lot === lot) scheduleAll(io, room, lotId);
      return;
    }
    if (room.lot !== lot) return;
    if (openingLeft(room, lot) === 0) {
      scheduleAll(io, room, lotId);
      return;
    }
    if (!lot.timers.has(OPENING_TIMER)) lot.timers.set(OPENING_TIMER, setTimeout(() => void tick(), OPENING_POLL_MS));
  };
  lot.timers.set(OPENING_TIMER, setTimeout(() => void tick(), OPENING_POLL_MS));
}

/** The person can still answer a bid on him: on the page, and not passed on him. */
function personInPlay(room: DemoRoom, lot: LotRun): boolean {
  return lot.watched && room.person !== null && !hasSkipVote(room.roomId, lot.lotId, room.person.teamId);
}

/**
 * Every AI team still in the bidding thinks about the current price (again), none of them
 * sooner than `notBefore` ms from now.
 */
function scheduleAll(io: SocketIOServer, room: DemoRoom, lotId: string, notBefore = 0) {
  const lot = room.lot;
  if (!lot || lot.lotId !== lotId) return;
  const hold = openingLeft(room, lot);
  for (const ai of Array.from(room.ai.values())) {
    if (lot.passed.has(ai.teamId)) continue;
    const existing = lot.timers.get(ai.teamId);
    if (existing) clearTimeout(existing);
    const a = lot.appraisals.get(ai.teamId);
    const [lo, hi] = ai.profile.thinkMs;
    // Dropping out of something it never wanted takes less thought.
    const quick = !a || a.ceiling <= 0 ? 0.4 : 1;
    let delay = Math.round((lo + Math.random() * (hi - lo)) * quick);
    // The person gets the first chance to bid on him: a team that would open the bidding waits.
    if (hold > 0 && a && a.ceiling >= lot.basePrice) delay += hold;
    if (notBefore > 0) delay = Math.max(delay, notBefore + Math.round(Math.random() * 500));
    lot.timers.set(
      ai.teamId,
      setTimeout(() => {
        lot.timers.delete(ai.teamId);
        void enqueue(room, () => act(io, room, ai, lotId));
      }, delay)
    );
  }
  if (hold > 0) watchOpening(io, room, lotId);
}

/**
 * The AI team looks at the price again after `delay` ms, unless a look is already planned (a bid
 * meanwhile planned one, timed for that bid).
 */
function lookAgain(io: SocketIOServer, room: DemoRoom, ai: AiTeam, lotId: string, delay: number) {
  const lot = room.lot;
  if (!lot || lot.lotId !== lotId || lot.timers.has(ai.teamId)) return;
  lot.timers.set(
    ai.teamId,
    setTimeout(() => {
      lot.timers.delete(ai.teamId);
      void enqueue(room, () => act(io, room, ai, lotId));
    }, delay)
  );
}

async function vote(io: SocketIOServer, room: DemoRoom, ai: AiTeam) {
  try {
    await castAuctionVote(io, room.roomId, ai.botUserId, 'skip', true);
  } catch {
    // The lot or the auction ended meanwhile.
  }
}

/** One AI team acts on the current price. */
async function act(io: SocketIOServer, room: DemoRoom, ai: AiTeam, lotId: string) {
  const lot = room.lot;
  if (!lot || lot.lotId !== lotId || lot.passed.has(ai.teamId)) return;
  const appraisal = lot.appraisals.get(ai.teamId);
  if (!appraisal) return;
  const live = await liveLot(room.roomId);
  if (!live || live.id !== lotId) return;
  const rules = await roomRules(room.roomId);
  if (!rules) return;

  const leader = live.currentWinningTeamId;
  const stillIn = new Set(
    Object.keys(room.teamNames).filter((id) => !room.ai.has(id) || !lot.passed.has(id))
  );
  const decision: Decision = decide({
    appraisal,
    state: { basePrice: live.basePrice, currentPrice: live.currentPrice, leaderTeamId: leader, hasBids: leader !== null },
    profile: ai.profile,
    rules,
    teamNames: room.teamNames,
    pushes: lot.pushes.get(ai.teamId) ?? 0,
    stillIn,
    personLeads: leader !== null && !room.ai.has(leader),
    random: Math.random,
  });

  // Still the person's chance to open the bidding, or to answer the last AI bid: it bids after that.
  const hold =
    decision.action !== 'bid'
      ? 0
      : Math.max(openingLeft(room, lot), personInPlay(room, lot) ? lot.answerUntil - Date.now() : 0);
  if (hold > 0) {
    const [lo, hi] = ai.profile.thinkMs;
    lookAgain(io, room, ai, lotId, hold + lo + Math.random() * (hi - lo));
    if (lot.openUntil > 0) watchOpening(io, room, lotId);
    return;
  }

  if (decision.action === 'watch') {
    // It looks again shortly (and at every bid); still nothing to raise after that: it is out.
    const looks = (lot.watches.get(ai.teamId) ?? 0) + 1;
    lot.watches.set(ai.teamId, looks);
    if (looks < MAX_WATCHES) {
      const [lo, hi] = ai.profile.thinkMs;
      lookAgain(io, room, ai, lotId, 2 * (lo + Math.random() * (hi - lo)));
      return;
    }
    lot.passed.add(ai.teamId);
    await vote(io, room, ai);
    return;
  }
  if (decision.action === 'lead') {
    await vote(io, room, ai);
    return;
  }
  if (decision.action === 'pass') {
    lot.passed.add(ai.teamId);
    // Only a team that was in the bidding says so in the feed.
    if (lot.bidders.has(ai.teamId)) {
      addFeed(io, room, {
        kind: 'pass',
        teamId: ai.teamId,
        teamName: ai.name,
        ai: true,
        playerName: lot.playerName,
        amount: live.currentPrice,
        motive: null,
        jump: false,
        text: `${ai.name} drops out at ${money(live.currentPrice)}: ${decision.reason}`,
      });
    }
    await vote(io, room, ai);
    return;
  }

  try {
    const result = await placeBid({ roomId: room.roomId, lotId, teamId: ai.teamId, userId: ai.botUserId, amount: decision.amount });
    if (personInPlay(room, lot)) lot.answerUntil = Date.now() + PERSON_TURN_MS;
    lot.bidders.add(ai.teamId);
    if (decision.motive === 'push') lot.pushes.set(ai.teamId, (lot.pushes.get(ai.teamId) ?? 0) + 1);
    io.to(`auction:${room.roomId}`).emit('auction:bid-updated', {
      roomId: room.roomId,
      lotId,
      bid: result.bid,
      currentPrice: result.currentPrice,
      winningTeamId: result.currentWinningTeamId,
      winningTeamName: result.currentWinningTeamName,
      timerEndsAt: result.timerEndsAt,
      extended: result.extended,
    });
    const verb = decision.motive === 'push' ? 'raises to' : decision.jump ? 'jumps to' : 'bids';
    addFeed(io, room, {
      kind: 'bid',
      teamId: ai.teamId,
      teamName: ai.name,
      ai: true,
      playerName: lot.playerName,
      amount: decision.amount,
      motive: decision.motive,
      jump: decision.jump,
      text: `${ai.name} ${verb} ${money(decision.amount)} for ${lot.playerName}: ${decision.reason}`,
    });
    const snapshot = await getAuctionSnapshot(room.roomId);
    if (snapshot) io.to(`auction:${room.roomId}`).emit('auction:state', snapshot);
    // The votes see the bid first; then the new leader asks to finish now.
    void onBidPlaced(io, room.roomId, lotId, ai.teamId, decision.amount);
    await vote(io, room, ai);
  } catch (err) {
    if (!(err instanceof BiddingValidationError) && !(err instanceof ConcurrencyError)) throw err;
    // Someone bid first or the lot is closing: think again, a few times at most.
    const tries = (lot.retries.get(ai.teamId) ?? 0) + 1;
    lot.retries.set(ai.teamId, tries);
    if (tries >= MAX_RETRIES) {
      lot.passed.add(ai.teamId);
      await vote(io, room, ai);
    } else {
      lookAgain(io, room, ai, lotId, 400 + Math.random() * 600);
    }
  }
}

// ---- Hooks (wired in socket/index.ts) ----

/** A lot's countdown started: a new player, or the same one again. */
export async function demoOnLotChanged(io: SocketIOServer, roomId: string) {
  const room = await demoRoom(roomId);
  if (!room) return;
  await enqueue(room, () => openLot(io, room));
}

/** Any bid on the live lot: the person's goes in the feed, and the AI teams think again. */
export async function demoOnBidPlaced(io: SocketIOServer, roomId: string, lotId: string, teamId: string, amount: number) {
  const room = await demoRoom(roomId);
  if (!room || room.lot?.lotId !== lotId) return;
  if (!room.ai.has(teamId)) {
    addFeed(io, room, {
      kind: 'bid',
      teamId,
      teamName: room.teamNames[teamId] ?? null,
      ai: false,
      playerName: room.lot.playerName,
      amount,
      motive: null,
      jump: false,
      text: `${room.teamNames[teamId] ?? 'You'} bid ${money(amount)} for ${room.lot.playerName}`,
    });
  }
  // The person bid: the opening is over. The price moved: refused bids were no fault of the bidder.
  if (!room.ai.has(teamId)) room.lot.openUntil = 0;
  room.lot.watches.clear();
  room.lot.retries.clear();
  // An AI team bid: the person gets the time to answer at that price before the next raise. The
  // person bid: the AI teams answer as they like.
  if (!room.ai.has(teamId)) room.lot.answerUntil = 0;
  else if (personInPlay(room, room.lot)) room.lot.answerUntil = Math.max(room.lot.answerUntil, Date.now() + PERSON_TURN_MS);
  scheduleAll(io, room, lotId, Math.max(0, room.lot.answerUntil - Date.now()));
}

/** A lot closed: the result goes in the feed and the AI teams stop thinking about him. */
export async function demoOnLotClosed(io: SocketIOServer, roomId: string, result: FinalizeLotResult) {
  const room = await demoRoom(roomId);
  if (!room) return;
  clearTimers(room.lot);
  room.lot = null;
  const name = result.player?.name ?? 'The player';
  if (result.isSold && result.winningTeamId) {
    const team = room.teamNames[result.winningTeamId] ?? result.winningTeamName ?? 'a team';
    addFeed(io, room, {
      kind: 'sold',
      teamId: result.winningTeamId,
      teamName: team,
      ai: room.ai.has(result.winningTeamId),
      playerName: name,
      amount: result.winningPrice ?? null,
      motive: null,
      jump: false,
      text: `${name} sold to ${team} for ${money(result.winningPrice ?? 0)}`,
    });
  } else {
    addFeed(io, room, {
      kind: 'unsold',
      teamId: null,
      teamName: null,
      ai: false,
      playerName: name,
      amount: null,
      motive: null,
      jump: false,
      text: `${name} goes unsold`,
    });
  }
}

/**
 * The auction is over. Once per room: the results route calls it too, because an auction whose
 * last player every team skipped ends without the completed hook (auction-votes moves on itself).
 */
export async function demoOnAuctionCompleted(io: SocketIOServer | null, roomId: string) {
  const room = await demoRoom(roomId);
  if (!room || room.finished) return;
  room.finished = true;
  const last = room.lot;
  room.lot = null;
  clearTimers(last);
  if (last) await noteUnannounced(io, room, last);
  addFeed(io, room, {
    kind: 'info',
    teamId: null,
    teamName: null,
    ai: false,
    playerName: null,
    amount: null,
    motive: null,
    jump: false,
    text: 'The auction is over: the final standings are in',
  });
}

/** The room's activity feed so far (oldest first). */
export function getDemoFeed(roomId: string): DemoFeedEntry[] {
  return rooms.get(roomId)?.feed.slice() ?? [];
}

/**
 * A practice auction is about to be deleted: its timers, votes and AI teams stop for good (the
 * driver never picks it up again, and decisions already queued find no player to bid on), and any
 * page still open on it is told (as when a room is closed). Call before deleting its rows.
 */
export function closeDemoRoom(io: SocketIOServer | null, roomId: string, roomCode: string) {
  notDemo.add(roomId);
  const room = rooms.get(roomId);
  if (room) {
    clearTimers(room.lot);
    room.lot = null;
    rooms.delete(roomId);
  }
  stopLotTimer(roomId);
  stopRoomPhaseTimer(roomId);
  clearAuctionVotes(roomId);
  if (io) {
    const channels = [`room:${roomId}`, `auction:${roomId}`];
    io.to(channels).emit('room:closed', { roomId, roomCode });
    io.in(channels).socketsLeave(channels);
  }
}
