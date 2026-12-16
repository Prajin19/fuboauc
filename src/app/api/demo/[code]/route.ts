import { NextRequest, NextResponse } from 'next/server';
import { AuctionStatus, RoomStatus } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { getRequestUser, jsonError } from '@/lib/route-auth';
import { deleteDemoRooms, findOwnDemo, getDemoResults, getDemoTeams } from '@/modules/demo/demo.service';
import { getSocketServer } from '@/server/socket';
import { closeDemoRoom, demoOnAuctionCompleted, getDemoFeed } from '@/server/socket/demo-driver';

/**
 * A practice auction, for the person who started it only: who is who (the AI teams'
 * personalities), the activity feed so far and, once the auction is over, the final standings.
 */
export async function GET(req: NextRequest, { params }: { params: { code: string } }) {
  const user = await getRequestUser(req);
  if (!user) return jsonError(401, 'Unauthorized');
  const room = await findOwnDemo(user.id, params.code);
  if (!room) return jsonError(404, 'Practice auction not found');

  const auction = await prisma.auction.findUnique({ where: { roomId: room.id }, select: { status: true } });
  const finished = room.status === RoomStatus.COMPLETED || auction?.status === AuctionStatus.AUCTION_COMPLETED;
  // The feed's closing lines, if the auction ended without the completed hook (no-op otherwise).
  if (finished) await demoOnAuctionCompleted(getSocketServer(), room.id);
  const [teams, results] = await Promise.all([
    getDemoTeams(room.id, user.id),
    finished ? getDemoResults(room.id, user.id) : Promise.resolve(null),
  ]);
  return NextResponse.json({
    success: true,
    room: { id: room.id, code: room.code, status: room.status, finished },
    teams,
    feed: getDemoFeed(room.id),
    results,
  });
}

/** Deletes the practice auction (and everything in it). */
export async function DELETE(req: NextRequest, { params }: { params: { code: string } }) {
  const user = await getRequestUser(req);
  if (!user) return jsonError(401, 'Unauthorized');
  const room = await findOwnDemo(user.id, params.code);
  if (!room) return jsonError(404, 'Practice auction not found');
  closeDemoRoom(getSocketServer(), room.id, room.code);
  await deleteDemoRooms(user.id, room.id);
  return NextResponse.json({ success: true });
}
