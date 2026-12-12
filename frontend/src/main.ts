import './styles.css';
import { api, ApiError, type DailyView } from './api';
import { CubeEngine } from './cube/CubeEngine';
import { InputController } from './cube/InputController';
import { type CubeMode, type CubeSize, generateLocalScramble, inverseMove } from './cube/notation';
import { haptic, initTelegram, setClosingConfirmation } from './telegram';
import { $, formatCountdown, formatDate, formatTime } from './ui/format';
import { refreshIcons } from './ui/icons';
import { LeaderboardView } from './ui/leaderboard';

const SYNC_INTERVAL_MS = 5000;
type PlayMode = 'daily' | 'training';

function modeToSize(mode: CubeMode): CubeSize {
  return mode === '2x2' ? 2 : 3;
}

class App {
  private engine: CubeEngine;
  private input: InputController;
  private board = new LeaderboardView();

  private timerEl = $('timer');
  private dayLabelEl = $('day-label');
  private statusEl = $('status-line');
  private movesEl = $('moves');
  private pauseBtn = $<HTMLButtonElement>('btn-pause');
  private undoBtn = $<HTMLButtonElement>('btn-undo');
  private scrambleBtn = $<HTMLButtonElement>('btn-scramble');
  private overlay = $('overlay');
  private overlayTitle = $('overlay-title');
  private overlayText = $('overlay-text');
  private overlayStats = $('overlay-stats');
  private overlayAction = $<HTMLButtonElement>('overlay-action');
  private overlaySecondary = $<HTMLButtonElement>('overlay-secondary');
  private toastEl = $('toast');

  private cubeMode: CubeMode = '3x3';
  private playMode: PlayMode = 'daily';

  private daily: DailyView | null = null;
  private moves: string[] = [];
  private undoStack: string[] = [];
  private undoCount = 0;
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

  // Estado do modo treino
  private trainingStartedAt = 0;

