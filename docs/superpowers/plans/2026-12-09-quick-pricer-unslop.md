# Quick Pricer unslop redesign Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Restyle the Quick Pricer userscript UI from the lavender Pastel system to the approved graphite and brass direction, removing the listed slop, with no behavior change.

**Architecture:** Every visual rule lives in the single `<style id="qp-style">` block of `torn-bazaar-quick-pricer.user.js`. Change the `:root` tokens first, then the rules that carry slop, then the few inline HTML strings (labels, the lock emoji, the "Cleared" button text). New invariants are pinned by tests in `tests/script.test.js` before the change.

**Tech Stack:** Plain JavaScript userscript, CSS in a template string, Vitest + jsdom, ESLint flat config.

**Spec:** `docs/superpowers/specs/2026-12-09-quick-pricer-unslop-design.md`

## Global Constraints

- Keep every `qp-` class name. Tests assert on selectors such as `.qp-head__badge`.
- `.qp-head__badge--warn` and `.qp-head__badge--rw` each declared exactly once, with no `font-size` in either.
- The literal `###PDA-APIKEY###` appears exactly once in the script. Do not add it or copy it anywhere.
- Font weights 400, 500 and 600 only. No 700, 800 or 900 anywhere in the style block.
- Brass accent `#d9a441`, with dark ink `#1d1a14` text on it. Contrast must reach 4.5:1 (check it in Task 1).
- Sentence case, no uppercase tracked labels, no `letter-spacing` below 0 on small text.
- No `@keyframes` with bounce or spring curves, no `infinite` animations, no `transition: all`.
- The toast text "Cleared N items (M fields)" and the button word "Cleared" stay exactly as the tests expect.
- Lint (`npm run lint`) and tests (`npm test`) pass at the end.

## Review Focus

- The Torn page's own dark background behind the modal: the overlay must still read as a modal. Covered by the overlay test in Task 1.
- Focus visibility on graphite: every focusable control keeps a visible ring. Covered by the focus test in Task 3.
- The RW dot without its blink still reads as a marker on the RW badge. Covered by the RW dot test in Task 4.
- Narrow PDA width (320 px modal): labels and numbers still fit in the three-column number grid. Covered by the numgrid test in Task 2.
- The API key stays out of any new markup or copy. Covered by the existing key-storage test, which Task 2 must keep green.

---

### Task 1: Tokens, weights and the new invariant tests

**Files:**
- Modify: `torn-bazaar-quick-pricer.user.js:313-330` (the `:root` block) and every `font:` declaration in the style block (lines ~312–617)
- Test: `tests/script.test.js` (add a new `describe` block near the existing style tests, ~line 50–90)

**Interfaces:**
- Consumes: the existing `document.getElementById('qp-style').textContent` pattern from `tests/script.test.js`.
- Produces: CSS custom properties `--qp-accent`, `--qp-accent-ink`, `--qp-accent-bg`, `--qp-ink`, `--qp-ink-2`, `--qp-muted`, `--qp-surface`, `--qp-field-bg`, `--qp-border`, `--qp-ok`, `--qp-ok-bg`, `--qp-danger`, `--qp-danger-bg`, `--qp-warn`, `--qp-warn-bg`, `--qp-rw`, `--qp-rw-bg`, `--qp-font`. Later tasks use these names.

- [ ] **Step 1: Write the failing tests**

Add to `tests/script.test.js`:

```js
describe('unslop direction', () => {
    const css = () => document.getElementById('qp-style').textContent;

    it('uses no weights above 600', () => {
        expect(css()).not.toMatch(/font(?:-weight)?:\s*(?:[^;]*\s)?(?:700|800|900)\b/);
    });

    it('sets the brass accent token and no lavender accent', () => {
        expect(css()).toContain('--qp-accent:    #d9a441');
        expect(css()).not.toContain('#7a6bd6');
    });
});
```

Note: the test runs after the script is loaded, the same way the existing style tests read the `qp-style` element. Use the same setup block as the nearest existing style test.

- [ ] **Step 2: Run the tests to verify they fail**

Run: `npm test -- -t "unslop direction"`
Expected: FAIL, because the style still has 800/900 weights and `#7a6bd6`.

- [ ] **Step 3: Replace the `:root` tokens**

In the `:root` block, set the values from the spec: graphite surfaces (`--qp-surface: #1b1c1f`, `--qp-field-bg: #232429`, `--qp-border: rgba(240,238,232,.08)`), off-white ink (`--qp-ink: #f0eee8`, `--qp-ink-2: #b9b6ad`, `--qp-muted: #8c8a83`), brass accent (`--qp-accent: #d9a441`, `--qp-accent-ink: #1d1a14`, `--qp-accent-bg: rgba(217,164,65,.14)`), status colors toned to the graphite palette, and `--qp-font: 'Nunito', system-ui, sans-serif` unchanged.

- [ ] **Step 4: Change every `font:` weight**

Replace weight 800 and 900 with 600 across the style block. Keep 700 declarations on body text as 500. Check with `grep -n "[789]00" torn-bazaar-quick-pricer.user.js` inside the style block, which must return nothing.

