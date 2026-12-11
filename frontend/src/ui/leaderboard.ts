import { api, devUserId, type Leaderboard } from '../api';
import { myUserId } from '../telegram';
import { $, escapeHtml, formatTime } from './format';

type Tab = 'daily' | 'global';

/** Drawer com o ranking do dia (tempo) e o ranking geral (pontos acumulados). */
export class LeaderboardView {
  private tab: Tab = 'daily';
  private drawer = $('board');
  private list = $('board-list');
  private footer = $('board-footer');
  private me = myUserId() ?? devUserId;

  constructor() {
    $('board-close').addEventListener('click', () => this.close());
    this.drawer.querySelectorAll<HTMLButtonElement>('.tab').forEach((btn) =>
      btn.addEventListener('click', () => {
        this.tab = btn.dataset.tab as Tab;
        this.drawer.querySelectorAll('.tab').forEach((b) => b.classList.toggle('active', b === btn));
        void this.load();
      }),
    );
  }

  get isOpen(): boolean {
    return !this.drawer.classList.contains('hidden');
  }

  open(tab?: Tab): void {
    if (tab) {
      this.tab = tab;
      this.drawer.querySelectorAll<HTMLElement>('.tab').forEach((b) => b.classList.toggle('active', b.dataset.tab === tab));
    }
    this.drawer.classList.remove('hidden');
    this.drawer.setAttribute('aria-hidden', 'false');
    void this.load();
  }

  close(): void {
    this.drawer.classList.add('hidden');
    this.drawer.setAttribute('aria-hidden', 'true');
  }

  private async load(): Promise<void> {
    const tab = this.tab;
    this.list.innerHTML = '<li class="empty">Carregando…</li>';
    this.footer.textContent = '';
    try {
      const board = tab === 'daily' ? await api.dailyBoard() : await api.globalBoard();
      if (tab === this.tab) this.render(board, tab);
    } catch (e) {
      this.list.innerHTML = `<li class="empty">Erro ao carregar: ${escapeHtml(String((e as Error).message))}</li>`;
    }
  }

  private render(board: Leaderboard, tab: Tab): void {
    if (board.entries.length === 0) {
      this.list.innerHTML =
        tab === 'daily'
          ? '<li class="empty">Ninguém resolveu hoje ainda. Seja o primeiro!</li>'
          : '<li class="empty">O ranking geral é atualizado na virada do dia.</li>';
    } else {
      const medal = (r: number) => (r === 1 ? '🥇' : r === 2 ? '🥈' : r === 3 ? '🥉' : `${r}`);
      this.list.innerHTML = board.entries
        .map((e) => {
          const value =
            tab === 'daily'
              ? `<span class="mono">${formatTime(e.solve_time_ms ?? 0)}</span><small>${e.move_count} mov.</small>`
              : `<span class="mono">${(e.points ?? 0).toLocaleString('pt-BR')}</span><small>${e.solved_count ?? 0} resolvidos</small>`;
          return `<li class="${e.user_id === this.me ? 'me' : ''}">
            <span class="rank">${medal(e.rank)}</span>
            <span class="name">${escapeHtml(e.name)}</span>
            <span class="value">${value}</span>
          </li>`;
        })
        .join('');
    }
    this.footer.textContent = board.my_rank
      ? `Sua posição: #${board.my_rank}`
      : tab === 'daily'
        ? 'Resolva o cubo para entrar no ranking de hoje.'
        : 'Jogue um desafio para entrar no ranking geral.';
  }
}
