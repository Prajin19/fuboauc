import { Server as SocketIOServer, Socket } from 'socket.io';
import { getSocketUser, isRoomMember } from './socket-auth';
import { resolveRoom } from '@/modules/trading/trading-window.service';
import {
  getTournamentSnapshot,
  TOURNAMENT_IS_AUTOMATIC,
} from '@/modules/tournament/tournament-lifecycle.service';
import { resumeTournament } from './phase-driver';

export function registerTournamentHandlers(io: SocketIOServer, socket: Socket) {
  // Join tournament room channel
  socket.on('tournament:join-room', async (data: { roomCode: string }) => {
    try {
      const room = await resolveRoom(data.roomCode);
      if (!(await isRoomMember(room.id, getSocketUser(socket).userId))) {
        socket.emit('tournament:error', { message: 'You are not a member of this room.' });
        return;
      }
      const roomChannel = `room:${room.id}:tournament`;
      socket.join(roomChannel);
      // A tournament whose match loop is not running (after a restart, say) plays on from here.
      await resumeTournament(io, room.id);

      const snapshot = await getTournamentSnapshot(room.id);
      socket.emit('tournament:snapshot', snapshot);
    } catch (err: any) {
      socket.emit('tournament:error', { message: err.message });
    }
  });

  // Refused: the server starts the tournament when squad submission ends and plays it one match
  // at a time, revealing each result as it is played (the winner last). Nothing is played by hand.
  for (const event of ['tournament:initialize', 'tournament:simulate-match', 'tournament:simulate-round', 'tournament:simulate-all']) {
    socket.on(event, () => {
      socket.emit('tournament:error', { message: TOURNAMENT_IS_AUTOMATIC });
    });
  }
}