- [ ] **Step 5: Run the tests to verify they pass**

Run: `npm test -- -t "unslop direction"`
Expected: PASS

- [ ] **Step 6: Check contrast for dark text on brass**

Compute the contrast of `#1d1a14` on `#d9a441`. It must be at least 4.5. If it is not, lighten the ink or darken the accent, update the token, and re-run Step 5.

- [ ] **Step 7: Commit**

```bash
git add torn-bazaar-quick-pricer.user.js tests/script.test.js
git commit -m "style: switch tokens to graphite and brass, cap weights at 600"
```

---

### Task 2: Labels, copy and the lock emoji

**Files:**
- Modify: `torn-bazaar-quick-pricer.user.js` — the inline HTML strings at lines ~786, ~947–967 (`qp-label`, `qp-numcell__label`), the `Cleared ✓` line ~1033, the `ENTER KEY` placeholder ~783, and the `.qp-label`, `.qp-numcell__label` rules (~446, ~482)
- Test: `tests/script.test.js`

**Interfaces:**
- Consumes: the `getMaterialIcon(name)` helper. The `lock` icon is added as a new key in `MATERIAL_ICONS`.
- Produces: `MATERIAL_ICONS.lock` (a Material `lock` SVG, 24×24 viewBox, `fill="currentColor"`) used by `.qp-note`.

- [ ] **Step 1: Write the failing tests**

