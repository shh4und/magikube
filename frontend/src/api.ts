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
}

export interface DailyView {
  date: string;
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
  daily: () => request<DailyView>('GET', '/api/daily'),
  start: () => request<DailyView>('POST', '/api/daily/start'),
  sync: (date: string, moves: string[], keepalive = false) =>
    request<{ ok: boolean }>('POST', '/api/daily/sync', { date, moves }, keepalive),
  pause: (date: string, moves: string[], keepalive = false) =>
    request<{ ok: boolean }>('POST', '/api/daily/pause', { date, moves }, keepalive),
  resume: (date: string) => request<DailyView>('POST', '/api/daily/resume', { date }),
  reset: (date: string) => request<DailyView>('POST', '/api/daily/reset', { date }),
  submit: (date: string, moves: string[]) => request<SubmitResult>('POST', '/api/daily/submit', { date, moves }),
  dailyBoard: () => request<Leaderboard>('GET', '/api/leaderboard/daily?limit=50'),
  globalBoard: () => request<Leaderboard>('GET', '/api/leaderboard/global?limit=50'),
};
