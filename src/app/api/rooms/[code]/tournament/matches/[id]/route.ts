import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { determineMatchWinner } from '@/modules/tournament/bracket.service';
import { requireRoomMember, requireMatchInRoom } from '@/lib/route-auth';

/**
 * Public player fields only. Hidden attributes (overallRating, performanceCategory,
 * stats, position ratings) and pricing are never selected.
 */
const PUBLIC_PLAYER_SELECT = {
  id: true,
  name: true,
  photoUrl: true,
  primaryPosition: true,
  secondaryPosition: true,
  nationality: true,
} as const;

/** Public team fields only: no purse, captain or lineup strength averages. */
const PUBLIC_TEAM_SELECT = {
  id: true,
  name: true,
  badge: true,
  finalLineup: {
    select: {
      id: true,
      formation: true,
      status: true,
      players: {
        select: {
          id: true,
          playerId: true,
          slotId: true,
          assignedPosition: true,
          pitchCoordinateX: true,
          pitchCoordinateY: true,
          isGoalkeeper: true,
          player: { select: PUBLIC_PLAYER_SELECT },
        },
      },
    },
  },
} as const;

export async function GET(
  req: NextRequest,
  { params }: { params: { code: string; id: string } }
) {
  const access = await requireRoomMember(req, params.code);
  if (!access.ok) return access.response;

  const crossRoom = await requireMatchInRoom(params.id, access.room.id);
  if (crossRoom) return crossRoom;

  try {
    const match = await prisma.match.findUnique({
      where: { id: params.id },
      include: {
        homeTeam: { select: PUBLIC_TEAM_SELECT },
        awayTeam: { select: PUBLIC_TEAM_SELECT },
        events: {
          include: {
            player: { select: PUBLIC_PLAYER_SELECT },
            assistPlayer: { select: PUBLIC_PLAYER_SELECT },
          },
          orderBy: [{ minute: 'asc' }],
        },
        statistics: true,
        mvpPlayer: { select: PUBLIC_PLAYER_SELECT },
        // The replay holds names, positions, events and performance numbers only.
        replay: { select: { data: true } },
      },
    });

    if (!match) {
      return NextResponse.json({ error: 'Match not found' }, { status: 404 });
    }

    const winnerId = determineMatchWinner(match);

    const { replay, ...rest } = match;
    return NextResponse.json({
      match: {
        ...rest,
        // Matches played before replays existed have none: the page shows them without animation.
        replay: replay?.data ?? null,
        winnerTeamId: winnerId,
      },
    });
  } catch (error: any) {
    return NextResponse.json(
      { error: error.message || 'Failed to fetch match details' },
      { status: 500 }
    );
  }
}
