/** Search, menus and the picker that builds a link. */
import { copy, h } from './dom.js';
import { buildGuide, coverage, findValue, menuPath, menuText, needsValue, search, slug, writeLink } from './guide.js';

/**
 * @typedef {import('./guide.js').Firmware} Firmware
 * @typedef {import('./guide.js').Setting} Setting
 * @typedef {import('./guide.js').Choice} Choice
 * @typedef {import('./guide.js').Problem} Problem
 * @typedef {{ fw: Firmware, app: HTMLElement, signal: AbortSignal }} View
 */

const COVERAGE = { full: 'Pictures', 'list-drawn': 'Pictures, value list drawn', 'path-only': 'No picture of this line' };
const COMMON = ['extreme-memory-profile-xmp', 're-size-bar-support', 'fast-boot', 'secure-boot', 'security-device-support', 'intel-virtualization-tech', 'network-stack', 'restore-after-ac-power-loss'];

/** @param {View} view @param {Choice[]} start choices from the link @param {Problem[]} problems */
export function showBrowse({ fw, app }, start, problems) {
  document.title = `BIOS guide: ${fw.board}`;
  /** @type {Map<string, Choice>} */ const picked = new Map(start.map((c) => [c.setting.id, c]));
  const tray = h('div', { class: 'tray', role: 'region', 'aria-label': 'Chosen settings' });
  const results = h('div', { class: 'results', 'aria-live': 'polite' });

  function drawTray() {
    const choices = [...picked.values()];
    tray.hidden = !choices.length;
    const link = writeLink(choices);
    const copyButton = h('button', { class: 'btn btn-ghost', type: 'button', onclick: () => void copy(copyButton, new URL(link, location.href).href) }, 'Copy link');
    tray.replaceChildren(
      h('ul', { class: 'chips' }, ...choices.map((c) => h('li', {}, h('button', {
        class: 'chip on', type: 'button', 'aria-label': `Remove ${c.setting.name}`,
        onclick: () => { picked.delete(c.setting.id); redraw(); },
      }, `${c.setting.name}${c.value === null ? '' : `: ${c.value}`} ×`)))),
      h('div', { class: 'tray-actions' }, copyButton, h('a', { class: 'btn', href: link }, 'Open guide')),
    );
  }

  /** @param {Setting} setting @param {string | null} value */
  function pick(setting, value) {
    const old = picked.get(setting.id);
    if (setting.kind === 'action' || [...picked.values()].some((c) => c.setting.kind === 'action')) picked.clear(); // actions get a guide of their own
    if (old && old.value === value) picked.delete(setting.id);
    else picked.set(setting.id, { setting, value });
    redraw();
  }

  /** @param {Setting} setting */
  function values(setting) {
    const now = picked.get(setting.id);
    if (!needsValue(setting)) return h('div', { class: 'chips' }, h('button', { class: `chip${now ? ' on' : ''}`, type: 'button', 'aria-pressed': String(Boolean(now)), 'data-pick': setting.id, onclick: () => pick(setting, null) }, 'Choose this'));
    if (setting.options) {
      return h('div', { class: 'chips' }, ...setting.options.map((o) => h('button', {
        class: `chip${now?.value === o ? ' on' : ''}`, type: 'button', 'aria-pressed': String(now?.value === o), 'data-pick': `${setting.id}=${slug(o)}`, onclick: () => pick(setting, o),
      }, o)));
    }
    const range = setting.max === undefined ? 'a number' : `${setting.min ?? 0} to ${setting.max}`;
    const error = h('span', { class: 'hint error', role: 'alert' });
    const input = h('input', { class: 'input', type: 'text', inputmode: 'decimal', autocomplete: 'off', value: now?.value ?? '', placeholder: `Auto, or ${range}`, 'aria-label': `Value for ${setting.name}` });
    const take = h('button', { class: 'btn btn-ghost', type: 'submit' }, 'Choose');
    return h('form', { class: 'number', onsubmit: (event) => {
      event.preventDefault();
      const value = findValue(setting, input.value);
      if (value === null) error.textContent = `Type Auto, or ${range}.`;
      else pick(setting, value);
    } }, input, take, error);
  }

  /** @param {Setting} setting @param {boolean} withPath */
  function entry(setting, withPath) {
    const sample = { setting, value: setting.options?.[0] ?? (needsValue(setting) ? 'Auto' : null) };
    const now = picked.get(setting.id);
    const details = h('details', { class: 'setting', name: withPath ? 'found' : 'menu' },
      h('summary', {}, h('span', { class: 'name' }, setting.name), now && h('span', { class: 'badge on' }, now.value ?? 'Chosen'), setting.risk && h('span', { class: 'badge risk' }, 'Risky'),
        withPath && h('span', { class: 'hint path' }, menuText(fw, setting.menu))));
    details.addEventListener('toggle', () => {
      if (!details.open || details.childElementCount > 1) return;
      details.append(h('div', { class: 'body' }, setting.about && h('p', {}, setting.about), values(setting), h('p', { class: 'hint' }, COVERAGE[coverage(buildGuide(fw, [sample]))])));
    });
    return details;
  }

  /** @param {string} id @returns {HTMLElement | null} */
  function menuBlock(id) {
    const own = fw.settings.filter((s) => s.menu === id).map((s) => entry(s, false));
    const inner = Object.keys(fw.menus).filter((m) => fw.menus[m]?.parent === id).map(menuBlock).filter((b) => b !== null);
    if (!own.length && !inner.length) return null;
    return h('details', { class: 'menu', 'data-menu': id }, h('summary', {}, fw.menus[id]?.name ?? id), ...inner, ...own);
  }

  const box = h('input', { class: 'input big', type: 'search', id: 'search', autocomplete: 'off', spellcheck: 'false', placeholder: 'Fast Boot, XMP, TPM, virtualization ...', oninput: () => drawResults() });
  const menus = h('div', { class: 'menus' });

  function drawResults() {
    const query = box.value.trim();
    const found = query ? search(fw, query) : COMMON.flatMap((id) => fw.settings.find((s) => s.id === id) ?? []);
    results.replaceChildren(
      h('h3', {}, query ? `${found.length} found` : 'Often used'),
      ...found.slice(0, 40).map((s) => entry(s, true)),
      ...(found.length > 40 ? [h('p', { class: 'hint' }, 'Only the first 40 are shown. Type more to narrow it down.')] : []),
      ...(query && !found.length ? [h('p', { class: 'hint' }, 'Nothing found. The setting may have another name, or this board hides it.')] : []),
    );
  }

  /** Draws again and keeps open what was open. */
  function redraw() {
    const open = new Set([...menus.querySelectorAll('details[open]')].map((d) => d.querySelector('summary .name')?.textContent ?? d.getAttribute('data-menu')));
    const openResults = new Set([...results.querySelectorAll('details[open] .name')].map((n) => n.textContent));
    drawTray();
    drawResults();
    drawMenus();
    for (const d of menus.querySelectorAll('details')) d.open = open.has(d.querySelector('summary .name')?.textContent ?? d.getAttribute('data-menu'));
    for (const d of results.querySelectorAll('details')) d.open = openResults.has(d.querySelector('.name')?.textContent ?? '');
  }
  const drawMenus = () => menus.replaceChildren(...Object.keys(fw.menus).filter((id) => menuPath(fw, id).length === 1).map(menuBlock).filter((b) => b !== null));

  /** @param {Problem} problem */
  function explain(problem) {
    const { setting } = problem;
    if (setting && problem.kind === 'alone') return h('div', { class: 'panel notice' }, h('p', {}, h('strong', {}, setting.name), ' needs a guide of its own, so it was left out here.'), h('p', {}, h('a', { href: writeLink([{ setting, value: null }]) }, `Open the guide for ${setting.name}`)));
    if (setting) {
      const text = problem.kind === 'missing-value' ? `Which value do you want for ${setting.name}?` : `${setting.name} has no value "${problem.input}". It can be:`;
      return h('div', { class: 'panel notice' }, h('p', {}, h('strong', {}, text)), values(setting));
    }
    const text = problem.kind === 'ambiguous' ? `There is more than one "${problem.input}". Which one do you mean?` : `There is no setting "${problem.input}" in this guide.`;
    return h('div', { class: 'panel notice' }, h('p', {}, h('strong', {}, text)),
      problem.suggestions.length ? h('p', { class: 'hint' }, problem.kind === 'ambiguous' ? 'They are in different menus:' : 'Did you mean one of these?') : h('p', { class: 'hint' }, 'It may have another name, or this board hides it. Try the search.'),
      ...problem.suggestions.map((s) => entry(s, true)));
  }

  app.replaceChildren(
    ...problems.map(explain),
    h('section', { class: 'panel' },
      h('h1', {}, 'Which BIOS setting do you want to change?'),
      h('p', { class: 'hint' }, 'Choose a setting and a value. You get a link to a step-by-step guide with pictures. Choose more than one to put them into one guide.'),
      h('label', { class: 'field' }, h('span', {}, 'Search'), box), results),
    h('section', { class: 'panel' }, h('h2', {}, 'All menus'), menus),
    tray,
  );
  redraw();
}