```js
describe('unslop copy and icons', () => {
    it('has no lock emoji and no uppercase tracked labels in the markup', () => {
        const script = readFileSync(resolve(testDir, '../torn-bazaar-quick-pricer.user.js'), 'utf8');
        expect(script).not.toContain('🔒');
        expect(script).not.toMatch(/>(PUBLIC API KEY|API KEY|ALERT AT|CACHE|DISCOUNT|MARKUP|ENTER KEY)</);
        expect(script).not.toContain("'DISCOUNT' : 'MARKUP'");
    });

    it('keeps the Cleared button word', () => {
        expect(readFileSync(resolve(testDir, '../torn-bazaar-quick-pricer.user.js'), 'utf8')).toContain("'Cleared'");
    });
});
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `npm test -- -t "unslop copy"`
Expected: FAIL, because the emoji and uppercase labels still exist.

- [ ] **Step 3: Replace the emoji with a line icon**

Add `lock` to `MATERIAL_ICONS` (Material `lock` path, `fill="currentColor"`). Replace each `<span>🔒</span>` with `<span class="qp-note__icon">${getMaterialIcon('lock')}</span>`. Add `.qp-note__icon svg { width: 16px; height: 16px; display: block; }` to the style block.

- [ ] **Step 4: Sentence-case the labels**

Change the label text: `PUBLIC API KEY` → `Public API key`, `API KEY` → `API key`, `ALERT AT` → `Alert at`, `CACHE` → `Cache`, `ENTER KEY` placeholder → `Enter key`, and `DISCOUNT`/`MARKUP` → `Discount`/`Markup` in both the markup and the `discountLabel.textContent` assignment (~line 1021). Make the label rules `font: 500 11px var(--qp-font); letter-spacing: 0; color: var(--qp-muted);`.

- [ ] **Step 5: Drop the check mark from the cleared button**

Change `btn.textContent = 'Cleared ✓';` to `btn.textContent = 'Cleared';`.

- [ ] **Step 6: Run the tests to verify they pass**

Run: `npm test`
Expected: PASS. The number-grid and key-storage tests stay green.

- [ ] **Step 7: Commit**

```bash
git add torn-bazaar-quick-pricer.user.js tests/script.test.js
git commit -m "style: replace lock emoji, sentence-case labels, drop check mark"
```

---

### Task 3: Motion, shadows and focus

**Files:**
- Modify: `torn-bazaar-quick-pricer.user.js` — `@keyframes qp-pop-spring` (~332), `@keyframes qp-toast-in` (~338), `.qp-modal` (~400), `.qp-item-btn` (~348), `.qp-btn--primary` (~536), `.qp-btn--rw` (~545), `.qp-bubble` (~564), `.qp-toast` (~600), plus new focus rules
- Test: `tests/script.test.js`

**Interfaces:**
- Consumes: the tokens from Task 1.
- Produces: `@keyframes qp-fade-rise` (opacity 0 → 1, `translateY(6px)` → 0, 180ms, `ease-out`). Replaces both bounce keyframes.

- [ ] **Step 1: Write the failing tests**

```js
describe('unslop motion and shadows', () => {
    const css = () => document.getElementById('qp-style').textContent;

    it('has no spring curves or overshoot keyframes', () => {
        expect(css()).not.toContain('1.56');
        expect(css()).not.toContain('qp-pop-spring');
    });

    it('has no colored glow shadows', () => {
        expect(css()).not.toMatch(/box-shadow:[^;]*rgba\(122,107,214/);
        expect(css()).not.toMatch(/box-shadow:[^;]*rgba\(240,163,94/);
    });

    it('keeps focus rings visible on graphite controls', () => {
        expect(css()).toMatch(/:focus-visible\s*\{[^}]*outline:\s*2px/);
    });
});
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `npm test -- -t "unslop motion"`
Expected: FAIL.

- [ ] **Step 3: Replace the bounce with a fade**

Delete `qp-pop-spring` and replace its use in `.qp-modal` with `animation: qp-fade-rise .18s ease-out both;`. Replace `qp-toast-in` with the same `qp-fade-rise` keyframe at `.18s`, and change `.qp-toast` to use `qp-fade-rise`.

- [ ] **Step 4: Neutral shadows and no glows**

Set `.qp-item-btn`, `.qp-btn--primary`, `.qp-btn--rw` and `.qp-bubble` `box-shadow` to `0 1px 2px rgba(0,0,0,.3)`. Keep the bubble and modal neutral. Change `.qp-btn--rw` to use the RW color with dark ink, not white.

- [ ] **Step 5: Name the transitions and add focus rings**

Replace `transition: background .15s;` and similar with `transition-property: background-color, border-color, color, transform; transition-duration: .15s;` where they appear, and keep only those properties. Add `.qp-btn:focus-visible, .qp-item-btn:focus-visible, .qp-bubble:focus-visible, .qp-close:focus-visible, .qp-toggle input:focus-visible + .qp-toggle-track { outline: 2px solid var(--qp-accent); outline-offset: 2px; }`.

- [ ] **Step 6: Run the tests to verify they pass**

Run: `npm test`
Expected: PASS.

- [ ] **Step 7: Commit**

```bash
git add torn-bazaar-quick-pricer.user.js tests/script.test.js
git commit -m "style: fade instead of spring, neutral shadows, visible focus"
```

---

### Task 4: RW dot static state and the leader-line signature

**Files:**
- Modify: `torn-bazaar-quick-pricer.user.js` — `.qp-rw-dot` (~375), `.qp-toggle-row` (~492), and the settings markup rows (~950–1000) if a leader element is needed
- Test: `tests/script.test.js`

**Interfaces:**
- Consumes: the `.qp-toggle-row__name` and `.qp-toggle-row__desc` spans.
- Produces: a leader line rendered by CSS only, using `.qp-toggle-row__name::after`, so the markup does not change.

- [ ] **Step 1: Write the failing tests**

```js
describe('unslop RW dot and leader line', () => {
    const css = () => document.getElementById('qp-style').textContent;

    it('does not blink the RW dot', () => {
        expect(css()).not.toContain('qpDotBlink');
        expect(css()).not.toMatch(/infinite/);
    });

    it('draws a dotted leader between settings labels and values', () => {
        expect(css()).toMatch(/\.qp-toggle-row__name::after\s*\{[^}]*border-bottom:[^;]*dotted/);
    });
});
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `npm test -- -t "unslop RW"`
Expected: FAIL.

- [ ] **Step 3: Make the RW dot static**

Delete `@keyframes qpDotBlink` and the `animation:` line from `.qp-rw-dot`. Keep the color rules.

- [ ] **Step 4: Add the leader line**

Add to the style block:

```css
.qp-toggle-row__name { display: flex; align-items: baseline; gap: 6px; }
.qp-toggle-row__name::after { content: ""; flex: 1; border-bottom: 1px dotted var(--qp-border); transform: translateY(-3px); }
```

Because the leader is built from `::after` on a span that is currently `display: block`, verify the toggle row still aligns. The name span and its description stay in the same block.

- [ ] **Step 5: Run the tests to verify they pass**

Run: `npm test`
Expected: PASS.

- [ ] **Step 6: Commit**

```bash
git add torn-bazaar-quick-pricer.user.js tests/script.test.js
git commit -m "style: static RW marker and dotted leader on settings rows"
```

---

### Task 5: Docs, lint and final check

**Files:**
- Modify: `docs/pastel-theme.md` (rename to `docs/graphite-theme.md` and rewrite the token table to match Task 1)
- Modify: `README.md` if it names the Pastel theme
- Test: full suite

- [ ] **Step 1: Update the theme doc**

Rewrite `docs/pastel-theme.md` as `docs/graphite-theme.md` with the final tokens from Task 1, the weights 400–600 rule, the no-glow and no-spring rules, and the leader line. Update any link to the old name in `README.md` and `docs/` (grep for `pastel-theme`).

- [ ] **Step 2: Run lint**

Run: `npm run lint`
Expected: no errors.

- [ ] **Step 3: Run tests**

Run: `npm test`
Expected: all tests pass.

- [ ] **Step 4: Check the PDA token**

Run: `grep -o "###PDA-APIKEY###" torn-bazaar-quick-pricer.user.js | wc -l`
Expected: `1`.

- [ ] **Step 5: Commit**

```bash
git add docs README.md
git commit -m "docs: describe the graphite theme and retire the pastel doc"
```

## Verification

Render the settings modal, the API-key prompt, a confirmation and a toast in a headless browser (Playwright is installed as an MCP, so use it on a local HTML harness that loads the style block), then compare with the audit list. Each listed sign must be gone, and the focus rings must show with the keyboard.
