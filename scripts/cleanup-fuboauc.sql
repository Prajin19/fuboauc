-- =========================================================================
-- REVISED TRANSACTIONAL CLEANUP SCRIPT FOR fuboauc
-- (METADATA-DRIVEN, STRICTLY ASSERTED, TRANSACTIONAL)
-- =========================================================================

BEGIN;

-- -------------------------------------------------------------------------
-- GUARD 1: Verify Database Name
-- -------------------------------------------------------------------------
DO $$
BEGIN
  IF current_database() NOT IN ('fuboauc', 'fuboauc_dryrun_test') THEN
    RAISE EXCEPTION 'SAFETY ABORT: Attempting to run on unapproved database "%"', current_database();
  END IF;
  RAISE NOTICE 'Guard 1 passed: Running on approved database "%"', current_database();
END $$;

-- -------------------------------------------------------------------------
-- STEP 1: Remap Genuine Lot 1 (Alisson Becker) in Arena (6UV8GT)
-- Preserves all 3 real bids (Prajin15, Prajin19, Prajin20) in place
-- -------------------------------------------------------------------------
DO $$
DECLARE
  rows_updated INT;
BEGIN
  UPDATE "AuctionLot"
  SET "playerId" = 'player_alisson_becker'
  WHERE "id" = 'cmwrtdbg8004r2en7dkmxpsw9'
    AND "roomId" = 'cmwrsinn300042en7b741v4ir'
    AND "playerId" = 'cmwrns7z1000jmyzyb3pkbowe';
  GET DIAGNOSTICS rows_updated = ROW_COUNT;
  IF rows_updated <> 1 THEN
    RAISE EXCEPTION 'Step 1 failed: Expected 1 lot updated for Alisson Lot 1, got %', rows_updated;
  END IF;
  RAISE NOTICE 'Step 1 passed: Lot 1 Alisson Becker successfully remapped to player_alisson_becker';
END $$;

-- -------------------------------------------------------------------------
-- STEP 2: Remap Alisson Becker in Arena RoomAuctionPlayer
-- Preserves existing row (id: cmwrt3yss002z2en76u8ka8cr, round: 1, order: 1)
-- -------------------------------------------------------------------------
DO $$
DECLARE
  rows_updated INT;
BEGIN
  UPDATE "RoomAuctionPlayer"
  SET "playerId" = 'player_alisson_becker'
  WHERE "id" = 'cmwrt3yss002z2en76u8ka8cr'
    AND "roomId" = 'cmwrsinn300042en7b741v4ir'
    AND "playerId" = 'cmwrns7z1000jmyzyb3pkbowe';
  GET DIAGNOSTICS rows_updated = ROW_COUNT;
  IF rows_updated <> 1 THEN
    RAISE EXCEPTION 'Step 2 failed: Expected 1 RAP row updated for Alisson Becker, got %', rows_updated;
  END IF;
  RAISE NOTICE 'Step 2 passed: RoomAuctionPlayer row cmwrt3yss002z2en76u8ka8cr remapped to player_alisson_becker';
END $$;

-- -------------------------------------------------------------------------
-- STEP 3: Remap Mohamed Salah in Arena RoomAuctionPlayer and AuctionLot
-- Preserves Salah in Arena pool (RAP id: cmwrt3ysx003u2en7drwhk6zm, round: 5, order: 35)
-- -------------------------------------------------------------------------
DO $$
DECLARE
  rap_updated INT;
  lots_updated INT;
