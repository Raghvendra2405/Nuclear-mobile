import { openDatabaseSync, type SQLiteDatabase } from 'expo-sqlite';
import { AppState } from 'react-native';

import { HTTP_BASE } from '../auth/api';
import { useAuth } from '../auth/store';

const DAY_MS = 86_400_000;
const UPLOAD_INTERVAL_MS = 15_000;
const SESSION_GAP_MS = 5 * 60_000;
const MAX_PROGRESS_GAP_MS = 3_000;
const BATCH_SIZE = 100;

type Segment = {
  sessionId: string;
  day: number;
  startedAt: number;
  endedAt: number;
  listeningMs: number;
};

type Reporter = {
  userId: string;
  token: string;
  progress?: { at: number; position: number; track: number };
  sessionId?: string;
  lastListenedAt?: number;
  foregroundDay?: number;
  nextUpload: number;
  uploading: boolean;
};

const base = HTTP_BASE.replace(/\/+$/, '');
const localHttp = /^http:\/\/(?:localhost|127\.0\.0\.1|10\.0\.2\.2|\[::1\])(?::\d+)?$/i.test(base);
const endpoint = base.startsWith('https://') || (__DEV__ && localHttp) ? base + '/analytics/ingest' : null;

let database: SQLiteDatabase | undefined;
let reporter: Reporter | undefined;

function outbox(): SQLiteDatabase {
  if (!database) {
    const db = openDatabaseSync('activity-outbox.db');
    db.execSync(`
      PRAGMA journal_mode = WAL;
      PRAGMA synchronous = NORMAL;
      CREATE TABLE IF NOT EXISTS active_days (
        user_id TEXT NOT NULL,
        day INTEGER NOT NULL,
        PRIMARY KEY (user_id, day)
      ) WITHOUT ROWID;
      CREATE TABLE IF NOT EXISTS listening_segments (
        user_id TEXT NOT NULL,
        session_id TEXT NOT NULL,
        day INTEGER NOT NULL,
        started_at INTEGER NOT NULL,
        ended_at INTEGER NOT NULL,
        listening_ms INTEGER NOT NULL,
        reported_ms INTEGER NOT NULL DEFAULT 0,
        PRIMARY KEY (user_id, day, session_id)
      ) WITHOUT ROWID;
      CREATE INDEX IF NOT EXISTS pending_listening_segments
        ON listening_segments (user_id, day) WHERE listening_ms > reported_ms;
    `);
    database = db;
  }
  return database;
}

function currentReporter(): Reporter | undefined {
  // No usable endpoint (e.g. a build configured against a plain-http,
  // non-localhost server — see `endpoint` above) means upload() will always
  // bail out immediately. Without this check, markForeground()/
  // recordPlaybackProgress() would still write listening segments into the
  // local outbox on every session forever, since the cleanup step only runs
  // after a successful upload that can now never happen.
  if (!endpoint) {
    reporter = undefined;
    return undefined;
  }
  const { token, user, status } = useAuth.getState();
  if (status !== 'authed' || !user?.id || !token) {
    reporter = undefined;
    return undefined;
  }
  if (reporter?.token !== token || reporter.userId !== user.id) {
    reporter = { userId: user.id, token, nextUpload: 0, uploading: false };
  }
  return reporter;
}

function markForeground(): void {
  const current = currentReporter();
  if (!current) {return;}
  const day = Math.floor(Date.now() / DAY_MS);
  try {
    if (current.foregroundDay !== day) {
      outbox().runSync('INSERT OR IGNORE INTO active_days (user_id, day) VALUES (?, ?)', current.userId, day);
      current.foregroundDay = day;
    }
    void upload(current);
  } catch {
    // Database failures cannot interrupt sign-in or playback.
  }
}

function saveListening(userId: string, sessionId: string, startedAt: number, endedAt: number): void {
  const db = outbox();
  for (let from = startedAt; from < endedAt;) {
    const day = Math.floor(from / DAY_MS);
    const to = Math.min(endedAt, (day + 1) * DAY_MS);
    db.runSync(`
      INSERT INTO listening_segments (user_id, session_id, day, started_at, ended_at, listening_ms)
      VALUES (?, ?, ?, ?, ?, ?)
      ON CONFLICT (user_id, day, session_id) DO UPDATE SET
        started_at = MIN(started_at, excluded.started_at),
        ended_at = MAX(ended_at, excluded.ended_at),
        listening_ms = listening_ms + excluded.listening_ms
    `, userId, sessionId, day, from, to, to - from);
    from = to;
  }
}

