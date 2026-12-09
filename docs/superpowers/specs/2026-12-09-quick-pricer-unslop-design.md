# Quick Pricer unslop redesign: design

Date: 2026-12-09
Status: approved by the user (direction), written up as a short design

## Intent

The userscript's UI reads as AI-generated: heavy 800/900 weights, uppercase tracked labels, an emoji lock icon, violet glows, bouncy springs and a looping RW dot. The goal is a UI that looks designed for a Torn bazaar pricing tool, without changing features, copy meaning, or section order.

## Goals

- Replace the Pastel lavender system with the direction below.
- Keep every feature and behavior, and keep the `qp-` class names so `tests/script.test.js` still applies.
- Update `docs/pastel-theme.md` to describe the new system.

## Non-goals

- No behavior, selector or logic changes.
- No change to the bubble's route logic, the changelog content, or the API code.
- No new fonts beyond the existing Nunito request, which is swapped for a system stack only if tests and the direction need it (see Constraints).

## Anti-goals

- Visible regressions in readability, focus rings or touch targets on PDA.
- Any new decoration to replace removed decoration.

## Direction

- **Product:** a userscript that prices Torn bazaar listings from market data and fills them in one click.
- **Character:** dense, exact, a little dry.
- **World:** a market stall's price ledger, set against Torn's dark interface. Graphite surfaces, off-white ink, tabular figures.
- **Moments:** the Quick Fill result, a large tabular "market vs. your price" figure with the discount beside it.
- **Signature:** a dotted leader line between each settings label and its value.

## Approaches considered

1. **Token swap plus rule cleanup (chosen).** Replace the `:root` tokens with the graphite and brass set, then fix each rule that carries slop. Smallest diff, keeps the test selectors.
2. **Rewrite the style block from scratch.** Cleaner in principle, but it risks breaking the selectors and properties the tests assert on, and it is a larger diff for no visible gain.
3. **Restyle only the modal, leave bubble and toasts.** Leaves the lavender in the bubble and toasts, which breaks the one-direction rule.

Choice: option 1. Rewriting from scratch was rejected because the tests pin specific selectors and properties.

## Design

- **Tokens:** graphite neutrals for surfaces and borders, off-white ink, three text roles, and one brass accent `#d9a441` with dark text on it for the primary action. The RW orange and the danger and ok tints are kept as status colors, toned to sit inside the graphite palette.
- **Type:** weights 400, 500 and 600 only, sentence case, no negative tracking on small text, tabular figures for prices.
- **Icons:** the 🔒 emoji becomes a Material line icon at 16px.
- **Motion:** the modal and toasts fade and rise a few pixels. No spring curves. The RW dot is a static marker. Transitions name their properties.
- **Shadows:** neutral and small, with no colored glows.
- **Signature:** a dotted leader between settings labels and values.

## Constraints

- `tests/script.test.js` pins selectors (for example, `.qp-head__badge { ... color: var(--qp-accent) }`) and forbids `font-size` on the warn and RW badges. Those must keep passing.
- The `###PDA-APIKEY###` literal must stay exactly once.
- Lint and tests run in CI on every pull request.

## What is left to the builder

- Exact graphite ramp values and the dark-text contrast check on brass.
- Whether the leader line is pure CSS or a small element.
- How the RW dot's static state reads without the blink.