BEGIN
  UPDATE "RoomAuctionPlayer"
  SET "playerId" = 'player_mohamed_salah'
  WHERE "id" = 'cmwrt3ysx003u2en7drwhk6zm'
    AND "roomId" = 'cmwrsinn300042en7b741v4ir'
    AND "playerId" = 'cmwrns7za000lmyzyqaucfcmx';
  GET DIAGNOSTICS rap_updated = ROW_COUNT;
  IF rap_updated <> 1 THEN
    RAISE EXCEPTION 'Step 3a failed: Expected 1 RAP row updated for Mohamed Salah, got %', rap_updated;
  END IF;

  UPDATE "AuctionLot"
  SET "playerId" = 'player_mohamed_salah'
  WHERE "roomId" = 'cmwrsinn300042en7b741v4ir'
    AND "id" IN ('cmwrtdcrp006v2en7aido1cr3', 'cmwrzr8ap00asvagdi3jqwlut');
  GET DIAGNOSTICS lots_updated = ROW_COUNT;
  IF lots_updated <> 2 THEN
    RAISE EXCEPTION 'Step 3b failed: Expected 2 lots updated for Mohamed Salah, got %', lots_updated;
  END IF;

  RAISE NOTICE 'Step 3 passed: Mohamed Salah RAP and 2 lots remapped to player_mohamed_salah';
END $$;

-- -------------------------------------------------------------------------
-- STEP 4: Remap Genuine Auction Events in Arena (6UV8GT)
-- 6 events for Alisson Lot 1 (presentation, 3 bids, 2 timer extensions)
-- 4 events for Mohamed Salah (2 presentation, 2 unsold)
-- -------------------------------------------------------------------------
DO $$
DECLARE
  alisson_events INT;
  salah_events INT;
BEGIN
  UPDATE "AuctionEvent"
  SET "playerId" = 'player_alisson_becker'
  WHERE "roomId" = 'cmwrsinn300042en7b741v4ir'
    AND "id" IN (
      'cmwrtde0s008i2en7yf9y6odl', -- LOT_PRESENTED
      'cmwrte040008n2en75grwys1b', -- BID_ACCEPTED ($11, Prajin15)
      'cmwrte04c008p2en73wrre6ub', -- COUNTDOWN_EXTENDED
      'cmwrte16d008u2en73jb69g7l', -- BID_ACCEPTED ($13, Prajin19)
      'cmwrte84s00912en7v2eef0b9', -- COUNTDOWN_EXTENDED
      'cmwrte84o008z2en73sxz897f'  -- BID_ACCEPTED ($15, Prajin20)
    );
  GET DIAGNOSTICS alisson_events = ROW_COUNT;
  IF alisson_events <> 6 THEN
    RAISE EXCEPTION 'Step 4a failed: Expected 6 events updated for Alisson Lot 1, got %', alisson_events;
  END IF;

  UPDATE "AuctionEvent"
  SET "playerId" = 'player_mohamed_salah'
  WHERE "roomId" = 'cmwrsinn300042en7b741v4ir'
    AND "id" IN (
      'cmwrzb4xh006gvagdk5m0mopg', -- LOT_PRESENTED (Rd 5)
      'cmwrzbse5006jvagdvn0esqqy', -- PLAYER_UNSOLD (Rd 5)
      'cmwrzu50100e8vagds83valon', -- LOT_PRESENTED (Rd 9)
      'cmwrzusfd00ebvagda1r317zx'  -- PLAYER_UNSOLD (Rd 9)
    );
  GET DIAGNOSTICS salah_events = ROW_COUNT;
  IF salah_events <> 4 THEN
    RAISE EXCEPTION 'Step 4b failed: Expected 4 events updated for Mohamed Salah, got %', salah_events;
  END IF;

  RAISE NOTICE 'Step 4 passed: 10 Arena auction events successfully remapped to catalog players';
END $$;

-- -------------------------------------------------------------------------
-- STEP 5: Disassociate Unbid Unsold Duplicate Test Events in Arena
-- Preserves all event records in the room timeline while nulling playerId
-- -------------------------------------------------------------------------
DO $$
DECLARE
  unbid_events INT;
