/**
 * The logic of the guides without any DOM: reads links, finds settings and turns them into a list of steps.
 *
 * @typedef {[number, number, number, number]} Box x, y, width and height in pixels of the picture
 * @typedef {{ image: string, box: Box, scrolled: boolean }} Place
 * @typedef {{ name: string, parent: string | null, images: string[], at?: Place[], back: Box }} Menu
 * @typedef {{ id: string, value: string, why: 'grey' | 'hidden' }} Need
 * @typedef {'choice' | 'number' | 'voltage' | 'switch' | 'direct' | 'pick' | 'action'} Kind
 * @typedef {{
 *   id: string, name: string, menu: string, kind: Kind, at: Place[], options?: string[], min?: number, max?: number,
 *   list?: { image: string, boxes: Record<string, Box> }, question?: { image: string, box: Box }, risk?: string,
 *   about?: string, note?: string, after?: string, save?: boolean, needs?: Need,
 *   aliases?: string[], valueAliases?: Record<string, string[]>
 * }} Setting
 * @typedef {{
 *   id: string, vendor: string, board: string, boardCode: string, biosDate: string, enterKey: string,
 *   images: Record<string, { src: string, w: number, h: number }>, menus: Record<string, Menu>,
 *   risks: Record<string, string>, settings: Setting[]
 * }} Firmware
 *
 * @typedef {{ setting: Setting, value: string | null }} Choice value is null when the setting has none or none was given
 * @typedef {{ kind: 'unknown-setting' | 'unknown-value' | 'missing-value' | 'ambiguous' | 'alone', input: string, setting?: Setting, suggestions: Setting[] }} Problem
 *
 * @typedef {{ title: string, rows: { name: string, value?: string }[], target: number, popup: boolean }} Drawing
 * @typedef {{
 *   kind: 'warn' | 'enter' | 'mode' | 'open' | 'back' | 'pick' | 'value' | 'type' | 'switch' | 'question' | 'save' | 'done',
 *   text: string, notes: string[], keys: string[], image?: string, box?: Box, target?: string, drawing?: Drawing, choice?: Choice
 * }} Step
 */

const ON = ['on', 'enable', 'yes', 'true'];
const OFF = ['off', 'disable', 'no', 'false'];

/** Readable form for links: "Re-Size BAR Support" -> "re-size-bar-support". @param {string} text */
export function slug(text) {
  const t = text.trim().toLowerCase();
  if (t === '+') return 'plus';
  if (t === '-') return 'minus';
  return t.replace(/^-(?=\d)/, 'minus-').replace(/^\+(?=\d)/, 'plus-').replaceAll('℃', 'c').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
}

/** Form for comparing, without any separators. @param {string} text */
const compact = (text) => slug(text).replaceAll('-', '');

/** @param {string} text */
function decode(text) {
  try {
    return decodeURIComponent(text);
  } catch (error) {
    if (error instanceof URIError) return text; // a lone % that a person typed
    throw error;
  }
}

/** The menus from the top down to the given one. @param {Firmware} fw @param {string} id @returns {string[]} */
export function menuPath(fw, id) {
  const parent = menu(fw, id).parent;
  return parent ? [...menuPath(fw, parent), id] : [id];
}

/** @param {Firmware} fw @param {string} id */
export const menuText = (fw, id) => menuPath(fw, id).map((m) => menu(fw, m).name).join(' > ');

/** @param {Firmware} fw @param {string} id */
function menu(fw, id) {
  const found = fw.menus[id];
  if (!found) throw new Error(`Unknown menu ${id}`);
  return found;
}

/** Number of single-letter edits between two words. @param {string} a @param {string} b */
function distance(a, b) {
  let row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++) {
      next.push(Math.min((row[j] ?? 0) + 1, (next[j - 1] ?? 0) + 1, (row[j - 1] ?? 0) + (a[i - 1] === b[j - 1] ? 0 : 1)));
    }
    row = next;
  }
  return row[b.length] ?? 0;
}

