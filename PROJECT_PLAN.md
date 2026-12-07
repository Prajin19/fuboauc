# Fantasy Football Auction Arena — Project Plan

## 1. Project Overview & Vision
**Fantasy Football Auction Arena** is a full-stack, modular web application combining the excitement of IPL-style sports auctions with competitive football squad building, tactical XI selection, player trading, and dynamic match & tournament simulation.

The platform is designed as a **modular monolith** using Next.js (App Router), React, TypeScript, Tailwind CSS, shadcn/ui, Socket.IO, PostgreSQL, and Prisma ORM, engineered for extensibility and configuration-driven changes.

---

## 2. Architecture & Design Principles

### 2.1 Core Architectural Principles
- **Modular Monolith**: Code is divided into independent functional modules under `src/modules/` (auth, users, rooms, teams, players, auction, squad, trading, chat, messaging, lineup, tournament, simulation).
- **Service Layer Pattern**: Zero business logic inside UI components or raw API handlers. All operations are handled via typed, testable service functions.
- **Authoritative Server**: All bidding rules, countdown timers, purse balances, player assignments, and trade validations are strictly computed and enforced server-side.
- **Concurrency & Transaction Safety**: High-stakes operations (bids, trade executions, purse deductions) use atomic PostgreSQL transactions (`$transaction` with row locking or conditional updates) to prevent race conditions.
- **Unified Real-time Monolith**: A custom Node server (`server.ts`) hosts both the Next.js App Router and the Socket.IO server on a shared HTTP port, sharing the database client and service layer seamlessly.
- **Configuration-Driven Rules**: Auction parameters (purse, 7-player round defaults, category weights, increments, countdown timers, anti-sniping, positional rules, trade windows) are stored in room settings and fully customizable without code rewrites.

---

## 3. Ambiguities, Edge Cases & Decisions

| Area | Challenge / Ambiguity | Architectural Resolution |
| :--- | :--- | :--- |
| **Next.js & WebSockets** | Next.js API routes are serverless-style by default, but Socket.IO needs persistent connections. | Custom `server.ts` combines Node HTTP server + Socket.IO + Next.js request handler in one unified container/process. |
| **Collaborative Bidding** | Multiple users in one team might bid concurrently. | Real-time optimistic UI sync + server-level check verifying team membership and available purse before placing bid. Configurable captain-only or open-team bidding. |
| **Anti-Sniping** | Last-second bids ("sniping") can disadvantage users with latency. | Server extends the countdown by an admin-configured duration (e.g. +10s) whenever a bid lands in the final 5s. |
| **Trading Integrity** | Both teams must mutually accept, and traded players must not be duplicated or transferred if already in another trade. | Atomic Prisma transaction locks both teams & player records; revalidates ownership; updates ownership; automatically voids conflicting pending trades. |
| **Randomization & Reproducibility** | Fresh auctions needed every time, yet must be reproducible for debugging. | Weighted randomization engine with optional random seed. Guarantees 7 players per round with positional composition and quality tier distributions. |
| **Squad vs Final XI** | Teams can hold more players than 11; extra players should not be forced into the match. | Explicit separation between Team Squad (up to max squad size, e.g. 15-18) and Final Playing XI (exactly 11 validated against selected formation). |

---

## 4. Database Schema Structure (Prisma)

### Key Entities:
1. **Authentication & Identity**: `User`, `Session`
2. **Room Management**: `Room`, `RoomSettings`, `RoomMembership`
3. **Team & Collaboration**: `Team`, `TeamMember`
4. **Player Catalog**: `Player` (200+ players across 6 performance tiers, 10 positions, rich stats)
5. **Live Auction**: `AuctionRound`, `AuctionLot`, `Bid`, `PlayerPurchase`
6. **Squad & Lineups**: `Squad`, `FinalLineup`, `FinalLineupPlayer`
7. **Trading**: `TradeOffer`, `TradeOfferPlayer`
8. **Communication**: `RoomMessage`, `DirectConversation`, `DirectMessage`
9. **Tournaments & Simulation**: `Tournament`, `Match`, `MatchEvent`, `MatchStatistics`

