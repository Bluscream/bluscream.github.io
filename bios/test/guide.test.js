import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { test } from 'node:test';
import { buildGuide, closeUp, coverage, findSettings, menuPath, needsValue, readLink, search, slug, suggest, writeLink } from '../src/guide.js';

/** @typedef {import('../src/guide.js').Firmware} Firmware */

const ROOT = new URL('../', import.meta.url);
/** @param {string} path */
const json = (path) => JSON.parse(readFileSync(new URL(path, ROOT), 'utf8'));
const entries = /** @type {{ id: string, board: string }[]} */ (json('firmwares.json'));
const fw = /** @type {Firmware} */ (json('E7C81IMS.160/data.json'));

/** @param {string} hash */
function guide(hash) {
  const { choices, problems } = readLink(fw, hash);
  assert.deepEqual(problems, [], hash);
  return buildGuide(fw, choices);
}

/** Every value that the page offers for a setting. @param {Firmware} f @param {import('../src/guide.js').Setting} s */
const offered = (f, s) => (needsValue(s) ? s.options ?? ['Auto', String(s.max ?? 0.05)] : [null]).map((value) => ({ hash: writeLink([{ setting: s, value }]), value, f }));

for (const entry of entries) {
  const f = /** @type {Firmware} */ (json(`${entry.id}/data.json`));

  test(`${entry.id}: every offered link gives a guide with valid steps`, () => {
    const counts = { full: 0, 'list-drawn': 0, 'path-only': 0 };
    let links = 0;
    for (const s of f.settings) {
      const seen = [];
      for (const { hash, value } of offered(f, s)) {
        links++;
        const { choices, problems } = readLink(f, hash);
        assert.deepEqual(problems, [], hash);
        assert.equal(choices.length, 1, hash);
        assert.equal(choices[0]?.setting, s, hash);
        assert.equal(choices[0]?.value, value, hash);
        const steps = buildGuide(f, choices);
        assert.equal(steps.at(-1)?.kind, 'done');
        assert.equal(steps.some((x) => x.kind === 'warn'), Boolean(s.risk), `${hash}: warning`);
        assert.equal(steps[s.risk ? 1 : 0]?.kind, 'enter');
        for (const step of steps) {
          assert.ok(step.text, hash);
          if (step.image) {
            assert.ok(step.box, `${hash}: no highlight`);
            const image = f.images[step.image];
            assert.ok(image, `${hash}: ${step.image}`);
            const [x, y, w, h] = step.box;
            assert.ok(x >= 0 && y >= 0 && w > 10 && h > 10 && x + w <= image.w && y + h <= image.h, `${hash}: highlight outside ${step.image}`);
            const close = closeUp(step.box, image);
            assert.ok(y >= close.y && y + h <= close.y + close.h && x >= close.x && x < close.x + close.w - 100, `${hash}: highlight outside the close-up`);
          } else if (step.drawing) {
            assert.ok(step.drawing.rows[step.drawing.target], `${hash}: nothing marked in the drawing`);
            assert.equal(step.drawing.rows[step.drawing.target]?.name, step.target);
          } else assert.ok(['warn', 'enter', 'question', 'done'].includes(step.kind), `${hash}: ${step.kind} shows nothing`);
        }
        seen.push(coverage(steps));
      }
      const worst = seen.includes('path-only') ? 'path-only' : seen.includes('list-drawn') ? 'list-drawn' : 'full';
      counts[worst]++;
    }
    console.log(`${entry.id}: ${f.settings.length} settings, ${links} links,`, counts);
  });

  test(`${entry.id}: pictures exist, are all used and small`, () => {
    const files = readdirSync(new URL(`${entry.id}/img/`, ROOT));
    const used = Object.values(f.images).map((i) => i.src.replace('img/', ''));
    assert.deepEqual([...files].sort(), [...used].sort());
    for (const image of Object.values(f.images)) {
      const url = new URL(`${entry.id}/${image.src}`, ROOT);
      assert.ok(existsSync(url) && statSync(url).size < 200_000, image.src);
    }
    assert.ok(existsSync(new URL(`${entry.id}/index.html`, ROOT)));
  });

  test(`${entry.id}: ids are unique and stay readable`, () => {
    const ids = f.settings.map((s) => s.id.replaceAll(/[.-]/g, ''));
    assert.equal(new Set(ids).size, ids.length);
    for (const s of f.settings) {
      assert.match(s.id, /^([a-z0-9-]+\.)?[a-z0-9-]+$/);
      assert.ok(s.id.endsWith(slug(s.name)), s.id);
      if (s.risk) assert.ok(f.risks[s.risk], s.risk);
      if (s.needs) assert.ok(findSettings(f, s.needs.id)[0]?.options?.includes(s.needs.value), s.id);
    }
  });

  test(`${entry.id}: no private data in the text`, () => {
    assert.doesNotMatch(readFileSync(new URL(`${entry.id}/data.json`, ROOT), 'utf8'), /[0-9a-f]{8}-[0-9a-f]{4}-|([0-9a-f]{2}:){5}|lexar|intenso|fedora|limine|CT1000|serial number/i);
  });
}

