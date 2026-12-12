import type { CubeMode } from './cube/notation';
import { tg } from './telegram';

export interface AttemptView {
  started_at: number;
  elapsed_ms: number;
  resumed_at: number;
  paused: boolean;
  moves: string[];
  solved: boolean;
  solve_time_ms?: number;
  move_count: number;
  undo_count?: number;
}

export interface DailyView {
  date: string;
  mode: CubeMode;
  server_now: number;
  ends_at: number;
  scramble?: string[];
  attempt: AttemptView | null;
  players: number;
  solved_count: number;
  daily_rank: number;
  global_rank: number;
  total_points: number;
}

export interface SubmitResult {
  solve_time_ms: number;
  move_count: number;
  daily_rank: number;
  undo_count?: number;
}

export interface LeaderboardEntry {
  rank: number;
  user_id: number;
  name: string;
  username?: string;
  solve_time_ms?: number;
  move_count?: number;
  points?: number;
  solved_count?: number;
}

export interface Leaderboard {
  date?: string;
  mode: CubeMode;
  entries: LeaderboardEntry[];
  my_rank: number;
}

export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}

/** Usuário fictício para desenvolvimento fora do Telegram (?dev=123, exige DEV_MODE no backend). */
const devUser = new URLSearchParams(location.search).get('dev') ?? localStorage.getItem('devUser');
if (devUser) localStorage.setItem('devUser', devUser);

export const devUserId = !tg && devUser ? Number(devUser) : undefined;

function headers(): Record<string, string> {
  const h: Record<string, string> = { 'Content-Type': 'application/json' };
  if (tg) h['Authorization'] = `tma ${tg.initData}`;
  else if (devUser) h['X-Dev-User'] = devUser;
  return h;
}

async function request<T>(method: string, path: string, body?: unknown, keepalive = false): Promise<T> {
  const res = await fetch(path, {
    method,
    headers: headers(),
    body: body === undefined ? undefined : JSON.stringify(body),
    keepalive,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(res.status, (data as { error?: string }).error ?? res.statusText);
  return data as T;
}

export const api = {
  daily: (mode: CubeMode) => request<DailyView>('GET', `/api/daily?mode=${mode}`),
  start: (mode: CubeMode) => request<DailyView>('POST', `/api/daily/start?mode=${mode}`),
  sync: (date: string, mode: CubeMode, moves: string[], undoCount = 0, keepalive = false) =>
    request<{ ok: boolean }>('POST', '/api/daily/sync', { date, mode, moves, undo_count: undoCount }, keepalive),
  pause: (date: string, mode: CubeMode, moves: string[], undoCount = 0, keepalive = false) =>
    request<{ ok: boolean }>('POST', '/api/daily/pause', { date, mode, moves, undo_count: undoCount }, keepalive),
  resume: (date: string, mode: CubeMode) => request<DailyView>('POST', '/api/daily/resume', { date, mode }),
  reset: (date: string, mode: CubeMode) => request<DailyView>('POST', '/api/daily/reset', { date, mode }),
  submit: (date: string, mode: CubeMode, moves: string[], undoCount = 0) =>
    request<SubmitResult>('POST', '/api/daily/submit', { date, mode, moves, undo_count: undoCount }),
  dailyBoard: (mode: CubeMode) => request<Leaderboard>('GET', `/api/leaderboard/daily?mode=${mode}&limit=50`),
  globalBoard: (mode: CubeMode) => request<Leaderboard>('GET', `/api/leaderboard/global?mode=${mode}&limit=50`),
};