BEGIN
  UPDATE "AuctionEvent"
  SET "playerId" = NULL
  WHERE "roomId" = 'cmwrsinn300042en7b741v4ir'
    AND "id" IN (
      'cmwryrc9j001mvagd4j7o1f2w', 'cmwryrzv0001pvagd6h6z7f6a', -- Alisson Becker 1795341514405 (Rd 2)
      'cmwryxxy50038vagd7gqkwaj9', 'cmwryylel003bvagd9efxxfdv', -- Ruben Dias 1795341473427 (Rd 3)
      'cmwrz1mz90046vagdbdll1ceo', 'cmwrz2afu0049vagdfg6i77hp', -- Alisson Becker 1795341473427 (Rd 4)
      'cmwrzp0mi009yvagdf6c6i3yc', 'cmwrzpo0u00a1vagdnftkh750', -- Lineup Test Midfielder A (Rd 8)
      'cmwrzvlge00ekvagdygxyqfno', 'cmwrzw8vp00envagd7vkamszf', -- Alisson Becker 1795341514405 (Rd 9)
      'cmws0zxby00g2vagdmjumqqk8', 'cmws10ktb00g5vagdn4yjc7hv', -- Ruben Dias 1795341473427 (Rd 9)
      'cmws13kih00gwvagdqi9d7rgy', 'cmws147wv00gzvagd0lj7w2ng', -- Alisson Becker 1795341473427 (Rd 9)
      'cmws1pk6200lwvagd7vue6vri', 'cmws1q7lf00lzvagd85uglkjz'  -- Lineup Test Midfielder A (Rd 9)
    );
  GET DIAGNOSTICS unbid_events = ROW_COUNT;
  IF unbid_events <> 16 THEN
    RAISE EXCEPTION 'Step 5 failed: Expected 16 unbid events nulled, got %', unbid_events;
  END IF;
  RAISE NOTICE 'Step 5 passed: 16 unbid duplicate events in Arena nulled without deletion';
END $$;

-- -------------------------------------------------------------------------
-- STEP 6: Delete Unbid, Unsold Duplicate Test Lots in Arena (6UV8GT)
-- All 8 lots have status 'UNSOLD' and 0 bids
-- -------------------------------------------------------------------------
DO $$
DECLARE
  lots_deleted INT;
BEGIN
  DELETE FROM "AuctionLot"
  WHERE "roomId" = 'cmwrsinn300042en7b741v4ir'
    AND "id" IN (
      'cmwrtdbk000572en71rmsxzle', -- Alisson Becker 1795341514405 (Rd 2, 0 bids)
      'cmwrzr8c200awvagdn1riw95i', -- Alisson Becker 1795341514405 (Rd 9, 0 bids)
      'cmwrtdbqc00632en7b8mc5qhb', -- Alisson Becker 1795341473427 (Rd 4, 0 bids)
      'cmwrzr8j600bovagd0sd1hayc', -- Alisson Becker 1795341473427 (Rd 9, 0 bids)
      'cmwrtdbmq005r2en7d0ma5lpr', -- Ruben Dias 1795341473427 (Rd 3, 0 bids)
      'cmwrzr8gm00bevagdsaflkjsf', -- Ruben Dias 1795341473427 (Rd 9, 0 bids)
      'cmwrtddfm00832en7rv9sdqlb', -- Lineup Test Midfielder A (Rd 8, 0 bids)
      'cmwrzr8xz00dcvagdy72i4fjz'  -- Lineup Test Midfielder A (Rd 9, 0 bids)
    );
  GET DIAGNOSTICS lots_deleted = ROW_COUNT;
  IF lots_deleted <> 8 THEN
    RAISE EXCEPTION 'Step 6 failed: Expected 8 unbid lots deleted, got %', lots_deleted;
  END IF;
  RAISE NOTICE 'Step 6 passed: 8 unbid unsold duplicate lots in Arena successfully deleted';
END $$;

-- -------------------------------------------------------------------------
-- STEP 7: Delete Duplicate Test Rows in Arena RoomAuctionPlayer
-- Removes duplicate pool references to ensure @@unique([roomId, playerId])
-- -------------------------------------------------------------------------
DO $$
DECLARE
  rap_deleted INT;