test('the examples of the owner work', () => {
  assert.deepEqual(guide('#fast-boot=disabled').map((s) => s.target ?? s.kind), ['enter', 'F7', 'Settings', 'Boot', 'Fast Boot', 'Disabled', 'Yes', 'done']);
  assert.equal(coverage(guide('#network-stack=enabled')), 'full');
  assert.ok(guide('#re-size-bar-support=enabled').some((s) => s.image === 'pcie'));
  assert.ok(guide('#extreme-memory-profile-xmp=profile-1').some((s) => s.target === 'Profile 1'));
});

test('names and values are forgiving', () => {
  const same = ['#fast-boot=disabled', '#Fast Boot=Disabled', '#Fast%20Boot=[Disabled]', '#FAST_BOOT=off', '#fastboot=disable', '#settings-boot-fast-boot=disabled', '#boot.fast-boot=no'];
  for (const hash of same) assert.equal(writeLink(readLink(fw, hash).choices), '#fast-boot=disabled', hash);
  assert.equal(writeLink(readLink(fw, '#Re-Size BAR Support=Enabled&Extreme Memory Profile(XMP)=Enabled').choices), '#re-size-bar-support=enabled&extreme-memory-profile-xmp=profile-1');
  assert.equal(writeLink(readLink(fw, '#PCIe/PCI Sub-system Settings/Re-Size BAR Support=Enabled').choices), '#re-size-bar-support=enabled');
  assert.equal(writeLink(readLink(fw, '#sata-mode=ahci&tCL=16&dram voltage=1.35V').choices), '#sata-mode=ahci-mode&tcl=16&dram-voltage=1.35');
  assert.equal(readLink(fw, '#cpu-core-voltage-offset-mode=-').choices[0]?.value, '-');
  assert.equal(readLink(fw, '#%=1').problems[0]?.kind, 'unknown-setting');
});

test('a combined link shares the way and saves once', () => {
  const steps = guide('#network-stack=enabled&fast-boot=disabled&re-size-bar-support=enabled&extreme-memory-profile-xmp=profile-1&ipv4-pxe-support=enabled');
  assert.equal(steps.filter((s) => s.kind === 'save').length, 1);
  assert.equal(steps.filter((s) => s.kind === 'enter').length, 1);
  const opened = steps.filter((s) => s.kind === 'open').map((s) => s.target);
  assert.equal(new Set(opened).size, opened.length, 'no menu is opened twice');
  assert.deepEqual(steps.filter((s) => s.kind === 'back').map((s) => s.keys.length), [1, 2]);
  assert.deepEqual(steps.filter((s) => s.kind === 'pick').map((s) => s.target), ['Re-Size BAR Support', 'Network stack', 'Ipv4 PXE Support', 'Fast Boot', 'Extreme Memory Profile(XMP)']);
});

