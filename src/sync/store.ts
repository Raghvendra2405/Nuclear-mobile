import type { Track } from '@nuclearplayer/model';
import { create } from 'zustand';

import { useAuth } from '../auth/store';
import { thumbUrl } from '../playback/mapTrack';
import type { ClientMessage, RoomMode, RoomState, ServerMessage, TrackMeta } from './protocol';

// ws://<host>:8787 in dev (adb reverse or LAN IP), set via EXPO_PUBLIC_SYNC_SERVER_URL
// for a deployed server (see nuclear-sync-server's README for EC2 setup).
const SERVER_URL = process.env.EXPO_PUBLIC_SYNC_SERVER_URL ?? 'ws://localhost:8787';

export const trackToMeta = (track: Track): TrackMeta => ({
  id: `${track.source.provider}:${track.source.id}`,
  title: track.title,
  artist: track.artists?.[0]?.name ?? 'Unknown artist',
  durationMs: track.durationMs,
  artwork: thumbUrl(track),
});

type SyncStatus = 'disconnected' | 'connecting' | 'connected';

type SyncState = {
  status: SyncStatus;
  room: RoomState | null;
  selfId: string | null;
  // Whether this device is the room's host (the account that created it) —
  // computed server-side per-connection, since it survives this client's own
  // reconnects (a fresh memberId each time) but not a different account.
  isHost: boolean;
  error: string | null;
  // serverNow() = Date.now() + clockOffsetMs estimates the server's clock,
  // computed from a ping/pong round trip (see pingLoop below).
  clockOffsetMs: number;

  createRoom: () => void;
  joinRoom: (code: string) => void;
  leaveRoom: () => void;
  // Returns whether the request actually reached the server — false means
  // it was silently dropped (socket not open, e.g. mid-reconnect).
  addToQueue: (track: Track) => boolean;
  removeFromQueue: (index: number) => void;
  reorderQueue: (from: number, to: number) => void;
  play: () => void;
  pause: () => void;
  seek: (positionMs: number) => void;
  skipTo: (index: number) => void;
  setMode: (mode: RoomMode) => void;
};

let ws: WebSocket | null = null;
let pingTimer: ReturnType<typeof setInterval> | null = null;
let watchdogTimer: ReturnType<typeof setInterval> | null = null;
let lastMessageAt = 0;
// The room code to rejoin on an unexpected drop — set from the server's own
// room-state response (room.code), not from whatever action the client
// originally took. A reconnect always *joins* this code, even if this
// client was the one that originally created the room: re-sending
// create-room would spin up a brand new empty room and orphan everyone else
// still in the old one.
let reconnectCode: string | undefined;
// True while a create-room/join-room (including an automatic rejoin after a
// drop) is in flight and hasn't been confirmed by a room-state message yet.
// Lets the 'error' handler tell "this rejected the room we were trying to
// (re)join" apart from an error about some unrelated in-room action (add-to-
// queue, set-mode, etc.), which shouldn't boot the user out of a room they're
// still actually in.
let awaitingRoomConfirmation = false;

// A connection that stops receiving data (socket half-open, OS silently
// suspended the app's network in the background, etc.) can sit in
// readyState OPEN indefinitely without ever firing 'close' — the ping loop
// alone doesn't catch this since it only checks "can I send", not "is
// anything coming back". This watchdog checks that *something* (any
// message, including our own ping's pong) has arrived recently; if not, it
// force-closes the socket, which triggers the existing onclose→reconnect path.
const STALE_CONNECTION_MS = 15000; // 3x the 5s ping interval

// Returns whether the message was actually sent — callers whose UI reports
// success/failure (e.g. "Added to queue") need to know a dropped send isn't
// the same as a successful one; silently swallowing this previously meant
// those actions could report success while the room never saw them.
function send(message: ClientMessage): boolean {
  if (ws?.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify(message));
    return true;
  }
  return false;
}

function startPingLoop(): void {
  stopPingLoop();
  lastMessageAt = Date.now();
  pingTimer = setInterval(() => send({ type: 'ping', clientTime: Date.now() }), 5000);
  watchdogTimer = setInterval(() => {
    if (ws && Date.now() - lastMessageAt > STALE_CONNECTION_MS) {
      ws.close(); // triggers onclose, which already handles reconnecting
    }
  }, 5000);
}

function stopPingLoop(): void {
  if (pingTimer) {
    clearInterval(pingTimer);
    pingTimer = null;
  }
  if (watchdogTimer) {
    clearInterval(watchdogTimer);
    watchdogTimer = null;
  }
}

// Polls briefly for the socket to finish connecting before sending — gives
// up rather than retrying forever if it never opens (server unreachable,
// auth rejected and closed, etc.).
function withOpenSocket(action: () => void, attemptsLeft = 50): void {
  if (ws?.readyState === WebSocket.OPEN) {
    action();
    return;
  }
  if (!ws || ws.readyState === WebSocket.CLOSED || attemptsLeft <= 0) {
    useSyncRoom.setState((s) => ({ error: s.error ?? 'Could not reach the listening-party server.' }));
    return;
  }
  setTimeout(() => withOpenSocket(action, attemptsLeft - 1), 100);
}

