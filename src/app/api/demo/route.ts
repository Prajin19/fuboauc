import { NextRequest, NextResponse } from 'next/server';
import { ZodError } from 'zod';
import { prisma } from '@/lib/prisma';
import { getRequestUser, jsonError } from '@/lib/route-auth';
import { createDemoRoom, createDemoSchema, deleteDemoRooms, getCurrentDemo } from '@/modules/demo/demo.service';
import { getSocketServer } from '@/server/socket';
import { startAuctionNow } from '@/server/socket/phase-driver';
import { closeDemoRoom } from '@/server/socket/demo-driver';

/** The signed-in person's practice auction against AI teams, if any. */
export async function GET(req: NextRequest) {
  const user = await getRequestUser(req);
  if (!user) return jsonError(401, 'Unauthorized');
  const demo = await getCurrentDemo(user.id);
  return NextResponse.json({ success: true, demo: demo ? { code: demo.code, status: demo.status } : null });
}

/**
 * Starts a practice auction: { aiTeams, budget, teamName }. Their previous practice auction,
 * if any, is deleted first. The auction starts at once.
 */
export async function POST(req: NextRequest) {
  const user = await getRequestUser(req);
  if (!user) return jsonError(401, 'Unauthorized');

  let input;
  try {
    input = createDemoSchema.parse(await req.json());
  } catch (err) {
    const message = err instanceof ZodError ? err.issues[0]?.message ?? 'Invalid settings' : 'Invalid request body';
    return jsonError(400, message);
  }

  const io = getSocketServer();
  try {
    // The old practice auction stops first, then goes.
    const old = await prisma.room.findMany({ where: { adminId: user.id, isDemo: true }, select: { id: true, code: true } });
    for (const r of old) closeDemoRoom(io, r.id, r.code);
    await deleteDemoRooms(user.id);

    const room = await createDemoRoom(user.id, input);
    const started = await startAuctionNow(io, room.id);
    if (!started) {
      closeDemoRoom(io, room.id, room.code);
      await deleteDemoRooms(user.id);
      return jsonError(500, 'The practice auction could not start. Please try again.');
    }
    return NextResponse.json({ success: true, code: room.code });
  } catch (err: any) {
    console.error('[Demo] Could not create a practice auction:', err);
    return jsonError(500, err?.message || 'Could not create the practice auction');
  }
}