/** Searches names, menus and other common names; the best matches come first. @param {Firmware} fw @param {string} query @returns {Setting[]} */
export function search(fw, query) {
  const words = slug(query).split('-').filter(Boolean);
  const whole = compact(query);
  if (!whole) return [];
  return fw.settings
    .map((setting) => {
      const names = [setting.name, ...(setting.aliases ?? [])];
      const compacts = names.map(compact);
      const all = `${compacts.join(' ')} ${compact(menuText(fw, setting.menu))} ${compact(setting.about ?? '')}`;
      let score = 0;
      if (compacts.includes(whole)) score = 100;
      else if (compacts.some((n) => n.startsWith(whole))) score = 80;
      else if (compacts.some((n) => n.includes(whole))) score = 60;
      else if (words.every((w) => compacts.some((n) => n.includes(w)))) score = 50;
      else if (words.every((w) => all.includes(w))) score = 30;
      return { setting, score };
    })
    .filter((r) => r.score > 0)
    .sort((a, b) => b.score - a.score)
    .map((r) => r.setting);
}

/** Settings a person may have meant, also with typing errors. @param {Firmware} fw @param {string} input */
export function suggest(fw, input) {
  const found = search(fw, input);
  if (found.length) return found.slice(0, 6);
  const wanted = compact(input);
  const words = slug(input).split('-').filter((w) => w.length > 2);
  return fw.settings
    .map((setting) => {
      const names = [setting.name, ...(setting.aliases ?? [])].map(compact);
      const edits = Math.min(...names.map((n) => distance(wanted, n) / Math.max(wanted.length, n.length, 1)));
      const shared = words.filter((w) => names.some((n) => n.includes(w))).length / Math.max(words.length, 1);
      return { setting, score: 1 - edits + shared };
    })
    .filter((r) => r.score > 0.55)
    .sort((a, b) => b.score - a.score)
    .slice(0, 6)
    .map((r) => r.setting);
}

/** All settings a name can stand for: usually one, more when two menus use the same name. @param {Firmware} fw @param {string} name */
export function findSettings(fw, name) {
  const wanted = compact(name);
  if (!wanted) return [];
  const exact = fw.settings.filter((s) => compact(s.id) === wanted || compact(`${menuText(fw, s.menu)} ${s.name}`) === wanted || compact(`${menu(fw, s.menu).name} ${s.name}`) === wanted);
  if (exact.length === 1) return exact;
  const byName = fw.settings.filter((s) => compact(s.name) === wanted);
  return byName.length ? byName : fw.settings.filter((s) => s.aliases?.some((a) => compact(a) === wanted));
}

/** The exact value as the BIOS writes it, or null. @param {Setting} setting @param {string} input @returns {string | null} */
export function findValue(setting, input) {
  if (setting.kind === 'number' || setting.kind === 'voltage') {
    const text = input.trim().toLowerCase().replace(',', '.').replace(/\s*(v|w|a|s)$/, '');
    if (text === 'auto') return 'Auto';
    if (!(setting.kind === 'number' ? /^\d+$/ : /^\d+(\.\d+)?$/).test(text)) return null;
    const number = Number(text);
    return number >= (setting.min ?? 0) && number <= (setting.max ?? Infinity) ? text : null;
  }
  const options = setting.options ?? [];
  const wanted = compact(input);
  const exact = options.find((o) => compact(o) === wanted) ?? options.find((o) => setting.valueAliases?.[o]?.some((a) => compact(a) === wanted));
  if (exact) return exact;
  const group = [ON, OFF].find((g) => g.includes(wanted));
  if (group) return options.find((o) => (group === ON ? ['on', 'enabled'] : ['off', 'disabled']).includes(compact(o))) ?? null;
  const starting = wanted ? options.filter((o) => compact(o).startsWith(wanted)) : [];
  return starting.length === 1 ? starting[0] ?? null : null;
}

/** @param {Setting} setting */
export const needsValue = (setting) => setting.kind !== 'action' && setting.kind !== 'pick';

