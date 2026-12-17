/**
 * Test files run in parallel against one shared test database, and several start their own
 * Socket.IO server. On start-up the server catches up every room in trading or the tournament;
 * in tests that would make one file's server drive the rooms other files are working on (and
 * every leftover room in the test database). Each test drives its own rooms instead.
 */
process.env.ROOM_PHASE_RESTORE = 'off';

/**
 * No arrival barrier by default (the auction's first lot and the tournament's first match start
 * at once, as they used to): tests that exercise it set arrivalTimings themselves.
 */
process.env.ARRIVAL_BARRIER_MAX_WAIT_MS ??= '0';
process.env.ARRIVAL_BARRIER_LEAD_MS ??= '0';