export function recordPlaybackProgress({ position, track }: { position: number; track: number }): void {
  const current = currentReporter();
  if (!current || !Number.isFinite(position)) {return;}

  const at = Date.now();
  const previous = current.progress;
  current.progress = { at, position, track };
  if (previous?.track === track) {
    const elapsed = at - previous.at;
    const advanced = Math.round((position - previous.position) * 1_000);
    if (elapsed > 0 && elapsed <= MAX_PROGRESS_GAP_MS && advanced > 0 && advanced <= elapsed + 750) {
      if (!current.sessionId || current.lastListenedAt === undefined ||
        at <= current.lastListenedAt || at - current.lastListenedAt > SESSION_GAP_MS) {
        current.sessionId = at.toString(36) + '-' + Math.random().toString(36).slice(2).padEnd(12, '0');
      }
      try {
        saveListening(current.userId, current.sessionId, at - Math.min(advanced, elapsed), at);
        current.lastListenedAt = at;
      } catch {
        // Playback continues if local storage is unavailable.
      }
    }
  }
  void upload(current);
}

export function resetPlaybackSample(): void {
  if (reporter) {reporter.progress = undefined;}
}

async function upload(current: Reporter): Promise<void> {
  const now = Date.now();
  if (!endpoint || current.uploading || now < current.nextUpload) {return;}
  current.uploading = true;
  current.nextUpload = now + UPLOAD_INTERVAL_MS;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 10_000);
  try {
    const db = outbox();
    const dayRows = db.getAllSync<{ day: number }>(
      'SELECT day FROM active_days WHERE user_id = ? ORDER BY day LIMIT ?', current.userId, BATCH_SIZE,
    );
    const segments = db.getAllSync<Segment>(`
      SELECT session_id AS sessionId, day, started_at AS startedAt, ended_at AS endedAt, listening_ms AS listeningMs
      FROM listening_segments WHERE user_id = ? AND listening_ms > reported_ms ORDER BY day LIMIT ?
    `, current.userId, BATCH_SIZE);
    if (dayRows.length === 0 && segments.length === 0) {return;}

    const response = await fetch(endpoint, {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + current.token, 'Content-Type': 'application/json' },
      body: JSON.stringify({ days: dayRows.map(({ day }) => day), segments }),
      signal: controller.signal,
    });
    if (response.status !== 204) {
      current.nextUpload = Date.now() + (response.status === 401 || response.status === 403 || response.status === 404 ? 300_000 : 30_000);
      return;
    }

    db.withTransactionSync(() => {
      for (const { day } of dayRows) {
        db.runSync('DELETE FROM active_days WHERE user_id = ? AND day = ?', current.userId, day);
      }
      for (const segment of segments) {
        db.runSync(`
          UPDATE listening_segments SET reported_ms = MAX(reported_ms, ?)
          WHERE user_id = ? AND day = ? AND session_id = ?
        `, segment.listeningMs, current.userId, segment.day, segment.sessionId);
      }
      db.runSync(
        'DELETE FROM listening_segments WHERE user_id = ? AND day < ? AND listening_ms <= reported_ms',
        current.userId, Math.floor(now / DAY_MS) - 1,
      );
    });
  } catch {
    current.nextUpload = Date.now() + 30_000;
  } finally {
    clearTimeout(timer);
    current.uploading = false;
  }
}

export function startActivityReporting(): () => void {
  if (!endpoint) return () => {};
  let timer: ReturnType<typeof setInterval> | undefined;
  const onAppState = (state: string | null) => {
    if (timer !== undefined) {clearInterval(timer);}
    timer = undefined;
    if (state === 'active' || state === null) {
      markForeground();
      timer = setInterval(markForeground, UPLOAD_INTERVAL_MS);
    }
  };
  const stateSubscription = AppState.addEventListener('change', onAppState);
  const authSubscription = useAuth.subscribe((state, previous) => {
    if (state.token === previous.token && state.user?.id === previous.user?.id) {return;}
    currentReporter();
    if (AppState.currentState === 'active') {markForeground();}
  });
  onAppState(AppState.currentState ?? null);
  return () => {
    if (timer !== undefined) {clearInterval(timer);}
    stateSubscription.remove();
    authSubscription();
  };
}
