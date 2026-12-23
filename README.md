<div align="center">

<img src="docs/readme/hero.svg" alt="Auction Arena: a floodlit stadium with live bids on the big screen" width="100%">

<h3>Real-time multiplayer fantasy football auctions</h3>

<p>Open a room with your friends, bid for real footballers against the clock, trade in the transfer window,
lock your best eleven and watch the tournament play out in 3D, all together, live.</p>

<p>
<a href="https://fuboauc.onrender.com"><img alt="Play it live" src="https://img.shields.io/badge/PLAY_IT_LIVE-fuboauc.onrender.com-007d48?style=for-the-badge&labelColor=111111"></a>
</p>

<p><b>Live now:</b> <a href="https://fuboauc.onrender.com/">https://fuboauc.onrender.com/</a></p>

<p>
<img alt="Next.js 14" src="https://img.shields.io/badge/Next.js-14-111111?style=flat-square&logo=nextdotjs&logoColor=white">
<img alt="TypeScript 5" src="https://img.shields.io/badge/TypeScript-5-111111?style=flat-square&logo=typescript&logoColor=3178C6">
<img alt="Socket.IO 4" src="https://img.shields.io/badge/Socket.IO-4-111111?style=flat-square&logo=socketdotio&logoColor=white">
<img alt="Prisma 5" src="https://img.shields.io/badge/Prisma-5-111111?style=flat-square&logo=prisma&logoColor=white">
<img alt="PostgreSQL 15" src="https://img.shields.io/badge/PostgreSQL-15-111111?style=flat-square&logo=postgresql&logoColor=4169E1">
<img alt="Tailwind CSS 3" src="https://img.shields.io/badge/Tailwind_CSS-3-111111?style=flat-square&logo=tailwindcss&logoColor=06B6D4">
<img alt="Vitest 2" src="https://img.shields.io/badge/Vitest-2-111111?style=flat-square&logo=vitest&logoColor=6E9F18">
</p>

</div>

<img src="docs/readme/divider.svg" alt="" width="100%">

## Team sheet