BEGIN
  DELETE FROM "RoomAuctionPlayer"
  WHERE "roomId" = 'cmwrsinn300042en7b741v4ir'
    AND "id" IN (
      'cmwrt3yst00392en7xbj64g0d', -- Duplicate Alisson Becker 1795341514405
      'cmwrt3yst003k2en7p3zvd1aw', -- Duplicate Alisson Becker 1795341473427
      'cmwrt3yst003c2en7vxpmiyoq', -- Duplicate Ruben Dias 1795341473427 (official Rúben Dias exists in RAP)
      'cmwrt3ysz004g2en7b3oka2ye'  -- Lineup Test Midfielder A fixture
    );
  GET DIAGNOSTICS rap_deleted = ROW_COUNT;
  IF rap_deleted <> 4 THEN
    RAISE EXCEPTION 'Step 7 failed: Expected 4 duplicate RAP rows deleted, got %', rap_deleted;
  END IF;
  RAISE NOTICE 'Step 7 passed: 4 duplicate test RAP rows in Arena deleted';
END $$;

-- -------------------------------------------------------------------------
-- STEP 8: Verification of Child Records Before Deleting 12 Test Rooms
-- -------------------------------------------------------------------------
DO $$
DECLARE
  test_rooms TEXT[] := ARRAY[
    'cmwsrf25y000t43i37h0pl83x', 'cmwsregbk000nwqggkwo0tl43', 'cmwsr5u5z000n14eqez4wm2jv',
    'cmwsr59yr000nordt44ykjnb1', 'cmwsr4i6i000x13qaf42iepq5', 'cmwsr3pp4000r5rv6qpq7wn9q',
    'cmwsr2fco000pvmxtnvqqmkii', 'cmws6x6bl000wgotne0enowxz', 'cmws6vrjm000krpihnugnz7oc',
    'cmws6skeg000ealduvbnp1rxq', 'cmws6qyua000evxxdt6ud5f1x', 'cmws6pyu4000eblpnpbz191n0'
  ];
  cnt_auctions INT;
  cnt_settings INT;
  cnt_members INT;
  cnt_teams INT;
  cnt_rounds INT;
  cnt_lots INT;
  cnt_bids INT;
  cnt_purchases INT;
  cnt_squads INT;
  cnt_pool INT;
  cnt_events INT;
  cnt_messages INT;
  cnt_trades INT;
  cnt_tournaments INT;
  cnt_lineups INT;
  cnt_matches INT;