---

## 5. Directory Structure
```
c:\Users\admin\fuboauc
├── .env.example
├── docker-compose.yml
├── package.json
├── tsconfig.json
├── vitest.config.ts
├── tailwind.config.ts
├── server.ts                       # Custom Node server combining Next.js + Socket.IO
├── prisma/
│   ├── schema.prisma
│   └── seed.ts                     # 200+ football players seed database
├── src/
│   ├── app/                        # Next.js App Router (pages & layouts)
│   │   ├── (auth)/
│   │   │   ├── login/page.tsx
│   │   │   └── register/page.tsx
│   │   ├── dashboard/page.tsx
│   │   ├── rooms/
│   │   │   ├── create/page.tsx
│   │   │   ├── browse/page.tsx
│   │   │   └── [roomId]/
│   │   │       ├── page.tsx        # Room arena shell
│   │   │       ├── lobby/
│   │   │       ├── auction/
│   │   │       ├── squad/
│   │   │       ├── trading/
│   │   │       ├── lineup/
│   │   │       └── tournament/
│   │   ├── profile/page.tsx
│   │   ├── api/                    # Thin REST endpoints delegating to services
│   ├── components/                 # UI Components
│   │   ├── ui/                     # Primitives (shadcn/ui style)
│   │   ├── pitch/                  # Visual pitch & formation builder
│   │   ├── player-card/            # Visual FIFA/FUT-style player cards
│   │   ├── auction/                # Live countdown, central bidding arena, bid history
│   │   ├── chat/                   # Room chat & private messaging drawer
│   │   └── tournament/             # Brackets, tables, match viewer, trophy modal
│   ├── lib/                        # Singletons, config, utilities
│   │   ├── prisma.ts
│   │   ├── auth.ts
│   │   ├── socket-client.ts
│   │   └── config.ts
│   ├── modules/                    # Domain logic & services
│   │   ├── auth/
│   │   ├── users/
│   │   ├── rooms/
│   │   ├── teams/
│   │   ├── players/
│   │   ├── auction/
│   │   ├── squad/
│   │   ├── trading/
│   │   ├── chat/
│   │   ├── messaging/
│   │   ├── lineup/
│   │   ├── tournament/
│   │   └── simulation/
│   └── server/                     # Socket.IO handlers
│       └── socket/
│           ├── index.ts
│           ├── auction.handler.ts
│           ├── chat.handler.ts
│           └── trading.handler.ts
└── tests/                          # Vitest test suites
```

---

## 6. Phased Implementation Roadmap

- **Phase 1: Foundation & Architecture** [COMPLETED]
  - Next.js 14 + TypeScript + Tailwind CSS setup.
  - Custom `server.ts` integration with Socket.IO.
  - PostgreSQL & Prisma schema configuration with 24 normalized models.
  - Session authentication, password hashing, and user management.
  - Global dark sports design system & navigation shell.
  - Unit tests for Auth & Sessions (9/9 passed).

- **Phase 2: Rooms & Team Formation** [COMPLETED]
  - Public directory & private room creation with unique join codes.
  - Room settings configuration (purse, timer, 7-player defaults, composition).
  - Room membership, roles (Admin / Member).
  - Individual vs Collaborative team formation (Captains, Members, Purse tracking).
  - Room Lobby with 4 tabs (Franchises, Participants, Rules, Admin Headquarters).
  - Unit tests for Room & Team business rules and lifecycle (12/12 passed).

- **Phase 3: Player Database & Weighted Randomization Engine** [COMPLETED]
  - Comprehensive 220 player catalog with realistic statistics, positions, and fallback avatars.
  - Categorization: Legends, Stars, Established, Emerging, Average, Lower-rated.
  - Configurable weighted randomization engine supporting reproducible seeds (SplitMix32 PRNG).
  - Positional round composition generator (default 7 players per round: 1 GK, 2 DEF, 2 MID, 2 ATT).
  - FUT-style visual player cards and preview tab in room lobby.
  - Unit tests for randomization, positional distribution, and seed reproducibility (14/14 passed).