test('every pair of neighbouring menus can be combined', () => {
  const firsts = Object.keys(fw.menus).flatMap((m) => fw.settings.find((s) => s.menu === m && s.kind !== 'action') ?? []);
  for (const a of firsts) {
    for (const b of firsts) {
      if (a === b) continue;
      /** @param {import('../src/guide.js').Setting} s */ const pick = (s) => ({ setting: s, value: s.options?.[0] ?? (needsValue(s) ? 'Auto' : null) });
      const steps = buildGuide(fw, [pick(a), pick(b)]);
      /** @type {string[]} */ let at = [];
      for (const step of steps) { // walk along and check that every step starts where the last one ended
        if (step.kind === 'back') at = at.slice(0, at.length - step.keys.length);
        else if (step.kind === 'open') {
          const id = Object.keys(fw.menus).find((m) => fw.menus[m]?.name === step.target && (fw.menus[m]?.parent === (at.at(-1) ?? null) || fw.menus[m]?.parent === null)) ?? '';
          at = menuPath(fw, id);
        } else if (step.kind === 'pick' || step.kind === 'type') assert.equal(at.at(-1), step.choice?.setting.menu, `${a.id} + ${b.id}`);
      }
    }
  }
});

test('a needed setting comes first', () => {
  const steps = guide('#above-4g-memory-crypto-currency-mining=disabled&re-size-bar-support=disabled');
  assert.deepEqual(steps.filter((s) => s.kind === 'pick').map((s) => s.target), ['Re-Size BAR Support', 'Above 4G memory/Crypto Currency mining']);
});

test('unknown names and values give suggestions', () => {
  const [wrongName, wrongValue, missing] = readLink(fw, '#fast-bot=disabled&fast-boot=purple&secure-boot').problems;
  assert.equal(wrongName?.kind, 'unknown-setting');
  assert.ok(wrongName?.suggestions.some((s) => s.id === 'fast-boot'));
  assert.equal(wrongValue?.kind, 'unknown-value');
  assert.equal(missing?.kind, 'missing-value');
  assert.equal(suggest(fw, 'qqqqzzzz').length, 0);
  assert.equal(readLink(fw, '#tcl=99999').problems[0]?.kind, 'unknown-value');
});

test('the same name in two menus asks which one', () => {
  const [problem] = readLink(fw, '#Boot Option #1=UEFI USB Key').problems;
  assert.equal(problem?.kind, 'ambiguous');
  assert.deepEqual(problem?.suggestions.map((s) => s.id), ['boot.boot-option-1', 'hdd-order.boot-option-1']);
  assert.equal(readLink(fw, '#boot.boot-option-1=uefi-usb-key').choices.length, 1);
});

test('actions are not mixed with other settings', () => {
  const { choices, problems } = readLink(fw, '#restore-defaults&fast-boot=disabled');
  assert.deepEqual(choices.map((c) => c.setting.id), ['fast-boot']);
  assert.equal(problems[0]?.kind, 'alone');
});

test('search finds common names', () => {
  /** @type {[string, string][]} */
  const wanted = [['xmp', 'extreme-memory-profile-xmp'], ['vt-x', 'intel-virtualization-tech'], ['resizable bar', 're-size-bar-support'], ['tpm', 'security-device-support'], ['wake on lan', 'resume-by-pci-e-device'], ['fast boot', 'fast-boot']];
  for (const [query, id] of wanted) assert.equal(search(fw, query)[0]?.id, id, query);
});

test('source files stay below 1000 lines', () => {
  for (const file of readdirSync(new URL('src/', ROOT))) assert.ok(readFileSync(new URL(`src/${file}`, ROOT), 'utf8').split('\n').length <= 1000, file);
});
