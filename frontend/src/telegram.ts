// Tipagem mínima do SDK de Mini Apps (https://core.telegram.org/bots/webapps).

interface TelegramHaptic {
  impactOccurred(style: 'light' | 'medium' | 'heavy' | 'rigid' | 'soft'): void;
  notificationOccurred(type: 'error' | 'success' | 'warning'): void;
  selectionChanged(): void;
}

interface TelegramWebApp {
  initData: string;
  initDataUnsafe: { user?: { id: number; first_name: string; username?: string } };
  version: string;
  colorScheme: 'light' | 'dark';
  themeParams: Record<string, string>;
  HapticFeedback?: TelegramHaptic;
  ready(): void;
  expand(): void;
  close(): void;
  isVersionAtLeast(v: string): boolean;
  disableVerticalSwipes?(): void;
  enableClosingConfirmation?(): void;
  disableClosingConfirmation?(): void;
  setHeaderColor?(color: string): void;
  setBackgroundColor?(color: string): void;
  onEvent(event: string, cb: () => void): void;
}

declare global {
  interface Window {
    Telegram?: { WebApp: TelegramWebApp };
  }
}

export const tg: TelegramWebApp | undefined = window.Telegram?.WebApp?.initData
  ? window.Telegram.WebApp
  : undefined;

export function initTelegram(): void {
  if (!tg) return;
  tg.ready();
  tg.expand();
  // Essencial: arrastar para baixo no cubo não deve fechar o Mini App.
  if (tg.isVersionAtLeast('7.7')) tg.disableVerticalSwipes?.();
  if (tg.isVersionAtLeast('6.1')) {
    tg.setHeaderColor?.('bg_color');
    tg.setBackgroundColor?.('bg_color');
  }
}

export function haptic(kind: 'move' | 'face' | 'success' | 'error' | 'select'): void {
  const h = tg?.HapticFeedback;
  if (!h || !tg?.isVersionAtLeast('6.1')) return;
  if (kind === 'move') h.impactOccurred('light');
  else if (kind === 'face') h.impactOccurred('medium');
  else if (kind === 'select') h.selectionChanged();
  else h.notificationOccurred(kind);
}

export function setClosingConfirmation(on: boolean): void {
  if (!tg?.isVersionAtLeast('6.2')) return;
  if (on) tg.enableClosingConfirmation?.();
  else tg.disableClosingConfirmation?.();
}

export function myUserId(): number | undefined {
  return tg?.initDataUnsafe.user?.id;
}