- **Phase 4: Real-Time Auction Engine & Bidding** [COMPLETED]
  - Server-authoritative auction state machine (Rounds, Lots, Countdown).
  - Anti-sniping auto-extension logic (+10s for bids in final 5s).
  - Real-time bidding via WebSockets with concurrency-safe database transactions and optimistic locking.
  - Purse reservation feasibility check ensuring teams retain funds for remaining required squad slots.
  - Squad limits (max 15 players) and goalkeeper restrictions (max 3 GKs).
  - Unsold player tracking and automatic reintroduction round generation.
  - Double-entry financial audit ledger via `TeamPurseTransaction` and immutable `AuctionEvent` log.
  - Live Auction Arena UI (`/rooms/[code]/auction`): Central player spotlight, animated countdown urgency gauge, quick increment buttons, franchise scoreboard, and live bid history feed.
  - Unit & concurrency tests for live bidding and recovery (14/14 passed, 49/49 total passed).

- **Phase 5: Squad Management & Final Playing XI** [COMPLETED]
  - Squad dashboard (`/rooms/[code]/squad`) with expenditure analytics and positional balance indicators.
  - Interactive top-down football pitch builder (`/rooms/[code]/lineup`) supporting all 12 formations (4-3-3, 4-4-2, 4-2-3-1, 4-1-4-1, 4-3-2-1, 3-5-2, 3-4-3, 3-4-2-1, 3-4-1-2, 5-3-2, 5-4-1, 5-2-3).
  - Drag-and-drop and click-to-assign interfaces for selecting exactly 11 starting players.
  - Formation & position validation engine enforcing primary/secondary position eligibility.
  - Automatic optimal lineup suggestion algorithm ("Auto-Pick Optimal XI").
  - Tactical strength ratings calculator (average OVR, goalkeeper, defense, midfield, attack).
  - Lineup collaboration with optimistic versioning, draft saving, captain submission, and locking.
  - Unit tests for squad, formation configurations, lineup validation, and locking (13/13 passed, 62/62 total passed).

- **Phase 6: Real-Time Chat & Private Messaging** [COMPLETED]
  - Persistent room-wide live broadcast chat (`/rooms/[code]/chat` and reusable `RoomChatDrawer`).
  - 1-on-1 private messaging center (`/messages`) with canonical conversation uniqueness and read receipts.
  - User search & discovery interface without sensitive field leakage.
  - Real-time Socket.IO communication with multi-tab user presence tracking.
  - Navbar unread message badge counter.
  - Unit & privacy isolation tests (20/20 passed, 82/82 total passed).

- **Phase 7: Trading Window & Atomic Player Ownership Exchange** [COMPLETED]
  - Timed trading window with server-authoritative countdown (`NOT_STARTED`, `OPEN`, `PAUSED`, `CLOSED`) and administrator lifecycle controls.
  - Multi-player and single-player trade proposals with immutable version tracking (`TradeOfferVersion`, `TradeOfferPlayer`).
  - Counteroffer negotiation engine with automatic role inversion and prior acceptance invalidation.
  - Mutual two-party acceptance gate (both proposing and receiving teams must explicitly accept the identical proposal version).
  - Atomic player ownership transfer executed inside a single Prisma `$transaction` (`acquiredVia: TRADE`, zero purse mutations).
  - Lineup protection: players in locked lineups (`LOCKED`) cannot be traded; players in submitted draft lineups reset lineup to `DRAFT` with transferred player removed.
  - Automatic conflicting offer invalidation: competing pending/countered offers involving transferred players expire immediately.
  - Dedicated Transfer Market UI (`/rooms/[code]/trading`) with status gauge, countdown timer, dual-squad exchange builder, live OVR/position comparative delta, negotiation review, and completed transfers audit ledger.
  - Real-time Socket.IO synchronization for all trading events.
  - Unit and integration tests (20/20 passed, 102/102 total passed).