function ensureConnected(): void {
  if (ws && (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING)) {
    return;
  }
  const token = useAuth.getState().token;
  if (!token) {
    useSyncRoom.setState({ error: 'Log in before starting a listening party.' });
    return;
  }
  useSyncRoom.setState({ status: 'connecting', error: null });
  const socket = new WebSocket(`${SERVER_URL}?token=${encodeURIComponent(token)}`);
  ws = socket;

  socket.onopen = () => {
    if (ws !== socket) {return;} // superseded before it even finished connecting
    // Deliberately not setting status to 'connected' here — the socket being
    // open doesn't mean the room (re)join that's about to be sent actually
    // succeeded. That flips to 'connected' only once a room-state message
    // confirms it below, otherwise a rejected rejoin (room expired, "Room not
    // found") hid the reconnecting indicator before the rejection even came
    // back, with nothing to reveal the room was actually gone.
    startPingLoop();
    send({ type: 'ping', clientTime: Date.now() });
  };

  socket.onmessage = (event) => {
    if (ws !== socket) {return;} // a stale/superseded socket's late message
    lastMessageAt = Date.now();
    let msg: ServerMessage;
    try {
      msg = JSON.parse(String(event.data));
    } catch {
      return;
    }
    switch (msg.type) {
      case 'room-state':
        reconnectCode = msg.room.code;
        awaitingRoomConfirmation = false;
        useSyncRoom.setState({
          status: 'connected',
          room: msg.room,
          selfId: msg.selfId || useSyncRoom.getState().selfId,
          isHost: msg.isHost,
        });
        break;
      case 'pong': {
        // Round-trip-aware offset: assume symmetric latency, so the server's
        // clock at the moment of reply was clientTime + rtt/2 further along
        // than when we sent it.
        const rtt = Date.now() - msg.clientTime;
        const offset = msg.serverTime + rtt / 2 - Date.now();
        useSyncRoom.setState({ clockOffsetMs: offset });
        break;
      }
      case 'error':
        if (awaitingRoomConfirmation) {
          // This almost certainly rejected the (re)join itself (e.g. "Room
          // not found" for a room that expired while disconnected) — without
          // clearing the stale room here, the app kept showing the old room,
          // kept blocking solo playback (blockedByParty() checks room !==
          // null), and had no way to ever recover since nothing else clears
          // it.
          awaitingRoomConfirmation = false;
          reconnectCode = undefined;
          useSyncRoom.setState({ error: msg.message, room: null, selfId: null, isHost: false });
        } else {
          useSyncRoom.setState({ error: msg.message });
        }
        break;
    }
  };

  socket.onclose = () => {
    if (ws !== socket) {return;} // this socket was already superseded by a newer one
    stopPingLoop();
    useSyncRoom.setState({ status: 'disconnected' });
    ws = null;
    // Unintentional drop (screen lock, brief network blip, stale-connection
    // watchdog) while still in a room — rejoin the same room automatically
    // rather than silently falling out of sync.
    if (reconnectCode !== undefined) {
      setTimeout(() => {
        if (reconnectCode === undefined) {return;}
        const code = reconnectCode;
        awaitingRoomConfirmation = true;
        ensureConnected();
        withOpenSocket(() => send({ type: 'join-room', code }));
      }, 1500);
    }
  };

  socket.onerror = () => {
    if (ws !== socket) {return;}
    useSyncRoom.setState({ error: 'Connection error' });
  };
}

export const useSyncRoom = create<SyncState>()((set) => ({
  status: 'disconnected',
  room: null,
  selfId: null,
  isHost: false,
  error: null,
  clockOffsetMs: 0,

  createRoom: () => {
    reconnectCode = undefined; // set once the server confirms the new room's code
    awaitingRoomConfirmation = true;
    ensureConnected();
    withOpenSocket(() => send({ type: 'create-room' }));
  },

  joinRoom: (code) => {
    reconnectCode = code;
    awaitingRoomConfirmation = true;
    ensureConnected();
    withOpenSocket(() => send({ type: 'join-room', code }));
  },

  leaveRoom: () => {
    send({ type: 'leave-room' });
    reconnectCode = undefined;
    ws?.close();
    set({ room: null, selfId: null, isHost: false });
  },

  addToQueue: (track) => send({ type: 'add-to-queue', track: trackToMeta(track) }),
  removeFromQueue: (index) => send({ type: 'remove-from-queue', index }),
  reorderQueue: (from, to) => send({ type: 'reorder-queue', from, to }),
  play: () => send({ type: 'play' }),
  pause: () => send({ type: 'pause' }),
  seek: (positionMs) => send({ type: 'seek', positionMs }),
  skipTo: (index) => send({ type: 'skip-to', index }),
  setMode: (mode) => send({ type: 'set-mode', mode }),
}));

export const isSyncActive = (): boolean => useSyncRoom.getState().room !== null;

// Server-clock-adjusted "now", for extrapolating position/play state locally.
export const syncServerNow = (): number => Date.now() + useSyncRoom.getState().clockOffsetMs;
