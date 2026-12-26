import './styles.css';
import { api, ApiError, type DailyView } from './api';
import { initSound, onMuteChange, playSound, toggleMute } from './audio/sound';
import { CubeEngine, type FaceCompletedEvent } from './cube/CubeEngine';
import {
  type ActiveHintState,
  advanceHintState,
  computeHint,
  describeMovePt,
  getNextHintMove,
} from './cube/hints';
import { InputController } from './cube/InputController';
import {
  type TutorialLesson,
  getLessonsForMode,
  loadCompletedLessons,
  markLessonCompleted,
} from './cube/lessons';
import { type CubeMode, type CubeSize, generateLocalScramble, inverseMove } from './cube/notation';
import { haptic, initTelegram, setClosingConfirmation } from './telegram';
import { $, formatCountdown, formatDate, formatTime } from './ui/format';
import { refreshIcons } from './ui/icons';
import { LeaderboardView } from './ui/leaderboard';

const SYNC_INTERVAL_MS = 5000;
const VICTORY_OVERLAY_DELAY_MS = 680;
type PlayMode = 'daily' | 'training';
type Screen = 'home' | 'game';

const MODE_DESCRIPTIONS: Record<PlayMode, string> = {
  daily: 'Mesmo embaralhamento para todos hoje · dispute o melhor tempo e some pontos no ranking geral.',
  training: 'Treine no seu ritmo com dicas passo a passo, setas 3D no cubo e lições guiadas.',
};

function modeToSize(mode: CubeMode): CubeSize {
  return mode === '2x2' ? 2 : 3;
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => window.setTimeout(resolve, ms));
}

class App {
  private engine: CubeEngine;
  private input: InputController;
  private board = new LeaderboardView();

  private appEl = $('app');
  private timerEl = $('timer');
  private dayLabelEl = $('day-label');
  private statusEl = $('status-line');
  private movesEl = $('moves');
  private pauseBtn = $<HTMLButtonElement>('btn-pause');
  private undoBtn = $<HTMLButtonElement>('btn-undo');
  private scrambleBtn = $<HTMLButtonElement>('btn-scramble');
  private scrambleLabelEl = $('btn-scramble-label');
  private hintBtn = $<HTMLButtonElement>('btn-hint');
  private lessonsBtn = $<HTMLButtonElement>('btn-lessons');
  private boardBtn = $<HTMLButtonElement>('btn-board');

  // Hint panel elements
  private hintPanel = $('hint-panel');
  private hintStageBadge = $('hint-stage-badge');
  private hintStageName = $('hint-stage-name');
  private hintSummary = $('hint-summary');
  private hintNextMove = $('hint-next-move');
  private hintNextLabel = $('hint-next-label');
  private hintAlgStrip = $('hint-alg-strip');
  private hintStepBtn = $<HTMLButtonElement>('btn-hint-step');

  // Lessons sheet elements
  private lessonsOverlay = $('lessons-overlay');
  private lessonsKicker = $('lessons-kicker');
  private lessonsProgressText = $('lessons-progress-text');
  private lessonsListEl = $('lessons-list');

  // Home screen elements
  private homeModeDesc = $('home-mode-desc');
  private homeDailyPill = $('home-daily-pill');
  private homeDailyText = $('home-daily-text');
  private homePlayLabel = $('btn-home-play-label');

  // Overlays & banners
  private overlay = $('overlay');
  private overlayTitle = $('overlay-title');
  private overlayText = $('overlay-text');
  private overlayStats = $('overlay-stats');
  private overlayAction = $<HTMLButtonElement>('overlay-action');
  private overlaySecondary = $<HTMLButtonElement>('overlay-secondary');
  private overlayMenu = $<HTMLButtonElement>('overlay-menu');
  private infoOverlay = $('info-overlay');
  private faceBanner = $('face-banner');
  private faceBannerText = $('face-banner-text');
  private faceBannerCount = $('face-banner-count');
  private toastEl = $('toast');

  private screen: Screen = 'home';
  private cubeMode: CubeMode = '3x3';
  private playMode: PlayMode = 'daily';

  private daily: DailyView | null = null;
  private homeDailyCache = new Map<CubeMode, DailyView>();
  private moves: string[] = [];
  private undoStack: string[] = [];
  private undoCount = 0;
  private pendingUndoSounds = 0;
  private serverOffsetMs = 0;
  private elapsedMs = 0;
  private resumedAt = 0;
  private paused = false;
  private solved = false;
  private dirty = false;
  private submitting = false;
  private timerRaf = 0;
  private toastTimer = 0;
  private faceBannerTimer = 0;
  private victoryTimer = 0;
  private sessionGen = 0;
  private guardPushed = false;

  // Estado do modo treino, dicas e lições guiadas
  private trainingStartedAt = 0;
  private hintsEnabled = false;
  private activeHint: ActiveHintState | null = null;
  private activeLesson: TutorialLesson | null = null;
  private completedLessons = loadCompletedLessons();