  constructor() {
    const canvas = $<HTMLCanvasElement>('scene');
    this.engine = new CubeEngine(canvas, modeToSize(this.cubeMode));
    this.input = new InputController(canvas, this.engine);

    this.input.onMove = (move) => this.applyPlayerMove(move);
    this.engine.onIdle = () => this.onCubeIdle();

    this.pauseBtn.addEventListener('click', () => void this.pauseGame());
    this.undoBtn.addEventListener('click', () => this.undo());
    this.scrambleBtn.addEventListener('click', () => this.startTraining());
    $('btn-camera').addEventListener('click', () => this.engine.resetCamera());
    $('btn-board').addEventListener('click', () => this.board.open(undefined, this.cubeMode));

    $('play-daily').addEventListener('click', () => void this.setPlayMode('daily'));
    $('play-training').addEventListener('click', () => void this.setPlayMode('training'));
    $('size-3x3').addEventListener('click', () => void this.setCubeMode('3x3'));
    $('size-2x2').addEventListener('click', () => void this.setCubeMode('2x2'));

    window.setInterval(() => void this.syncIfDirty(), SYNC_INTERVAL_MS);
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'hidden') this.pauseOnExit();
    });
    window.addEventListener('pagehide', () => this.pauseOnExit());
    window.addEventListener('beforeunload', (e) => {
      if (this.isPlayingDaily()) {
        this.pauseOnExit();
        e.preventDefault();
      }
    });
    window.addEventListener('popstate', () => {
      if (this.isPlayingDaily()) {
        this.guardPushed = false;
        void this.pauseAndConfirmExit();
      }
    });

    refreshIcons();
  }

  private isPlayingDaily(): boolean {
    return (
      this.playMode === 'daily' &&
      Boolean(this.daily && this.daily.attempt && !this.solved && !this.paused && !this.submitting)
    );
  }

  async boot(): Promise<void> {
    initTelegram();
    if (this.playMode === 'training') {
      this.startTraining();
      return;
    }
    await this.loadDailyMode();
  }

  private async setPlayMode(mode: PlayMode): Promise<void> {
    if (this.playMode === mode) return;
    if (this.isPlayingDaily()) this.pauseOnExit();
    this.playMode = mode;
    $('play-daily').classList.toggle('active', mode === 'daily');
    $('play-training').classList.toggle('active', mode === 'training');
    this.scrambleBtn.classList.toggle('hidden', mode !== 'training');

    if (mode === 'training') {
      this.startTraining();
    } else {
      await this.loadDailyMode();
    }
  }

  private async setCubeMode(mode: CubeMode): Promise<void> {
    if (this.cubeMode === mode) return;
    if (this.isPlayingDaily()) this.pauseOnExit();
    this.cubeMode = mode;
    $('size-3x3').classList.toggle('active', mode === '3x3');
    $('size-2x2').classList.toggle('active', mode === '2x2');

    this.engine.setSize(modeToSize(mode));
    if (this.playMode === 'training') {
      this.startTraining();
    } else {
      await this.loadDailyMode();
    }
  }

  // ---------- Modo Treino ----------

  private startTraining(): void {
    this.stopTimer();
    this.hideOverlay();
    setClosingConfirmation(false);

    const size = modeToSize(this.cubeMode);
    const scramble = generateLocalScramble(size);
    this.moves = [];
    this.undoStack = [];
    this.undoCount = 0;
    this.solved = false;
    this.paused = false;
    this.dirty = false;
    this.trainingStartedAt = 0;
    this.elapsedMs = 0;

    this.engine.reset();
    this.engine.applyInstant(scramble);
    this.input.enabled = true;

    this.dayLabelEl.textContent = `Treino ${this.cubeMode}`;
    this.statusEl.textContent = 'Gire para iniciar';
    this.timerEl.textContent = formatTime(0);
    this.updateHud();
  }

  // ---------- Modo Diário ----------

  private async loadDailyMode(): Promise<void> {
    const targetMode = this.cubeMode;
    this.stopTimer();
    this.input.enabled = false;
    this.dayLabelEl.textContent = `Desafio ${targetMode}`;
    this.statusEl.textContent = 'Carregando…';
    try {
      const view = await api.daily(targetMode);
      if (this.playMode !== 'daily' || this.cubeMode !== targetMode) return;
      this.loadDaily(view);
    } catch (e) {
      if (this.playMode !== 'daily' || this.cubeMode !== targetMode) return;
      const msg = e instanceof ApiError && e.status === 401
        ? 'Abra este jogo pelo bot do Telegram (ou use ?dev=1 em modo DEV).'
        : (e as Error).message;
      this.showOverlay('Não foi possível conectar', msg, [], 'Tentar novamente', () => {
        this.hideOverlay();
        void this.loadDailyMode();
      });
    }
  }

  private loadDaily(view: DailyView): void {
    this.daily = view;
    this.serverOffsetMs = view.server_now - Date.now();
    this.dayLabelEl.textContent = `${view.mode} • ${formatDate(view.date)}`;
    this.statusEl.textContent = `${view.solved_count}/${view.players} resolveram`;

    if (!view.attempt) {
      this.engine.reset();
      this.input.enabled = false;
      this.solved = false;
      this.paused = false;
      this.moves = [];
      this.undoStack = [];
      this.undoCount = 0;
      this.timerEl.textContent = formatTime(0);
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
        `Desafio Diário ${view.mode}`,
        'Todos recebem o mesmo embaralhamento nesta rodada. Se não terminar antes do próximo reset, sua proximidade vira pontos no rank geral.',
        stats,
        'Iniciar desafio',
        () => void this.startChallenge(),
        'Ver ranking',
        () => this.board.open(undefined, this.cubeMode),
      );
      return;
    }

    this.applyAttempt(view);
  }

  private async startChallenge(): Promise<void> {
    this.overlayAction.disabled = true;
    try {
      const view = await api.start(this.cubeMode);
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
    this.undoStack = [...attempt.moves];
    this.undoCount = attempt.undo_count ?? 0;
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
      this.showSolvedOverlay(attempt.solve_time_ms ?? 0, attempt.move_count, view.daily_rank, this.undoCount);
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

  private async pauseGame(): Promise<void> {
    if (!this.input.enabled || this.solved || this.paused || this.submitting) return;
    if (this.playMode === 'daily') {
      if (!this.daily) return;
      this.pauseLocally();
      this.dirty = false;
      try {
        await api.pause(this.daily.date, this.cubeMode, this.moves, this.undoCount);
      } catch {
        this.dirty = true;
      }
      this.showPausedOverlay();
      return;
    }

    if (this.trainingStartedAt > 0) {
      this.elapsedMs += Math.max(0, Math.round(performance.now() - this.trainingStartedAt));
      this.trainingStartedAt = 0;
    }
    this.paused = true;
    this.input.enabled = false;
    this.stopTimer();
    this.timerEl.textContent = formatTime(this.elapsedMs);
    this.updateHud();
    this.showPausedOverlay();
  }

  private resumeTraining(): void {
    this.paused = false;
    this.hideOverlay();
    this.input.enabled = true;
    if (this.elapsedMs > 0 || this.moves.length > 0) {
      this.trainingStartedAt = performance.now();
      this.statusEl.textContent = 'Resolvendo…';
      this.startTrainingTimer();
    }
    this.updateHud();
  }

  private showPausedOverlay(): void {
    const stats = [
      { label: 'Tempo salvo', value: formatTime(this.elapsedMs) },
      { label: 'Movimentos', value: String(this.moves.length) },
    ];
    const isDaily = this.playMode === 'daily';
    this.showOverlay(
      'Jogo pausado',
      isDaily
        ? 'Seu cronômetro foi pausado. Deseja continuar de onde parou ou reiniciar o desafio de hoje do zero?'
        : 'Seu treino foi pausado. Deseja continuar de onde parou ou começar um novo embaralhamento?',
      stats,
      'Continuar',
      () => (isDaily ? void this.resumeChallenge() : this.resumeTraining()),
      'Reiniciar do zero',
      () => (isDaily ? void this.resetChallenge() : this.startTraining()),
    );
  }

  private async resumeChallenge(): Promise<void> {
    if (!this.daily) return;
    this.overlayAction.disabled = true;
    try {
      const view = await api.resume(this.daily.date, this.cubeMode);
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
      const view = await api.reset(this.daily.date, this.cubeMode);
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
    if (!this.daily || !this.isPlayingDaily()) return;
    this.pauseLocally();
    try {
      await api.pause(this.daily.date, this.cubeMode, this.moves, this.undoCount);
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
    if (this.playMode === 'training' && this.trainingStartedAt === 0) {
      this.trainingStartedAt = performance.now();
      this.statusEl.textContent = 'Resolvendo…';
      this.startTrainingTimer();
    }
    this.moves.push(move);
    this.undoStack.push(move);
    if (this.playMode === 'daily') this.dirty = true;
    this.engine.enqueue(move);
    haptic('move');
    this.updateHud();
  }

  private undo(): void {
    if (!this.input.enabled || this.solved || this.paused || this.submitting || this.undoStack.length === 0) return;
    const last = this.undoStack.pop()!;
    const inv = inverseMove(last);
    this.moves.push(inv);
    this.undoCount += 1;
    if (this.playMode === 'daily') this.dirty = true;
    this.engine.enqueue(inv);
    haptic('move');
    this.updateHud();
  }

  private onCubeIdle(): void {
    if (!this.input.enabled || this.solved || this.submitting) return;
    if (!this.engine.isSolved()) return;

    if (this.playMode === 'training') {
      this.finishTraining();
    } else {
      void this.submitSolution();
    }
  }

  private finishTraining(): void {
    this.solved = true;
    this.input.enabled = false;
    this.stopTimer();
    const totalMs = this.elapsedMs + (this.trainingStartedAt > 0 ? Math.round(performance.now() - this.trainingStartedAt) : 0);
    this.timerEl.textContent = formatTime(totalMs);
    this.statusEl.textContent = 'Treino concluído';
    this.updateHud();
    haptic('success');
    this.showOverlay(
      `Treino ${this.cubeMode} concluído!`,
      'Ótima resolução! Você pode embaralhar novamente para continuar praticando.',
      [
        { label: 'Tempo', value: formatTime(totalMs) },
        { label: 'Movimentos', value: String(this.moves.length) },
      ],
      'Novo embaralhamento',
      () => this.startTraining(),
      'Ver cubo',
      () => this.hideOverlay(),
    );
  }

  private async submitSolution(): Promise<void> {
    if (!this.daily || this.submitting) return;
    this.submitting = true;
    this.input.enabled = false;
    this.stopTimer();
    try {
      const res = await api.submit(this.daily.date, this.cubeMode, this.moves, this.undoCount);
      this.solved = true;
      this.dirty = false;
      this.undoCount = res.undo_count ?? this.undoCount;
      setClosingConfirmation(false);
      this.timerEl.textContent = formatTime(res.solve_time_ms);
      this.updateHud();
      haptic('success');
      this.showSolvedOverlay(res.solve_time_ms, res.move_count, res.daily_rank, this.undoCount);
    } catch (e) {
      this.input.enabled = true;
      this.startTimer();
      haptic('error');
      this.toast((e as Error).message);
    } finally {
      this.submitting = false;
    }
  }

  private showSolvedOverlay(timeMs: number, moveCount: number, dailyRank: number, undoCount = 0): void {
    const stats = [
      { label: 'Tempo', value: formatTime(timeMs) },
      { label: 'Movimentos', value: String(moveCount) },
      { label: 'Posição hoje', value: dailyRank > 0 ? `#${dailyRank}` : '—' },
    ];
    if (undoCount > 0) {
      stats.push({
        label: 'Desfazer (-50 pts/uso)',
        value: `${undoCount}× (-${undoCount * 50} pts)`,
      });
    }
    this.showOverlay(
      `Cubo ${this.cubeMode} resolvido!`,
      'Seu tempo já está no ranking da rodada. Os pontos são consolidados no rank geral quando o tempo zerar.',
      stats,
      'Ver ranking de hoje',
      () => {
        this.hideOverlay();
        this.board.open('daily', this.cubeMode);
      },
      'Ver cubo',
      () => this.hideOverlay(),
    );
  }

  private async syncIfDirty(): Promise<void> {
    if (this.playMode !== 'daily' || !this.dirty || !this.daily || this.solved || this.submitting) return;
    this.dirty = false;
    try {
      await api.sync(this.daily.date, this.cubeMode, this.moves, this.undoCount);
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
    if (!this.daily || !this.isPlayingDaily()) return;
    this.pauseLocally();
    this.dirty = false;
    void api.pause(this.daily.date, this.cubeMode, this.moves, this.undoCount, true).catch(() => {
      this.dirty = true;
    });
  }

  private updateHud(): void {
    this.movesEl.textContent = String(this.moves.length);
    this.undoBtn.disabled = !this.input.enabled || this.solved || this.paused || this.undoStack.length === 0;
    this.pauseBtn.disabled = !this.input.enabled || this.solved || this.paused || this.submitting;
  }

  private startTrainingTimer(): void {
    this.stopTimer();
    const tick = () => {
      if (this.solved || this.paused || this.playMode !== 'training') return;
      this.timerEl.textContent = formatTime(this.elapsedMs + (performance.now() - this.trainingStartedAt));
      this.timerRaf = requestAnimationFrame(tick);
    };
    this.timerRaf = requestAnimationFrame(tick);
  }

  private startTimer(): void {
    this.stopTimer();
    const tick = () => {
      if (this.solved || this.paused || this.playMode !== 'daily') return;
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
