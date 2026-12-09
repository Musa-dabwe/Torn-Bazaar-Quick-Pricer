# Graphite Theme: Quick Pricer design reference

The **Graphite** theme is the design system for the injected UI of Torn Bazaar Quick
Pricer (`qp-` prefix). It covers the settings panel, the API-key prompt, confirmations,
toasts, the floating bubble and the per-item buttons. It replaces the earlier Pastel
lavender system.

Direction, written with the design:

- **Product:** a userscript that prices Torn bazaar listings from market data and fills
  them in one click.
- **Character:** dense, exact, a little dry.
- **World:** a market stall's price ledger, set against Torn's dark interface. Graphite
  surfaces, off-white ink, tabular figures.
- **Signature:** a dotted leader line between each settings label and its value.

## Color tokens

These values are declared in the `:root` block of the injected stylesheet:

```css
:root {
  --qp-accent:        #d9a441;   /* primary action, focus, key figure       */
  --qp-accent-hover:  #c99236;   /* accent hover                             */
  --qp-accent-ink:    #1d1a14;   /* text on the accent, 7.7:1 contrast        */
  --qp-accent-bg:     rgba(217,164,65,.14);
  --qp-surface:       #1b1c1f;   /* modal, toast and bubble surface          */
  --qp-field-bg:      #232429;   /* inputs, cards, ghost buttons             */
  --qp-hover:         #2c2d33;   /* hover on ghost and close controls        */
  --qp-track:         #777983;   /* toggle track when off                    */
  --qp-border:        rgba(240,238,232,.09);
  --qp-ink:           #f0eee8;   /* primary text                             */
  --qp-ink-2:         #b9b6ad;   /* secondary text                           */
  --qp-muted:         #a09e96;   /* labels, meta, icons                      */
  --qp-ok:            #6fbf8f;
  --qp-ok-bg:         rgba(111,191,143,.14);
  --qp-danger:        #f09a9a;
  --qp-danger-bg:     rgba(224,128,128,.14);
  --qp-danger-hover:  rgba(224,128,128,.22);
  --qp-warn:          #e0a766;
  --qp-warn-bg:       rgba(224,167,102,.14);
  --qp-rw:            #f0a35e;   /* ranked-war marker                        */
  --qp-rw-bg:         rgba(240,163,94,.16);
  --qp-font: 'Nunito', system-ui, sans-serif;
}
```

## Rules

- Type uses weights 400 to 600 only. No 700 to 900.
- Labels are sentence case, with no uppercase tracking.
- Text on the brass accent uses `--qp-accent-ink`, never white.
- Shadows are neutral and small. No colored glows.
- Motion is one short fade and rise (`qp-fade-rise`, 0.18s, ease-out). No springs,
  overshoot or looping animation. The RW marker is static.
- Every interactive control, including the toggles, has a visible `:focus-visible` outline in `--qp-accent`.
- Status colors pair a strong foreground with a tint from the same palette.
- Text meets 4.5:1 and non-text state indicators meet 3:1 against their surface.

## Components

| Component | Notes |
|---|---|
| Settings and API-key modal | Surface card, 20px radius, neutral shadow. |
| Field label | Sentence case, muted, 11px, weight 500. |
| Number grid | Three cells labeled Discount or Markup, Alert at, and Cache. |
| Toggle rows | Name with a dotted leader to the toggle, description below. |
| Note strip | Warn tint with a 16px `key` icon, replacing the lock emoji. |
| Buttons | Primary (brass, dark ink), ghost, danger and RW. 12px radius. |
| Floating bubble | 52px circle, brass, neutral shadow, route action inside. |
| Toasts | Surface pill with a status icon. Fade and rise in. |
</content>
