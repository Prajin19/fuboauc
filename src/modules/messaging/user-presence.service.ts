/**
 * In-memory User Presence Tracker
 * Maps userId -> Set of active socket connection IDs.
 * Supports multiple tabs and connections per user.
 */
class UserPresenceTracker {
  private userSockets = new Map<string, Set<string>>();

  /**
   * Track when a socket connects for a user.
   * Returns true if user transitioned from offline to online.
   */
  public connect(userId: string, socketId: string): boolean {
    let sockets = this.userSockets.get(userId);
    const wasOffline = !sockets || sockets.size === 0;

    if (!sockets) {
      sockets = new Set();
      this.userSockets.set(userId, sockets);
    }
    sockets.add(socketId);

    return wasOffline;
  }

  /**
   * Track when a socket disconnects.
   * Returns true if user has 0 sockets left (offline).
   */
  public disconnect(userId: string, socketId: string): boolean {
    const sockets = this.userSockets.get(userId);
    if (!sockets) return false;

    sockets.delete(socketId);
    if (sockets.size === 0) {
      this.userSockets.delete(userId);
      return true; // Transitioned to offline
    }

    return false;
  }

  /**
   * Checks whether a specific user is currently online.
   */
  public isOnline(userId: string): boolean {
    const sockets = this.userSockets.get(userId);
    return Boolean(sockets && sockets.size > 0);
  }

  /**
   * Returns all currently online user IDs.
   */
  public getOnlineUserIds(): string[] {
    return Array.from(this.userSockets.keys());
  }

  /**
   * Returns a map of user IDs to online status.
   */
  public getOnlineStatusMap(userIds: string[]): Record<string, boolean> {
    const map: Record<string, boolean> = {};
    for (const id of userIds) {
      map[id] = this.isOnline(id);
    }
    return map;
  }

  /**
   * Reset all sockets (useful for testing)
   */
  public clear(): void {
    this.userSockets.clear();
  }
}

export const userPresence = new UserPresenceTracker();