BEGIN
  SELECT COUNT(*) INTO cnt_auctions FROM "Auction" WHERE "roomId" = ANY(test_rooms);
  SELECT COUNT(*) INTO cnt_settings FROM "RoomSettings" WHERE "roomId" = ANY(test_rooms);
  SELECT COUNT(*) INTO cnt_members FROM "RoomMembership" WHERE "roomId" = ANY(test_rooms);
  SELECT COUNT(*) INTO cnt_teams FROM "Team" WHERE "roomId" = ANY(test_rooms);
  SELECT COUNT(*) INTO cnt_rounds FROM "AuctionRound" WHERE "roomId" = ANY(test_rooms);
  SELECT COUNT(*) INTO cnt_lots FROM "AuctionLot" WHERE "roomId" = ANY(test_rooms);
  SELECT COUNT(*) INTO cnt_bids FROM "Bid" b JOIN "AuctionLot" al ON b."lotId" = al."id" WHERE al."roomId" = ANY(test_rooms);
  SELECT COUNT(*) INTO cnt_purchases FROM "PlayerPurchase" WHERE "roomId" = ANY(test_rooms);
  SELECT COUNT(*) INTO cnt_squads FROM "Squad" s JOIN "Team" t ON s."teamId" = t."id" WHERE t."roomId" = ANY(test_rooms);
  SELECT COUNT(*) INTO cnt_pool FROM "RoomAuctionPlayer" WHERE "roomId" = ANY(test_rooms);
  SELECT COUNT(*) INTO cnt_events FROM "AuctionEvent" WHERE "roomId" = ANY(test_rooms);
  SELECT COUNT(*) INTO cnt_messages FROM "RoomMessage" WHERE "roomId" = ANY(test_rooms);
  SELECT COUNT(*) INTO cnt_trades FROM "TradeOffer" WHERE "roomId" = ANY(test_rooms);
  SELECT COUNT(*) INTO cnt_tournaments FROM "Tournament" WHERE "roomId" = ANY(test_rooms);
  SELECT COUNT(*) INTO cnt_lineups FROM "FinalLineup" fl JOIN "Team" t ON fl."teamId" = t."id" WHERE t."roomId" = ANY(test_rooms);
  SELECT COUNT(*) INTO cnt_matches FROM "Match" m JOIN "Tournament" tr ON m."tournamentId" = tr."id" WHERE tr."roomId" = ANY(test_rooms);

  -- Assert exact pre-deletion counts
  IF cnt_auctions <> 10 OR cnt_settings <> 12 OR cnt_members <> 36 OR cnt_teams <> 24
     OR cnt_rounds <> 118 OR cnt_lots <> 820 OR cnt_bids <> 8 OR cnt_purchases <> 8
     OR cnt_squads <> 8 OR cnt_pool <> 1094 OR cnt_events <> 125 THEN
    RAISE EXCEPTION 'Step 8a check failed: Unexpected counts in 12 test rooms (auctions: %, settings: %, members: %, teams: %, rounds: %, lots: %, bids: %, purchases: %, squads: %, pool: %, events: %)',
      cnt_auctions, cnt_settings, cnt_members, cnt_teams, cnt_rounds, cnt_lots, cnt_bids, cnt_purchases, cnt_squads, cnt_pool, cnt_events;
  END IF;

  -- Assert zero unexpected user activity
  IF cnt_messages <> 0 OR cnt_trades <> 0 OR cnt_tournaments <> 0 OR cnt_lineups <> 0 OR cnt_matches <> 0 THEN
    RAISE EXCEPTION 'Step 8a check failed: Found unexpected activity in test rooms (messages: %, trades: %, tournaments: %, lineups: %, matches: %)',
      cnt_messages, cnt_trades, cnt_tournaments, cnt_lineups, cnt_matches;
  END IF;

  RAISE NOTICE 'Step 8a passed: All child records in 12 test rooms verified with exact expected counts';
END $$;

-- -------------------------------------------------------------------------
-- STEP 8b: Delete the 12 Verified Ephemeral Test Rooms
-- -------------------------------------------------------------------------
DO $$
DECLARE
  rooms_deleted INT;
BEGIN
  DELETE FROM "Room"
  WHERE "id" IN (
    'cmwsrf25y000t43i37h0pl83x', 'cmwsregbk000nwqggkwo0tl43', 'cmwsr5u5z000n14eqez4wm2jv',
    'cmwsr59yr000nordt44ykjnb1', 'cmwsr4i6i000x13qaf42iepq5', 'cmwsr3pp4000r5rv6qpq7wn9q',
    'cmwsr2fco000pvmxtnvqqmkii', 'cmws6x6bl000wgotne0enowxz', 'cmws6vrjm000krpihnugnz7oc',
    'cmws6skeg000ealduvbnp1rxq', 'cmws6qyua000evxxdt6ud5f1x', 'cmws6pyu4000eblpnpbz191n0'
  );
  GET DIAGNOSTICS rooms_deleted = ROW_COUNT;
  IF rooms_deleted <> 12 THEN
    RAISE EXCEPTION 'Step 8b failed: Expected 12 test rooms deleted, got %', rooms_deleted;
  END IF;
  RAISE NOTICE 'Step 8b passed: 12 verified test rooms deleted cleanly';
END $$;

-- -------------------------------------------------------------------------
-- STEP 8c: Post-Room Deletion Verification for Arena (6UV8GT)
-- -------------------------------------------------------------------------
DO $$
DECLARE
  arena_exists INT;
  arena_teams INT;
  arena_members INT;
  arena_bids INT;
  arena_purchases INT;
  arena_events INT;
