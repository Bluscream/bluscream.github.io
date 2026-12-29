/** /bios/: the list of BIOS versions. */
import { byId, getJson, h, wireTheme } from './dom.js';

/** @typedef {{ id: string, board: string, boardCode: string, biosDate: string }} Entry */

wireTheme();
try {
  const entries = /** @type {Entry[]} */ (await getJson('firmwares.json'));
  byId('list').replaceChildren(...entries.map((e) => h('li', {},
    h('a', { class: 'panel card', href: `${encodeURIComponent(e.id)}/` }, h('strong', {}, e.board), h('span', { class: 'hint' }, `${e.boardCode} · BIOS ${e.id} · ${e.biosDate}`)))));
} catch (error) {
  byId('list').replaceChildren(h('li', { class: 'hint error' }, `The list could not be loaded. ${String(error)}`));
}
