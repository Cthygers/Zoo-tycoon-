// The "Visit friends' zoos" screen (docs/ZOO_VISITS.md), opened from the Versus hub. The player's own
// switch ("Let friends visit my zoo", off by default) sits on top; below it the zoos they may visit.
// Picking one resolves with the zoo to open read-only (main.ts boots it as a 'visit').
import type { VisitZooDto } from '../../../shared/api-types';
import type { VisitsApi } from '../../core/cloud-types';
import { avatarSvg } from '../avatars';
import { el } from '../dom';
import { EMPTY_TEXT, SHARE_HELP, SHARE_LABEL, sortZoos, zooLine, zooTitle } from './model';

export interface VisitsScreenDeps {
  visits: VisitsApi;
  pid: string;
  /** Where to draw (the hub's page body). */
  body: HTMLElement;
  onOpen(z: VisitZooDto): void;
}

function errText(e: unknown): string {
  const m = (e as { message?: unknown } | null)?.message;
  return typeof m === 'string' && m && !/^\w+Error$/.test(m) ? m : 'Something went wrong. Try again.';
}

/** Fill `body` with the switch and the list; returns a refresh function. */
export function renderVisits(d: VisitsScreenDeps): () => Promise<void> {
  const err = el('div', 'wh-vs-err');
  const box = el('input', { attrs: { type: 'checkbox', role: 'switch', 'aria-label': SHARE_LABEL } }) as HTMLInputElement;
  box.checked = d.visits.sharingCached(d.pid);
  box.className = 'wh-vz-switch';
  const sw = el('label', 'wh-vz-share', [box, el('div', '', [el('b', { text: SHARE_LABEL }), el('span', { text: SHARE_HELP })])]);
  box.addEventListener('change', async () => {
    const want = box.checked;
    box.disabled = true;
    err.textContent = '';
    try {
      box.checked = await d.visits.setSharing(d.pid, want);
    } catch (e) {
      box.checked = !want;
      err.textContent = errText(e);
    } finally {
      box.disabled = false;
    }
  });
  const list = el('div', 'wh-vs-list');
  const h3 = el('div', 'wh-vs-h3', [el('span', { text: "Friends' zoos" })]);
  d.body.replaceChildren(sw, err, h3, list);

  const draw = (zoos: VisitZooDto[]) => {
    if (!zoos.length) {
      list.replaceChildren(el('div', { class: 'wh-vs-empty', text: EMPTY_TEXT }));
      return;
    }
    list.replaceChildren(
      ...sortZoos(zoos).map((z) => {
        const av = el('span', { class: 'wh-vs-av', attrs: { 'aria-hidden': 'true' } });
        av.style.width = av.style.height = '44px';
        av.innerHTML = avatarSvg(z.avatar, 44);
        const online = z.meta !== null;
        return el('button', { class: `wh-vs-row${online ? '' : ' disabled'}`, attrs: { type: 'button', 'data-share': z.shareId }, onClick: () => (online ? d.onOpen(z) : undefined) }, [
          av,
          el('div', 'wh-vs-row-t', [el('b', { text: zooTitle(z.name) }), el('span', { text: `${z.via === 'family' ? 'Family' : 'Versus friend'} · ${zooLine(z.meta)}` })]),
          el('span', { class: `wh-vs-pill ${online ? 'sky' : ''}`, text: online ? 'Visit' : 'Soon' }),
        ]);
      }),
    );
  };

  const refresh = async () => {
    list.replaceChildren(el('div', { class: 'wh-vs-empty', text: 'Looking for zoos…' }));
    try {
      box.checked = await d.visits.getSharing(d.pid);
      draw(await d.visits.list(d.pid));
    } catch (e) {
      list.replaceChildren(el('div', { class: 'wh-vs-empty', text: errText(e) }));
    }
  };
  void refresh();
  return refresh;
}

export const VISITS_CSS = `
.wh-vz-share { display: flex; gap: 12px; align-items: flex-start; padding: 12px 14px; border-radius: 16px; background: rgba(255,255,255,.06); cursor: pointer; }
.wh-vz-share b { display: block; font-size: 16px; }
.wh-vz-share span { display: block; opacity: .75; font-size: 13px; margin-top: 2px; }
.wh-vz-switch { appearance: none; -webkit-appearance: none; flex: none; width: 46px; height: 28px; border-radius: 14px; background: rgba(255,255,255,.18); position: relative; margin: 2px 0 0; transition: background .15s; }
.wh-vz-switch::after { content: ''; position: absolute; top: 3px; left: 3px; width: 22px; height: 22px; border-radius: 50%; background: #f3ead7; transition: transform .15s; }
.wh-vz-switch:checked { background: #7fb069; }
.wh-vz-switch:checked::after { transform: translateX(18px); }
.wh-vs-row.disabled { opacity: .6; }
`;
