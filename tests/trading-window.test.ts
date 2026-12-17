import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { prisma } from '../src/lib/prisma';
import { hashPassword } from '../src/lib/auth';
import { NextRequest } from 'next/server';
import {
  getTradingWindowSnapshot,
  checkAndExpireTradingWindow,
} from '../src/modules/trading/trading-window.service';
import { POST as windowRoute } from '../src/app/api/rooms/[code]/trading/window/route';
import { issueSessionToken } from './setup/session-token';
import { openTradingForTest } from './setup/trading-helpers';
import {
  createTradeProposal,
  getTradeOfferById,
  withdrawTradeOffer,
  rejectTradeOffer,
} from '../src/modules/trading/trade-offer.service';
import { createCounterOffer } from '../src/modules/trading/trade-negotiation.service';
import { acceptTradeOffer } from '../src/modules/trading/trade-execution.service';
import { getRoomTradeHistory } from '../src/modules/trading/trade-history.service';
import {
  TradeValidationError,
  TradeAuthorizationError,
} from '../src/modules/trading/trade-validation.service';
import {
  TradingWindowStatus,
  TradeStatus,
  LineupStatus,
  PlayerPosition,
  PlayerCategory,
  AcquisitionType,
} from '@prisma/client';

describe('Phase 7 — Trading Window and Atomic Player Ownership Exchange Tests', () => {
  let adminUser: any;
  let managerA: any;
  let managerB: any;
  let room: any;
  let teamA: any;
  let teamB: any;
  let playerGK1: any;
  let playerGK2: any;
  let playerDefA: any;
  let playerAttA: any;
  let playerDefB: any;
  let playerAttB: any;

  beforeAll(async () => {
    // Users, room and teams below are created fresh for this file, so there is nothing of
    // ours to pre-clean. (No global deletes: other test files run in parallel and own
    // their own trades and trading windows.)
    const passwordHash = await hashPassword('Password123!');
    const timestamp = Date.now();

    // 1. Create Users
    adminUser = await prisma.user.create({
      data: {
        email: `admin_trade_${timestamp}@arena.test`,
        username: `admin_trade_${timestamp}`,
        passwordHash,
      },
    });

    managerA = await prisma.user.create({
      data: {
        email: `manager_a_${timestamp}@arena.test`,
        username: `captain_a_${timestamp}`,
        passwordHash,
      },
    });

    managerB = await prisma.user.create({
      data: {
        email: `manager_b_${timestamp}@arena.test`,
        username: `captain_b_${timestamp}`,
        passwordHash,
      },
    });

    // 2. Create Room with 15-minute trading duration
    room = await prisma.room.create({
      data: {
        code: `TR${timestamp.toString().slice(-4)}`,
        name: 'Premier Trading Arena',
        adminId: adminUser.id,
        settings: {
          create: {
            initialPurse: 100.0,
            squadSize: 15,
            minPlayers: 3, // small for test squad
            maxPlayers: 18,
            tradingDurationMinutes: 15,
          },
        },
        members: {
          create: [
            { userId: adminUser.id, role: 'ADMIN' },
            { userId: managerA.id, role: 'MEMBER' },
            { userId: managerB.id, role: 'MEMBER' },
          ],
        },
      },
      include: { settings: true },
    });

    // 3. Create Teams
    teamA = await prisma.team.create({
      data: {
        roomId: room.id,
        name: `Franchise Alpha ${timestamp}`,
        captainId: managerA.id,
        purse: 75.0,
        members: {
          create: [{ userId: managerA.id, role: 'CAPTAIN' }],
        },
      },
    });

    teamB = await prisma.team.create({
      data: {
        roomId: room.id,
        name: `Franchise Beta ${timestamp}`,
        captainId: managerB.id,
        purse: 80.0,
        members: {
          create: [{ userId: managerB.id, role: 'CAPTAIN' }],
        },
      },
    });

    // 4. Query existing players from catalog
    const gks = await prisma.player.findMany({ where: { primaryPosition: PlayerPosition.GK }, take: 2 });
    playerGK1 = gks[0];
    playerGK2 = gks[1];

    const defs = await prisma.player.findMany({ where: { primaryPosition: PlayerPosition.CB }, take: 2 });
    playerDefA = defs[0];
    playerDefB = defs[1];

    const atts = await prisma.player.findMany({
      where: { primaryPosition: { in: [PlayerPosition.RWF, PlayerPosition.CF, PlayerPosition.LWF] } },
      take: 2,
    });
    playerAttA = atts[0];
    playerAttB = atts[1];

    const mids = await prisma.player.findMany({
      where: { primaryPosition: { in: [PlayerPosition.CMF, PlayerPosition.AMF, PlayerPosition.DMF] } },
      take: 4,
    });
    const playerMidA = mids[0];
    const playerMidB = mids[1];

    // 5. Seed initial squads (Team A: GK1, DefA, AttA, MidA; Team B: GK2, DefB, AttB, MidB)
    await prisma.squad.createMany({
      data: [
        { teamId: teamA.id, playerId: playerGK1.id, purchasePrice: 15.0, acquiredVia: AcquisitionType.AUCTION },
        { teamId: teamA.id, playerId: playerDefA.id, purchasePrice: 18.0, acquiredVia: AcquisitionType.AUCTION },
        { teamId: teamA.id, playerId: playerAttA.id, purchasePrice: 22.0, acquiredVia: AcquisitionType.AUCTION },
        { teamId: teamA.id, playerId: playerMidA.id, purchasePrice: 16.0, acquiredVia: AcquisitionType.AUCTION },
        { teamId: teamB.id, playerId: playerGK2.id, purchasePrice: 14.0, acquiredVia: AcquisitionType.AUCTION },
        { teamId: teamB.id, playerId: playerDefB.id, purchasePrice: 17.0, acquiredVia: AcquisitionType.AUCTION },
        { teamId: teamB.id, playerId: playerAttB.id, purchasePrice: 25.0, acquiredVia: AcquisitionType.AUCTION },
        { teamId: teamB.id, playerId: playerMidB.id, purchasePrice: 24.0, acquiredVia: AcquisitionType.AUCTION },
      ],
    });
  });

  /** Withdraws every open offer in this file's room (test setup between sections). */
  async function withdrawOpenOffers() {
    await prisma.tradeOffer.updateMany({
      where: { roomId: room.id, status: { in: [TradeStatus.PENDING, TradeStatus.COUNTERED] } },
      data: { status: TradeStatus.WITHDRAWN },
    });
  }

  afterAll(async () => {
    // Delete only trade records belonging to this file's room.
    if (room) {
      await prisma.tradePlayerTransfer.deleteMany({ where: { transaction: { roomId: room.id } } });
      await prisma.tradeTransaction.deleteMany({ where: { roomId: room.id } });
      await prisma.tradeOfferPlayer.deleteMany({ where: { tradeOffer: { roomId: room.id } } });
      await prisma.tradeOfferVersion.deleteMany({ where: { tradeOffer: { roomId: room.id } } });
      await prisma.tradeOffer.deleteMany({ where: { roomId: room.id } });
      await prisma.tradingWindow.deleteMany({ where: { roomId: room.id } });
    }
    await prisma.squad.deleteMany({ where: { teamId: { in: [teamA?.id, teamB?.id] } } });
    if (teamA) await prisma.team.delete({ where: { id: teamA.id } }).catch(() => {});
    if (teamB) await prisma.team.delete({ where: { id: teamB.id } }).catch(() => {});
    if (room) await prisma.room.delete({ where: { id: room.id } }).catch(() => {});
    if (adminUser) await prisma.user.delete({ where: { id: adminUser.id } }).catch(() => {});
    if (managerA) await prisma.user.delete({ where: { id: managerA.id } }).catch(() => {});
    if (managerB) await prisma.user.delete({ where: { id: managerB.id } }).catch(() => {});
  });

  // ==========================================
  // SECTION 1: TRADING WINDOW LIFECYCLE
  // ==========================================
  describe('1. Trading Window Lifecycle', () => {
    it('nobody can open, pause, resume or close trading by hand, the admin included', async () => {
      for (const user of [adminUser, managerA]) {
        const token = await issueSessionToken({ userId: user.id, email: user.email, username: user.username, role: user.role });
        for (const action of ['open', 'pause', 'resume', 'close']) {
          const res = await windowRoute(
            new NextRequest(`http://localhost/api/rooms/${room.code}/trading/window`, {
              method: 'POST',
              headers: { cookie: `arena_token=${token}`, 'content-type': 'application/json' },
              body: JSON.stringify({ action }),
            })
          );
          expect(res.status).toBe(403);
        }
      }
      expect(await prisma.tradingWindow.findUnique({ where: { roomId: room.id } })).toBeNull();
    });

    it('trading opens as the server opens it when the auction ends, with an absolute deadline', async () => {
      await openTradingForTest(room.id);
      const snapshot = await getTradingWindowSnapshot(room.code);
      expect(snapshot.status).toBe(TradingWindowStatus.OPEN);
      expect(snapshot.durationMinutes).toBe(15);
      expect(snapshot.remainingSeconds).toBeGreaterThan(0);
      expect(snapshot.closesAt).not.toBeNull();
    });
  });

  // ==========================================
  // SECTION 2: TRADE CREATION & VALIDATION
  // ==========================================
  describe('2. Trade Creation & Validation', () => {
    it('should reject trade proposal with oneself', async () => {
      await expect(
        createTradeProposal(managerA.id, room.code, teamA.id, {
          receiverTeamId: teamA.id,
          offeredPlayerIds: [playerAttA.id],
          requestedPlayerIds: [playerDefA.id],
        })
      ).rejects.toThrow(TradeValidationError);
    });

    it('should reject trade offering players the team does not own', async () => {
      await expect(
        createTradeProposal(managerA.id, room.code, teamA.id, {
          receiverTeamId: teamB.id,
          offeredPlayerIds: [playerAttB.id], // Team B owns Haaland, not Team A!
          requestedPlayerIds: [playerDefB.id],
        })
      ).rejects.toThrow(TradeValidationError);
    });

    it('should reject trade requesting players the opponent does not own', async () => {
      await expect(
        createTradeProposal(managerA.id, room.code, teamA.id, {
          receiverTeamId: teamB.id,
          offeredPlayerIds: [playerAttA.id],
          requestedPlayerIds: [playerDefA.id], // Team A owns Van Dijk, not Team B!
        })
      ).rejects.toThrow(TradeValidationError);
    });

    it('should reject trade containing duplicate players', async () => {
      await expect(
        createTradeProposal(managerA.id, room.code, teamA.id, {
          receiverTeamId: teamB.id,
          offeredPlayerIds: [playerAttA.id, playerAttA.id],
          requestedPlayerIds: [playerAttB.id],
        })
      ).rejects.toThrow(TradeValidationError);
    });

    it('should reject trade violating minimum goalkeeper rule (trading away only GK)', async () => {
      // Team A only has Courtois. Trading Courtois away for Haaland leaves 0 GKs!
      await expect(
        createTradeProposal(managerA.id, room.code, teamA.id, {
          receiverTeamId: teamB.id,
          offeredPlayerIds: [playerGK1.id],
          requestedPlayerIds: [playerAttB.id],
        })
      ).rejects.toThrow(TradeValidationError);
    });

    it('should successfully create a valid trade proposal (Salah for Haaland)', async () => {
      const offer = await createTradeProposal(managerA.id, room.code, teamA.id, {
        receiverTeamId: teamB.id,
        offeredPlayerIds: [playerAttA.id],
        requestedPlayerIds: [playerAttB.id],
        message: 'Straight swap: Salah for Haaland',
      });

      expect(offer).toBeDefined();
      expect(offer.status).toBe(TradeStatus.PENDING);
      expect(offer.currentVersionNumber).toBe(1);
      expect(offer.senderAccepted).toBe(true);
      expect(offer.receiverAccepted).toBe(false);
      expect(offer.comparison.senderSide.players.length).toBe(1);
      expect(offer.comparison.receiverSide.players.length).toBe(1);
      expect(offer.versions.length).toBe(1);
    });
  });

  // ==========================================
  // SECTION 3: NEGOTIATION & COUNTEROFFERS
  // ==========================================
  describe('3. Negotiation & Counteroffers', () => {
    let activeOfferId: string;

    beforeAll(async () => {
      // Section 2 left the same Salah-for-Haaland offer open; identical open offers are refused.
      await withdrawOpenOffers();
      const offer = await createTradeProposal(managerA.id, room.code, teamA.id, {
        receiverTeamId: teamB.id,
        offeredPlayerIds: [playerAttA.id],
        requestedPlayerIds: [playerAttB.id],
        message: 'Initial Proposal',
      });
      activeOfferId = offer.id;
    });

    it('should prevent proposer from countering their own offer', async () => {
      await expect(
        createCounterOffer(managerA.id, activeOfferId, {
          offeredPlayerIds: [playerAttA.id],
          requestedPlayerIds: [playerDefB.id],
        })
      ).rejects.toThrow(TradeValidationError);
    });

    it('should allow receiving team to submit a counteroffer (Version 2)', async () => {
      // Team B wants Van Dijk AND Salah in exchange for Haaland
      const countered = await createCounterOffer(managerB.id, activeOfferId, {
        offeredPlayerIds: [playerAttB.id], // Team B gives Haaland
        requestedPlayerIds: [playerAttA.id, playerDefA.id], // Team B demands Salah and Van Dijk
        message: 'Haaland requires Van Dijk + Salah',
      });

      expect(countered.status).toBe(TradeStatus.COUNTERED);
      expect(countered.currentVersionNumber).toBe(2);
      expect(countered.proposingTeamId).toBe(teamB.id);
      expect(countered.senderAccepted).toBe(false); // Proposer A must re-approve!
      expect(countered.receiverAccepted).toBe(true); // Counterer B approves!
      expect(countered.versions.length).toBe(2);
    });

    it('should allow proposing team to withdraw an active offer', async () => {
      // Create temporary offer to withdraw
      const tempOffer = await createTradeProposal(managerA.id, room.code, teamA.id, {
        receiverTeamId: teamB.id,
        offeredPlayerIds: [playerDefA.id],
        requestedPlayerIds: [playerDefB.id],
      });

      const withdrawn = await withdrawTradeOffer(managerA.id, tempOffer.id);
      expect(withdrawn.status).toBe(TradeStatus.WITHDRAWN);
    });

    it('should allow receiving team to reject an active offer', async () => {
      // Create temporary offer to reject
      const tempOffer = await createTradeProposal(managerA.id, room.code, teamA.id, {
        receiverTeamId: teamB.id,
        offeredPlayerIds: [playerDefA.id],
        requestedPlayerIds: [playerDefB.id],
      });

      const rejected = await rejectTradeOffer(managerB.id, tempOffer.id);
      expect(rejected.status).toBe(TradeStatus.REJECTED);
    });
  });

  // ==========================================
  // SECTION 4: MUTUAL ACCEPTANCE & ATOMIC OWNERSHIP TRANSFER
  // ==========================================
  describe('4. Mutual Acceptance & Atomic Ownership Transfer', () => {
    let tradeToExecuteId: string;

    beforeAll(async () => {
      // Manager A proposes DefA (Van Dijk) for DefB (Dias)
      const offer = await createTradeProposal(managerA.id, room.code, teamA.id, {
        receiverTeamId: teamB.id,
        offeredPlayerIds: [playerDefA.id],
        requestedPlayerIds: [playerDefB.id],
        message: 'Defender swap',
      });
      tradeToExecuteId = offer.id;
    });

    it('should reject acceptance of an outdated version', async () => {
      await expect(acceptTradeOffer(managerB.id, tradeToExecuteId, 99)).rejects.toThrow(
        TradeValidationError
      );
    });

    it('should execute atomic player transfer upon mutual acceptance of same version', async () => {
      const initialPurseA = (await prisma.team.findUnique({ where: { id: teamA.id } }))?.purse;
      const initialPurseB = (await prisma.team.findUnique({ where: { id: teamB.id } }))?.purse;

      // Manager B accepts Version 1
      const result = await acceptTradeOffer(managerB.id, tradeToExecuteId, 1);

      expect(result.executed).toBe(true);
      expect(result.offer.status).toBe(TradeStatus.EXECUTED);
      expect(result.transaction).toBeDefined();

      // 1. Verify Squad Ownership Swap
      const teamASquad = await prisma.squad.findMany({ where: { teamId: teamA.id } });
      const teamBSquad = await prisma.squad.findMany({ where: { teamId: teamB.id } });

      const teamAPlayerIds = teamASquad.map((s) => s.playerId);
      const teamBPlayerIds = teamBSquad.map((s) => s.playerId);

      // Team A now owns DefB (Dias) and no longer owns DefA (Van Dijk)
      expect(teamAPlayerIds).toContain(playerDefB.id);
      expect(teamAPlayerIds).not.toContain(playerDefA.id);

      // Team B now owns DefA (Van Dijk) and no longer owns DefB (Dias)
      expect(teamBPlayerIds).toContain(playerDefA.id);
      expect(teamBPlayerIds).not.toContain(playerDefB.id);

      // Acquisition type must be TRADE
      const diasRecord = teamASquad.find((s) => s.playerId === playerDefB.id);
      expect(diasRecord?.acquiredVia).toBe(AcquisitionType.TRADE);

      // 2. CRITICAL FINANCIAL RULE: Team purses must NOT be modified
      const finalPurseA = (await prisma.team.findUnique({ where: { id: teamA.id } }))?.purse;
      const finalPurseB = (await prisma.team.findUnique({ where: { id: teamB.id } }))?.purse;
      expect(finalPurseA).toBe(initialPurseA);
      expect(finalPurseB).toBe(initialPurseB);

      // 3. Verify permanent audit ledger
      const history = await getRoomTradeHistory(room.code);
      expect(history.length).toBeGreaterThanOrEqual(1);
      const executedTx = history.find((h) => h.tradeOfferId === tradeToExecuteId);
      expect(executedTx).toBeDefined();
      expect(executedTx?.transfers.length).toBe(2);
    });

    it('should prevent repeated execution of an already executed trade (Idempotency)', async () => {
      await expect(acceptTradeOffer(managerB.id, tradeToExecuteId, 1)).rejects.toThrow(
        TradeValidationError
      );
    });
  });

  // ==========================================
  // SECTION 5: CONFLICTING OFFERS & AUTO-EXPIRATION
  // ==========================================
  describe('5. Conflicting Offers Invalidation', () => {
    it('should automatically expire competing pending offers involving an already traded player', async () => {
      // Earlier sections left offers open; identical open offers are refused.
      await withdrawOpenOffers();
      // Manager A proposes Salah for Haaland (Offer 1)
      const offer1 = await createTradeProposal(managerA.id, room.code, teamA.id, {
        receiverTeamId: teamB.id,
        offeredPlayerIds: [playerAttA.id],
        requestedPlayerIds: [playerAttB.id],
      });

      // Manager A proposes Salah for Van Dijk (Offer 2 - competing offer with same Salah)
      const offer2 = await createTradeProposal(managerA.id, room.code, teamA.id, {
        receiverTeamId: teamB.id,
        offeredPlayerIds: [playerAttA.id],
        requestedPlayerIds: [playerDefA.id],
      });

      // Execute Offer 1
      await acceptTradeOffer(managerB.id, offer1.id, 1);

      // Offer 2 must be automatically marked EXPIRED!
      const refreshedOffer2 = await prisma.tradeOffer.findUnique({ where: { id: offer2.id } });
      expect(refreshedOffer2?.status).toBe(TradeStatus.EXPIRED);
    });
  });

  // ==========================================
  // SECTION 6: FINAL XI LINEUP INTEGRATION
  // ==========================================
  describe('6. Final XI Lineup Integration', () => {
    let testPlayerA: any;
    let testPlayerB: any;

    beforeAll(async () => {
      const extraMids = await prisma.player.findMany({
        where: { primaryPosition: PlayerPosition.CMF },
        skip: 5,
        take: 2,
      });
      testPlayerA = extraMids[0];
      testPlayerB = extraMids[1];

      await prisma.squad.create({
        data: { teamId: teamA.id, playerId: testPlayerA.id, purchasePrice: 10.0, acquiredVia: AcquisitionType.AUCTION },
      });
      await prisma.squad.create({
        data: { teamId: teamB.id, playerId: testPlayerB.id, purchasePrice: 10.0, acquiredVia: AcquisitionType.AUCTION },
      });
    });

    it('should reset submitted lineup to DRAFT and remove transferred player upon trade', async () => {
      // Team A creates and submits a lineup containing testPlayerA
      const lineup = await prisma.finalLineup.upsert({
        where: { teamId: teamA.id },
        create: {
          teamId: teamA.id,
          roomId: room.id,
          status: LineupStatus.SUBMITTED,
          isValid: true,
          players: {
            create: [
              {
                playerId: testPlayerA.id,
                slotId: 'cm_1',
                assignedPosition: PlayerPosition.CMF,
                pitchCoordinateX: 50,
                pitchCoordinateY: 50,
              },
            ],
          },
        },
        update: {
          status: LineupStatus.SUBMITTED,
          isValid: true,
          players: {
            deleteMany: {},
            create: [
              {
                playerId: testPlayerA.id,
                slotId: 'cm_1',
                assignedPosition: PlayerPosition.CMF,
                pitchCoordinateX: 50,
                pitchCoordinateY: 50,
              },
            ],
          },
        },
      });

      // Trade testPlayerA for testPlayerB
      const trade = await createTradeProposal(managerA.id, room.code, teamA.id, {
        receiverTeamId: teamB.id,
        offeredPlayerIds: [testPlayerA.id],
        requestedPlayerIds: [testPlayerB.id],
      });

      await acceptTradeOffer(managerB.id, trade.id, 1);

      // Check Team A's lineup
      const updatedLineup = await prisma.finalLineup.findUnique({
        where: { id: lineup.id },
        include: { players: true },
      });

      // 1. Lineup must be invalidated and reset to DRAFT
      expect(updatedLineup?.status).toBe(LineupStatus.DRAFT);
      expect(updatedLineup?.isValid).toBe(false);

      // 2. Transferred player must be removed from lineup slots
      expect(updatedLineup?.players.some((p) => p.playerId === testPlayerA.id)).toBe(false);
    });

    it('should block trading players when a final lineup is LOCKED', async () => {
      // Lock Team A's lineup
      await prisma.finalLineup.update({
        where: { teamId: teamA.id },
        data: { status: LineupStatus.LOCKED },
      });

      await expect(
        createTradeProposal(managerA.id, room.code, teamA.id, {
          receiverTeamId: teamB.id,
          offeredPlayerIds: [testPlayerB.id],
          requestedPlayerIds: [playerAttB.id],
        })
      ).rejects.toThrow(TradeValidationError);

      // Unlock for cleanup
      await prisma.finalLineup.update({
        where: { teamId: teamA.id },
        data: { status: LineupStatus.DRAFT },
      });
    });
  });
});
