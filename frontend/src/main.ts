import './styles.css';
import { api, ApiError, type DailyView } from './api';
import { CubeEngine } from './cube/CubeEngine';
import { InputController } from './cube/InputController';
import { inverseMove } from './cube/notation';
import { haptic, initTelegram, setClosingConfirmation } from './telegram';
import { $, formatCountdown, formatDate, formatTime } from './ui/format';
import { LeaderboardView } from './ui/leaderboard';

const SYNC_INTERVAL_MS = 5000;

class App {
  private engine: CubeEngine;
  private input: InputController;
  private board = new LeaderboardView();

  private timerEl = $('timer');
  private dayLabelEl = $('day-label');
  private statusEl = $('status-line');
  private movesEl = $('moves');
  private undoBtn = $<HTMLButtonElement>('btn-undo');
  private overlay = $('overlay');
  private overlayTitle = $('overlay-title');
  private overlayText = $('overlay-text');
  private overlayStats = $('overlay-stats');
  private overlayAction = $<HTMLButtonElement>('overlay-action');
  private overlaySecondary = $<HTMLButtonElement>('overlay-secondary');
  private toastEl = $('toast');

  private daily: DailyView | null = null;
  private moves: string[] = [];
  private serverOffsetMs = 0;
  private elapsedMs = 0;
  private resumedAt = 0;
  private paused = false;
  private solved = false;
  private dirty = false;
  private submitting = false;
  private timerRaf = 0;
  private toastTimer = 0;
  private guardPushed = false;