  constructor() {
    const canvas = $<HTMLCanvasElement>('scene');
    this.engine = new CubeEngine(canvas, modeToSize(this.cubeMode));
    this.input = new InputController(canvas, this.engine);

    this.input.onMove = (move) => this.applyPlayerMove(move);
    this.engine.onTurnStart = (move) => this.onTurnStart(move);
    this.engine.onFaceCompleted = (ev) => this.onFaceCompleted(ev);
    this.engine.onIdle = () => this.onCubeIdle();

    // Sound toggle buttons (home + game)
    const soundBtns = [
      $<HTMLButtonElement>('btn-sound-home'),
      $<HTMLButtonElement>('btn-sound-game'),
    ];
    for (const btn of soundBtns) {
      btn.addEventListener('click', () => {
        toggleMute();
        haptic('select');
      });
    }
    onMuteChange((muted) => {
      for (const btn of soundBtns) {
        btn.setAttribute('aria-pressed', muted ? 'true' : 'false');
        btn.setAttribute('aria-label', muted ? 'Ativar sons' : 'Silenciar sons');
        btn.title = muted ? 'Som desligado' : 'Som ligado';
      }
    });

    // Home screen controls
    $('home-play-daily').addEventListener('click', () => this.selectHomePlayMode('daily'));
    $('home-play-training').addEventListener('click', () => this.selectHomePlayMode('training'));
    $('home-size-3x3').addEventListener('click', () => this.selectHomeCubeMode('3x3'));
    $('home-size-2x2').addEventListener('click', () => this.selectHomeCubeMode('2x2'));
    $('btn-home-play').addEventListener('click', () => {
      playSound('uiClick');
      haptic('select');
      void this.enterGame();
    });
    $('btn-home-board').addEventListener('click', () => {
      playSound('uiClick');
      this.board.open(undefined, this.cubeMode);
    });

    // Info / guide sheet
    $('btn-info').addEventListener('click', () => {
      playSound('uiClick');
      this.openInfoSheet();
    });
    $('btn-info-close').addEventListener('click', () => {
      playSound('uiBack');
      this.closeInfoSheet();
    });
    this.infoOverlay.addEventListener('click', (e) => {
      if (e.target === this.infoOverlay) {
        playSound('uiBack');
        this.closeInfoSheet();
      }
    });

    // Game HUD & toolbar controls
    $('btn-home').addEventListener('click', () => {
      playSound('uiBack');
      this.goHome();
    });
    this.pauseBtn.addEventListener('click', () => {
      playSound('uiClick');
      void this.pauseGame();
    });
    this.undoBtn.addEventListener('click', () => this.undo());
    this.scrambleBtn.addEventListener('click', () => {
      playSound('cubeScramble', { cubeSize: modeToSize(this.cubeMode) });
      if (this.activeLesson) {
        this.startLesson(this.activeLesson, false);
      } else {
        this.startTraining(false);
      }
    });
    this.hintBtn.addEventListener('click', () => this.toggleHints());
    this.lessonsBtn.addEventListener('click', () => {
      playSound('uiClick');
      this.openLessonsSheet();
    });
    $('btn-hint-focus').addEventListener('click', () => this.focusHintCamera());
    $('btn-hint-close').addEventListener('click', () => {
      playSound('uiBack');
      this.setHintsVisible(false);
    });
    this.hintStepBtn.addEventListener('click', () => this.executeHintStep());

    $('btn-lessons-close').addEventListener('click', () => {
      playSound('uiBack');
      this.closeLessonsSheet();
    });
    $('btn-lessons-free').addEventListener('click', () => {
      playSound('uiClick');
      this.closeLessonsSheet();
      this.startTraining(true);
    });
    this.lessonsOverlay.addEventListener('click', (e) => {
      if (e.target === this.lessonsOverlay) {
        playSound('uiBack');
        this.closeLessonsSheet();
      }
    });
    $('btn-camera').addEventListener('click', () => {
      playSound('cubeCamera');
      haptic('select');
      this.engine.resetCamera();
    });
    this.boardBtn.addEventListener('click', () => {
      playSound('uiClick');
      this.board.open(undefined, this.cubeMode);
    });

    $('play-daily').addEventListener('click', () => void this.setPlayMode('daily'));
    $('play-training').addEventListener('click', () => void this.setPlayMode('training'));
    $('size-3x3').addEventListener('click', () => void this.setCubeMode('3x3'));
    $('size-2x2').addEventListener('click', () => void this.setCubeMode('2x2'));

    this.overlayMenu.addEventListener('click', () => {
      playSound('uiBack');
      this.goHome();
    });

    window.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        if (this.lessonsOverlay.dataset.open === 'true') {
          playSound('uiBack');
          this.closeLessonsSheet();
        } else if (this.infoOverlay.dataset.open === 'true') {
          playSound('uiBack');
          this.closeInfoSheet();
        } else if (this.board.isOpen) {
          playSound('uiBack');
          this.board.close();
        }
      }
    });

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
    this.syncModeUI();
  }

  private isPlayingDaily(): boolean {
    return (
      this.screen === 'game' &&
      this.playMode === 'daily' &&
      Boolean(this.daily && this.daily.attempt && !this.solved && !this.paused && !this.submitting)
    );
  }

  async boot(): Promise<void> {
    initTelegram();
    initSound();
    this.showHomeScreen(true);
    void this.refreshHomeDailySummary();
  }

  // ---------- Navegação Home <-> Jogo ----------

  private showHomeScreen(initial = false): void {
    this.sessionGen++;
    window.clearTimeout(this.victoryTimer);
    this.stopTimer();
    this.hideOverlay();
    this.hideFaceBanner();
    this.closeLessonsSheet();
    this.clearHintSession();
    setClosingConfirmation(false);

    this.screen = 'home';
    this.appEl.dataset.screen = 'home';
    this.input.enabled = false;
    this.paused = false;
    this.solved = false;

    this.engine.reset();
    this.engine.setShowcaseMode(true);
    if (!initial) this.engine.pulsePop(0.92);
    this.syncModeUI();
    this.renderHomeDailyPill();
  }

  private goHome(): void {
    if (this.isPlayingDaily()) {
      this.pauseOnExit();
    }
    this.showHomeScreen(false);
    void this.refreshHomeDailySummary();
  }

  private async enterGame(): Promise<void> {
    this.sessionGen++;
    window.clearTimeout(this.victoryTimer);
    this.closeInfoSheet();
    this.screen = 'game';
    this.appEl.dataset.screen = 'game';
    this.engine.setShowcaseMode(false);
    this.syncModeUI();

    if (this.playMode === 'training') {
      this.startTraining(true);
    } else {
      await this.loadDailyMode();
    }
  }

  private selectHomePlayMode(mode: PlayMode): void {
    if (this.playMode === mode) return;
    playSound('uiToggle');
    haptic('select');
    this.playMode = mode;
    this.syncModeUI();
    this.renderHomeDailyPill();
    if (mode === 'daily') {
      void this.refreshHomeDailySummary();
    }
  }

  private selectHomeCubeMode(mode: CubeMode): void {
    if (this.cubeMode === mode) return;
    playSound('uiToggle');
    haptic('select');
    this.cubeMode = mode;
    this.engine.setSize(modeToSize(mode));
    this.syncModeUI();
    this.renderHomeDailyPill();
    if (this.playMode === 'daily') {
      void this.refreshHomeDailySummary();
    }
  }

  private syncModeUI(): void {
    // Home selectors
    $('home-play-daily').setAttribute('aria-pressed', this.playMode === 'daily' ? 'true' : 'false');
    $('home-play-training').setAttribute('aria-pressed', this.playMode === 'training' ? 'true' : 'false');
    $('home-size-3x3').setAttribute('aria-pressed', this.cubeMode === '3x3' ? 'true' : 'false');
    $('home-size-2x2').setAttribute('aria-pressed', this.cubeMode === '2x2' ? 'true' : 'false');
    this.homeModeDesc.textContent = MODE_DESCRIPTIONS[this.playMode];

    // Game HUD selectors
    const playDailyBtn = $('play-daily');
    const playTrainingBtn = $('play-training');
    const size3Btn = $('size-3x3');
    const size2Btn = $('size-2x2');
    playDailyBtn.classList.toggle('active', this.playMode === 'daily');
    playDailyBtn.setAttribute('aria-pressed', this.playMode === 'daily' ? 'true' : 'false');
    playTrainingBtn.classList.toggle('active', this.playMode === 'training');
    playTrainingBtn.setAttribute('aria-pressed', this.playMode === 'training' ? 'true' : 'false');
    size3Btn.classList.toggle('active', this.cubeMode === '3x3');
    size3Btn.setAttribute('aria-pressed', this.cubeMode === '3x3' ? 'true' : 'false');
    size2Btn.classList.toggle('active', this.cubeMode === '2x2');
    size2Btn.setAttribute('aria-pressed', this.cubeMode === '2x2' ? 'true' : 'false');
    const isTraining = this.playMode === 'training';
    this.scrambleBtn.classList.toggle('hidden', !isTraining);
    this.hintBtn.classList.toggle('hidden', !isTraining);
    this.lessonsBtn.classList.toggle('hidden', !isTraining);
    this.pauseBtn.classList.toggle('hidden', isTraining);
    this.boardBtn.classList.toggle('hidden', isTraining);
    this.scrambleLabelEl.textContent = this.activeLesson ? 'Reiniciar' : 'Embaralhar';
    this.lessonsBtn.classList.toggle('active', Boolean(isTraining && this.activeLesson));
    this.syncHintButtonState();

    this.updateHomePlayButton();
  }

  private updateHomePlayButton(): void {
    if (this.playMode === 'training') {
      this.homePlayLabel.textContent = `Iniciar Treino ${this.cubeMode}`;
      return;
    }
    const cached = this.homeDailyCache.get(this.cubeMode);
    if (cached?.attempt?.solved) {
      this.homePlayLabel.textContent = `Ver Resultado ${this.cubeMode}`;
    } else if (cached?.attempt) {
      this.homePlayLabel.textContent = `Continuar Desafio ${this.cubeMode}`;
    } else {
      this.homePlayLabel.textContent = `Jogar Desafio ${this.cubeMode}`;
    }
  }

  private async refreshHomeDailySummary(): Promise<void> {
    const mode = this.cubeMode;
    try {
      const view = await api.daily(mode);
      this.homeDailyCache.set(mode, view);
      if (this.screen === 'home' && this.cubeMode === mode) {
        this.updateHomePlayButton();
        this.renderHomeDailyPill();
      }
    } catch {
      // Sem backend / auth local — mantém home limpa sem erro intrusivo
      if (this.screen === 'home' && this.cubeMode === mode) {
        this.renderHomeDailyPill();
      }
    }
  }

  private renderHomeDailyPill(): void {
    if (this.playMode !== 'daily') {
      this.homeDailyPill.dataset.visible = 'false';
      return;
    }
    const view = this.homeDailyCache.get(this.cubeMode);
    if (!view) {
      this.homeDailyPill.dataset.visible = 'false';
      return;
    }

    const resetIn = formatCountdown(view.ends_at - view.server_now);
    if (view.attempt?.solved) {
      const t = formatTime(view.attempt.solve_time_ms ?? 0);
      const rank = view.daily_rank > 0 ? ` · #${view.daily_rank} hoje` : '';
      this.homeDailyText.textContent = `Resolvido em ${t}${rank} · novo em ${resetIn}`;
    } else if (view.attempt) {
      this.homeDailyText.textContent = `Em andamento (${formatTime(view.attempt.elapsed_ms)}) · ${view.attempt.moves.length} mov.`;
    } else {
      this.homeDailyText.textContent = `${view.solved_count}/${view.players} resolveram hoje · reset em ${resetIn}`;
    }
    this.homeDailyPill.dataset.visible = 'true';
  }

  private openInfoSheet(): void {
    this.infoOverlay.dataset.open = 'true';
    this.infoOverlay.setAttribute('aria-hidden', 'false');
  }

  private closeInfoSheet(): void {
    this.infoOverlay.dataset.open = 'false';
    this.infoOverlay.setAttribute('aria-hidden', 'true');
  }

  // ---------- Troca de modo dentro da partida ----------

  private async setPlayMode(mode: PlayMode): Promise<void> {
    if (this.playMode === mode) return;
    playSound('uiToggle');
    haptic('select');
    if (this.isPlayingDaily()) this.pauseOnExit();
    this.playMode = mode;
    this.syncModeUI();

    if (mode === 'training') {
      this.startTraining(true);
    } else {
      await this.loadDailyMode();
    }
  }

  private async setCubeMode(mode: CubeMode): Promise<void> {
    if (this.cubeMode === mode) return;
    playSound('uiToggle');
    haptic('select');
    if (this.isPlayingDaily()) this.pauseOnExit();
    this.cubeMode = mode;
    this.syncModeUI();

    this.engine.setSize(modeToSize(mode));
    if (this.playMode === 'training') {
      this.startTraining(true);
    } else {
      await this.loadDailyMode();
    }
  }

  // ---------- Modo Treino ----------

  private startTraining(playScrambleSound = true): void {
    this.sessionGen++;
    window.clearTimeout(this.victoryTimer);
    this.stopTimer();
    this.hideOverlay();
    this.hideFaceBanner();
    this.closeLessonsSheet();
    setClosingConfirmation(false);

    this.activeLesson = null;
    this.activeHint = null;

    const size = modeToSize(this.cubeMode);
    const scramble = generateLocalScramble(size);
    this.moves = [];
    this.undoStack = [];
    this.undoCount = 0;
    this.pendingUndoSounds = 0;
    this.solved = false;
    this.paused = false;
    this.dirty = false;
    this.trainingStartedAt = 0;
    this.elapsedMs = 0;

    this.engine.reset();
    this.engine.applyInstant(scramble);
    this.engine.pulsePop(0.88);
    if (playScrambleSound) {
      playSound('cubeScramble', { cubeSize: size });
    }
    this.input.enabled = true;

    this.dayLabelEl.textContent = `Treino ${this.cubeMode}`;
    this.statusEl.textContent = 'Gire para iniciar';
    this.timerEl.textContent = formatTime(0);
    this.syncModeUI();
    this.updateHud();

    if (this.hintsEnabled) {
      this.recomputeHint();
    } else {
      this.renderHintPanel();
    }
  }

  // ---------- Dicas em Tempo Real & Tutorial Guiado ----------

  private isHintPanelActive(): boolean {
    return this.screen === 'game' && this.playMode === 'training' && this.hintsEnabled && !this.solved;
  }

  private clearHintSession(): void {
    this.activeLesson = null;
    this.activeHint = null;
    this.hintPanel.dataset.visible = 'false';
    this.engine.clearHintVisuals();
    this.engine.setGameViewShift(0);
    this.syncHintButtonState();
  }

  private syncHintButtonState(): void {
    const active = this.playMode === 'training' && this.hintsEnabled;
    this.hintBtn.classList.toggle('active', active);
    this.hintBtn.setAttribute('aria-pressed', active ? 'true' : 'false');
  }

  private toggleHints(): void {
    if (this.playMode !== 'training') return;
    playSound('uiToggle');
    haptic('select');
    this.setHintsVisible(!this.hintsEnabled);
  }

  private setHintsVisible(visible: boolean): void {
    this.hintsEnabled = visible;
    this.syncHintButtonState();
    if (visible && !this.solved) {
      this.recomputeHint();
    } else {
      this.activeHint = null;
      this.renderHintPanel();
    }
  }

  private recomputeHint(): void {
    if (!this.isHintPanelActive()) {
      this.renderHintPanel();
      return;
    }
    const sim = this.engine.getSimCube();
    this.activeHint = {
      plan: computeHint(sim),
      stepIndex: 0,
      halfDoubleRemaining: null,
    };
    this.renderHintPanel();
  }

  private renderHintPanel(): void {
    if (!this.isHintPanelActive() || !this.activeHint || this.activeHint.plan.solved) {
      this.hintPanel.dataset.visible = 'false';
      this.engine.clearHintVisuals();
      this.engine.setGameViewShift(0);
      return;
    }

    const { plan, stepIndex, halfDoubleRemaining } = this.activeHint;
    const nextMove = getNextHintMove(this.activeHint);

    this.hintPanel.dataset.lesson = this.activeLesson ? 'true' : 'false';
    if (this.activeLesson) {
      const total = getLessonsForMode(this.cubeMode).length;
      this.hintStageBadge.textContent = `LIÇÃO ${this.activeLesson.number}/${total}`;
      this.hintStageName.textContent = this.activeLesson.title;
      this.hintSummary.textContent =
        this.moves.length === 0 ? this.activeLesson.tipText : plan.summary;
    } else {
      this.hintStageBadge.textContent = `ETAPA ${plan.stageIndex}/${plan.totalStages}`;
      this.hintStageName.textContent = plan.algorithmName ? `${plan.stageName} · ${plan.algorithmName}` : plan.stageName;
      this.hintSummary.textContent = plan.summary;
    }

    if (nextMove) {
      this.hintNextMove.textContent = nextMove;
      this.hintNextMove.classList.toggle('is-double', nextMove.endsWith('2'));
      this.hintNextLabel.textContent = halfDoubleRemaining
        ? `${describeMovePt(nextMove)} (2º giro)`
        : describeMovePt(nextMove);
      this.hintStepBtn.disabled = !this.input.enabled || this.solved || this.paused;
    }

    this.hintAlgStrip.innerHTML = plan.moves
      .map((m, idx) => {
        const cls = idx < stepIndex ? 'done' : idx === stepIndex ? 'current' : '';
        return `<span class="hint-alg-token ${cls}">${m}</span>`;
      })
      .join('');

    this.hintPanel.dataset.visible = 'true';
    this.engine.setHighlightedCubies(plan.highlightHomeKeys);
    this.engine.setHintMove(nextMove);
    this.engine.setGameViewShift(46);
  }

  private executeHintStep(): void {
    if (!this.input.enabled || this.solved || this.paused || this.playMode !== 'training') return;
    if (this.engine.busy) return;
    const next = getNextHintMove(this.activeHint);
    if (!next) return;
    this.applyPlayerMove(next);
  }

  private focusHintCamera(): void {
    playSound('cubeCamera');
    haptic('select');
    const face = this.activeHint?.plan.focusFace ?? this.activeLesson?.focusFace ?? 'U';
    this.engine.focusFace(face);
  }

  private openLessonsSheet(): void {
    this.renderLessonsList();
    this.lessonsOverlay.dataset.open = 'true';
    this.lessonsOverlay.setAttribute('aria-hidden', 'false');
  }

  private closeLessonsSheet(): void {
    this.lessonsOverlay.dataset.open = 'false';
    this.lessonsOverlay.setAttribute('aria-hidden', 'true');
  }

  private renderLessonsList(): void {
    const lessons = getLessonsForMode(this.cubeMode);
    const doneCount = lessons.filter((l) => this.completedLessons.has(l.id)).length;
    this.lessonsKicker.textContent = `Tutorial Guiado · ${this.cubeMode}`;
    this.lessonsProgressText.textContent = `${doneCount}/${lessons.length} concluídas`;

    this.lessonsListEl.innerHTML = lessons
      .map((lesson) => {
        const isDone = this.completedLessons.has(lesson.id);
        const isActive = this.activeLesson?.id === lesson.id;
        const badge = isDone ? '<i data-lucide="check"></i>' : String(lesson.number);
        return `<button type="button" class="lesson-item ${isDone ? 'completed' : ''} ${isActive ? 'active' : ''}" data-lesson-id="${lesson.id}">
          <span class="lesson-num mono">${badge}</span>
          <span class="lesson-copy">
            <span class="lesson-title">${lesson.title}</span>
            <span class="lesson-sub">${lesson.subtitle}</span>
          </span>
          <span class="lesson-arrow"><i data-lucide="chevron-right"></i></span>
        </button>`;
      })
      .join('');

    this.lessonsListEl.querySelectorAll<HTMLButtonElement>('.lesson-item').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = btn.dataset.lessonId;
        const lesson = lessons.find((l) => l.id === id);
        if (!lesson) return;
        playSound('uiClick');
        haptic('select');
        this.closeLessonsSheet();
        this.startLesson(lesson, true);
      });
    });

    refreshIcons();
  }

  private startLesson(lesson: TutorialLesson, playScrambleSound = true): void {
    this.sessionGen++;
    window.clearTimeout(this.victoryTimer);
    this.stopTimer();
    this.hideOverlay();
    this.hideFaceBanner();
    setClosingConfirmation(false);

    this.activeLesson = lesson;
    this.hintsEnabled = true;
    this.activeHint = null;
    this.moves = [];
    this.undoStack = [];
    this.undoCount = 0;
    this.pendingUndoSounds = 0;
    this.solved = false;
    this.paused = false;
    this.dirty = false;
    this.trainingStartedAt = 0;
    this.elapsedMs = 0;

    const size = modeToSize(this.cubeMode);
    this.engine.reset();
    this.engine.applyInstant(lesson.setupMoves);
    this.engine.pulsePop(0.88);
    this.engine.focusFace(lesson.focusFace);
    if (playScrambleSound) {
      playSound('cubeScramble', { cubeSize: size });
    }
    this.input.enabled = true;

    const total = getLessonsForMode(this.cubeMode).length;
    this.dayLabelEl.textContent = `Lição ${lesson.number}/${total}`;
    this.statusEl.textContent = lesson.title;
    this.timerEl.textContent = formatTime(0);
    this.syncModeUI();
    this.updateHud();
    this.recomputeHint();
  }

  private finishLesson(lesson: TutorialLesson): void {
    const gen = this.sessionGen;
    this.solved = true;
    this.input.enabled = false;
    this.stopTimer();
    this.hideFaceBanner();
    this.hintPanel.dataset.visible = 'false';
    this.engine.clearHintVisuals();
    this.engine.setGameViewShift(0);
    this.completedLessons = markLessonCompleted(lesson.id);

    const totalMs =
      this.elapsedMs + (this.trainingStartedAt > 0 ? Math.round(performance.now() - this.trainingStartedAt) : 0);
    this.timerEl.textContent = formatTime(totalMs);
    this.statusEl.textContent = 'Lição concluída!';
    this.updateHud();
    playSound('cubeSolved');
    haptic('success');
    this.engine.triggerSolvedCelebration();

    const modeLessons = getLessonsForMode(this.cubeMode);
    const nextLesson = modeLessons.find((l) => l.number === lesson.number + 1);

    this.victoryTimer = window.setTimeout(() => {
      if (gen !== this.sessionGen || this.screen !== 'game') return;
      this.showOverlay(
        `Lição ${lesson.number} concluída!`,
        nextLesson
          ? `${lesson.goalText} Pronto para avançar para "${nextLesson.title}"?`
          : `Você completou todas as lições do ${this.cubeMode}! Agora experimente o Treino Livre ou o Desafio Diário.`,
        [
          { label: 'Movimentos', value: String(this.moves.length) },
          {
            label: 'Progresso',
            value: `${modeLessons.filter((l) => this.completedLessons.has(l.id)).length}/${modeLessons.length}`,
          },
        ],
        nextLesson ? `Próxima: ${nextLesson.title}` : 'Ir para Treino Livre',
        () => (nextLesson ? this.startLesson(nextLesson, true) : this.startTraining(true)),
        'Repetir lição',
        () => this.startLesson(lesson, true),
        true,
      );
    }, VICTORY_OVERLAY_DELAY_MS);
  }

  // ---------- Modo Diário ----------

  private async loadDailyMode(): Promise<void> {
    const targetMode = this.cubeMode;
    const gen = ++this.sessionGen;
    window.clearTimeout(this.victoryTimer);
    this.stopTimer();
    this.hideFaceBanner();
    this.closeLessonsSheet();
    this.clearHintSession();
    this.input.enabled = false;
    this.dayLabelEl.textContent = `Desafio ${targetMode}`;
    this.statusEl.textContent = 'Carregando…';
    try {
      const view = await api.daily(targetMode);
      if (this.screen !== 'game' || this.playMode !== 'daily' || this.cubeMode !== targetMode || gen !== this.sessionGen) {
        return;
      }
      this.homeDailyCache.set(targetMode, view);
      this.loadDaily(view);
    } catch (e) {
      if (this.screen !== 'game' || this.playMode !== 'daily' || this.cubeMode !== targetMode || gen !== this.sessionGen) {
        return;
      }
      playSound('uiError');
      const msg =
        e instanceof ApiError && e.status === 401
          ? 'Abra este jogo pelo bot do Telegram (ou use ?dev=1 em modo DEV).'
          : (e as Error).message;
      this.showOverlay(
        'Não foi possível conectar',
        msg,
        [],
        'Tentar novamente',
        () => {
          this.hideOverlay();
          void this.loadDailyMode();
        },
        'Jogar modo Treino',
        () => void this.setPlayMode('training'),
        true,
      );
    }
  }

  private loadDaily(view: DailyView): void {
    this.daily = view;
    this.homeDailyCache.set(view.mode, view);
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
      this.pendingUndoSounds = 0;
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
        true,
      );
      return;
    }

    this.applyAttempt(view);
  }

  private async startChallenge(): Promise<void> {
    this.overlayAction.disabled = true;
    try {
      const view = await api.start(this.cubeMode);
      playSound('cubeScramble', { cubeSize: modeToSize(this.cubeMode) });
      this.hideOverlay();
      this.loadDaily(view);
    } catch (e) {
      playSound('uiError');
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
    this.pendingUndoSounds = 0;
    this.elapsedMs = attempt.elapsed_ms;
    this.resumedAt = attempt.resumed_at;
    this.paused = attempt.paused;
    this.solved = attempt.solved;
    this.dirty = false;

    this.engine.reset();
    if (view.scramble) this.engine.applyInstant(view.scramble);
    if (this.moves.length > 0) this.engine.applyInstant(this.moves);
    this.engine.pulsePop(0.9);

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
      () => (isDaily ? void this.resetChallenge() : this.startTraining(true)),
      true,
    );
  }

  private async resumeChallenge(): Promise<void> {
    if (!this.daily) return;
    this.overlayAction.disabled = true;
    try {
      const view = await api.resume(this.daily.date, this.cubeMode);
      this.loadDaily(view);
    } catch (e) {
      playSound('uiError');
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
      playSound('cubeScramble', { cubeSize: modeToSize(this.cubeMode) });
      this.loadDaily(view);
    } catch (e) {
      playSound('uiError');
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
      'Voltar ao menu',
      () => this.goHome(),
    );
  }

  // ---------- Jogadas, Sons e Efeitos ----------

  private onTurnStart(move: string): void {
    const cubeSize = modeToSize(this.cubeMode);
    if (this.pendingUndoSounds > 0) {
      this.pendingUndoSounds--;
      playSound('cubeUndo', { cubeSize });
      return;
    }
    playSound('cubeTurn', {
      cubeSize,
      isDouble: move.endsWith('2'),
      isWide: /^[udrlfb]/.test(move),
    });
  }

  private onFaceCompleted(ev: FaceCompletedEvent): void {
    if (this.screen !== 'game' || this.solved) return;
    playSound('faceComplete', { level: ev.completedCount });
    haptic('face');
    this.showFaceBanner(ev);
  }

  private showFaceBanner(ev: FaceCompletedEvent): void {
    this.faceBanner.style.setProperty('--face-color', ev.cssColor);
    this.faceBannerText.textContent = `Face ${ev.faceName} completa!`;
    this.faceBannerCount.textContent = `${ev.completedCount}/6`;
    this.faceBanner.dataset.visible = 'true';
    window.clearTimeout(this.faceBannerTimer);
    this.faceBannerTimer = window.setTimeout(() => {
      this.faceBanner.dataset.visible = 'false';
    }, 1850);
  }

  private hideFaceBanner(): void {
    window.clearTimeout(this.faceBannerTimer);
    this.faceBanner.dataset.visible = 'false';
  }

  private bumpMovesCounter(): void {
    this.movesEl.classList.remove('bump');
    void this.movesEl.offsetWidth;
    this.movesEl.classList.add('bump');
  }

  private applyPlayerMove(move: string): void {
    if (!this.input.enabled || this.solved || this.submitting) return;
    if (this.playMode === 'training' && this.trainingStartedAt === 0) {
      this.trainingStartedAt = performance.now();
      if (!this.activeLesson) {
        this.statusEl.textContent = 'Resolvendo…';
      }
      this.startTrainingTimer();
    }
    this.moves.push(move);
    this.undoStack.push(move);
    if (this.playMode === 'daily') this.dirty = true;
    this.engine.enqueue(move);
    haptic('move');
    this.updateHud();
    this.bumpMovesCounter();

    if (this.isHintPanelActive()) {
      const sim = this.engine.getSimCube();
      if (this.activeLesson?.isCompleted(sim)) {
        this.engine.clearHintVisuals();
      } else {
        this.activeHint = advanceHintState(this.activeHint, move, sim);
        this.renderHintPanel();
      }
    }
  }

  private undo(): void {
    if (!this.input.enabled || this.solved || this.paused || this.submitting || this.undoStack.length === 0) return;
    const last = this.undoStack.pop()!;
    const inv = inverseMove(last);
    this.moves.push(inv);
    this.undoCount += 1;
    this.pendingUndoSounds += 1;
    if (this.playMode === 'daily') this.dirty = true;
    this.engine.enqueue(inv);
    haptic('move');
    this.updateHud();
    this.bumpMovesCounter();

    if (this.isHintPanelActive()) {
      this.recomputeHint();
    }
  }

  private onCubeIdle(): void {
    if (this.screen !== 'game' || !this.input.enabled || this.solved || this.submitting) return;

    if (this.playMode === 'training' && this.activeLesson) {
      if (this.activeLesson.isCompleted(this.engine.getSimCube())) {
        this.finishLesson(this.activeLesson);
      }
      return;
    }

    if (!this.engine.isSolved()) return;

    if (this.playMode === 'training') {
      this.finishTraining();
    } else {
      void this.submitSolution();
    }
  }

  private finishTraining(): void {
    const gen = this.sessionGen;
    this.solved = true;
    this.input.enabled = false;
    this.stopTimer();
    this.hideFaceBanner();
    this.hintPanel.dataset.visible = 'false';
    this.engine.clearHintVisuals();
    this.engine.setGameViewShift(0);
    const totalMs =
      this.elapsedMs + (this.trainingStartedAt > 0 ? Math.round(performance.now() - this.trainingStartedAt) : 0);
    this.timerEl.textContent = formatTime(totalMs);
    this.statusEl.textContent = 'Treino concluído!';
    this.updateHud();
    playSound('cubeSolved');
    haptic('success');

    this.victoryTimer = window.setTimeout(() => {
      if (gen !== this.sessionGen || this.screen !== 'game') return;
      this.showOverlay(
        `Treino ${this.cubeMode} concluído!`,
        'Ótima resolução! Você pode embaralhar novamente para continuar praticando.',
        [
          { label: 'Tempo', value: formatTime(totalMs) },
          { label: 'Movimentos', value: String(this.moves.length) },
        ],
        'Novo embaralhamento',
        () => this.startTraining(true),
        'Ver cubo',
        () => this.hideOverlay(),
        true,
      );
    }, VICTORY_OVERLAY_DELAY_MS);
  }

  private async submitSolution(): Promise<void> {
    if (!this.daily || this.submitting) return;
    const gen = this.sessionGen;
    this.submitting = true;
    this.input.enabled = false;
    this.stopTimer();
    this.hideFaceBanner();
    playSound('cubeSolved');
    haptic('success');

    try {
      const [res] = await Promise.all([
        api.submit(this.daily.date, this.cubeMode, this.moves, this.undoCount),
        delay(VICTORY_OVERLAY_DELAY_MS),
      ]);
      if (gen !== this.sessionGen) return;
      this.solved = true;
      this.dirty = false;
      this.undoCount = res.undo_count ?? this.undoCount;
      setClosingConfirmation(false);
      this.timerEl.textContent = formatTime(res.solve_time_ms);
      this.updateHud();
      this.showSolvedOverlay(res.solve_time_ms, res.move_count, res.daily_rank, this.undoCount);
    } catch (e) {
      if (gen !== this.sessionGen) return;
      this.input.enabled = true;
      this.startTimer();
      playSound('uiError');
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
      true,
    );
  }

  private async syncIfDirty(): Promise<void> {
    if (this.screen !== 'game' || this.playMode !== 'daily' || !this.dirty || !this.daily || this.solved || this.submitting) {
      return;
    }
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
      if (this.solved || this.paused || this.playMode !== 'training' || this.screen !== 'game') return;
      this.timerEl.textContent = formatTime(this.elapsedMs + (performance.now() - this.trainingStartedAt));
      this.timerRaf = requestAnimationFrame(tick);
    };
    this.timerRaf = requestAnimationFrame(tick);
  }

  private startTimer(): void {
    this.stopTimer();
    const tick = () => {
      if (this.solved || this.paused || this.playMode !== 'daily' || this.screen !== 'game') return;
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
    showMenuBtn = false,
  ): void {
    this.overlayTitle.textContent = title;
    this.overlayText.textContent = text;
    this.overlayStats.innerHTML = stats
      .map((s) => `<div class="stat"><span>${s.label}</span><strong>${s.value}</strong></div>`)
      .join('');
    this.overlayStats.classList.toggle('hidden', stats.length === 0);
    this.overlayAction.textContent = actionLabel;
    this.overlayAction.onclick = () => {
      playSound('uiClick');
      onAction();
    };
    if (secondaryLabel && onSecondary) {
      this.overlaySecondary.textContent = secondaryLabel;
      this.overlaySecondary.onclick = () => {
        playSound('uiClick');
        onSecondary();
      };
      this.overlaySecondary.classList.remove('hidden');
    } else {
      this.overlaySecondary.classList.add('hidden');
    }
    this.overlayMenu.classList.toggle('hidden', !showMenuBtn);
    this.overlay.dataset.open = 'true';
    this.overlay.setAttribute('aria-hidden', 'false');
  }

  private hideOverlay(): void {
    this.overlay.dataset.open = 'false';
    this.overlay.setAttribute('aria-hidden', 'true');
  }

  private toast(msg: string): void {
    this.toastEl.textContent = msg;
    this.toastEl.dataset.visible = 'true';
    window.clearTimeout(this.toastTimer);
    this.toastTimer = window.setTimeout(() => {
      this.toastEl.dataset.visible = 'false';
    }, 3200);
  }
}

void new App().boot();
