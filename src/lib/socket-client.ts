import io, { Socket } from 'socket.io-client';

let socket: Socket | null = null;

export function getClientSocket(): Socket {
  if (typeof window === 'undefined') {
    return {} as Socket;
  }

  // A socket the server disconnected (logout/revoked session) or refused at the
  // handshake (not signed in) does not auto-reconnect. Reconnect on demand so a
  // fresh handshake is made with the current session cookie.
  if (socket && !socket.connected && !socket.active) {
    socket.connect();
  }

  if (!socket) {
    socket = io({
      path: '/api/socket',
      transports: ['websocket', 'polling'],
      autoConnect: true,
      reconnection: true,
      reconnectionAttempts: 25,
      reconnectionDelay: 1000,
      reconnectionDelayMax: 5000,
      timeout: 10000,
    });
  }
  return socket;
}

export function resetClientSocket(): void {
  if (socket) {
    socket.disconnect();
    socket = null;
  }
}

export const getSocketClient = getClientSocket;