BEGIN
  -- Verify Arena room exists with exact ID and code
  SELECT COUNT(*) INTO arena_exists FROM "Room" WHERE "id" = 'cmwrsinn300042en7b741v4ir' AND "code" = '6UV8GT';
  IF arena_exists <> 1 THEN
    RAISE EXCEPTION 'Step 8c failed: Arena room (6UV8GT) was altered or deleted';
  END IF;

  -- Verify all 4 teams remain in Arena
  SELECT COUNT(*) INTO arena_teams FROM "Team" WHERE "roomId" = 'cmwrsinn300042en7b741v4ir';
  IF arena_teams <> 4 THEN
    RAISE EXCEPTION 'Step 8c failed: Expected 4 teams in Arena, found %', arena_teams;
  END IF;

  -- Verify memberships in Arena
  SELECT COUNT(*) INTO arena_members FROM "RoomMembership" WHERE "roomId" = 'cmwrsinn300042en7b741v4ir';
  IF arena_members <> 4 THEN
    RAISE EXCEPTION 'Step 8c failed: Expected 4 memberships in Arena, found %', arena_members;
  END IF;

  -- Verify all 5 genuine bids remain in Arena
  SELECT COUNT(*) INTO arena_bids FROM "Bid" b
  JOIN "AuctionLot" al ON b."lotId" = al.id
  WHERE al."roomId" = 'cmwrsinn300042en7b741v4ir';
  IF arena_bids <> 5 THEN
    RAISE EXCEPTION 'Step 8c failed: Expected 5 genuine bids in Arena, found %', arena_bids;
  END IF;

  -- Verify both purchases remain in Arena
  SELECT COUNT(*) INTO arena_purchases FROM "PlayerPurchase" WHERE "roomId" = 'cmwrsinn300042en7b741v4ir';
  IF arena_purchases <> 2 THEN
    RAISE EXCEPTION 'Step 8c failed: Expected 2 purchases in Arena, found %', arena_purchases;
  END IF;

  -- Verify all 244 auction events remain in Arena
  SELECT COUNT(*) INTO arena_events FROM "AuctionEvent" WHERE "roomId" = 'cmwrsinn300042en7b741v4ir';
  IF arena_events <> 244 THEN
    RAISE EXCEPTION 'Step 8c failed: Expected 244 auction events in Arena, found %', arena_events;
  END IF;

  RAISE NOTICE 'Step 8c passed: Arena room, teams, memberships, bids (5), purchases (2), and events (244) verified intact';
END $$;

-- -------------------------------------------------------------------------
-- STEP 9: Metadata-Based Dynamic Foreign-Key & Reference Verification
-- Queries PostgreSQL catalog (pg_constraint) to discover EVERY foreign key
-- referencing the Player table and asserts zero references to contaminated IDs
-- Also checks non-FK relation AuctionEvent.playerId
-- -------------------------------------------------------------------------
DO $$
DECLARE
  contam_ids TEXT[] := ARRAY[
    'cmwrns7yv000imyzydp3dtt8p', 'cmwrns7z1000jmyzyb3pkbowe', 'cmwrns7z5000kmyzyns0hwxm2',
    'cmwrns7za000lmyzyqaucfcmx', 'cmwrns7ze000mmyzyrdffop28', 'cmwrns7zh000nmyzy6pio05sr',
    'cmwrns8yr002bmyzygiheul2n', 'cmwrns8yz002cmyzyhdphyyul', 'cmwrnyiuf000i11cdim4m6d4s',
    'cmwrnyiur000j11cdfl27kv8l', 'cmwrnyiuw000k11cd4e38x4dc', 'cmwrnyiuz000l11cdcte80msp',
    'cmwrnyiv4000m11cdk5kbt14e', 'cmwrnyiva000n11cd42zuotv8', 'cmwrnyivd000o11cdvc7mgod0',
    'cmwrnyivg000p11cdrynaojtq', 'cmwrnykh7003111cdfn772f4r', 'cmwrnykhd003211cdnew4ygcj',
    'cmwrnzeh9000ibas6qtxxi4gt', 'cmwrnzehl000jbas6qnjd42e4', 'cmwrnzehr000kbas6mwatgncw',
    'cmwrnzehy000lbas6duhxhenx', 'cmwrnzei5000mbas6dumkgvwx', 'cmwrnzeib000nbas651o7ykix',
    'cmwrnzeiq000obas61xklbhtw', 'cmwrnzeja000pbas6287imyee', 'cmwrnzgb40031bas6wmtl962p',
    'cmwrnzgbc0032bas6q7d2gjft'
  ];
  r RECORD;
  dyn_sql TEXT;
  fk_count INT;
  event_ref_count INT;
  fk_checked_count INT := 0;
