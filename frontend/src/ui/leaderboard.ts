import { api, devUserId, type Leaderboard } from '../api';
import { playSound } from '../audio/sound';
import type { CubeMode } from '../cube/notation';
import { myUserId } from '../telegram';
import { $, escapeHtml, formatTime } from './format';

type Tab = 'daily' | 'global';

/** Drawer com o ranking do dia (tempo) e o ranking geral (pontos acumulados) por modalidade. */
export class LeaderboardView {
  private tab: Tab = 'daily';
  private mode: CubeMode = '3x3';
  private drawer = $('board');
  private list = $('board-list');
  private footer = $('board-footer');
  private me = myUserId() ?? devUserId;

  constructor() {
    $('board-close').addEventListener('click', () => {
      playSound('uiBack');
      this.close();
    });
    this.drawer.querySelectorAll<HTMLButtonElement>('.tab').forEach((btn) =>
      btn.addEventListener('click', () => {
        if (this.tab === btn.dataset.tab) return;
        playSound('uiToggle');
        this.tab = btn.dataset.tab as Tab;
        this.drawer.querySelectorAll('.tab').forEach((b) => b.classList.toggle('active', b === btn));
        void this.load();
      }),
    );
    this.drawer.querySelectorAll<HTMLButtonElement>('.board-mode').forEach((btn) =>
      btn.addEventListener('click', () => {
        if (this.mode === btn.dataset.mode) return;
        playSound('uiToggle');
        this.mode = btn.dataset.mode as CubeMode;
        this.syncModePills();
        void this.load();
      }),
    );
  }

  get isOpen(): boolean {
    return this.drawer.dataset.open === 'true';
  }

  private syncModePills(): void {
    this.drawer.querySelectorAll<HTMLElement>('.board-mode').forEach((b) => {
      b.classList.toggle('active', b.dataset.mode === this.mode);
    });
  }

  open(tab?: Tab, mode?: CubeMode): void {
    if (tab) {
      this.tab = tab;
      this.drawer.querySelectorAll<HTMLElement>('.tab').forEach((b) => b.classList.toggle('active', b.dataset.tab === tab));
    }
    if (mode) {
      this.mode = mode;
      this.syncModePills();
    }
    this.drawer.dataset.open = 'true';
    this.drawer.setAttribute('aria-hidden', 'false');
    void this.load();
  }

  close(): void {
    this.drawer.dataset.open = 'false';
    this.drawer.setAttribute('aria-hidden', 'true');
  }

  private async load(): Promise<void> {
    const tab = this.tab;
    const mode = this.mode;
    this.list.innerHTML = '<li class="empty">Carregando…</li>';
    this.footer.textContent = '';
    try {
      const board = tab === 'daily' ? await api.dailyBoard(mode) : await api.globalBoard(mode);
      if (tab === this.tab && mode === this.mode) this.render(board, tab);
    } catch (e) {
      this.list.innerHTML = `<li class="empty">Erro ao carregar: ${escapeHtml(String((e as Error).message))}</li>`;
    }
  }

  private render(board: Leaderboard, tab: Tab): void {
    if (board.entries.length === 0) {
      this.list.innerHTML =
        tab === 'daily'
          ? `<li class="empty">Ninguém resolveu o ${board.mode} hoje ainda. Seja o primeiro!</li>`
          : `<li class="empty">O ranking geral (${board.mode}) é atualizado na virada do dia.</li>`;
    } else {
      const medal = (r: number) => (r === 1 ? '🥇' : r === 2 ? '🥈' : r === 3 ? '🥉' : `${r}`);
      this.list.innerHTML = board.entries
        .map((e, idx) => {
          const value =
            tab === 'daily'
              ? `<span class="mono">${formatTime(e.solve_time_ms ?? 0)}</span><small>${e.move_count} mov.</small>`
              : `<span class="mono">${(e.points ?? 0).toLocaleString('pt-BR')}</span><small>${e.solved_count ?? 0} resolvidos</small>`;
          const delay = Math.min(idx * 28, 280);
          return `<li class="${e.user_id === this.me ? 'me' : ''}" style="--row-delay: ${delay}ms">
            <span class="rank">${medal(e.rank)}</span>
            <span class="name">${escapeHtml(e.name)}</span>
            <span class="value">${value}</span>
          </li>`;
        })
        .join('');
    }
    this.footer.textContent = board.my_rank
      ? `Sua posição (${board.mode}): #${board.my_rank}`
      : tab === 'daily'
        ? `Resolva o ${board.mode} para entrar no ranking de hoje.`
        : `Jogue um desafio ${board.mode} para entrar no ranking geral.`;
  }
}