  constructor() {
    const canvas = $<HTMLCanvasElement>('scene');
    this.engine = new CubeEngine(canvas);
    this.input = new InputController(canvas, this.engine);

    this.input.onMove = (move) => this.applyPlayerMove(move);
    this.engine.onIdle = () => this.onCubeIdle();

    this.undoBtn.addEventListener('click', () => this.undo());
    $('btn-camera').addEventListener('click', () => this.engine.resetCamera());
    $('btn-board').addEventListener('click', () => this.board.open());

    window.setInterval(() => void this.syncIfDirty(), SYNC_INTERVAL_MS);
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'hidden') this.pauseOnExit();
    });
    window.addEventListener('pagehide', () => this.pauseOnExit());
    window.addEventListener('beforeunload', (e) => {
      if (this.isPlaying()) {
        this.pauseOnExit();
        e.preventDefault();
      }
    });
    window.addEventListener('popstate', () => {
      if (this.isPlaying()) {
        this.guardPushed = false;
        void this.pauseAndConfirmExit();
      }
    });
  }

  private isPlaying(): boolean {
    return Boolean(this.daily && this.daily.attempt && !this.solved && !this.paused && !this.submitting);
  }

  async boot(): Promise<void> {
    initTelegram();
    try {
      const view = await api.daily();
      this.loadDaily(view);
    } catch (e) {
      const msg = e instanceof ApiError && e.status === 401
        ? 'Abra este jogo pelo bot do Telegram (ou use ?dev=1 em modo DEV).'
        : (e as Error).message;
      this.showOverlay('Não foi possível conectar', msg, [], 'Tentar novamente', () => {
        this.hideOverlay();
        void this.boot();
      });
    }
  }

  private loadDaily(view: DailyView): void {
    this.daily = view;
    this.serverOffsetMs = view.server_now - Date.now();
    this.dayLabelEl.textContent = `Desafio ${formatDate(view.date)}`;
    this.statusEl.textContent = `${view.solved_count}/${view.players} resolveram`;

    if (!view.attempt) {
      // Ainda não iniciou: mostra cubo resolvido girando de leve sob o convite.
      this.engine.reset();
      this.input.enabled = false;
      this.solved = false;
      this.moves = [];
      this.updateHud();
      const resetIn = formatCountdown(view.ends_at - view.server_now);
      const stats = [
        { label: 'Jogadores hoje', value: String(view.players) },
        { label: 'Resolvidos', value: String(view.solved_count) },
        { label: 'Novo cubo em', value: resetIn },
      ];
      if (view.global_rank > 0) {
        stats.push({ label: 'Rank geral', value: `#${view.global_rank} (${view.total_points} pts)` });
      }
      this.showOverlay(
        'Cubo 3x3',
        'Todos recebem o mesmo embaralhamento nesta rodada. Se não terminar antes do próximo reset, sua proximidade vira pontos no rank geral.',
        stats,
        'Iniciar desafio',
        () => void this.startChallenge(),
        'Ver ranking',
        () => this.board.open(),
      );
      return;
    }

    this.applyAttempt(view);
  }

  private async startChallenge(): Promise<void> {
    this.overlayAction.disabled = true;
    try {
      const view = await api.start();
      this.hideOverlay();
      this.loadDaily(view);
    } catch (e) {
      this.toast((e as Error).message);
    } finally {
      this.overlayAction.disabled = false;
    }
  }

  private applyAttempt(view: DailyView): void {
    const attempt = view.attempt!;
    this.moves = [...attempt.moves];
    this.elapsedMs = attempt.elapsed_ms;
    this.resumedAt = attempt.resumed_at;
    this.paused = attempt.paused;
    this.solved = attempt.solved;
    this.dirty = false;

    this.engine.reset();
    if (view.scramble) this.engine.applyInstant(view.scramble);
    if (this.moves.length > 0) this.engine.applyInstant(this.moves);

    this.updateHud();

    if (this.solved) {
      this.input.enabled = false;
      setClosingConfirmation(false);
      this.stopTimer();
      this.timerEl.textContent = formatTime(attempt.solve_time_ms ?? 0);
      this.showSolvedOverlay(attempt.solve_time_ms ?? 0, attempt.move_count, view.daily_rank);
      return;
    }

    if (this.paused) {
      this.input.enabled = false;
      setClosingConfirmation(false);
      this.stopTimer();
      this.timerEl.textContent = formatTime(this.elapsedMs);
      this.showPausedOverlay();
      return;
    }

    this.hideOverlay();
    this.input.enabled = true;
    setClosingConfirmation(true);
    this.armBackGuard();
    this.startTimer();
  }

  private showPausedOverlay(): void {
    const stats = [
      { label: 'Tempo salvo', value: formatTime(this.elapsedMs) },
      { label: 'Movimentos', value: String(this.moves.length) },
    ];
    this.showOverlay(
      'Sessão pausada',
      'Seu tempo foi parado ao sair. Deseja continuar de onde parou ou reiniciar o desafio de hoje do zero?',
      stats,
      'Continuar de onde parou',
      () => void this.resumeChallenge(),
      'Reiniciar do zero',
      () => void this.resetChallenge(),
    );
  }

  private async resumeChallenge(): Promise<void> {
    if (!this.daily) return;
    this.overlayAction.disabled = true;
    try {
      const view = await api.resume(this.daily.date);
      this.loadDaily(view);
    } catch (e) {
      this.toast((e as Error).message);
    } finally {
      this.overlayAction.disabled = false;
    }
  }

  private async resetChallenge(): Promise<void> {
    if (!this.daily) return;
    this.overlaySecondary.disabled = true;
    try {
      const view = await api.reset(this.daily.date);
      this.loadDaily(view);
    } catch (e) {
      this.toast((e as Error).message);
    } finally {
      this.overlaySecondary.disabled = false;
    }
  }

  private armBackGuard(): void {
    if (this.guardPushed) return;
    history.pushState({ cubeGuard: true }, '');
    this.guardPushed = true;
  }

  private async pauseAndConfirmExit(): Promise<void> {
    if (!this.daily || !this.isPlaying()) return;
    this.pauseLocally();
    try {
      await api.pause(this.daily.date, this.moves);
    } catch {
      // mantém estado pausado localmente mesmo se a rede falhar
    }
    this.showOverlay(
      'Sair do desafio?',
      'Seu tempo foi pausado. Você pode continuar agora ou retomar depois de onde parou.',
      [
        { label: 'Tempo salvo', value: formatTime(this.elapsedMs) },
        { label: 'Movimentos', value: String(this.moves.length) },
      ],
      'Continuar jogando',
      () => void this.resumeChallenge(),
      'Sair mesmo assim',
      () => {
        this.hideOverlay();
        history.back();
      },
    );
  }

  private applyPlayerMove(move: string): void {
    if (!this.input.enabled || this.solved || this.submitting) return;
    this.moves.push(move);
    this.dirty = true;
    this.engine.enqueue(move);
    haptic('move');
    this.updateHud();
  }

  private undo(): void {
    if (!this.input.enabled || this.solved || this.submitting || this.moves.length === 0) return;
    const last = this.moves.pop()!;
    this.dirty = true;
    this.engine.enqueue(inverseMove(last));
    haptic('move');
    this.updateHud();
  }

  private onCubeIdle(): void {
    if (!this.input.enabled || this.solved || this.submitting) return;
    if (this.engine.isSolved()) void this.submitSolution();
  }

  private async submitSolution(): Promise<void> {
    if (!this.daily || this.submitting) return;
    this.submitting = true;
    this.input.enabled = false;
    this.stopTimer();
    try {
      const res = await api.submit(this.daily.date, this.moves);
      this.solved = true;
      this.dirty = false;
      setClosingConfirmation(false);
      this.timerEl.textContent = formatTime(res.solve_time_ms);
      this.updateHud();
      haptic('success');
      this.showSolvedOverlay(res.solve_time_ms, res.move_count, res.daily_rank);
    } catch (e) {
      this.input.enabled = true;
      this.startTimer();
      haptic('error');
      this.toast((e as Error).message);
    } finally {
      this.submitting = false;
    }
  }

  private showSolvedOverlay(timeMs: number, moveCount: number, dailyRank: number): void {
    const stats = [
      { label: 'Tempo', value: formatTime(timeMs) },
      { label: 'Movimentos', value: String(moveCount) },
      { label: 'Posição hoje', value: dailyRank > 0 ? `#${dailyRank}` : '—' },
    ];
    this.showOverlay(
      'Cubo resolvido!',
      'Seu tempo já está no ranking da rodada. Os pontos são consolidados no rank geral quando o tempo zerar.',
      stats,
      'Ver ranking de hoje',
      () => {
        this.hideOverlay();
        this.board.open('daily');
      },
      'Ver cubo',
      () => this.hideOverlay(),
    );
  }

  private async syncIfDirty(): Promise<void> {
    if (!this.dirty || !this.daily || this.solved || this.submitting) return;
    this.dirty = false;
    try {
      await api.sync(this.daily.date, this.moves);
    } catch {
      this.dirty = true;
    }
  }

  private pauseLocally(): void {
    if (this.paused || this.solved) return;
    if (this.resumedAt > 0) {
      this.elapsedMs += Math.max(0, Date.now() + this.serverOffsetMs - this.resumedAt);
      this.resumedAt = 0;
    }
    this.paused = true;
    this.input.enabled = false;
    setClosingConfirmation(false);
    this.stopTimer();
    this.timerEl.textContent = formatTime(this.elapsedMs);
    this.updateHud();
  }

  private pauseOnExit(): void {
    if (!this.daily || !this.isPlaying()) return;
    this.pauseLocally();
    this.dirty = false;
    void api.pause(this.daily.date, this.moves, true).catch(() => {
      this.dirty = true;
    });
  }

  private updateHud(): void {
    this.movesEl.textContent = String(this.moves.length);
    this.undoBtn.disabled = !this.input.enabled || this.solved || this.moves.length === 0;
  }

  private startTimer(): void {
    this.stopTimer();
    const tick = () => {
      if (this.solved || this.paused) return;
      const active = this.resumedAt > 0 ? Math.max(0, Date.now() + this.serverOffsetMs - this.resumedAt) : 0;
      this.timerEl.textContent = formatTime(this.elapsedMs + active);
      this.timerRaf = requestAnimationFrame(tick);
    };
    this.timerRaf = requestAnimationFrame(tick);
  }

  private stopTimer(): void {
    if (this.timerRaf) {
      cancelAnimationFrame(this.timerRaf);
      this.timerRaf = 0;
    }
  }

  private showOverlay(
    title: string,
    text: string,
    stats: Array<{ label: string; value: string }>,
    actionLabel: string,
    onAction: () => void,
    secondaryLabel?: string,
    onSecondary?: () => void,
  ): void {
    this.overlayTitle.textContent = title;
    this.overlayText.textContent = text;
    this.overlayStats.innerHTML = stats
      .map((s) => `<div class="stat"><span>${s.label}</span><strong>${s.value}</strong></div>`)
      .join('');
    this.overlayStats.classList.toggle('hidden', stats.length === 0);
    this.overlayAction.textContent = actionLabel;
    this.overlayAction.onclick = onAction;
    if (secondaryLabel && onSecondary) {
      this.overlaySecondary.textContent = secondaryLabel;
      this.overlaySecondary.onclick = onSecondary;
      this.overlaySecondary.classList.remove('hidden');
    } else {
      this.overlaySecondary.classList.add('hidden');
    }
    this.overlay.classList.remove('hidden');
  }

  private hideOverlay(): void {
    this.overlay.classList.add('hidden');
  }

  private toast(msg: string): void {
    this.toastEl.textContent = msg;
    this.toastEl.classList.remove('hidden');
    window.clearTimeout(this.toastTimer);
    this.toastTimer = window.setTimeout(() => this.toastEl.classList.add('hidden'), 3200);
  }
}

void new App().boot();
