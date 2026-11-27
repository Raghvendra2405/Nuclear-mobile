// Wire protocol for the "listening party" group-sync feature. Hand-mirrored
// from nuclear-sync-server/src/protocol.ts (separate npm packages) — keep
// both in sync when changing this.
//
// The server only relays this small state; it never sees audio or a stream
// URL. Each phone resolves its own YouTube stream locally from `track.id`
// (same provider:sourceId as the rest of this app), exactly like solo
// playback — group sync only agrees on "what song, what position, playing or
// paused".

export type TrackMeta = {
  id: string; // "provider:sourceId"
  title: string;
  artist: string;
  durationMs?: number;
  artwork?: string;
};

export type QueueItem = {
  track: TrackMeta;
  addedBy: string;
};

export type Member = {
  id: string;
  name: string;
};

export type RoomMode =
  // Every member's phone resolves and plays the current track — the
  // original/default behavior.
  | 'all'
  // Only the room's host actually plays audio (e.g. the host is connected to
  // a speaker at a party); everyone else can still add to and control the
  // queue, they just stay silent locally.
  | 'host-only';

export type RoomState = {
  code: string;
  members: Member[];
  queue: QueueItem[];
  currentIndex: number;
  isPlaying: boolean;
  positionMs: number;
  positionAtMs: number;
  mode: RoomMode;
};

// The connection itself carries identity (session token as a `?token=`
// query param on the WebSocket URL, verified once at connect time) — member
// name comes from the authenticated account, not a per-message field.
export type ClientMessage =
  | { type: 'create-room' }
  | { type: 'join-room'; code: string }
  | { type: 'leave-room' }
  | { type: 'add-to-queue'; track: TrackMeta }
  | { type: 'remove-from-queue'; index: number }
  | { type: 'reorder-queue'; from: number; to: number }
  | { type: 'play' }
  | { type: 'pause' }
  | { type: 'seek'; positionMs: number }
  | { type: 'skip-to'; index: number }
  // Host-only: changes whether every member's phone plays audio ('all') or
  // only the host's does ('host-only'). Rejected for non-host senders.
  | { type: 'set-mode'; mode: RoomMode }
  | { type: 'ping'; clientTime: number };

export type ServerMessage =
  | { type: 'room-state'; room: RoomState; selfId: string; isHost: boolean }
  | { type: 'error'; message: string }
  | { type: 'pong'; clientTime: number; serverTime: number };
