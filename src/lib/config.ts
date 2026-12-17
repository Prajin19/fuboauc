export const DEFAULT_AUCTION_CONFIG = {
  initialPurse: 100.0,
  squadSize: 15,
  minPlayers: 11,
  maxPlayers: 18,
  playersPerRound: 7,
  baseCountdownSeconds: 30,
  bidIncrement: 0.5,
  antiSnipingSeconds: 5,
  antiSnipingExtensionSeconds: 10,
  allowUnsoldReturn: true,
  tradingDurationMinutes: 15,
  categoryWeights: {
    LEGEND: 15,
    STAR: 25,
    ESTABLISHED: 25,
    EMERGING: 15,
    AVERAGE: 15,
    LOWER: 5,
  },
  defaultRoundComposition: {
    GK: 1,
    DEFENDERS: 2,
    MIDFIELDERS: 2,
    ATTACKERS: 2,
  },
};

export const FORMATION_CONFIGS = {
  F_433: {
    name: '4-3-3 Attack',
    defenderCount: 4,
    midfielderCount: 3,
    attackerCount: 3,
    goalkeeperCount: 1,
  },
  F_442: {
    name: '4-4-2 Classic',
    defenderCount: 4,
    midfielderCount: 4,
    attackerCount: 2,
    goalkeeperCount: 1,
  },
  F_352: {
    name: '3-5-2 Dynamic',
    defenderCount: 3,
    midfielderCount: 5,
    attackerCount: 2,
    goalkeeperCount: 1,
  },
  F_4231: {
    name: '4-2-3-1 Modern',
    defenderCount: 4,
    midfielderCount: 5,
    attackerCount: 1,
    goalkeeperCount: 1,
  },
};