/** Reads the part of the address after the #. @param {Firmware} fw @param {string} hash */
export function readLink(fw, hash) {
  /** @type {Choice[]} */ const choices = [];
  /** @type {Problem[]} */ const problems = [];
  for (const part of hash.replace(/^#/, '').split('&').filter((p) => p.trim())) {
    const cut = part.indexOf('=');
    const name = decode(cut < 0 ? part : part.slice(0, cut)).trim();
    const input = cut < 0 ? '' : decode(part.slice(cut + 1)).trim();
    const found = findSettings(fw, name);
    const setting = found[0];
    if (!setting) problems.push({ kind: 'unknown-setting', input: name, suggestions: suggest(fw, name) });
    else if (found.length > 1) problems.push({ kind: 'ambiguous', input: name, suggestions: found });
    else {
      const value = needsValue(setting) && input ? findValue(setting, input) : null;
      if (needsValue(setting) && value === null) {
        problems.push({ kind: input ? 'unknown-value' : 'missing-value', input, setting, suggestions: [] });
        continue;
      }
      const same = choices.findIndex((c) => c.setting === setting);
      if (same >= 0) choices.splice(same, 1); // the last one in the link wins
      choices.push({ setting, value });
    }
  }
  const alone = choices.find((c) => c.setting.kind === 'action');
  if (alone && choices.length > 1) {
    for (const c of choices.filter((x) => x.setting.kind === 'action')) problems.push({ kind: 'alone', input: c.setting.name, setting: c.setting, suggestions: [] });
    return { choices: choices.filter((c) => c.setting.kind !== 'action'), problems };
  }
  return { choices, problems };
}

/** @param {Choice[]} choices */
export const writeLink = (choices) => `#${choices.map((c) => c.setting.id + (c.value === null ? '' : `=${/^[\d.]+$/.test(c.value) ? c.value : slug(c.value)}`)).join('&')}`;

/** Order of the BIOS menus, so that nobody walks the same way twice. @param {Firmware} fw @param {Choice[]} choices */
function inMenuOrder(fw, choices) {
  const sorted = [...choices].sort((a, b) => fw.settings.indexOf(a.setting) - fw.settings.indexOf(b.setting));
  for (const choice of [...sorted]) {
    const need = sorted.findIndex((c) => c.setting.id === choice.setting.needs?.id);
    const own = sorted.indexOf(choice);
    if (need > own) sorted.splice(own, 0, ...sorted.splice(need, 1));
  }
  return sorted;
}

/** The BIOS list as text, for a step without a picture. @param {Firmware} fw @param {string} menuId @param {string} target @returns {Drawing} */
function drawMenu(fw, menuId, target) {
  const menus = Object.values(fw.menus).filter((m) => m.parent === menuId).map((m) => m.name);
  const names = [...new Set([...menus, ...fw.settings.filter((s) => s.menu === menuId).map((s) => s.name)])];
  const at = names.indexOf(target);
  const from = Math.max(0, Math.min(at - 4, names.length - 9));
  const rows = names.slice(from, from + 9).map((name) => ({ name }));
  return { title: menuText(fw, menuId), rows, target: at - from, popup: false };
}

/** @param {Setting} setting @param {string} value @returns {Drawing} */
function drawList(setting, value) {
  const options = setting.options ?? [];
  const at = options.indexOf(value);
  const from = Math.max(0, Math.min(at - 4, options.length - 9));
  return { title: setting.name, rows: options.slice(from, from + 9).map((name) => ({ name })), target: at - from, popup: true };
}

/** Steps from the open menu to another one. @param {Firmware} fw @param {string | null} from @param {string} to @returns {Step[]} */
function walk(fw, from, to) {
  /** @type {Step[]} */ const steps = [];
  const here = from ? menuPath(fw, from) : [];
  const there = menuPath(fw, to);
  let shared = 0;
  while (shared < here.length && here[shared] === there[shared]) shared++;
  const up = here.length - shared;
  const esc = up === 1 ? '**Esc** once' : `**Esc** ${up} times`;
  const root = there[0] ?? to;
  const tile = shared === 0 && from && here[0] !== 'ez-mode' && here[0] !== 'hardware-monitor' && (root === 'settings' || root === 'overclocking');
  if (up > 0 && from && !tile && here[0] !== 'ez-mode') {
    const now = menu(fw, from);
    const goal = shared ? menu(fw, there[shared - 1] ?? to).name : 'the main page';
    const image = now.images[0];
    steps.push({
      kind: 'back', text: `Go back to **${goal}**: press ${esc}, or click the marked ${here[0] === 'hardware-monitor' ? 'X' : 'arrow'}${up > 1 ? ` ${up} times` : ''}.`,
      notes: shared ? [] : ['Stop at the main page. One more Esc there asks "Quit without saving?" with **Yes** already chosen, which drops your changes.'],
      keys: Array.from({ length: up }, () => 'Esc'), target: goal,
      ...(image ? { image, box: now.back } : { drawing: { title: menuText(fw, from), rows: [{ name: '← Back (Esc)' }], target: 0, popup: false } }),
    });
  }
  for (const id of there.slice(shared)) {
    const next = menu(fw, id);
    const place = next.at?.[0];
    if (id === 'ez-mode') continue;
    if (tile && id === root) {
      const image = menu(fw, from).images[0];
      steps.push({
        kind: 'open', text: `Click **${root === 'settings' ? 'SETTINGS' : 'OC'}** on the left.`, target: next.name,
        notes: [`With the keyboard: press ${esc} to get to the main page, no more than that. Then move to the tile with the arrow keys and press Enter.`],
        keys: [...Array.from({ length: up }, () => 'Esc'), '←→↑↓', 'Enter'],
        ...(image && place ? { image, box: place.box } : { drawing: { title: 'Main page', rows: [{ name: next.name }], target: 0, popup: false } }),
      });
      continue;
    }
    const top = next.parent === null;
    /** @type {string[]} */ const notes = [];
    if (place?.scrolled) notes.push('The list is long. Scroll down until you see this line.');
    if (top && !steps.length) notes.push('Do not press Esc on this page: it asks "Quit without saving?" with **Yes** already chosen.');
    if (id === 'hardware-monitor') notes.push('A mouse is easier than the keyboard on this page.');
    steps.push({
      kind: 'open', text: `Open **${top ? { settings: 'SETTINGS', overclocking: 'OC', 'oc-profiles': 'OC PROFILE' }[id] ?? next.name.toUpperCase() : next.name}**.`,
      notes, keys: [top ? '←→↑↓' : '↓', 'Enter'], target: next.name,
      ...(place ? { image: place.image, box: place.box } : { drawing: drawMenu(fw, next.parent ?? id, next.name) }),
    });
  }
  return steps;
}

/** The steps that change one setting, once its menu is open. @param {Firmware} fw @param {Choice} choice @param {Choice[]} all @returns {Step[]} */
function change(fw, choice, all) {
  const { setting, value } = choice;
  const place = setting.at[0];
  const need = setting.needs;
  /** @type {string[]} */ const notes = [];
  if (place?.scrolled) notes.push('The list is long. Scroll down until you see this line.');
  if (need && !all.some((c) => c.setting.id === need.id && c.value === need.value)) {
    const other = fw.settings.find((s) => s.id === need.id)?.name ?? need.id;
    notes.push(`This line is ${need.why === 'grey' ? 'grey' : 'missing'} unless **${other}** is set to **${need.value}**.`);
  }
  if (!place) notes.push('Your BIOS may not show this line. It is in the BIOS file, but we have no picture of it.');
  if (menuPath(fw, setting.menu)[0] === 'overclocking' && setting.id !== 'oc-explore-mode') notes.push('Line missing? Set **OC Explore Mode** at the top of the OC page to **Expert**.');
  if (setting.note) notes.push(setting.note);
  const where = place ? { image: place.image, box: place.box } : { drawing: drawMenu(fw, setting.menu, setting.name) };
  const base = { notes, choice, target: setting.name, ...where };

  if (setting.kind === 'switch') return [{ ...base, kind: 'switch', text: `Click **${setting.name}** until it is **${value}**.`, keys: ['←→↑↓', 'Enter'] }];
  if (setting.kind === 'number' || setting.kind === 'voltage') {
    if (value === 'Auto') notes.push('This BIOS stores Auto as 0. Check that the line shows **Auto** afterwards.');
    return [{ ...base, kind: 'type', text: `Go to **${setting.name}**, type **${value === 'Auto' ? 0 : value}** and press Enter.`, keys: ['↓', ...String(value === 'Auto' ? 0 : value), 'Enter'] }];
  }
  const listed = value !== null ? setting.list?.boxes[value] : undefined;
  const list = setting.list && listed ? { image: setting.list.image, box: listed } : null;
  if (setting.kind === 'direct') return [{ ...base, ...list, kind: 'value', text: `Choose **${value}** for ${setting.name}.`, target: value ?? setting.name, keys: ['Click'] }];

  if (value !== null) notes.unshift(`Does it already show **${value}**? Then there is nothing to change here.`);
  /** @type {Step[]} */
  const steps = [{ ...base, kind: 'pick', text: `Open **${setting.name}**.`, keys: ['↓', 'Enter'] }];
  if (value !== null) {
    steps.push({ kind: 'value', text: `Choose **${value}**.`, notes: list ? [] : ['Your list can have another order, or more or fewer lines.'], keys: ['↑↓', 'Enter'], target: value, choice, ...(list ?? { drawing: drawList(setting, value) }) });
  } else {
    const after = setting.after ?? 'The BIOS asks before it does anything. Read the question, then choose **Yes** to go on or **No** to stop.';
    steps.push({ kind: 'question', text: after, notes: [], keys: ['←→', 'Enter'], target: setting.question ? 'Yes' : 'the next step', choice, ...(setting.question ?? {}) });
  }
  return steps;
}

/** The whole guide for one or more settings. @param {Firmware} fw @param {Choice[]} choices @returns {Step[]} */
export function buildGuide(fw, choices) {
  const sorted = inMenuOrder(fw, choices);
  /** @type {Step[]} */ const steps = [];
  const risks = [...new Set(sorted.flatMap((c) => c.setting.risk ?? []))].map((r) => fw.risks[r] ?? r);
  if (risks.length) steps.push({ kind: 'warn', text: 'Read this before you start.', notes: risks, keys: [] });
  steps.push({
    kind: 'enter', text: `Restart the PC. As soon as the screen goes dark, tap **${fw.enterKey}** again and again until the BIOS opens.`,
    notes: ['Windows came up instead? Restart (not "Shut down") and start tapping earlier.'], keys: [fw.enterKey],
  });
  /** @type {(ez: boolean) => Step} */
  const mode = (ez) => ({
    kind: 'mode', text: `Does your screen look like this? Press **F7** to change to ${ez ? 'EZ Mode' : 'the advanced page'}.`,
    notes: [`If you see ${ez ? '"EZ Mode" with switches at the bottom' : 'the big SETTINGS and OC tiles'} already, just go on.`], keys: ['F7'], target: 'F7', image: ez ? 'main' : 'ez', box: [690, 2, 220, 24],
  });
  /** @type {string | null} */ let open = null;
  for (const choice of sorted) {
    const to = choice.setting.menu;
    const ez = to === 'ez-mode';
    if (open === null || (open === 'ez-mode' && !ez)) steps.push(mode(ez));
    steps.push(...walk(fw, open === 'ez-mode' ? null : open, to), ...change(fw, choice, sorted));
    open = to;
  }
  if (sorted.some((c) => c.setting.kind !== 'action' || c.setting.save)) {
    const list = sorted.map((c) => `**${c.setting.name}**${c.value === null ? '' : `: ${c.value}`}`);
    const own = sorted.every((c) => c.setting.kind !== 'action');
    steps.push({
      kind: 'save', text: 'Press **F10**. Check the list of changes, then choose **Yes**.',
      notes: [...(own ? [`The list should only show: ${list.join(', ')}.`, 'Something else in the list? Choose **No** and look at it again. A setting that already had the right value is not in the list.'] : []), 'The PC then restarts.'],
      keys: ['F10', 'Enter'], target: 'Yes', image: 'save-question', box: [390, 485, 139, 32],
    });
  }
  steps.push({ kind: 'done', text: 'Done.', notes: [], keys: [] });
  return steps;
}

/**
 * How much of a guide is shown on real pictures: every step, all but the list of values, or only a part of the way.
 * @param {Step[]} steps @returns {'full' | 'list-drawn' | 'path-only'}
 */
export function coverage(steps) {
  const missing = steps.filter((s) => !s.image && !['warn', 'enter', 'done'].includes(s.kind));
  if (!missing.length) return 'full';
  return missing.every((s) => s.kind === 'value' || s.kind === 'question') ? 'list-drawn' : 'path-only';
}

const VIEW = { w: 430, h: 330 };

/** The part of a picture to show on a phone, and the side the arrow comes from. @param {Box} box @param {{ w: number, h: number }} image */
export function closeUp([x, y, w, h], image) {
  const arrow = x >= 70 ? 'left' : 'right';
  const wide = w > VIEW.w - 80;
  const x0 = wide || arrow === 'right' ? x - 70 : x + w / 2 - VIEW.w / 2 - 30;
  const y0 = y + h / 2 - VIEW.h / 2;
  return { arrow, w: VIEW.w, h: VIEW.h, x: Math.max(0, Math.min(x0, image.w - VIEW.w)), y: Math.max(0, Math.min(y0, image.h - VIEW.h)) };
}
