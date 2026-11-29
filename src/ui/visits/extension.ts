// In-game: visiting someone's zoo read-only (docs/ZOO_VISITS.md). The build dock, tool bar and
// confirm bar are hidden, "New zoo" is hidden, and main.ts never saves this zoo. A banner says whose
// zoo it is, with one big "Leave" button back to the title menu.
import type { Avatar } from '../../../shared/api-types';
import type { PlayerRef } from '../../core/contracts';
import type { UIExtension, UIExtensionHost } from '../../core/ui-ext';
import { avatarSvg } from '../avatars';
import { button, el } from '../dom';
import { zooTitle } from './model';

const CSS = `
.wh-visiting .wh-cats, .wh-visiting .wh-drawer, .wh-visiting .wh-toolbar, .wh-visiting .wh-confirm { display: none !important; }
.wh-visit-banner { position: absolute; left: 50%; transform: translateX(-50%); bottom: calc(14px + env(safe-area-inset-bottom, 0px)); z-index: 30; pointer-events: auto;
  display: flex; align-items: center; gap: 10px; padding: 8px 8px 8px 12px; border-radius: 22px; color: #f3ead7; font: 600 15px/1.2 system-ui, sans-serif; max-width: calc(100% - 24px); }
.wh-visit-banner .wh-vb-av { width: 34px; height: 34px; flex: none; }
.wh-visit-banner .wh-vb-t { display: flex; flex-direction: column; min-width: 0; }
.wh-visit-banner .wh-vb-t small { opacity: .7; font-weight: 500; font-size: 12px; }
.wh-visit-banner .wh-vb-t b { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
`;

export interface VisitInfo {
  name: string;
  avatar: Avatar;
  /** 'match' = their Versus match zoo; 'share' = their own zoo. */
  from: 'share' | 'match';
}

class VisitExtension implements UIExtension {
  readonly id = 'visit';
  private host: UIExtensionHost | null = null;
  private banner: HTMLElement | null = null;
  private style: HTMLStyleElement | null = null;

  constructor(
    private readonly info: VisitInfo,
    private readonly player: PlayerRef,
  ) {}

  mount(host: UIExtensionHost): void {
    this.host = host;
    this.style = document.createElement('style');
    this.style.textContent = CSS;
    document.head.append(this.style);
    host.root.classList.add('wh-visiting');
    host.hideSettingsRow('newZoo', true);
    host.endTool();
    host.closeDrawer();
    const av = el('span', { class: 'wh-vb-av', attrs: { 'aria-hidden': 'true' } });
    av.innerHTML = avatarSvg(this.info.avatar, 34);
    const sub = this.info.from === 'match' ? 'Their Versus zoo · just looking' : 'Visiting · just looking';
    const leave = button('wh-btn-primary', 'home', 'Leave', () => void this.leave(), 'Leave this zoo');
    this.banner = el('div', { class: 'wh-visit-banner wh-glass-2', attrs: { role: 'status' } }, [
      av,
      el('div', 'wh-vb-t', [el('small', { text: sub }), el('b', { text: zooTitle(this.info.name) })]),
      leave,
    ]);
    host.root.append(this.banner);
    host.notify(`Welcome to ${zooTitle(this.info.name)}! Look around — nothing you do here is saved.`);
  }

  private async leave(): Promise<void> {
    try {
      await this.host?.switchSlot({ kind: 'menu', player: this.player });
    } catch {
      location.reload();
    }
  }

  handleBack(): boolean {
    void this.leave();
    return true;
  }

  dispose(): void {
    this.banner?.remove();
    this.style?.remove();
    this.host?.root.classList.remove('wh-visiting');
  }
}

export function createVisitExtension(info: VisitInfo, player: PlayerRef): UIExtension {
  return new VisitExtension(info, player);
}