| No. | Section | What you'll find |
| :-: | --- | --- |
| 01 | [Kick-off](#kick-off) | What Auction Arena is, in one minute |
| 02 | [Match day](#match-day) | How every room plays out, from lobby to trophy |
| 03 | [Highlights](#highlights) | The auction, the tactics board and the tournament |
| 04 | [The squad](#the-squad) | **Every module explained**, one shirt each (tap a player to open his scouting report) |
| 05 | [Tactics board](#tactics-board) | Architecture, data model and how a bid travels |
| 06 | [Rule book](#rule-book) | Prices, clocks, squads, formations and formats |
| 07 | [Pre-season](#pre-season) | Run it on your machine |
| 08 | [Training ground](#training-ground) | Tests and the isolated test database |
| 09 | [Away days](#away-days) | Deploying to Render |
| 10 | [VAR room](#var-room) | Questions people ask |
| 11 | [Final whistle](#final-whistle) | Credits |

<details>
<summary><b>Pick your position</b>: where should I start?</summary>

<br>

| You are... | Head to |
| --- | --- |
| A manager who wants to play | [Match day](#match-day) → [Rule book](#rule-book) → [Play it live](https://fuboauc.onrender.com) |
| A developer reading the code | [The squad](#the-squad) → [Tactics board](#tactics-board) → [Pre-season](#pre-season) |
| Someone running their own copy | [Pre-season](#pre-season) → [Training ground](#training-ground) → [Away days](#away-days) |

</details>

<img src="docs/readme/divider.svg" alt="" width="100%">

## Kick-off

Auction Arena is a fantasy football game played in **rooms**. A room is a small league between friends:

- Every manager runs a **franchise** with the same starting purse.
- A catalog of **348 real footballers**, each with a position profile, is drawn into an **auction pool**.
- Players come up one at a time as **lots**. Everyone bids live; the clock is on the server, so nobody can cheat it.
- After the auction, a **transfer window** lets clubs swap players. Then each captain **locks an eleven** in one of four formations.
- The server plays a **tournament** (league, knockout, or league plus playoffs). Matches are simulated from the elevens that were locked and **replayed live in 3D** for everybody at the same time.
- The champion gets a **stadium celebration**, and every manager's **result is kept on their profile**, even after the room is closed.

Nobody has to press "next": once the lobby is ready, **the whole room runs on its own clock**.

> [!TIP]
> **Play it now at [fuboauc.onrender.com](https://fuboauc.onrender.com/).** Sign up, create a room and share its code with friends, or try a practice auction against AI clubs on your own.

<img src="docs/readme/divider.svg" alt="" width="100%">

## Match day

<img src="docs/readme/match-day.svg" alt="The six stages of a room: lobby, auction, trading, lock XI, tournament, full time" width="100%">

The room's phase is **worked out by the server** from what has happened, never set by hand. Every page follows it, and moves everyone on together:

```mermaid
stateDiagram-v2
    [*] --> Lobby
    Lobby --> Auction: all Ready, or full room + 60 s
    Auction --> Trading: squads full, nobody can pay, or Stop vote
    Trading --> LockXI: window closes, or all clubs Skip
    LockXI --> Tournament: all locked, or 10-minute deadline
    LockXI --> FullTime: under 2 legal elevens
    Tournament --> FullTime: last final whistle
    FullTime --> [*]
```

<details>
<summary><b>What happens at each stage</b> (expand)</summary>

<br>

| Stage | What managers do | What the server does |
| --- | --- | --- |
| **Lobby** | Join with the room code or from Public Rooms, create or join a franchise, press **Ready** | Starts the auction when every franchise is ready, or 60 s after the room is marked ready or fills up. Only waiting lobbies appear on Public Rooms |
| **Auction** | Bid, raise, press **Skip** on a player, or vote **Stop** | Draws the pool, runs every lot's clock, adds time for late bids, sells or passes players, brings unsold players back cheaper, and ends the auction by itself |
| **Trading** | Propose player swaps, counter, accept or reject. Press **Skip trading** when done | Checks every trade against squad rules, executes accepted trades atomically, expires open offers when the window shuts |
| **Lock XI** | Pick a formation, drag players onto places (or take the suggested best eleven), press **Lock Eleven** | Refuses changes after the deadline and auto-locks anyone who didn't |
| **Tournament** | Watch each match live in 3D, with commentary, stats and line-ups | Builds fixtures, simulates one match at a time, saves results, updates the table or bracket |
| **Full time** | Celebrate, then check **Past rooms** on your profile | Crowns the champion and saves every manager's result for good |

</details>

<img src="docs/readme/divider.svg" alt="" width="100%">

## Highlights

<table>
<tr>
<td width="50%" valign="top">

<img src="docs/readme/auction-lot.svg" alt="A live lot: bids rise, the clock resets, SOLD" width="100%">

**The auction.** Bids land in real time for every manager in the room. A bid in the last seconds adds time, so nobody can snipe. If everyone else has skipped, or nobody else can afford a higher bid, the player is **sold at once**. A player nobody can afford goes **unsold at once**, then comes back later at $0.50M.

</td>
<td width="50%" valign="top">

<img src="docs/readme/tactics-board.svg" alt="Players moving between 4-3-3, 4-4-2, 3-5-2 and 4-2-3-1" width="100%">

**The tactics board.** Four formations, a drag-and-drop pitch (mouse or long-press on a phone) and a **best-eleven suggestion** that finds the strongest possible line-up with an exact assignment search, not a greedy guess. Switching formation keeps all eleven on the pitch.

</td>
</tr>
<tr>
<td width="50%" valign="top">

<img src="docs/readme/tournament-bracket.svg" alt="A knockout bracket ending in a trophy" width="100%">

**The tournament.** League tables with points, goal difference and form; seeded knockout brackets with byes; extra time and penalty shoot-outs. Every match is replayed for the whole room on a **3D pitch** with team kits that never clash, live commentary that never repeats itself, ratings and an MVP.

</td>
<td width="50%" valign="top">

**Also in the kit bag**

- **AI practice auction**: play alone against 1 to 7 AI clubs, each with a personality (aggressive, budget-conscious, star-hunting, balanced)
- **Two auction modes**: *Rush* (fast, relaxed reserves) and *Financial Strategy* (always keeps enough money for a legal eleven)
- **Starting prices**: each player's catalog price, or a flat $0.50M for everyone
- **Room chat** and **direct messages** with typing indicators, read receipts and online status
- **Themes**: Default light and dark, **15 club kit themes** (home kit = light, away kit = dark) and your own colours, with contrast enforced at 4.5 : 1
- **Past rooms**: titles, podiums and win rate on your profile, kept after a room is deleted
- **Champions celebration**: floodlights, fireworks and confetti in the winner's kit
- **Phones welcome**: bottom tab bar, touch dragging, full-screen landscape replays

</td>
</tr>
</table>

<img src="docs/readme/divider.svg" alt="" width="100%">

## The squad

<img src="docs/readme/squad-sheet.svg" alt="The code modules drawn as a team sheet: 11 starters, 3 substitutes and a manager" width="100%">

The game logic lives in **`src/modules`**, one folder per job, and every folder is a player in this squad. Pages and API routes stay thin and call into these modules. Live events go through the **manager**, `src/server/socket`. **Tap a shirt to read its scouting report.**

<a id="no-1-auth"></a>
<details>
<summary><b>No. 1 · AUTH</b> · Goalkeeper: keeps the door shut (sign-up, sign-in, sessions)</summary>

<br>

**What it does**
- Registers managers (email, username, password) with input checked by **zod** and passwords hashed with **bcrypt**.
- Signs a **JWT** with `JWT_SECRET` (at least 32 characters, or the server refuses to start) and stores a **Session** row, valid for 7 days. Logging out deletes the session, so an old token stops working at once.
- The token travels in the `arena_token` cookie: **HTTP-only**, `SameSite=Lax`, and `Secure` in production.
- `getCurrentUser` checks both the JWT and the session row, and every API route and socket connection goes through it.
- Signed-in visitors who open the landing, login or register pages are sent straight to the dashboard.
- AI manager accounts can never sign in.

**Where it lives**: `src/modules/auth/` (`service.ts`, `schema.ts`), `src/lib/auth.ts`, `src/lib/route-auth.ts` (room-membership checks for REST), `src/lib/signed-in-redirect.ts`, `src/server/socket/socket-auth.ts`

**Routes**: `POST /api/auth/register` · `POST /api/auth/login` · `POST /api/auth/logout` · `GET /api/auth/me` · pages `/login`, `/register`

</details>

<a id="no-2-rooms"></a>
<details>
<summary><b>No. 2 · ROOMS</b> · Right-back: sets up the pitch (create, join, settings, phases, close)</summary>

<br>

**What it does**
- **Creates rooms** with every setting in one form: public or private, 2 to 20 franchises, 1 to 10 managers per franchise, a purse of up to $1000M, squad size 11 to 25, lot clock 5 to 120 s, players per round, transfer window 1 to 120 min, tournament format, auction mode and starting price.
- **Joins** by code under a row lock, so two people can't take the last place. Existing members can always come back; newcomers only get in while the room is a waiting lobby with space.
- **Public Rooms** lists only open, waiting lobbies that still have room, and refreshes itself.
- The admin can change settings in the lobby, regenerate the invitation code and remove members.
- **Room phase**: `room-phase.service.ts` derives the phase (LOBBY, AUCTION, TRADING, SQUAD_SUBMISSION, SIMULATION, DONE) and its deadline from the room's state and events. Nothing stores it by hand.
- **Close Room** deletes the room and everything in it in a single cascading delete, after saving every manager's result. Users and the player catalog stay.

**Where it lives**: `src/modules/rooms/` (`service.ts`, `room-phase.service.ts`, `schema.ts`)

**Routes**: `GET/POST /api/rooms` · `GET/PATCH/DELETE /api/rooms/[code]` · `/join` · `/phase` · `/regenerate-code` · `/members/[userId]` · pages `/rooms/create`, `/rooms/join`, `/rooms/browse`, `/rooms/[code]`

</details>

<a id="no-3-players"></a>
<details>
<summary><b>No. 3 · PLAYERS</b> · Left-back: the scouting department (catalog, prices, photos, import)</summary>

<br>

**What it does**
- Loads the **348-player catalog** from `prisma/data/players.csv`: 13 positions (GK, CB, LB, RB, DMF, CMF, AMF, LMF, RMF, LWF, RWF, SS, CF), 26 stats, set-piece skills and a rating for every position.
- Each player gets a **Best Fit** position, plus a second position he's nearly as good in.
- Seeding is idempotent: `npm run db:seed` adds new players and only updates rows that changed.
- **Prices** come in four flat tiers: Legend $18M, Star $12M, Established $6.5M, Emerging $2.5M.
- **Photos** for 347 players come from Wikimedia Commons, and **flags** from `flag-icons`. A player without a photo shows his initials.
- **Ratings stay secret**, as in a real scouting handbook. The DTOs sent to browsers (`scouting-dto.ts`) carry positions and prices but never ratings or raw stats, and the tests enforce it.
- `/players` is a searchable, filterable catalog with a quick-view card; `/players/[id]` shows a profile.
- Admins can **import** players from CSV or JSON (up to 2000 rows, 5 MB), validated row by row before anything is written.

**Where it lives**: `src/modules/players/` (`service.ts`, `csv-catalog.ts`, `positions.ts`, `rating-pricing.ts`, `scouting-dto.ts`, `import.service.ts`, `nationality-codes.ts`, `data/player-photos.ts`), `prisma/seed.ts`

**Routes**: `GET /api/players` · `GET /api/players/[id]` · `POST /api/players/import` · pages `/players`, `/players/[id]`, `/players/import`

</details>

<a id="no-4-teams"></a>
<details>
<summary><b>No. 4 · TEAMS</b> · Centre-back: the clubs themselves (franchises, members, captains)</summary>

<br>

**What it does**
- Creates a **franchise** in a room, with its own purse.
- Lets managers **join** or **leave** a franchise (collaborative rooms allow several managers per club) and **hand the captaincy** to a team-mate. The captain is the one who locks the eleven.
- Every club gets a generated **crest**: an SVG shield whose pattern and colours come from the club's name.

**Where it lives**: `src/modules/teams/`, `src/components/ui/TeamCrest.tsx`

**Routes**: `GET/POST /api/rooms/[code]/teams` · `/teams/[teamId]/join` · `/leave` · `/captain`

</details>

<a id="no-5-squad"></a>
<details>
<summary><b>No. 5 · SQUAD</b> · Centre-back: the squad rules (positions, limits, reserves)</summary>

<br>

**What it does**
- Builds each club's **squad view**: who was bought, for how much, and in which position.
- Enforces **position rules** with exact slot matching: at most two goalkeepers, and places kept back for positions a club still needs. Trades are checked against the same rules.
- Works out the **cheapest way to complete a legal eleven** (`cheapestCompletion`). The auction uses it to keep back enough money, so a club can't spend itself into an unplayable squad.

**Where it lives**: `src/modules/squad/` (`squad.service.ts`, `squad-positions.ts`, `squad-validation.service.ts`)

**Routes**: `GET /api/rooms/[code]/teams/[teamId]/squad` · page `/rooms/[code]/squad`

</details>

<a id="no-6-auction"></a>
<details>
<summary><b>No. 6 · AUCTION</b> · Holding midfielder: the engine room (pool, lots, bids, clock)</summary>

<br>

**What it does**
- **Draws the pool** when the auction starts, weighted by price tier, with guarantees so every club can field a 4-4-2 plus a keeper. The pool is then locked, and nobody can preview it: managers only ever see the current lot.
- Runs **rounds of lots**. Each lot has a server-side clock (30 s by default); a bid in the last 5 s adds 10 s.
- **Validates every bid** under a lock on the room and the lot: purse, squad size, position needs and, in Financial Strategy rooms, the money kept back for a legal eleven.
- Bid steps depend on the mode and the price (see the [Rule book](#rule-book)).
- **Ends lots early** when everyone except the leader pressed Skip, or when no other club can place a higher bid. A player **nobody can afford** goes unsold at once.
- **Brings unsold players back** at $0.50M after the last scheduled round.
- **Ends the auction by itself** when squads are full, nobody can afford any remaining player, or a re-offer round sells nothing.
- Shows a "Sold to..." or "Unsold" banner over the card, writes an **event log**, and **recovers** after a server restart.
- The admin can **pause and resume**. The first lot waits until every club has arrived on the auction page (or 15 s), so nobody starts a lot behind.

**Where it lives**: `src/modules/auction/` (`auction-state.service.ts`, `bidding.service.ts`, `player-randomization.service.ts`, `pool.schema.ts`, `lot-opening.store.ts`), `src/server/socket/auction-timer.ts`, `auction-votes.ts`, `arrival-barrier.ts`

**Routes**: `POST /api/rooms/[code]/auction/bid` · `GET /state` · `GET /events` · `POST /pause`, `/resume`, `/resume-unsold`, `/next` · page `/rooms/[code]/auction` · socket `auction:join`, `auction:vote`, `auction:state`, `auction:player-sold`, `auction:starts-at`...

</details>

<a id="no-7-users"></a>
<details>
<summary><b>No. 7 · USERS</b> · Right winger: the manager's own corner (dashboard, profile, themes, past rooms)</summary>

<br>

**What it does**
- **Dashboard**: your rooms, your clubs and what's happening in each.
- **Profile**: username, avatar and bio.
- **Themes**: stores your theme on your account. You can pick Default light or dark, a club's home or away kit, or your own two colours. `src/lib/theme` turns any choice into a full colour set and keeps text at 4.5 : 1 contrast. A small script in `<head>` paints the theme before the page appears, so it never flashes.
- **Past rooms**: when a room's tournament ends, every manager's result is saved: final place, record, goals, money spent, best signing and top scorer. Each row holds copies of those names and figures and no links to the room, so the history survives Close Room. The profile shows totals (rooms, titles, podiums, win rate).
- **User search** for direct messages. AI managers are hidden.

**Where it lives**: `src/modules/users/` (`service.ts`, `theme.ts`, `room-results.ts`), `src/lib/theme/`, `src/components/theme/`, `src/components/profile/PastRooms.tsx`

**Routes**: `GET /api/users/dashboard` · `PUT /api/users/profile` · `GET/PUT /api/users/theme` · `GET /api/users/results` · `GET /api/users/search` · pages `/dashboard`, `/profile`

</details>

<a id="no-8-trading"></a>
<details>
<summary><b>No. 8 · TRADING</b> · Central midfielder: the transfer window (offers, counters, swaps)</summary>

<br>

**What it does**
- Opens the **transfer window** automatically when the auction ends (15 min by default) and closes it on time.
- Clubs **propose player-for-player swaps**, with a side-by-side comparison. The other club can accept, reject or **counter** (each counter is a new version of the offer). The proposer can withdraw.
- An accepted trade is **re-checked and executed atomically** under both clubs' locks: ownership, squad size and position rules. Two trades can never move the same player.
- Open offers **expire** when the window closes, and the full **trade history** stays visible.
- **Skip trading**: when every online club has pressed Skip, the window closes early.

**Where it lives**: `src/modules/trading/` (`trade-offer.service.ts`, `trade-negotiation.service.ts`, `trade-execution.service.ts`, `trade-validation.service.ts`, `trading-window.service.ts`, `trade-history.service.ts`), `src/server/socket/trade.handler.ts`, `trade-broadcast.ts`, `trading-votes.ts`

**Routes**: `/api/rooms/[code]/trading/offers` (create, list) · `/offers/[id]/accept`, `/counter`, `/reject`, `/withdraw` · `/trading/history` · `/trading/window` · page `/rooms/[code]/trading`

</details>

<a id="no-9-tournament"></a>
<details>
<summary><b>No. 9 · TOURNAMENT</b> · Striker: turns squads into silverware (fixtures, tables, brackets)</summary>

<br>

**What it does**
- **Readiness**: only clubs that can field a legal eleven take part. With fewer than two, the room ends without a tournament, and the page says why.
- **Fixtures** for three formats:
  - **League**: everyone plays everyone.
  - **Knockout**: a seeded bracket, rounded up to the next power of two, with byes for the top seeds.
  - **League + playoffs**: the top four (or two) go into playoff semi-finals.
- **Standings**: points, goal difference, goals and recent form.
- **Advancing** happens under a row lock on the tournament, so each round is created exactly once. It then crowns the champion, finishes the room and saves the results.
- The **live match store** keeps the match being replayed, so late arrivals join it mid-game.

**Where it lives**: `src/modules/tournament/` (`fixture-generator.service.ts`, `tournament-lifecycle.service.ts`, `standings.service.ts`, `bracket.service.ts`, `readiness.service.ts`, `live-match.store.ts`), `src/server/socket/tournament.handler.ts`, `src/components/tournament/ChampionsCelebration.tsx`

**Routes**: `GET /api/rooms/[code]/tournament` · `/tournament/readiness` · `/tournament/matches/[id]` · page `/rooms/[code]/tournament` · socket `tournament:match-started`, `tournament:match-simulated`, `tournament:completed`

</details>

<a id="no-10-lineup"></a>
<details>
<summary><b>No. 10 · LINEUP</b> · Playmaker: the tactics board (formations, best XI, locking)</summary>

<br>

**What it does**
- Four **formations**: 4-3-3, 4-4-2, 3-5-2 and 4-2-3-1, each with named places (LM/RM, wing-backs and so on).
- A **drag-and-drop builder**: drag from the bench onto a place, swap two places, or send a player back. It works with a mouse or a long-press on a phone, and scrolls at the edges.
- **Best eleven suggestion**: an exact assignment search (Hungarian algorithm) finds the strongest possible line-up and lists the formations the squad can actually fill.
- **Validation**: eleven players, one keeper, everyone in a position he can play. Out-of-position players are flagged.
- **Drafts**, then **Lock Eleven** by the captain. After the deadline, changes are refused and anyone who didn't lock is auto-locked.

**Where it lives**: `src/modules/lineup/` (`lineup.service.ts`, `lineup-suggestion.service.ts`, `lineup-validation.service.ts`, `formation.service.ts`), `src/components/pitch/`

**Routes**: `GET/PUT/POST /api/rooms/[code]/teams/[teamId]/lineup` · `/lineup/suggest` · page `/rooms/[code]/lineup`

</details>

<a id="no-11-simulation"></a>
<details>
<summary><b>No. 11 · SIMULATION</b> · Winger: makes the matches happen (engine, commentary, 3D replays)</summary>

<br>

**What it does**
- The **match engine** plays a game phase by phase from the strength of each line, using the rating of every player *in the place he plays*. A seeded random generator makes every match reproducible.
- **Realistic shape**: keepers don't score, forwards score most goals, and the better side usually wins (but not always). Knockout draws go to **extra time and penalties**, and red cards happen.
- **Commentary** is drawn from varied text banks without repeating within a match. A **match report** and **ratings** pick an MVP.
- A compact **replay** (~30 KB of JSON) is saved per match. The browser plays it on a **CSS 3D pitch** with no WebGL and no extra libraries: kits that never clash, a moving camera, goal celebrations, live stats and line-ups, and a **full-screen mode** with the commentary alongside.

**Where it lives**: `src/modules/simulation/` (`match-engine.service.ts`, `match-simulator.service.ts`, `commentary.ts`, `match-report.ts`, `rating-inputs.ts`, `replay-playback.ts`, `rng.ts`), `src/components/match/`

</details>

<a id="no-12-chat"></a>
<details>
<summary><b>No. 12 · CHAT</b> · Substitute: the dressing room (room chat)</summary>

<br>

- A chat for each room, for members only, with history, typing indicators and unread counts.
- Available as a drawer on every room page and as a full page.

**Where it lives**: `src/modules/chat/`, `src/server/socket/chat.handler.ts`, `src/components/chat/RoomChatDrawer.tsx` · **Routes**: `/api/rooms/[code]/chat`, `/chat/read` · page `/rooms/[code]/chat`

</details>

<a id="no-13-messaging"></a>
<details>
<summary><b>No. 13 · MESSAGING</b> · Substitute: the phone line (direct messages)</summary>

<br>

- One-to-one conversations with any manager: search by username, see who's **online**, typing indicators, **read receipts** and an unread badge in the navbar.
- On a phone, the inbox and the open thread take turns on screen.

**Where it lives**: `src/modules/messaging/` (`direct-message.service.ts`, `user-presence.service.ts`, `user-search.service.ts`) · **Routes**: `/api/messages/conversations`, `/conversations/[id]`, `/read`, `/unread-count` · page `/messages`

</details>

<a id="no-14-demo"></a>
<details>
<summary><b>No. 14 · DEMO</b> · Substitute: the training match (AI practice auction)</summary>

<br>

- Set your club name, 1 to 7 AI rivals and a budget ($100M to $1000M), and a private practice auction starts at once.
- Each AI club has a **personality**: aggressive, budget-conscious, star-focused or balanced. It values players by how much they'd improve its eleven, keeps money for a legal squad, and hunts bargains on re-offers.
- **Fair play for the human**: the AI clubs hold back for the first few seconds of every lot so you can open the bidding, give you time to answer each of their bids, and won't win a player early while you're still watching.
- The results rank the clubs by squad strength. Practice rooms stay private and never count towards Past rooms.

**Where it lives**: `src/modules/demo/` (`demo.service.ts`, `ai-strategy.ts`, `ai-personalities.ts`, `squad-strength.ts`), `src/server/socket/demo-driver.ts` · **Routes**: `/api/demo`, `/api/demo/[code]` · pages `/demo`, `/demo/[code]`

</details>

<a id="the-manager"></a>
<details>
<summary><b>MANAGER · src/server/socket</b> · On the touchline: runs the clock and the crowd (live events, timers, votes, phases)</summary>

<br>

One Node process (`server.ts`) serves Next.js **and** Socket.IO, so REST routes and sockets share the same in-memory state.

| File | Job |
| --- | --- |
| `index.ts` | Starts Socket.IO, waits for the database, then restores running rooms after a restart |
| `socket-auth.ts` | Signs sockets in with the same token as the website. Private channels are for members only |
| `auction.handler.ts`, `auction-timer.ts` | Lot clocks, anti-sniping, the pause between lots, recovery of stalled lots |
| `auction-votes.ts`, `trading-votes.ts` | Ready, Skip and Stop votes, early sales, Skip trading |
| `phase-driver.ts` | The automatic room clock: lobby countdown, auction start, trading window, squad deadline, then each match in turn |
| `arrival-barrier.ts` | Holds the first lot and the first match until every club's page is open (or 15 s) |
| `demo-driver.ts` | The AI bidders in practice rooms |
| `chat.handler.ts`, `trade.handler.ts`, `trade-broadcast.ts`, `tournament.handler.ts` | Chat, DMs, trade updates and tournament broadcasts |

</details>

<a id="the-kit-room"></a>
<details>
<summary><b>KIT ROOM · src/app, src/components, src/lib</b> · The pages and the look</summary>

<br>

- **Pages** (`src/app`): landing, dashboard, players, room create/join/browse, lobby, auction, squad, trading, line-up, tournament, chat, messages, profile, demo.
- **Design system**: ink, white and pitch green. Display type is Bebas Neue, captions Barlow Condensed, body text Inter. Every colour is a CSS variable, so themes can swap the whole palette.
- **Components** (`src/components`):
  - `pitch/`: the line-up builder.
  - `match/`: the 3D replay, team kits and shirts.
  - `player-card/`: player cards and photos.
  - `tournament/`: the champions celebration.
  - `ui/`: masthead, tabs, stat strips and crests.
  - `common/`: the phase banner, notifications and connection banner.
  - `icons/`: a hand-drawn icon set.
- **Client helpers** (`src/lib`): Socket.IO client, Prisma client, theme engine (`tokens.ts`, `color.ts`, `clubs.ts`), auth helpers.

</details>

<img src="docs/readme/divider.svg" alt="" width="100%">

## Tactics board

### Formation (architecture)

```mermaid
flowchart TB
    subgraph Browser
        UI["Next.js pages<br/>React 18 · Tailwind"]
        SC["socket.io-client"]
    end
    subgraph Server["server.ts: one Node process"]
        API["App Router<br/>pages + /api routes"]
        IO["Socket.IO server<br/>src/server/socket"]
        DRV["Drivers<br/>lot clock · votes · phases · AI"]
        MOD["Domain modules<br/>src/modules/*"]
    end
    DB[("PostgreSQL<br/>via Prisma")]
    UI -- "fetch /api" --> API
    SC <-- "live events" --> IO
    API --> MOD
    IO --> MOD
    DRV --> MOD
    IO --- DRV
    MOD --> DB
    classDef pitch fill:#007d48,stroke:#0d2818,color:#ffffff
    class MOD,DRV pitch
```

**How a bid travels** from a click to every screen in the room:

```mermaid
sequenceDiagram
    autonumber
    participant M as Manager's browser
    participant R as POST /auction/bid
    participant B as bidding.service
    participant DB as PostgreSQL
    participant IO as Socket.IO
    participant V as auction-votes
    M->>R: bid $10.5M
    R->>B: placeBid()
    B->>DB: lock room and lot, check purse, squad and reserve
    B->>DB: save the bid, add time if under 5 s left
    R-->>M: 200 OK
    R->>IO: auction:state snapshot
    IO-->>M: every manager sees the new price
    R->>V: onBidPlaced()
    V-->>IO: sold at once if no other club can outbid
```

<details>
<summary><b>The data model</b>: 35 tables, the core shown here (expand)</summary>

<br>

```mermaid
erDiagram
    User ||--o{ RoomMembership : joins
    Room ||--o{ RoomMembership : has
    Room ||--|| RoomSettings : "is set up by"
    Room ||--o{ Team : hosts
    Team ||--o{ TeamMember : "is run by"
    Team ||--o{ Squad : owns
    Player ||--o{ Squad : "signed to"
    Room ||--o{ AuctionLot : auctions
    AuctionLot ||--o{ Bid : receives
    Room ||--o{ TradeOffer : negotiates
    Team ||--o| FinalLineup : fields
    Room ||--o{ Tournament : plays
    Tournament ||--o{ Match : schedules
    Match ||--o| MatchReplay : records
    User ||--o{ UserRoomResult : "keeps forever"
```

- Every room table cascades from `Room`, so Close Room is one delete. `UserRoomResult` is the exception: it holds no link to a room and belongs to its user.
- The schema is in `prisma/schema.prisma`, and the migrations are in `prisma/migrations`.

</details>

<details>
<summary><b>Project map</b> (expand)</summary>

<br>

```text
fuboauc/
├── server.ts                 one process: Next.js + Socket.IO
├── prisma/
│   ├── schema.prisma         35 models, 25 enums
│   ├── migrations/           applied with `npm run db:deploy`
│   ├── data/players.csv      the 348-player catalog
│   ├── data/nationality.csv  flag codes
│   └── seed.ts               idempotent catalog seed
├── src/
│   ├── app/                  pages and /api routes (Next.js App Router)
│   ├── modules/              the squad: auth, rooms, players, teams, squad, auction,
│   │                         users, trading, tournament, lineup, simulation,
│   │                         chat, messaging, demo
│   ├── server/socket/        the manager: live events, timers, votes, phases, AI
│   ├── components/           pitch, match replay, cards, theme, ui, icons
│   └── lib/                  auth, Prisma, socket client, theme engine
├── tests/                    52 test files (Vitest)
├── scripts/                  maintenance scripts (test DB sync, photos)
├── docs/readme/              the animated graphics on this page
└── render.yaml               Render blueprint (web service + PostgreSQL)
```

</details>

<img src="docs/readme/divider.svg" alt="" width="100%">

## Rule book

<table>
<tr>
<td valign="top" width="50%">

**Bid steps**

| Current price | Rush | Financial Strategy |
| --- | :-: | :-: |
| under $5M | +$0.5M | +$0.5M |
| $5M to $15M | +$1M | +$1M |
| over $15M | +$2M | +$1.5M |

**Catalog prices**

| Tier | Price |
| --- | :-: |
| Legend | $18M |
| Star | $12M |
| Established | $6.5M |
| Emerging | $2.5M |
| Unsold, coming back | $0.50M |

</td>
<td valign="top" width="50%">

**Room defaults** (the host can change them)

| Setting | Default | Range |
| --- | :-: | :-: |
| Franchises | 8 | 2 to 20 |
| Managers per franchise | 1 | 1 to 10 |
| Purse | $100M | up to $1000M |
| Squad size | 15 | 11 to 25 |
| Most players per squad | 18 | 11 to 25 |
| Lot clock | 30 s | 5 to 120 s |
| Late-bid rule | a bid in the last 5 s adds 10 s | |
| Transfer window | 15 min | 1 to 120 min |
| Time to lock an XI | 10 min | |
| Tournament | League + playoffs | 3 formats |

</td>
</tr>
</table>

<details>
<summary><b>The fine print</b> (expand)</summary>

<br>

- **Formations**: 4-3-3, 4-4-2, 3-5-2 and 4-2-3-1. A player can fill any place he's rated to play. His strength there is his rating *for that place*, so a centre-back at left wing is weaker than at centre-back.
- **Squads**: at most two goalkeepers. The auction keeps places free for positions you still need. In Financial Strategy rooms, a bid is refused if it would leave you unable to afford a legal eleven.
- **Early finishes**: a lot is sold at once when every other club has pressed Skip, or when no other club can place a higher bid. It goes unsold at once if nobody can afford the opening price.
- **Auction end**: when every squad is full, nobody can afford any player left, a re-offer round sells nobody, or the clubs vote Stop.
- **Placings** (Past rooms):
  - Champion: 1st.
  - Beaten finalist: 2nd.
  - Beaten semi-finalists: joint 3rd.
  - Beaten quarter-finalists: joint 5th.
  - Everyone else: their league position.
- **Tournament formats**:
  - **League**: round robin; the top of the table wins.
  - **Knockout**: seeded bracket, extra time and penalties.
  - **League + playoffs**: round robin, then the top four (or two) play playoff semi-finals and a final.

</details>

<img src="docs/readme/divider.svg" alt="" width="100%">

## Pre-season

**You need**: Node.js 18.17 or newer (the deployment uses Node 24), npm, and PostgreSQL 15 (Docker is easiest).

```bash
# 1. Get the code
git clone https://github.com/Prajin19/fuboauc.git
cd fuboauc
npm install

# 2. Settings: copy the template, then fill in DATABASE_URL and a JWT_SECRET of 32+ characters
cp .env.example .env
node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"   # prints a good JWT_SECRET

# 3. A database (or point DATABASE_URL at any PostgreSQL 15). With this one, .env needs
#    DATABASE_URL="postgresql://vms_user:choose-one@localhost:5432/fuboauc?schema=public"
POSTGRES_PASSWORD=choose-one docker compose up -d postgres

# 4. Tables and the player catalog
npm run db:deploy
npm run db:seed

# 5. Kick-off: http://localhost:3000
npm run dev
```

> [!TIP]
> On Windows PowerShell, use `Copy-Item .env.example .env` for step 2, and set the password with `$env:POSTGRES_PASSWORD="choose-one"` before `docker compose up -d postgres`.

> [!NOTE]
> `npm run dev` runs `tsx server.ts` without a file watcher. Restart it after you change server-side code (timers, phases, sockets).

| Command | What it does |
| --- | --- |
| `npm run dev` | Development server (Next.js + Socket.IO) on `PORT` (3000) |
| `npm run build` / `npm start` | Production build, and serving it |
| `npm run db:deploy` | Applies the migrations in `prisma/migrations` |
| `npm run db:seed` | Loads or updates the 348-player catalog |
| `npm run db:test:sync` | Brings the **test** database's schema up to date |
| `npm test` | Runs the whole test suite |
| `npm run lint` | ESLint |

<img src="docs/readme/divider.svg" alt="" width="100%">

## Training ground

- **52 test files and 660+ tests** cover auth and socket security, the auction (bidding, races, pause and resume, early sales, reserves, auto-end), squads and line-ups, trading, automatic phases, brackets, the match engine and replays, the AI demo, themes, past results and more.
- **The tests never touch your real data.** They run only against a separate database whose name must be `fuboauc_test`. `tests/setup/test-db-guard.ts` asks PostgreSQL which database it's connected to and refuses to run anywhere else.
- Test files take turns on the shared database with an advisory lock.

```bash
# once: create an empty database called fuboauc_test and set DATABASE_URL_TEST in .env
npm run db:test:sync   # schema into fuboauc_test (refuses any other database)
npm test
```

<img src="docs/readme/divider.svg" alt="" width="100%">

## Away days

The repo carries a **Render blueprint**, `render.yaml`:

- A **web service**:
  - build: `npm ci --include=dev && npm run build`
  - start: `npm run db:deploy && npm start`, so migrations run on every start. The server also copies the photo list (`src/modules/players/data/player-photos.ts`) into the database each time it starts, so photos added later show up after the next deploy.
- A **PostgreSQL 15** database. Render generates `JWT_SECRET` and wires up `DATABASE_URL` itself.

After the first deploy, load the player catalog once from your machine, using the database's external URL:

```bash
DATABASE_URL="<external URL>?sslmode=require" npx prisma db seed
```

> [!NOTE]
> On Render's free plan the web service sleeps after 15 minutes without visitors and takes about a minute to wake. The free database expires after 30 days.

<img src="docs/readme/divider.svg" alt="" width="100%">

## VAR room

<details>
<summary><b>Why can't I see player ratings?</b></summary>

<br>

On purpose. As in a real scouting department, you judge players by position, profile and price. Ratings drive the match engine and the AI, but they never leave the server.

</details>

<details>
<summary><b>What happens if my connection drops during the auction?</b></summary>

<br>

Nothing is lost. Clocks, votes and phases all run on the server. When you come back, the page catches up with the current lot, price and clock. Your club stays in the room either way.

</details>

<details>
<summary><b>Can I play on my own?</b></summary>

<br>

Yes: open **AI Practice** from the dashboard (`/demo`) and pick 1 to 7 AI clubs. Practice rooms are private and never appear in Past rooms.

</details>

<details>
<summary><b>The host closed the room. Are my results gone?</b></summary>

<br>

No. When a room's tournament ends, each manager's result (place, record, goals, spending, best signing, top scorer) is saved on their account. It stays under **Profile → Past rooms** even after the room is deleted.

</details>

<details>
<summary><b>Why did the live site take a minute to load?</b></summary>

<br>

It runs on a free hosting plan that sleeps when nobody's playing. The first visit wakes it up.

</details>

<img src="docs/readme/divider.svg" alt="" width="100%">

## Final whistle

- **Player photos** are loaded from [Wikimedia Commons](https://commons.wikimedia.org). Each image keeps its own licence (mostly Creative Commons BY or BY-SA), and its author is credited on its Commons file page. The image links are listed in `src/modules/players/data/player-photos.ts`.
- **Flags** come from [flag-icons](https://github.com/lipis/flag-icons) (MIT). **Fonts**: Inter, Bebas Neue and Barlow Condensed (SIL Open Font License).
- Auction Arena is a fan-made game. It isn't affiliated with, or endorsed by, any club, league or player. Club colour themes use colours only, never crests or logos.

<div align="center">

<br>

<img src="docs/readme/divider.svg" alt="" width="60%">

<sub>Built with Next.js, Socket.IO, Prisma and PostgreSQL · see you at the auction: <a href="https://fuboauc.onrender.com/">fuboauc.onrender.com</a></sub>

</div>