BEGIN
  -- 1. Metadata discovery of all foreign keys pointing to Player
  FOR r IN (
    SELECT
      c.conname AS constraint_name,
      cl.relname AS table_name,
      a.attname AS column_name
    FROM pg_constraint c
    JOIN pg_class cl ON c.conrelid = cl.oid
    JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = ANY(c.conkey)
    WHERE c.confrelid = '"Player"'::regclass
      AND c.contype = 'f'
    ORDER BY cl.relname, a.attname
  ) LOOP
    dyn_sql := format('SELECT COUNT(*) FROM %I WHERE %I = ANY($1)', r.table_name, r.column_name);
    EXECUTE dyn_sql INTO fk_count USING contam_ids;
    fk_checked_count := fk_checked_count + 1;

    IF fk_count > 0 THEN
      RAISE EXCEPTION 'Step 9 failed: Table "%" column "%" (FK %) still has % references to contaminated players',
        r.table_name, r.column_name, r.constraint_name, fk_count;
    END IF;
  END LOOP;

  -- 2. Check non-FK reference table AuctionEvent.playerId
  SELECT COUNT(*) INTO event_ref_count
  FROM "AuctionEvent"
  WHERE "playerId" = ANY(contam_ids);

  IF event_ref_count > 0 THEN
    RAISE EXCEPTION 'Step 9 failed: AuctionEvent still has % references to contaminated players', event_ref_count;
  END IF;

  RAISE NOTICE 'Step 9 passed: Metadata-based check verified % foreign keys + AuctionEvent. Zero references remain.',
    fk_checked_count;
END $$;

-- -------------------------------------------------------------------------
-- STEP 10: Delete All 28 Contaminated Player Records
-- -------------------------------------------------------------------------
DO $$
DECLARE
  players_deleted INT;
BEGIN
  DELETE FROM "Player"
  WHERE "id" IN (
    'cmwrns7yv000imyzydp3dtt8p', 'cmwrns7z1000jmyzyb3pkbowe', 'cmwrns7z5000kmyzyns0hwxm2',
    'cmwrns7za000lmyzyqaucfcmx', 'cmwrns7ze000mmyzyrdffop28', 'cmwrns7zh000nmyzy6pio05sr',
    'cmwrns8yr002bmyzygiheul2n', 'cmwrns8yz002cmyzyhdphyyul', 'cmwrnyiuf000i11cdim4m6d4s',
    'cmwrnyiur000j11cdfl27kv8l', 'cmwrnyiuw000k11cd4e38x4dc', 'cmwrnyiuz000l11cdcte80msp',
    'cmwrnyiv4000m11cdk5kbt14e', 'cmwrnyiva000n11cd42zuotv8', 'cmwrnyivd000o11cdvc7mgod0',
    'cmwrnyivg000p11cdrynaojtq', 'cmwrnykh7003111cdfn772f4r', 'cmwrnykhd003211cdnew4ygcj',
    'cmwrnzeh9000ibas6qtxxi4gt', 'cmwrnzehl000jbas6qnjd42e4', 'cmwrnzehr000kbas6mwatgncw',
    'cmwrnzehy000lbas6duhxhenx', 'cmwrnzei5000mbas6dumkgvwx', 'cmwrnzeib000nbas651o7ykix',
    'cmwrnzeiq000obas61xklbhtw', 'cmwrnzeja000pbas6287imyee', 'cmwrnzgb40031bas6wmtl962p',
    'cmwrnzgbc0032bas6q7d2gjft'
  );
  GET DIAGNOSTICS players_deleted = ROW_COUNT;
  IF players_deleted <> 28 THEN
    RAISE EXCEPTION 'Step 10 failed: Expected 28 players deleted, got %', players_deleted;
  END IF;
  RAISE NOTICE 'Step 10 passed: Exactly 28 contaminated player records successfully deleted';