- **Phase 8: Match Simulation & Tournament Arena** [COMPLETED]
  - Tournament lifecycle engine with discrete states: `NOT_STARTED`, `READY`, `IN_PROGRESS`, `COMPLETED`.
  - Comprehensive pre-kickoff readiness verification engine and one-click auto-locking of valid submitted starting elevens.
  - Fixture generators for all three room formats: Round-Robin `LEAGUE`, Single-Elimination `KNOCKOUT` (seeding, byes), and `LEAGUE_PLAYOFF` (league stage with playoff semi-finals and grand final).
  - Attribute-based football match simulation engine using actual starting XI player ratings, positions, midfield dominance possession calculations, shot conversions, goalkeeper saves, and card distributions.
  - Knockout match tie resolution simulating dramatic penalty shootouts with sudden death.
  - Natural-language sports journalism match reports and Player of the Match (MVP) awards.
  - Official League Standings table with points, goals for/against, goal difference, ranking tie-breakers, and 5-match form pills.
  - Tournament leaderboards: Golden Boot (top scorers), Top Playmakers (assists), and MVP awards.
  - Interactive visual knockout bracket with automatic round advancement (Quarter-Finals -> Semi-Finals -> Grand Final).
  - Dedicated Tournament Hub (`/rooms/[code]/tournament`) featuring Standings, Fixtures & Results, Knockout Bracket, Match Center dialog, and Championship Trophy celebration ceremony modal.
  - Real-time Socket.IO synchronization for live match simulation events.
  - Unit and integration tests across all formats and engine components (20/20 passed, 122/122 total passed).

- **Phase 9: Final Integration, Quality Assurance & Polish** [COMPLETED]
  - End-to-end integration test suite covering 9 full lifecycle scenarios (`tests/e2e-workflow.test.ts`):
    1. User Authentication & Session Security (registration, login, invalid password rejection, logout).
    2. Room Creation, Privacy Settings, and Directory Exclusion.
    3. Collaborative Franchise Formation & Captaincy Transfers.
    4. Player Database Browsing & Zero-Duplicate Pool Generation.
    5. Live Auction State Initialization, Concurrent Bidding, Increments & Purse Deductions.
    6. Tactical Lineup Auto-Suggestion, Draft Saving, Starting XI Submission & Lineup Locking.
    7. Persistent Room Broadcast Chat, Non-Member Isolation & Direct Messaging with Read Receipts.
    8. Transfer Market Negotiation, Counteroffers, Mutual Version Acceptance & Atomic Transfers.
    9. Pre-Tournament Readiness Gates, Fixture Scheduling, Full Simulation, Standings & Champion Crowning.
  - Cross-phase security audit verifying authorization barriers, IDOR defenses, SQL injection immunity via Prisma ORM, and sensitive credential protection.
  - Match simulation audit verifying deterministic PRNG seeding, snapshot integrity, and tie resolution.
  - UI/UX polish across all 7 room sub-views including loading skeletons, empty states, and responsive styling.
  - Complete Demonstration Guide (`DEMO_GUIDE.md`) for 10–15 min presentation.
  - Automated tests: 22/22 E2E workflow tests passed; **144/144 total project tests passed across 9 suites**.
  - Production build: Zero TypeScript errors (`npx tsc --noEmit`), zero ESLint errors (`npm run lint`), clean Next.js compilation (`npm run build`).

---

## 7. Technical Risks & Mitigation Strategies
1. **Concurrency in Bidding**: Bids submitted simultaneously will use Prisma atomic queries with check-and-update semantics and database transactions to avoid over-bidding or purse underflow.
2. **Timer Synchronization**: Server clock is the single source of truth; clients receive synced ticks and server expiry timestamps.
3. **Player Randomization Exhaustion**: If a room's player pool is constrained by aggressive filtering, the randomization engine falls back to relaxed weights while enforcing zero duplicates.
4. **Trade Race Conditions**: Atomic locking ensures no player can be part of two accepted trades simultaneously.
