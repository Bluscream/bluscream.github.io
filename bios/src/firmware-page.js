/** /bios/<firmware>/: shows the guide for the settings after the #, or search and menus when there are none. */
import { byId, getJson, h, wireTheme } from './dom.js';
import { showBrowse } from './browse-view.js';
import { showGuide } from './guide-view.js';
import { readLink } from './guide.js';

/** @typedef {import('./guide.js').Firmware} Firmware */

wireTheme();
const app = byId('app');
/** @type {AbortController | undefined} */ let running;

/** @param {Firmware} fw */
function show(fw) {
  running?.abort(); // removes the key listener of the page before
  running = new AbortController();
  const { choices, problems } = readLink(fw, location.hash);
  const view = { fw, app, signal: running.signal };
  if (choices.length && !problems.length) showGuide(view, choices);
  else showBrowse(view, choices, problems);
}

try {
  const fw = /** @type {Firmware} */ (await getJson('data.json'));
  byId('board').textContent = `${fw.board} (${fw.boardCode}), BIOS ${fw.id}`;
  addEventListener('hashchange', () => {
    show(fw);
    scrollTo(0, 0);
  });
  show(fw);
} catch (error) {
  app.replaceChildren(h('p', { class: 'panel error' }, `The guide could not be loaded. Reload the page to try again. (${String(error)})`));
}