END $$;

-- -------------------------------------------------------------------------
-- STEP 11: Final Integrity & History Verification Assertions
-- -------------------------------------------------------------------------
DO $$
DECLARE
  final_player_count INT;
  arena_bids_count INT;
  arena_purchases_count INT;
  arena_events_count INT;
  arena_teams_count INT;
  arena_rap_duplicates INT;
BEGIN
  -- 1. Verify exactly 220 official players remaining
  SELECT COUNT(*) INTO final_player_count FROM "Player";
  IF final_player_count <> 220 THEN
    RAISE EXCEPTION 'Assertion 1 failed: Expected exactly 220 players, found %', final_player_count;
  END IF;

  -- 2. Verify all 5 genuine bids in Arena remain intact
  SELECT COUNT(*) INTO arena_bids_count FROM "Bid" b
  JOIN "AuctionLot" al ON b."lotId" = al.id
  WHERE al."roomId" = 'cmwrsinn300042en7b741v4ir';
  IF arena_bids_count <> 5 THEN
    RAISE EXCEPTION 'Assertion 2 failed: Expected 5 genuine bids in Arena, found %', arena_bids_count;
  END IF;

  -- 3. Verify both genuine purchases in Arena remain intact
  SELECT COUNT(*) INTO arena_purchases_count FROM "PlayerPurchase"
  WHERE "roomId" = 'cmwrsinn300042en7b741v4ir';
  IF arena_purchases_count <> 2 THEN
    RAISE EXCEPTION 'Assertion 3 failed: Expected 2 purchases in Arena, found %', arena_purchases_count;
  END IF;

  -- 4. Verify all 244 AuctionEvents in Arena remain preserved
  SELECT COUNT(*) INTO arena_events_count FROM "AuctionEvent"
  WHERE "roomId" = 'cmwrsinn300042en7b741v4ir';
  IF arena_events_count <> 244 THEN
    RAISE EXCEPTION 'Assertion 4 failed: Expected 244 auction events in Arena, found %', arena_events_count;
  END IF;

  -- 5. Verify all 4 teams in Arena remain intact
  SELECT COUNT(*) INTO arena_teams_count FROM "Team"
  WHERE "roomId" = 'cmwrsinn300042en7b741v4ir';
  IF arena_teams_count <> 4 THEN
    RAISE EXCEPTION 'Assertion 5 failed: Expected 4 teams in Arena, found %', arena_teams_count;
  END IF;

  -- 6. Verify zero duplicates in Arena pool
  SELECT COUNT(*) INTO arena_rap_duplicates FROM (
    SELECT "playerId" FROM "RoomAuctionPlayer"
    WHERE "roomId" = 'cmwrsinn300042en7b741v4ir'
    GROUP BY "playerId" HAVING COUNT(*) > 1
  ) dups;
  IF arena_rap_duplicates <> 0 THEN
    RAISE EXCEPTION 'Assertion 6 failed: Found duplicate players in Arena pool';
  END IF;

  RAISE NOTICE '=================================================================';
  RAISE NOTICE 'SUCCESS: ALL INTEGRITY ASSERTIONS PASSED WITH ZERO VIOLATIONS!';
  RAISE NOTICE 'Final Players: %, Arena Bids: %, Arena Purchases: %, Arena Events: %',
    final_player_count, arena_bids_count, arena_purchases_count, arena_events_count;
  RAISE NOTICE '=================================================================';
END $$;

COMMIT;
