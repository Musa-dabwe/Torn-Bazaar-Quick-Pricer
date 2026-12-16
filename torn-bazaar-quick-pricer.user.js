// ==UserScript==
// @name         Torn Bazaar Quick Pricer
// @namespace    http://tampermonkey.net/
// @version      2.9.7
// @description  Auto-fill bazaar items with market-based pricing (PDA optimized)
// @author       Zedtrooper [3028329]
// @license      MIT
// @match        https://www.torn.com/bazaar.php*
// @grant        GM_setValue
// @grant        GM_getValue
// @grant        GM_xmlhttpRequest
// @grant        GM_info
// @connect      api.torn.com
// @run-at       document-end
// @noframes
// @homepage     https://github.com/Musa-dabwe/Torn-Bazaar-Quick-Pricer
// @supportURL   https://github.com/Musa-dabwe/Torn-Bazaar-Quick-Pricer/issues
// @downloadURL https://update.greasyfork.org/scripts/558562/Torn%20Bazaar%20Quick%20Pricer.user.js
// @updateURL https://update.greasyfork.org/scripts/558562/Torn%20Bazaar%20Quick%20Pricer.meta.js
// ==/UserScript==

(function() {
    'use strict';

    if (typeof GM_getValue === 'undefined') {
        console.error('[BazaarQuickPricer] GM_getValue not available! Please check Tampermonkey settings.');
        return;
    }

    const VERSION = (typeof GM_info !== 'undefined' && GM_info.script && GM_info.script.version) || '2.9.7';

    const CHANGELOG = Object.freeze([{
        version: '2.9.7',
        date: '2026-12-16',
        // Ordered user-visible-first: stopping wasted requests after a fatal
        // error leads, then cancellation, pacing, button coverage, and settings.
        notes: Object.freeze([
            'A fatal Torn API error — bad key, IP block, or disabled API — now stops a batch after a single message instead of retrying every remaining item.',
            'Leaving the bazaar page cancels queued price requests, so abandoned work no longer spends your API limit.',
            'Prices are requested 700 ms apart for headroom under Torn\'s shared 100/minute limit, and a rate-limited batch is no longer retried as one request per item.',
            'Add-page rows using Torn\'s newer classnames now get a Quick Add button, and rows that finish rendering late are retried.',
            'Settings toggles have accessible names, dialogs take focus when they open, and a corrupt cache setting can no longer disable caching.'
        ])
    }, {
        version: '2.9.6',
        date: '2026-12-15',
        // Ordered user-visible-first: the reported stuck-tooltip bug leads, then
        // the failure feedback that could no longer live in a touch-invisible title.
        notes: Object.freeze([
            'A tap or long press on a quick-add button no longer leaves a stuck "Quick Add / Undo" tooltip on Torn PDA; hover tooltips remain on non-touch desktops.',
            'A row that fails to fetch a price now says so in a toast, including on touch devices.'
        ])
    }, {
        version: '2.9.5',
        date: '2026-12-09',
        // Ordered user-visible-first: the new look leads, then the readability
        // and focus fixes, then the calmer motion.
        notes: Object.freeze([
            'The settings, prompts, toasts, bubble and item buttons use a new graphite theme with a brass accent.',
            'Text is easier to read: labels are sentence case, weights are lighter, and muted, danger and off-toggle colors meet contrast targets.',
            'Every control, including the settings toggles, shows a visible focus ring for keyboard use.',
            'Dialogs and toasts fade in instead of bouncing, and the ranked-war marker no longer blinks.',
            'The API key note uses a key icon, and each settings row has a dotted line from its label to its toggle.',
            'The price flash after an update uses the new accent color.'
        ])
    }, {
        version: '2.9.4',
        date: '2026-09-25',
        // Ordered user-visible-first: the two behavior changes and the route
        // support lead, then the cosmetic bubble, then the plumbing notes.
        notes: Object.freeze([
            'The Add bubble fills prices, then switches to a close icon whose tap clears the price and quantity of every listed item, and switching Add category returns it to Fill.',
            'Long-press the bubble to open Settings from any supported view.',
            'The info button in the Settings header opens the changelog above the panel, so closing it leaves your settings edits alone.',
            'Clear cache is now a text-only button.',
            'Route-aware actions change the icon and action across the Add and Manage views, and the changelog now opens on the Add route.',
            'The floating control is now a circular Material 3 bubble that fits mobile and desktop layouts.',
            'Fresh cached prices stay local; API v2 batches now price up to ten uncached items per request.',
            'PDA initialization remains compatible with delayed page and hash-route loading.',
            'v1 fallback and rate-limit safeguards keep request spacing and recovery behavior intact.'
        ])
    }]);

    console.log(`[BazaarQuickPricer] v${VERSION} Starting (PDA optimized)...`);

    // =====================================================================
    // CONFIGURATION
    // =====================================================================

    /** Torn API keys are exactly 16 alphanumeric characters. */
    function isValidApiKey(k) {
        return typeof k === 'string' && /^[a-zA-Z0-9]{16}$/.test(k);
    }

    /** Discounts outside 0–99.9% would produce negative or absurd prices. */
    function clampDiscount(val) {
        const n = parseFloat(val);
        if (!Number.isFinite(n)) return 0;
        return Math.min(Math.max(n, 0), 99.9);
    }

    /** Price-change alert threshold: 0 confirms every change, capped at 1000%. */
    function clampThreshold(val) {
        const n = parseFloat(val);
        if (!Number.isFinite(n)) return 20;
        return Math.min(Math.max(n, 0), 1000);
    }

    /** Cache lifetime: whole minutes, 1–120, defaulting to 5 when unparseable. */
    function clampCacheTimeout(val) {
        const n = parseInt(val, 10);
        if (!Number.isFinite(n)) return 5;
        return Math.min(Math.max(n, 1), 120);
    }

    // In-memory settings cache: storage is hit once per key, then reads stay in
    // memory (hot paths read settings once per item) and writes go through to
    // GM_setValue immediately.
    const settingsCache = {};
    function getSetting(name, def) {
        if (!(name in settingsCache)) settingsCache[name] = GM_getValue(name, def);
        return settingsCache[name];
    }
    function setSetting(name, val) {
        settingsCache[name] = val;
        GM_setValue(name, val);
    }

    // Torn PDA key injection — runs once at startup, before any settings read.
    // NOTE: this literal is the ONLY occurrence of the PDA placeholder in the whole
    // file. Torn PDA's script manager does a global find/replace of every occurrence
    // of the placeholder token in the source with the real key before running it — so
    // if the token appears anywhere else (even in a comment or a comparison), that
    // text gets rewritten too and silently breaks. Validate by format instead, never
    // by string equality against the token itself.
    (function persistInjectedPdaKey() {
        const injected = '###PDA-APIKEY###';
        if (isValidApiKey(injected) && injected !== GM_getValue('tornApiKey', '')) {
            GM_setValue('tornApiKey', injected); // persist so it survives even without re-injection
        }
    })();

    const CONFIG = {
        get defaultDiscount() { return clampDiscount(getSetting('discountPercent', 0)); },
        set defaultDiscount(val) { setSetting('discountPercent', clampDiscount(val)); },
        get apiKey() {
            const k = getSetting('tornApiKey', '');
            return isValidApiKey(k) ? k : '';
        },
        set apiKey(val) { setSetting('tornApiKey', val); },
        get disableNpcCheck() { return getSetting('disableNpcCheck', false); },
        set disableNpcCheck(val) { setSetting('disableNpcCheck', val); },
        get skipRwWeapons() { return getSetting('skipRwWeapons', true); },
        set skipRwWeapons(val) { setSetting('skipRwWeapons', val); },
        // $1 is Torn's convention for intentional giveaway/transfer listings —
        // batch runs must not "correct" them to market value.
        get skipDollarItems() { return getSetting('skipDollarItems', true); },
        set skipDollarItems(val) { setSetting('skipDollarItems', val); },
        // Direction of the percentage adjustment: true = N% below market (discount,
        // the default), false = N% above market (markup). Replaces the old "type a
        // negative discount" trick that got clamped away — the magnitude is always a
        // positive 0–99.9% and this flag chooses the sign.
        get priceBelowMarket() { return getSetting('priceBelowMarket', true); },
        set priceBelowMarket(val) { setSetting('priceBelowMarket', val); },
        get priceDiffThreshold() { return clampThreshold(getSetting('priceDiffThreshold', 20)); },
        set priceDiffThreshold(val) { setSetting('priceDiffThreshold', clampThreshold(val)); },
        get cacheTimeoutMin() { return clampCacheTimeout(getSetting('cacheTimeoutMin', 5)); },
        set cacheTimeoutMin(val) { setSetting('cacheTimeoutMin', clampCacheTimeout(val)); },
        get cacheTimeout() { return this.cacheTimeoutMin * 60 * 1000; }
    };

    // =====================================================================
    // PRICE CACHE  (in-memory copy of the persisted cache; stale entries are
    // pruned at startup and writes are debounced into a single GM_setValue so
    // batch runs don't re-serialize the whole object once per item)
    // =====================================================================

    let priceCache = GM_getValue('priceCache', {});
    let priceCachePersistTimer = null;

    (function pruneStalePrices() {
        const now = Date.now();
        let dirty = false;
        for (const id of Object.keys(priceCache)) {
            const entry = priceCache[id];
            if (!entry || !entry.timestamp || now - entry.timestamp >= CONFIG.cacheTimeout) {
                delete priceCache[id];
                dirty = true;
            }
        }
        if (dirty) GM_setValue('priceCache', priceCache);
    })();

    function cachePrice(itemId, marketValue, sellPrice) {
        priceCache[itemId] = { marketValue, sellPrice, timestamp: Date.now() };
        clearTimeout(priceCachePersistTimer);
        priceCachePersistTimer = setTimeout(() => GM_setValue('priceCache', priceCache), 500);
    }

    function getCachedPrice(itemId) {
        const entry = priceCache[itemId];
        if (entry && entry.timestamp && Date.now() - entry.timestamp < CONFIG.cacheTimeout) return entry;
        return null;
    }

    function clearPriceCache() {
        priceCache = {};
        clearTimeout(priceCachePersistTimer);
        GM_setValue('priceCache', priceCache);
    }

    // =====================================================================
    // DEBUG LOGGING  (set the "debug" flag in script storage to enable)
    // =====================================================================

    const DEBUG = getSetting('debug', false);
    function log(...args) {
        if (DEBUG) console.log('[BazaarQuickPricer]', ...args);
    }

    // =====================================================================
    // TORN DOM SELECTORS  (single source of truth: Torn's CSS-module class
    // hashes change on front-end rebuilds, so every fragile selector lives
    // here and a breakage is a one-spot fix)
    // =====================================================================

    const SELECTORS = {
        bazaarRoot: '#bazaarRoot',
        bazaarRootLegacy: '.bazaar-main-wrap',
        // Add-items page
        itemLists: 'ul.items-cont, div[class*="itemsContainner___"], div[class*="rowItems___"]',
        addItems: 'li.clearfix:not(.disabled), div[class*="item___GYCYJ"], div[class*="item___khvF6"]',
        allAddItems: 'ul.items-cont li.clearfix:not(.disabled), div[class*="itemsContainner___"] div[class*="item___"], div[class*="rowItems___"] div[class*="item___"]',
        tabItemClass: 'item___UN3Mg', // tab entries share the item___ prefix; excluded everywhere
        itemTitle: 'div[class*="name___"], div.title-wrap',
        itemDescription: 'div[class*="description___"], div.title-wrap',
        itemImage: 'div.image-wrap img',
        amountWrap: 'div[class*="amount___"], div.amount-main-wrap',
        priceWrap: 'div[class*="price___"], div.price',
        quantityCheckbox: 'div.choice-container, [class*="choiceContainer___"]',
        // Manage page
        manageItems: 'div[class*="item___"]',
        managePriceWrap: 'div[class*="price"]',
        managePriceInput: 'input.input-money, input',
        sectionHeadings: 'div[role="heading"], div[class*="title"], div[class*="panelHeader"], div[class*="titleContainer"]',
        // RW detection
        rwBonusIcons: 'ul.bonuses-wrap li.bonus i[class^="bonus-attachment-"]',
        rarityGlow: 'div.title-wrap div.image-wrap[class*="glow-"]'
    };

    const warnedSelectors = new Set();
    /** Warn once per selector when an expected element is missing (Torn markup change). */
    function warnSelectorMiss(name) {
        if (warnedSelectors.has(name)) return;
        warnedSelectors.add(name);
        console.warn(`[BazaarQuickPricer] Selector "${name}" matched nothing — Torn's markup may have changed`);
    }

    // =====================================================================
    // RW WEAPON DETECTION
    // =====================================================================

    const RW_BONUS_NAMES = new Set([
        'achilles', 'assassinate', 'backstab', 'berserk', 'bleed', 'blindside',
        'bloodlust', 'comeback', 'conserve', 'cripple', 'crusher', 'cupid',
        'deadeye', 'deadly', 'disarm', 'double-edged', 'double tap', 'empower',
        'eviscerate', 'execute', 'expose', 'finale', 'focus', 'frenzy', 'fury',
        'grace', 'home run', 'irradiate', 'motivation', 'paralyze', 'parry',
        'penetrate', 'plunder', 'powerful', 'proficience', 'puncture', 'quicken',
        'rage', 'revitalize', 'roshambo', 'slow', 'smurf', 'specialist',
        'stricken', 'stun', 'suppress', 'sure shot', 'throttle', 'warlord',
        'weaken', 'wind-up', 'wither',
        'blindfire', 'burn', 'demoralize', 'emasculate', 'freeze', 'hazardous',
        'lacerate', 'laceration', 'poison', 'poisoned', 'shock', 'sleep',
        'smash', 'spray', 'storage', 'toxin'
    ]);

    /**
     * Detect whether an item row is a ranked-war weapon.
     * Torn renders RW bonuses as <i class="bonus-attachment-{name}"> inside
     * <li class="bonus left"> inside <ul class="bonuses-wrap">.
     * @returns {{isRanked: boolean, bonus: ?string, rarity: ?string}}
     */
    function getRWBonusInfo(itemElement) {
        const bonusIcons = itemElement.querySelectorAll(SELECTORS.rwBonusIcons);
        for (const icon of bonusIcons) {
            const cls = icon.className || '';
            if (cls.includes('blank-bonus')) continue;
            const match = cls.match(/bonus-attachment-([a-z0-9-]+)/i);
            if (!match) continue;
            const bonusName = match[1].toLowerCase();
            if (RW_BONUS_NAMES.has(bonusName)) {
                const rarity = detectRarity(itemElement);
                log(`RW detected: ${bonusName} (${rarity || 'unknown'})`);
                return { isRanked: true, bonus: bonusName, rarity };
            }
        }
        return { isRanked: false, bonus: null, rarity: null };
    }

    /** Rarity is encoded as glow-yellow / glow-orange / glow-red on the image wrap. */
    function detectRarity(itemElement) {
        const glowEl = itemElement.querySelector(SELECTORS.rarityGlow);
        if (!glowEl) return null;
        const cls = glowEl.className;
        if (cls.includes('glow-yellow')) return 'yellow';
        if (cls.includes('glow-orange')) return 'orange';
        if (cls.includes('glow-red'))    return 'red';
        return null;
    }

    function rwSkipLabel(info) {
        const rarity = info.rarity ? info.rarity.charAt(0).toUpperCase() + info.rarity.slice(1) : 'Unknown rarity';
        const bonus = info.bonus ? info.bonus.charAt(0).toUpperCase() + info.bonus.slice(1) : 'Unknown bonus';
        return `${rarity} ${bonus} RW weapon`;
    }

    /** Shared "price an RW weapon anyway?" dialog. @returns {Promise<boolean>} */
    function confirmRwPricing(rwInfo) {
        return qpConfirm(
            `This appears to be a ${rwSkipLabel(rwInfo)}.\nRW weapons have unique pricing not based on standard market value.\n\nPrice it anyway using the base item's market value?`,
            { title: 'RW weapon detected', confirmText: 'Price it', kind: 'rw' }
        );
    }

    // =====================================================================
    // STATE
    // =====================================================================

    const processedItems = new WeakSet();
    const processedManageItems = new WeakSet();
    let mutationDebounceTimer = null;

    // =====================================================================
    // GLOBAL CSS  (button system + badges)
    // =====================================================================

    // Best-effort cleanup of a previous instance (PDA re-injection / SPA nav
    // without a full reload): sweep any UI the old instance left in the DOM.
    ['#qp-style', '#qp-font', '.qp-bubble', '.qp-chip', '.qp-toast-wrap', '.qp-overlay'].forEach(sel =>
        document.querySelectorAll(sel).forEach(el => el.remove()));

    // Nunito is the display face of the graphite design system
    // (see docs/graphite-theme.md) — falls back to system-ui if blocked.
    const fontLink = document.createElement('link');
    fontLink.id = 'qp-font';
    fontLink.rel = 'stylesheet';
    fontLink.href = 'https://fonts.googleapis.com/css2?family=Nunito:wght@400;500;600&display=swap';
    document.head.appendChild(fontLink);

    const style = document.createElement('style');
    style.id = 'qp-style';
    style.textContent = `
        /* ── GRAPHITE DESIGN SYSTEM (shared tokens — docs/graphite-theme.md) ── */
        :root {
            --qp-accent:        #d9a441;
            --qp-accent-hover:  #c99236;
            --qp-accent-ink:    #1d1a14;
            --qp-accent-bg:     rgba(217,164,65,.14);
            --qp-surface:       #1b1c1f;
            --qp-field-bg:      #232429;
            --qp-hover:         #2c2d33;
            --qp-track:         #777983;
            --qp-border:        rgba(240,238,232,.09);
            --qp-ink:           #f0eee8;
            --qp-ink-2:         #b9b6ad;
            --qp-muted:         #a09e96;
            --qp-ok:            #6fbf8f;
            --qp-ok-bg:         rgba(111,191,143,.14);
            --qp-danger:        #f09a9a;
            --qp-danger-bg:     rgba(224,128,128,.14);
            --qp-danger-hover:  rgba(224,128,128,.22);
            --qp-warn:          #e0a766;
            --qp-warn-bg:       rgba(224,167,102,.14);
            --qp-rw:            #f0a35e;
            --qp-rw-bg:         rgba(240,163,94,.16);
            --qp-font: 'Nunito', system-ui, sans-serif;
        }

        @keyframes qp-fade-rise {
            from { transform: translateY(6px); opacity: 0; }
            to   { transform: translateY(0);   opacity: 1; }
        }

        /* ── PER-ITEM BUTTONS ── */
        .qp-item-btn {
            border: none;
            cursor: pointer;
            width: 34px; height: 34px;
            border-radius: 10px !important;
            background: var(--qp-accent) !important;
            color: var(--qp-accent-ink) !important;
            display: inline-flex; align-items: center; justify-content: center;
            box-shadow: 0 1px 2px rgba(0,0,0,.3);
            transition: background-color .15s;
            font-family: var(--qp-font) !important;
        }
        .qp-item-btn:hover { background: var(--qp-accent-hover) !important; }
        .qp-item-btn:disabled { opacity: 0.5; cursor: not-allowed; }
        .qp-item-btn.qp-btn-red {                 /* filled → undo / fetch failed */
            background: var(--qp-danger-bg) !important;
            color: var(--qp-danger) !important;
            box-shadow: none;
        }
        .qp-item-btn.qp-btn-red:hover { background: var(--qp-danger-hover) !important; }
        .qp-item-btn svg { width: 18px; height: 18px; display: block; }
        /* Icons are decorative: Torn PDA's container click listener expects an
           HTML target and throws on SVG className (an SVGAnimatedString). */
        .qp-overlay svg,
        .qp-item-btn svg { pointer-events: none; }

        .quick-price-btn, .quick-update-price-btn {
            display: flex; align-items: center; flex-shrink: 0;
            margin-left: auto; padding-right: 5px; z-index: 10;
        }

        .qp-rw-dot {                              /* static RW badge next to the button */
            width: 9px; height: 9px;
            border-radius: 50% !important;
            border: 2px solid var(--qp-surface);
            flex-shrink: 0;
            margin-right: 4px;
            pointer-events: none;
        }
        .qp-rw-dot.rw-yellow { background: #e8c97e; }
        .qp-rw-dot.rw-orange { background: var(--qp-rw); }
        .qp-rw-dot.rw-red    { background: var(--qp-danger); }
        .qp-rw-dot.rw-unknown { background: var(--qp-accent); }

        /* ── OVERLAY + MODAL SHELL ── */
        .qp-overlay {
            position: fixed; top: 0; left: 0; width: 100%; height: 100%;
            background: rgba(8,8,10,.6);
            backdrop-filter: blur(2px); -webkit-backdrop-filter: blur(2px);
            z-index: 99999;
            display: flex; align-items: center; justify-content: center;
            font-family: var(--qp-font);
            padding: 20px 15px;
            box-sizing: border-box;
        }
        .qp-modal {
            width: 320px; max-width: calc(100vw - 32px);
            background: var(--qp-surface);
            color: var(--qp-ink);
            border-radius: 20px;
            box-shadow: 0 16px 48px rgba(0,0,0,.35);
            animation: qp-fade-rise .18s ease-out both;
            max-height: 100%;
            overflow-y: auto;
        }
        .qp-head { display: flex; align-items: center; gap: 10px; padding: 18px 18px 0; }
        .qp-head__badge {
            flex: none; width: 40px; height: 40px; border-radius: 11px;
            background: var(--qp-accent-bg); color: var(--qp-accent);
            display: flex; align-items: center; justify-content: center;
        }
        .qp-head__badge svg { width: 22px; height: 22px; display: block; }
        /* The settings header badge is a real control: it opens the changelog. */
        .qp-head__badge--action {
            border: 0; padding: 0; cursor: pointer; font: inherit;
            -webkit-appearance: none; appearance: none;
        }
        .qp-head__badge--action:hover { background: var(--qp-accent); color: var(--qp-accent-ink); }
        .qp-head__badge--action:focus-visible { outline: 2px solid var(--qp-accent); outline-offset: 2px; }
        /* Every badge now holds a 22px Material icon, so the old per-variant
           text font sizing was dead styling and each variant is declared once. */
        .qp-head__badge--warn { background: var(--qp-warn-bg); color: var(--qp-warn); }
        .qp-head__badge--rw   { background: var(--qp-rw-bg);   color: var(--qp-rw); position: relative; }
        .qp-head__badge--rw .qp-rw-dot { position: absolute; right: -4px; top: -4px; margin: 0; width: 10px; height: 10px; background: var(--qp-rw); }
        .qp-head__title { font: 600 15px/1.15 var(--qp-font); color: var(--qp-ink); }
        .qp-head__sub   { font: 500 11.5px/1.3 var(--qp-font); color: var(--qp-muted); margin-top: 1px; }
        .qp-head__sub a { color: var(--qp-accent); font-weight: 600; text-decoration: none; }
        .qp-external-link { display: inline-flex; align-items: center; gap: 2px; }
        .qp-external-link svg { width: 12px; height: 12px; }
        .qp-close {
            margin-left: auto; width: 28px; height: 28px; border-radius: 50%;
            background: var(--qp-field-bg); border: none; cursor: pointer;
            font: 600 13px var(--qp-font); color: var(--qp-muted);
            display: flex; align-items: center; justify-content: center;
            flex: none;
        }
        .qp-close:hover { background: var(--qp-hover); }
        .qp-close svg { width: 16px; height: 16px; display: block; }
        .qp-body { padding: 16px 18px 18px; display: flex; flex-direction: column; gap: 12px; }

        /* ── FIELDS ── */
        .qp-label { font: 500 11px var(--qp-font); letter-spacing: 0; color: var(--qp-muted); margin-bottom: 6px; }
        .qp-field {
            display: flex; align-items: center; gap: 8px;
            background: var(--qp-field-bg);
            border: 2px solid var(--qp-border); border-radius: 12px;
            padding: 10px 12px;
        }
        .qp-field:focus-within { border-color: var(--qp-accent); }
        .qp-field input {
            flex: 1; min-width: 0; border: none; outline: none; background: transparent;
            font: 500 13px var(--qp-font); color: var(--qp-ink); letter-spacing: 1px;
        }
        .qp-eye-toggle {
            flex: none; cursor: pointer;
            color: var(--qp-muted);
            display: flex; align-items: center;
        }
        .qp-eye-toggle:hover { color: var(--qp-ink); }
        .qp-eye-toggle svg { width: 18px; height: 18px; display: block; }

        /* note strip (security hint) */
        .qp-note__icon { flex: none; display: flex; color: var(--qp-warn); }
        .qp-note__icon svg { width: 16px; height: 16px; display: block; }
        .qp-note {
            display: flex; align-items: flex-start; gap: 8px;
            background: var(--qp-warn-bg); border-radius: 12px; padding: 10px 12px;
            font: 500 11px/1.45 var(--qp-font); color: var(--qp-warn);
            margin: 0;
        }

        /* number-field grid: DISCOUNT / ALERT AT / CACHE */
        .qp-numgrid { display: grid; grid-template-columns: repeat(3, 1fr); gap: 8px; }
        .qp-numcell {
            background: var(--qp-field-bg); border: 1.5px solid var(--qp-border);
            border-radius: 12px; padding: 9px 10px;
            display: block;
        }
        .qp-numcell:focus-within { border-color: var(--qp-accent); }
        .qp-numcell__label { font: 500 10px var(--qp-font); letter-spacing: 0; color: var(--qp-muted); }
        .qp-numcell__row { display: flex; align-items: baseline; gap: 2px; margin-top: 3px; }
        .qp-numcell input {
            width: 100%; min-width: 0; border: none; outline: none; background: transparent;
            font: 600 16px var(--qp-font); color: var(--qp-ink); padding: 0;
        }
        .qp-numcell__unit { font: 600 11px var(--qp-font); color: var(--qp-muted); }

        /* ── TOGGLES ── */
        .qp-toggles-card { background: var(--qp-field-bg); border-radius: 14px; padding: 4px 12px; display: flex; flex-direction: column; }
        .qp-toggle-row {
            display: flex; align-items: center; justify-content: space-between; gap: 12px;
            padding: 10px 0;
        }
        .qp-toggle-row:not(:last-child) { border-bottom: 1.5px solid var(--qp-border); }
        .qp-toggle-row > div:first-child { flex: 1; min-width: 0; }
        .qp-toggle-row__name { font: 600 12px var(--qp-font); color: var(--qp-ink); display: flex; align-items: center; gap: 6px; }
        .qp-toggle-row__name::after { content: ""; flex: 1; border-bottom: 1px dotted var(--qp-border); }
        .qp-toggle-row__desc { font: 500 10px/1.35 var(--qp-font); color: var(--qp-muted); }

        .qp-toggle {
            position: relative;
            display: inline-block;
            flex: none;
            width: 36px;
            height: 21px;
        }
        .qp-toggle input { opacity: 0; width: 0; height: 0; }
        .qp-toggle-track {
            position: absolute;
            cursor: pointer;
            top: 0; left: 0; right: 0; bottom: 0;
            background: var(--qp-track);
            border-radius: 999px !important;
            transition: background-color .15s;
        }
        .qp-toggle-track:before {
            position: absolute;
            content: "";
            width: 16px; height: 16px;
            left: 2.5px; top: 2.5px;
            border-radius: 50%;
            background: var(--qp-ink);
            box-shadow: 0 1px 3px rgba(0,0,0,.2);
            transition: transform .15s;
        }
        input:checked + .qp-toggle-track { background: var(--qp-accent); }
        input:checked + .qp-toggle-track:before { transform: translateX(15px); background: var(--qp-accent-ink); }
        .qp-toggle input:focus-visible + .qp-toggle-track { outline: 2px solid var(--qp-accent); outline-offset: 2px; }

        /* ── MODAL BUTTONS ── */
        .qp-btn-row { display: flex; gap: 8px; }
        .qp-btn {
            border: none; cursor: pointer; border-radius: 12px !important; padding: 11px 0;
            font: 600 13.5px var(--qp-font); text-align: center; flex: 1;
            display: inline-flex; align-items: center; justify-content: center; gap: 7px;
        }
        .qp-btn--primary {
            background: var(--qp-accent); color: var(--qp-accent-ink);
            box-shadow: 0 1px 2px rgba(0,0,0,.3);
        }
        .qp-btn--primary:hover { background: var(--qp-accent-hover); }
        .qp-btn--ghost  { background: var(--qp-field-bg); color: var(--qp-muted); font-weight: 600; font-size: 12px; }
        .qp-btn--ghost:hover { background: var(--qp-hover); }
        .qp-btn--danger { background: var(--qp-danger-bg); color: var(--qp-danger); font-weight: 600; font-size: 12px; }
        .qp-btn--danger:hover { background: var(--qp-danger-hover); }
        .qp-btn--rw {
            background: var(--qp-rw); color: var(--qp-accent-ink);
            box-shadow: 0 1px 2px rgba(0,0,0,.3);
        }
        .qp-help { text-align: center; font: 600 11.5px var(--qp-font); color: var(--qp-accent); text-decoration: none; }
        .qp-confirm-text {
            margin: 0;
            font: 500 12px/1.55 var(--qp-font);
            white-space: pre-line;
            color: var(--qp-ink);
        }

        /* ── CHANGELOG ── */
        .qp-changelog__version { font: 600 14px var(--qp-font); color: var(--qp-ink); margin: 0; }
        .qp-changelog__list { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 8px; }
        .qp-changelog__list li { position: relative; padding-left: 16px; font: 500 12px/1.5 var(--qp-font); color: var(--qp-ink); }
        .qp-changelog__list li::before { content: "·"; position: absolute; left: 2px; color: var(--qp-accent); font-weight: 600; }

        /* ── ROUTE-AWARE CIRCULAR BUBBLE ── */
        .qp-bubble {
            position: fixed;
            left: 50%; bottom: 24px;
            transform: translateX(-50%);
            width: 52px; height: 52px;
            border-radius: 50% !important;
            background: var(--qp-accent);
            color: var(--qp-accent-ink);
            z-index: 99998;
            box-shadow: 0 1px 2px rgba(0,0,0,.3);
            display: flex; align-items: center; justify-content: center;
            cursor: pointer;
            font-family: var(--qp-font) !important;
            touch-action: none;
            user-select: none; -webkit-user-select: none;
            transition: background-color .2s, transform .15s;
        }
        .qp-bubble:active { transform: translateX(-50%) scale(.94); }
        .qp-bubble.qp-bubble-dragging { opacity: .9; box-shadow: 0 6px 16px rgba(0,0,0,.3); cursor: grabbing; }
        .qp-bubble.qp-bubble-busy { cursor: progress; }
        .qp-bubble.qp-bubble-hidden { display: none; }
        .qp-bubble svg { width: 26px; height: 26px; display: block; pointer-events: none; }
        .qp-bubble-progress { color: var(--qp-accent-ink); font: 600 11px/1 var(--qp-font); user-select: none; }
        /* Add route "fill" state: the word is the affordance, so it is styled as
           boldly as an icon would be and never wraps inside the circle. */
        .qp-bubble-label { color: var(--qp-accent-ink); font: 600 13px/1 var(--qp-font); letter-spacing: -.2px; user-select: none; }

        /* ── FOCUS ── */
        .qp-btn:focus-visible { outline: 2px solid var(--qp-accent); outline-offset: 2px; }
        .qp-item-btn:focus-visible { outline: 2px solid var(--qp-accent); outline-offset: 2px; }
        .qp-bubble:focus-visible { outline: 2px solid var(--qp-accent); outline-offset: 2px; }
        .qp-close:focus-visible { outline: 2px solid var(--qp-accent); outline-offset: 2px; }

        /* ── TOASTS ── */
        .qp-toast-wrap {
            position: fixed;
            bottom: 70px; left: 50%;
            transform: translateX(-50%);
            z-index: 100000;
            display: flex; flex-direction: column-reverse; gap: 8px; align-items: center;
            pointer-events: none;
        }
        .qp-toast {
            display: flex; align-items: center; gap: 8px;
            background: var(--qp-surface); border-radius: 999px; padding: 8px 16px 8px 10px;
            box-shadow: 0 2px 8px rgba(0,0,0,.2);
            font: 600 11.5px/1.3 var(--qp-font); color: var(--qp-ink);
            max-width: min(320px, calc(100vw - 32px));
            animation: qp-fade-rise .18s ease-out both;
        }
        .qp-toast__icon {
            flex: none; width: 20px; height: 20px; border-radius: 50%;
            display: flex; align-items: center; justify-content: center;
            font: 600 12px var(--qp-font);
        }
        .qp-toast__icon svg { width: 15px; height: 15px; display: block; }
        .qp-toast-success .qp-toast__icon { background: var(--qp-ok-bg);     color: var(--qp-ok); }
        .qp-toast-error   .qp-toast__icon { background: var(--qp-danger-bg); color: var(--qp-danger); }
        .qp-toast-info    .qp-toast__icon { background: var(--qp-warn-bg);   color: var(--qp-warn); font-size: 11px; }
    `;
    document.head.appendChild(style);

    // Material Design Icons are embedded to keep the userscript self-contained.
    const MATERIAL_ICONS = Object.freeze({
        info: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M0 0h24v24H0z" fill="none"/><path d="M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm1 15h-2v-6h2v6zm0-8h-2V7h2v2z"/></svg>`,
        refresh: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M17.65 6.35C16.2 4.9 14.21 4 12 4c-4.42 0-7.99 3.58-7.99 8s3.57 8 7.99 8c3.73 0 6.84-2.55 7.73-6h-2.08c-.82 2.33-3.04 4-5.65 4-3.31 0-6-2.69-6-6s2.69-6 6-6c1.66 0 3.14.69 4.22 1.78L13 11h7V4l-2.35 2.35z"/><path d="M0 0h24v24H0z" fill="none"/></svg>`,
        settings: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M19.43 12.98c.04-.32.07-.64.07-.98s-.03-.66-.07-.98l2.11-1.65c.19-.15.24-.42.12-.64l-2-3.46c-.12-.22-.39-.3-.61-.22l-2.49 1c-.52-.4-1.08-.73-1.69-.98l-.38-2.65C14.46 2.18 14.25 2 14 2h-4c-.25 0-.46.18-.49.42l-.38 2.65c-.61.25-1.17.59-1.69.98l-2.49-1c-.23-.09-.49 0-.61.22l-2 3.46c-.13.22-.07.49.12.64l2.11 1.65c-.04.32-.07.65-.07.98s.03.66.07.98l-2.11 1.65c-.19.15-.24.42-.12.64l2 3.46c.12.22.39.3.61.22l2.49-1c.52.4 1.08.73 1.69.98l.38 2.65c.03.24.24.42.49.42h4c.25 0 .46-.18.49-.42l.38-2.65c.61-.25 1.17-.59 1.69-.98l2.49 1c.23.09.49 0 .61-.22l2-3.46c.12-.22.07-.49-.12-.64l-2.11-1.65zM12 15.5c-1.93 0-3.5-1.57-3.5-3.5s1.57-3.5 3.5-3.5 3.5 1.57 3.5 3.5-1.57 3.5-3.5 3.5z"/></svg>`,
        key: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><g><rect fill="none" height="24" width="24"/></g><g><path d="M21,10h-8.35C11.83,7.67,9.61,6,7,6c-3.31,0-6,2.69-6,6s2.69,6,6,6c2.61,0,4.83-1.67,5.65-4H13l2,2l2-2l2,2l4-4.04L21,10z M7,15c-1.65,0-3-1.35-3-3c0-1.65,1.35-3,3-3s3,1.35,3,3C10,13.65,8.65,15,7,15z"/></g></svg>`,
        visibility: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M0 0h24v24H0z" fill="none"/><path d="M12 4.5C7 4.5 2.73 7.61 1 12c1.73 4.39 6 7.5 11 7.5s9.27-3.11 11-7.5c-1.73-4.39-6-7.5-11-7.5zM12 17c-2.76 0-5-2.24-5-5s2.24-5 5-5 5 2.24 5 5-2.24 5-5 5zm0-8c-1.66 0-3 1.34-3 3s1.34 3 3 3 3-1.34 3-3-1.34-3-3-3z"/></svg>`,
        visibility_off: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M0 0h24v24H0zm0 0h24v24H0zm0 0h24v24H0zm0 0h24v24H0z" fill="none"/><path d="M12 7c2.76 0 5 2.24 5 5 0 .65-.13 1.26-.36 1.83l2.92 2.92c1.51-1.26 2.7-2.89 3.43-4.75-1.73-4.39-6-7.5-11-7.5-1.4 0-2.74.25-3.98.7l2.16 2.16C10.74 7.13 11.35 7 12 7zM2 4.27l2.28 2.28.46.46C3.08 8.3 1.78 10.02 1 12c1.73 4.39 6 7.5 11 7.5 1.55 0 3.03-.3 4.38-.84l.42.42L19.73 22 21 20.73 3.27 3 2 4.27zM7.53 9.8l1.55 1.55c-.05.21-.08.43-.08.65 0 1.66 1.34 3 3 3 .22 0 .44-.03.65-.08l1.55 1.55c-.67.33-1.41.53-2.2.53-2.76 0-5-2.24-5-5 0-.79.2-1.53.53-2.2zm4.31-.78l3.15 3.15.02-.16c0-1.66-1.34-3-3-3l-.17.01z"/></svg>`,
        add: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M19 13h-6v6h-2v-6H5v-2h6V5h2v6h6v2z"/><path d="M0 0h24v24H0z" fill="none"/></svg>`,
        undo: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M0 0h24v24H0z" fill="none"/><path d="M12.5 8c-2.65 0-5.05.99-6.9 2.6L2 7v9h9l-3.62-3.62c1.39-1.16 3.16-1.88 5.12-1.88 3.54 0 6.55 2.31 7.6 5.5l2.37-.78C21.08 11.03 17.15 8 12.5 8z"/></svg>`,
        check_circle: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M0 0h24v24H0z" fill="none"/><path d="M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm-2 15l-5-5 1.41-1.41L10 14.17l7.59-7.59L19 8l-9 9z"/></svg>`,
        error: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M0 0h24v24H0z" fill="none"/><path d="M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm1 15h-2v-2h2v2zm0-4h-2V7h2v6z"/></svg>`,
        warning: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M0 0h24v24H0z" fill="none"/><path d="M1 21h22L12 2 1 21zm12-3h-2v-2h2v2zm0-4h-2v-4h2v4z"/></svg>`,
        sports_martial_arts: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><g><rect fill="none" height="24" width="24"/></g><g><g><polygon points="19.8,2 11.6,8.7 10.39,7.66 13.99,5.58 9.41,1 8,2.41 10.74,5.15 5,8.46 3.81,12.75 6.27,17 8,16 5.97,12.48 6.32,11.18 9.5,13 10,22 12,22 12.5,12 21,3.4"/><circle cx="5" cy="5" r="2"/></g></g></svg>`,
        open_in_new: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M0 0h24v24H0z" fill="none"/><path d="M19 19H5V5h7V3H5c-1.11 0-2 .9-2 2v14c0 1.1.89 2 2 2h14c1.1 0 2-.9 2-2v-7h-2v7zM14 3v2h3.59l-9.83 9.83 1.41 1.41L19 6.41V10h2V3h-7z"/></svg>`,
        close: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M19 6.41L17.59 5 12 10.59 6.41 5 5 6.41 10.59 12 5 17.59 6.41 19 12 13.41 17.59 19 19 17.59 13.41 12z"/><path d="M0 0h24v24H0z" fill="none"/></svg>`,
    });

    function getMaterialIcon(name) {
        return Object.hasOwn(MATERIAL_ICONS, name) ? MATERIAL_ICONS[name] : null;
    }
    // =====================================================================
    // UI HELPERS
    // =====================================================================

    /** Show/hide toggle for the API key input (click or Enter/Space). */
    function wireEyeToggle(overlay, apiInput) {
        const eyeToggle = overlay.querySelector('#qpEyeToggle');
        const flip = () => {
            const isPass = apiInput.type === 'password';
            apiInput.type = isPass ? 'text' : 'password';
            eyeToggle.innerHTML = isPass ? getMaterialIcon('visibility_off') : getMaterialIcon('visibility');
        };
        eyeToggle.addEventListener('click', flip);
        eyeToggle.addEventListener('keydown', (e) => {
            if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); flip(); }
        });
    }

    /**
     * True when `overlay` is the last `.qp-overlay` in the DOM, i.e. the one
     * painted on top. Overlays share one z-index, so document order decides.
     */
    function isTopOverlay(overlay) {
        const overlays = document.querySelectorAll('.qp-overlay');
        return overlays.length > 0 && overlays[overlays.length - 1] === overlay;
    }

    /** Dialog accessibility: role/aria attributes, Escape to close, Tab focus trap. */
    function wireOverlayA11y(overlay, onClose) {
        const modal = overlay.querySelector('.qp-modal');
        modal.setAttribute('role', 'dialog');
        modal.setAttribute('aria-modal', 'true');
        overlay.addEventListener('keydown', (e) => {
            // Overlays can legitimately stack (Settings opening the changelog), so
            // Escape belongs to the top-most one only. A buried dialog must never
            // be closed by a keystroke aimed at the dialog above it.
            if (e.key === 'Escape') {
                e.stopPropagation();
                if (isTopOverlay(overlay)) onClose();
                return;
            }

            if (e.key !== 'Tab') return;
            const focusables = overlay.querySelectorAll('button, input, a[href], [tabindex]:not([tabindex="-1"])');
            if (focusables.length === 0) return;
            const first = focusables[0];
            const last = focusables[focusables.length - 1];
            if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
            else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
        });
    }

    let toastWrap = null;

    /** Non-blocking notification. @param {'info'|'success'|'error'} kind */
    function qpToast(message, kind = 'info', duration = 4000) {
        if (!toastWrap || !document.body.contains(toastWrap)) {
            toastWrap = document.createElement('div');
            toastWrap.className = 'qp-toast-wrap';
            document.body.appendChild(toastWrap);
        }
        const toast = document.createElement('div');
        toast.className = `qp-toast qp-toast-${kind}`;
        toast.setAttribute('role', kind === 'error' ? 'alert' : 'status');
        const icon = document.createElement('span');
        icon.className = 'qp-toast__icon';
        icon.innerHTML = kind === 'success' ? getMaterialIcon('check_circle')
            : kind === 'error' ? getMaterialIcon('error')
            : getMaterialIcon('info');
        const text = document.createElement('span');
        text.textContent = message;
        toast.appendChild(icon);
        toast.appendChild(text);
        toastWrap.appendChild(toast);
        setTimeout(() => toast.remove(), duration);
    }

    /** Dismiss handlers for dialogs whose awaiting batch must settle on cancel. */
    const cancellableDialogs = new Set();

    /**
     * Non-blocking replacement for window.confirm, styled like the settings modal.
     * @returns {Promise<boolean>} true if the user confirmed
     */
    function qpConfirm(message, opts = {}) {
        return new Promise((resolve) => {
            const rw = opts.kind === 'rw';
            const overlay = document.createElement('div');
            overlay.className = 'qp-overlay';
            overlay.innerHTML = `
                <div class="qp-modal">
                    <div class="qp-head">
                        <div class="qp-head__badge ${rw ? 'qp-head__badge--rw' : 'qp-head__badge--warn'}">${rw ? getMaterialIcon('sports_martial_arts') : getMaterialIcon('warning')}${rw ? '<span class="qp-rw-dot"></span>' : ''}</div>
                        <div class="qp-head__title"></div>
                    </div>
                    <div class="qp-body">
                        <p class="qp-confirm-text"></p>
                        <div class="qp-btn-row">
                            <button class="qp-btn qp-btn--ghost" data-qp="cancel">Cancel</button>
                            <button class="qp-btn ${rw ? 'qp-btn--rw' : 'qp-btn--primary'}" data-qp="ok"></button>
                        </div>
                    </div>
                </div>
            `;
            // Literal text, never markup: callers pass only plain strings today,
            // but these options are the next thing to become dynamic.
            overlay.querySelector('.qp-head__title').textContent = opts.title || 'Confirm';
            overlay.querySelector('[data-qp="ok"]').textContent = opts.confirmText || 'Confirm';
            overlay.querySelector('.qp-confirm-text').textContent = message;
            document.body.appendChild(overlay);
            const done = (val) => {
                cancellableDialogs.delete(dismiss);
                overlay.remove();
                resolve(val);
            };
            const dismiss = () => done(false);
            cancellableDialogs.add(dismiss);
            overlay.querySelector('[data-qp="ok"]').onclick = () => done(true);
            overlay.querySelector('[data-qp="cancel"]').onclick = () => done(false);
            overlay.onclick = (e) => { if (e.target === overlay) done(false); };
            wireOverlayA11y(overlay, () => done(false));
            overlay.querySelector('[data-qp="ok"]').focus();
        });
    }

    // =====================================================================
    // UI — API KEY PROMPT
    // =====================================================================

    function showApiKeyPrompt() {
        const overlay = document.createElement('div');
        overlay.className = 'qp-overlay';
        overlay.innerHTML = `
            <div class="qp-modal">
                <div class="qp-head">
                    <div class="qp-head__badge">${getMaterialIcon('key')}</div>
                    <div>
                        <div class="qp-head__title">Quick Pricer</div>
                        <div class="qp-head__sub">Needs your public API key</div>
                    </div>
                    <button class="qp-close" id="qpCancel" aria-label="Close">${getMaterialIcon('close')}</button>
                </div>
                <div class="qp-body">
                    <div>
                        <div class="qp-label">Public API key</div>
                        <div class="qp-field">
                            <input type="password" id="qpApiKey" placeholder="Enter key" autocomplete="off" spellcheck="false" aria-label="Torn API key" />
                            <div class="qp-eye-toggle" id="qpEyeToggle" role="button" tabindex="0" aria-label="Show or hide API key">${getMaterialIcon('visibility')}</div>
                        </div>
                    </div>
                    <div class="qp-note"><span class="qp-note__icon">${getMaterialIcon('key')}</span><span>A <strong>Public</strong>-level key is enough — the script
                    only reads item market prices. Create one at Torn &gt; Settings &gt; API Keys &gt; Create Key &gt; Public.
                    Never paste a Full Access key into third-party scripts.</span></div>
                    <button class="qp-btn qp-btn--primary" id="qpSave">Authorize</button>
                    <a class="qp-help" href="https://www.torn.com/preferences.php#tab=api" target="_blank" rel="noopener">Where do I find my key? →</a>
                </div>
            </div>
        `;
        document.body.appendChild(overlay);

        const apiInput = overlay.querySelector('#qpApiKey');
        wireEyeToggle(overlay, apiInput);

        // Every exit path removes the prompt first and only then runs the
        // changelog gate, so the two modals can never be stacked.
        const closePrompt = () => { overlay.remove(); maybeShowChangelog(); };
        overlay.querySelector('#qpSave').onclick = () => {
            const key = apiInput.value.trim();
            if (isValidApiKey(key)) {
                CONFIG.apiKey = key;
                overlay.remove();
                // No reload needed: the bubble, observer, and item buttons are already
                // wired up; the queue simply starts working once a key exists.
                qpToast('API key saved', 'success');
                maybeShowChangelog();
            } else {
                qpToast('Please enter a valid 16-character alphanumeric API key', 'error');
            }
        };
        overlay.querySelector('#qpCancel').onclick = closePrompt;
        overlay.onclick = (e) => { if (e.target === overlay) closePrompt(); };
        wireOverlayA11y(overlay, closePrompt);
        // Without focus inside the dialog, Escape and the Tab trap never see a
        // keydown and the user tabs through the page behind the scrim instead.
        apiInput.focus();
    }

    /** The version the user has already been shown the changelog for. */
    const CHANGELOG_SEEN_KEY = 'changelogSeenVersion';

    function shouldShowChangelogForVersion() {
        return getSetting(CHANGELOG_SEEN_KEY, '') !== VERSION;
    }

    function markChangelogSeen() {
        setSetting(CHANGELOG_SEEN_KEY, VERSION);
    }

    /**
     * Run the once-per-version changelog gate. The route check lives here, not at
     * the call sites, because the API-key prompt's close paths call this from any
     * route: opening the changelog on an unsupported route would both show UI
     * where no bubble exists and mark the version seen, so the user would never
     * see it on the first real Add visit. Also skipped while another script
     * overlay (e.g. the API-key prompt or the Settings panel) is up, so the gate
     * never stacks a second dialog; the dismissing prompt calls this again once
     * it is gone. (The Settings info action deliberately stacks the changelog
     * above the panel, but it does so through showChangelog, never this gate.)
     */
    function maybeShowChangelog() {
        if (getBubbleTab() !== 'add') return false;
        if (!shouldShowChangelogForVersion() || changelogOpen) return false;
        if (document.querySelector('.qp-overlay')) return false;
        showChangelog();
        return true;
    }

    function showChangelog() {
        if (changelogOpen) return;
        changelogOpen = true;
        // Appended last so, when it is opened on top of another overlay (the
        // Settings info action), it paints above it and `isTopOverlay` gives it
        // exclusive ownership of Escape.
        // Show the notes for the running version. Falling back to the newest
        // entry only covers a changelog that has not been given an entry for
        // this version yet; VERSION is what the gate keys on, so the modal must
        // never describe a different release than the one just gated.
        const entry = CHANGELOG.find(item => item.version === VERSION) || CHANGELOG[0];
        const overlay = document.createElement('div');
        overlay.className = 'qp-overlay';
        const modal = document.createElement('div');
        modal.className = 'qp-modal';
        const head = document.createElement('div');
        head.className = 'qp-head';
        const badge = document.createElement('div');
        badge.className = 'qp-head__badge';
        badge.innerHTML = getMaterialIcon('info');
        const title = document.createElement('div');
        title.className = 'qp-head__title';
        title.textContent = "What's new";
        const closeButton = document.createElement('button');
        closeButton.className = 'qp-close';
        closeButton.id = 'qpChangelogClose';
        closeButton.setAttribute('aria-label', 'Close');
        closeButton.innerHTML = getMaterialIcon('close');
        head.append(badge, title, closeButton);

        const body = document.createElement('div');
        body.className = 'qp-body';
        const sub = document.createElement('div');
        sub.className = 'qp-head__sub';
        sub.textContent = `Quick Pricer v${VERSION}`;
        const version = document.createElement('p');
        version.className = 'qp-changelog__version';
        version.textContent = `${entry.version} · ${entry.date}`;
        const list = document.createElement('ul');
        list.className = 'qp-changelog__list';
        entry.notes.forEach(note => {
            const item = document.createElement('li');
            item.textContent = note;
            list.appendChild(item);
        });
        body.append(sub, version, list);
        modal.append(head, body);
        overlay.appendChild(modal);
        document.body.appendChild(overlay);

        // Whatever had focus before this dialog opened is where the user will go
        // back to when it closes. Captured before `closeButton.focus()` below, and
        // for the settings info flow that is the still-mounted info button, so
        // dismissing the changelog leaves the keyboard exactly where it was.
        const previouslyFocused = document.activeElement;

        // Every close path (button, scrim, Escape) counts as "seen" so the
        // changelog is shown exactly once per version.
        const close = () => {
            changelogOpen = false;
            markChangelogSeen();
            overlay.remove();
            // Only hand focus back to an element that is still in the document:
            // the previous focus can be gone (removed with another dialog, or a
            // node torn down mid-interaction), and focusing a detached node would
            // silently drop focus to the body with no error to catch.
            if (previouslyFocused && previouslyFocused.isConnected && typeof previouslyFocused.focus === 'function') {
                previouslyFocused.focus();
            }
        };
        closeButton.addEventListener('click', close);
        overlay.addEventListener('click', event => { if (event.target === overlay) close(); });
        wireOverlayA11y(overlay, close);
        closeButton.focus();
    }

    function showSettingsPanel() {
        const overlay = document.createElement('div');
        overlay.className = 'qp-overlay';
        overlay.innerHTML = `
            <div class="qp-modal">
                <div class="qp-head">
                    <button type="button" class="qp-head__badge qp-head__badge--action" id="qpSettingsInfo" aria-label="What's new in Quick Pricer">${getMaterialIcon('info')}</button>
                    <div>
                        <div class="qp-head__title">Quick Pricer settings</div>
                        <div class="qp-head__sub">v${VERSION} · <a class="qp-external-link" href="https://github.com/Musa-dabwe/Torn-Bazaar-Quick-Pricer" target="_blank" rel="noopener">GitHub ${getMaterialIcon('open_in_new')}</a></div>
                    </div>
                    <button class="qp-close" id="qpCancel" aria-label="Close">${getMaterialIcon('close')}</button>
                </div>
                <div class="qp-body">
                    <div>
                        <div class="qp-label">API key</div>
                        <div class="qp-field">
                            <input type="password" id="qpApiKey" autocomplete="off" spellcheck="false" aria-label="Torn API key" />
                            <div class="qp-eye-toggle" id="qpEyeToggle" role="button" tabindex="0" aria-label="Show or hide API key">${getMaterialIcon('visibility')}</div>
                        </div>
                    </div>
                    <div class="qp-note"><span class="qp-note__icon">${getMaterialIcon('key')}</span><span>A <strong>Public</strong>-level key is enough — the script only reads item market data.</span></div>
                    <div class="qp-numgrid">
                        <label class="qp-numcell">
                            <span class="qp-numcell__label" id="qpDiscountLabel">${CONFIG.priceBelowMarket ? 'Discount' : 'Markup'}</span>
                            <span class="qp-numcell__row"><input type="number" id="qpDiscount" value="${CONFIG.defaultDiscount}" step="0.1" min="0" max="99.9" aria-label="Percent below or above market" /><span class="qp-numcell__unit">%</span></span>
                        </label>
                        <label class="qp-numcell">
                            <span class="qp-numcell__label">Alert at</span>
                            <span class="qp-numcell__row"><input type="number" id="qpThreshold" value="${CONFIG.priceDiffThreshold}" step="1" min="0" max="1000" aria-label="Ask before applying price changes larger than this percent" /><span class="qp-numcell__unit">%</span></span>
                        </label>
                        <label class="qp-numcell">
                            <span class="qp-numcell__label">Cache</span>
                            <span class="qp-numcell__row"><input type="number" id="qpCacheMin" value="${CONFIG.cacheTimeoutMin}" step="1" min="1" max="120" aria-label="Price cache lifetime in minutes" /><span class="qp-numcell__unit">min</span></span>
                        </label>
                    </div>
                    <div class="qp-toggles-card">
                        <div class="qp-toggle-row">
                            <div>
                                <span class="qp-toggle-row__name">NPC floor enforcement</span>
                                <div class="qp-toggle-row__desc">Never price below the NPC sell price</div>
                            </div>
                            <label class="qp-toggle">
                                <input type="checkbox" id="qpNpcCheck" aria-label="NPC floor enforcement" ${!CONFIG.disableNpcCheck ? 'checked' : ''} />
                                <span class="qp-toggle-track"></span>
                            </label>
                        </div>
                        <div class="qp-toggle-row">
                            <div>
                                <span class="qp-toggle-row__name">Skip RW weapons</span>
                                <div class="qp-toggle-row__desc">Ranked-war weapons have unique pricing</div>
                            </div>
                            <label class="qp-toggle">
                                <input type="checkbox" id="qpRwCheck" aria-label="Skip RW weapons" ${CONFIG.skipRwWeapons ? 'checked' : ''} />
                                <span class="qp-toggle-track"></span>
                            </label>
                        </div>
                        <div class="qp-toggle-row">
                            <div>
                                <span class="qp-toggle-row__name">Skip $1 items</span>
                                <div class="qp-toggle-row__desc">Update All leaves $1 giveaway listings alone</div>
                            </div>
                            <label class="qp-toggle">
                                <input type="checkbox" id="qpDollarCheck" aria-label="Skip $1 items" ${CONFIG.skipDollarItems ? 'checked' : ''} />
                                <span class="qp-toggle-track"></span>
                            </label>
                        </div>
                        <div class="qp-toggle-row">
                            <div>
                                <span class="qp-toggle-row__name">Undercut market</span>
                                <div class="qp-toggle-row__desc">On: price below market · Off: above market</div>
                            </div>
                            <label class="qp-toggle">
                                <input type="checkbox" id="qpBelowMarket" aria-label="Undercut market" ${CONFIG.priceBelowMarket ? 'checked' : ''} />
                                <span class="qp-toggle-track"></span>
                            </label>
                        </div>
                    </div>
                    <div class="qp-btn-row">
                        <button class="qp-btn qp-btn--danger" id="qpClearCache">Clear cache</button>
                        <button class="qp-btn qp-btn--primary" id="qpSave" style="flex:1.4;font-size:12.5px">Save settings</button>
                    </div>
                </div>
            </div>
        `;
        document.body.appendChild(overlay);

        // Keep the number-cell label honest about which direction the % applies.
        const belowMarketToggle = overlay.querySelector('#qpBelowMarket');
        const discountLabel = overlay.querySelector('#qpDiscountLabel');
        belowMarketToggle.addEventListener('change', () => {
            discountLabel.textContent = belowMarketToggle.checked ? 'Discount' : 'Markup';
        });

        const apiInput = overlay.querySelector('#qpApiKey');
        // Set via DOM, never string-interpolated into HTML: a malformed stored value
        // containing quotes must not be able to break out of the attribute.
        apiInput.value = CONFIG.apiKey;
        wireEyeToggle(overlay, apiInput);

        overlay.querySelector('#qpClearCache').onclick = () => {
            clearPriceCache();
            const btn = overlay.querySelector('#qpClearCache');
            btn.textContent = 'Cleared';
            setTimeout(() => { btn.textContent = 'Clear cache'; }, 1500);
        };

        overlay.querySelector('#qpSave').onclick = () => {
            const key = apiInput.value.trim();
            if (key !== '' && !isValidApiKey(key)) {
                qpToast('API key must be 16 alphanumeric characters (leave empty to clear it)', 'error');
                return;
            }
            CONFIG.defaultDiscount = clampDiscount(overlay.querySelector('#qpDiscount').value);
            CONFIG.priceDiffThreshold = clampThreshold(overlay.querySelector('#qpThreshold').value);
            CONFIG.apiKey = key;
            CONFIG.disableNpcCheck = !overlay.querySelector('#qpNpcCheck').checked;
            CONFIG.skipRwWeapons = overlay.querySelector('#qpRwCheck').checked;
            CONFIG.skipDollarItems = overlay.querySelector('#qpDollarCheck').checked;
            CONFIG.priceBelowMarket = overlay.querySelector('#qpBelowMarket').checked;
            CONFIG.cacheTimeoutMin = overlay.querySelector('#qpCacheMin').value;
            overlay.remove();
            qpToast('Settings saved', 'success');
        };

        overlay.querySelector('#qpCancel').onclick = () => overlay.remove();
        // The header info action opens the changelog *on top of* the settings panel
        // instead of replacing it: the user came here to read the notes, and
        // dropping their unsaved edits on the floor was the surprise. The changelog
        // is appended last, so it paints above and owns Escape; dismissing it
        // reveals the still-interactive settings dialog. Enter/Space are handled
        // explicitly (with preventDefault) so activation stays single-shot in every
        // browser.
        const openChangelogFromSettings = () => {
            showChangelog();
        };
        const infoButton = overlay.querySelector('#qpSettingsInfo');
        infoButton.addEventListener('click', openChangelogFromSettings);
        infoButton.addEventListener('keydown', (e) => {
            if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                e.stopPropagation();
                openChangelogFromSettings();
            }
        });
        overlay.onclick = (e) => { if (e.target === overlay) overlay.remove(); };
        wireOverlayA11y(overlay, () => overlay.remove());
        overlay.querySelector('#qpCancel').focus();
    }

    // =====================================================================
    // HELPERS
    // =====================================================================

    const itemIdCache = new Map();
    /** Torn item images live under /images/items/{itemId}/ — extract the id. */
    function getItemIdFromImage(image) {
        const src = image.src;
        if (itemIdCache.has(src)) return itemIdCache.get(src);
        const match = src.match(/\/(\d+)\//);
        if (match) {
            const itemId = parseInt(match[1], 10);
            itemIdCache.set(src, itemId);
            return itemId;
        }
        return null;
    }

    function getQuantity(itemElement) {
        const titleWrap = itemElement.querySelector(SELECTORS.itemTitle);
        if (!titleWrap) return 1;
        // Anchored to the end of the title so item names containing "x<digits>"
        // (e.g. weapon model numbers) can't be misread as a quantity.
        const match = titleWrap.textContent.trim().match(/\bx(\d+)\s*$/i);
        return match ? parseInt(match[1], 10) : 1;
    }

    /** Item name from a row's title, minus any trailing "x<qty>" marker. */
    function getItemName(itemElement) {
        const titleWrap = itemElement.querySelector(SELECTORS.itemTitle);
        if (!titleWrap) return null;
        return titleWrap.textContent.trim().replace(/\s*\bx\d+\s*$/i, '') || null;
    }

    // =====================================================================
    // API REQUEST QUEUE
    // =====================================================================

    const V2_BATCH_SIZE = 10;

    /**
     * Top up `itemIds` to V2_BATCH_SIZE from queued v2 batches. An entry is
     * consumed in place and its unconsumed tail stays queued: dropping it would
     * leave those items' callbacks in pendingRequests forever, so their batch
     * promises would never settle. Stops at the first non-v2 entry to preserve
     * queue order. A retried batch is always unshifted to the head, so the head
     * entry's retry budget is the one that governs the merged request.
     */
    function mergeQueuedV2Items(itemIds, queue) {
        while (itemIds.length < V2_BATCH_SIZE && queue[0]?.type === 'v2-batch') {
            const next = queue[0];
            const take = next.itemIds.slice(0, V2_BATCH_SIZE - itemIds.length);
            next.itemIds = next.itemIds.slice(take.length);
            if (next.itemIds.length === 0) queue.shift();
            itemIds.push(...take);
        }
        return itemIds;
    }

    function buildV2ItemsUrl(itemIds, apiKey) {
        return `https://api.torn.com/v2/torn/${itemIds.join(',')}/items?key=${apiKey}`;
    }

    function parseV2ItemsResponse(data, requestedIds) {
        const values = {};
        const parsedIds = [];
        const requested = new Set(requestedIds.map(Number));
        if (!Array.isArray(data?.items)) return { values, parsedIds };

        for (const item of data.items) {
            const itemId = Number(item?.id);
            if (!requested.has(itemId)) continue;
            const value = item?.value;
            const hasExpectedSchema = value && typeof value === 'object' &&
                typeof value.market_price === 'number' && Number.isFinite(value.market_price) &&
                Object.prototype.hasOwnProperty.call(value, 'sell_price') &&
                (value.sell_price === null ||
                    (typeof value.sell_price === 'number' && Number.isFinite(value.sell_price)));
            if (!hasExpectedSchema) continue;

            values[itemId] = {
                marketValue: value.market_price,
                sellPrice: value.sell_price ?? 0
            };
            parsedIds.push(itemId);
        }
        return { values, parsedIds };
    }

    const requestQueue = [];            // queue entries waiting to be fetched
    const pendingRequests = new Map();  // itemId -> callback[] (queued or in flight)
    let isProcessingQueue = false;
    let queueHalted = false;            // set when a fatal API error stops the run
    let runGeneration = 0;              // bumped when a route change discards in-flight work
    let activeRequest = null;           // GM request handle, so a cancel can abort it
    let requestQueueTimer = null;
    let nextRequestAt = 0;

    const REQUEST_SPACING_MS = 700;         // ≈86 req/min, headroom under Torn's shared 100/min
    const REQUEST_TIMEOUT_MS = 15000;
    const RATE_LIMIT_RETRY_DELAY_MS = 5000;
    const RATE_LIMIT_MAX_RETRIES = 2;

    // Torn API error codes that make every further request pointless this run.
    const FATAL_API_ERRORS = {
        2: 'Incorrect API key — please re-enter it in Settings.',
        8: 'Your IP is temporarily blocked by the Torn API.',
        9: 'The Torn API is currently disabled.'
    };

    function notifyApiError(message) {
        qpToast(message, 'error', 6000);
    }

    function finishRequest(itemId, result) {
        const callbacks = pendingRequests.get(itemId) || [];
        pendingRequests.delete(itemId);
        callbacks.forEach(callback => {
            try {
                callback(result);
            } catch (error) {
                console.error(`[BazaarQuickPricer] Price callback error for item ${itemId}:`, error);
            }
        });
    }

    function failAllPending() {
        requestQueue.length = 0;
        const ids = Array.from(pendingRequests.keys());
        ids.forEach(id => finishRequest(id, { marketValue: 0, sellPrice: 0 }));
        isProcessingQueue = false;
        activeRequest = null;
    }

    /**
     * Clear a fatal-error halt. Called at the start of a user-initiated run so a
     * retry is possible, but never automatically: a batch that is still sending
     * requests must not un-halt itself between items and hammer the API.
     */
    function resetQueueHalt() {
        queueHalted = false;
    }

    /**
     * Discard queued and in-flight work after the user leaves the page (or moves
     * to another bazaar route). The in-flight request is aborted where the
     * manager supports it, open cancellable dialogs are dismissed so their
     * awaiting batch can settle, and callers holding an older generation stop
     * before touching the queue, the DOM, or the UI.
     */
    function cancelPendingWork() {
        runGeneration++;
        if (activeRequest && typeof activeRequest.abort === 'function') {
            try { activeRequest.abort(); } catch { /* request already settled */ }
        }
        activeRequest = null;
        Array.from(cancellableDialogs).forEach(cancel => cancel());
        failAllPending();
    }

    function processRequestQueue() {
        if (isProcessingQueue || requestQueue.length === 0) return;
        if (queueHalted) { failAllPending(); return; }
        if (Date.now() < nextRequestAt) {
            scheduleRequestQueue();
            return;
        }
        isProcessingQueue = true;
        // Responses are only allowed to touch state while they belong to the
        // current run. A request aborted after a route change may still fire its
        // callback, and it must not queue fallbacks or resolve a newer run.
        const requestGeneration = runGeneration;

        const releaseAndContinue = (delay) => {
            activeRequest = null;
            isProcessingQueue = false;
            nextRequestAt = Date.now() + delay;
            scheduleRequestQueue(delay);
        };
        const fallbackToV1 = (itemIds, delay = REQUEST_SPACING_MS) => {
            requestQueue.unshift(...itemIds.map(itemId => ({ type: 'v1', itemIds: [itemId], retries: 0 })));
            releaseAndContinue(delay);
        };
        const handleFatal = code => {
            if (code === 2) CONFIG.apiKey = '';
            queueHalted = true;
            notifyApiError(FATAL_API_ERRORS[code]);
            failAllPending();
        };

        const entry = requestQueue.shift();
        if (entry.type === 'v2-batch') {
            const itemIds = mergeQueuedV2Items([...entry.itemIds], requestQueue);
            let fallbackQueued = false;
            const fallbackOnce = () => {
                if (fallbackQueued) return;
                fallbackQueued = true;
                fallbackToV1(itemIds);
            };
            activeRequest = GM_xmlhttpRequest({
                method: 'GET',
                url: buildV2ItemsUrl(itemIds, CONFIG.apiKey),
                timeout: REQUEST_TIMEOUT_MS,
                onload: response => {
                    if (requestGeneration !== runGeneration) return;
                    try {
                        const data = JSON.parse(response.responseText);
                        if (data.error) {
                            const code = data.error.code;
                            if (FATAL_API_ERRORS[code]) {
                                handleFatal(code);
                                return;
                            }
                            if (code === 5 && entry.retries < RATE_LIMIT_MAX_RETRIES) {
                                requestQueue.unshift({ type: 'v2-batch', itemIds, retries: entry.retries + 1 });
                                releaseAndContinue(RATE_LIMIT_RETRY_DELAY_MS);
                                return;
                            }
                            console.warn(`[BazaarQuickPricer] API error ${code}: ${data.error.error}`);
                            // A rate-limited batch is not retried as one request
                            // per item: that multiplies traffic against the very
                            // limit that failed and makes recovery slower.
                            if (code === 5) {
                                itemIds.forEach(itemId => finishRequest(itemId, { marketValue: 0, sellPrice: 0 }));
                                releaseAndContinue(REQUEST_SPACING_MS);
                                return;
                            }
                            fallbackOnce();
                            return;
                        }
                        const parsed = parseV2ItemsResponse(data, itemIds);
                        if (!Array.isArray(data.items) || data.items.length === 0 || parsed.parsedIds.length === 0) {
                            fallbackOnce();
                            return;
                        }
                        parsed.parsedIds.forEach(itemId => {
                            const value = parsed.values[itemId];
                            cachePrice(itemId, value.marketValue, value.sellPrice);
                            finishRequest(itemId, value);
                        });
                        itemIds.filter(itemId => !parsed.parsedIds.includes(itemId))
                            .forEach(itemId => finishRequest(itemId, { marketValue: 0, sellPrice: 0 }));
                        releaseAndContinue(REQUEST_SPACING_MS);
                    } catch (e) {
                        console.error('[BazaarQuickPricer] Parse error:', e);
                        fallbackOnce();
                    }
                },
                onerror: () => { if (requestGeneration === runGeneration) fallbackOnce(); },
                ontimeout: () => { if (requestGeneration === runGeneration) fallbackOnce(); },
                onabort: () => { if (requestGeneration === runGeneration) fallbackOnce(); }
            });
            return;
        }

        const { itemIds, retries } = entry;
        const itemId = itemIds[0];
        const failItem = () => {
            finishRequest(itemId, { marketValue: 0, sellPrice: 0 });
            releaseAndContinue(REQUEST_SPACING_MS);
        };
        activeRequest = GM_xmlhttpRequest({
            method: 'GET',
            url: `https://api.torn.com/torn/${itemId}?selections=items&key=${CONFIG.apiKey}`,
            timeout: REQUEST_TIMEOUT_MS,
            onload: function(response) {
                if (requestGeneration !== runGeneration) return;
                try {
                    const data = JSON.parse(response.responseText);
                    if (data.error) {
                        const code = data.error.code;
                        if (FATAL_API_ERRORS[code]) {
                            handleFatal(code);
                            return;
                        }
                        if (code === 5 && retries < RATE_LIMIT_MAX_RETRIES) {
                            requestQueue.unshift({ type: 'v1', itemIds, retries: retries + 1 });
                            releaseAndContinue(RATE_LIMIT_RETRY_DELAY_MS);
                            return;
                        }
                        console.warn(`[BazaarQuickPricer] API error ${code}: ${data.error.error}`);
                        failItem();
                    } else if (data.items?.[itemId]) {
                        const itemData = data.items[itemId];
                        const marketValue = itemData.market_value || 0;
                        const sellPrice = itemData.sell_price || 0;
                        cachePrice(itemId, marketValue, sellPrice);
                        finishRequest(itemId, { marketValue, sellPrice });
                        releaseAndContinue(REQUEST_SPACING_MS);
                    } else {
                        failItem();
                    }
                } catch (e) {
                    console.error('[BazaarQuickPricer] Parse error:', e);
                    failItem();
                }
            },
            onerror: () => { if (requestGeneration === runGeneration) failItem(); },
            ontimeout: function() {
                if (requestGeneration !== runGeneration) return;
                console.warn(`[BazaarQuickPricer] Request for item ${itemId} timed out`);
                failItem();
            },
            onabort: () => { if (requestGeneration === runGeneration) failItem(); }
        });
    }

    function scheduleRequestQueue(delay = 0) {
        if (requestQueueTimer !== null) return;
        const wait = Math.max(delay, nextRequestAt - Date.now());
        requestQueueTimer = setTimeout(() => {
            requestQueueTimer = null;
            processRequestQueue();
        }, wait);
    }

    /**
     * Get {marketValue, sellPrice} for an item — served from cache when fresh,
     * otherwise queued behind the rate-limited request queue. The callback is
     * always invoked exactly once (with zeros on failure).
     */
    function fetchItemData(itemId, callback) {
        const cached = getCachedPrice(itemId);
        if (cached) {
            callback({ marketValue: cached.marketValue, sellPrice: cached.sellPrice });
            return;
        }
        // Dedupe: if this item is already queued or in flight, piggyback on it.
        if (pendingRequests.has(itemId)) {
            pendingRequests.get(itemId).push(callback);
            return;
        }
        // A halted queue stays halted until a user action calls resetQueueHalt().
        // Re-clearing here let a batch loop slip one request through between
        // items, producing a failed request and toast for every remaining row.
        pendingRequests.set(itemId, [callback]);
        requestQueue.push({ type: 'v2-batch', itemIds: [itemId], retries: 0 });
        scheduleRequestQueue();
    }

    // =====================================================================
    // PRICING LOGIC
    // =====================================================================

    /**
     * Market value adjusted by the discount magnitude: N% below market when
     * priceBelowMarket is on (the default), N% above market (a markup) when it's
     * off. The magnitude is clamped to 0–99.9% in both directions, so a markup
     * tops out at +99.9% (≈2× market). Below-market results are floored at the
     * NPC sell price unless the user disabled floor enforcement; that floor can
     * never trigger for a markup (the price is already ≥ market ≥ sell price).
     */
    function calculateFinalPrice(marketValue, sellPrice, discount) {
        const pct = clampDiscount(discount) / 100;
        const multiplier = CONFIG.priceBelowMarket ? (1 - pct) : (1 + pct);
        let finalPrice = Math.round(marketValue * multiplier);
        if (!CONFIG.disableNpcCheck && sellPrice > 0 && finalPrice < sellPrice) {
            log(`Price ${finalPrice} below NPC sell price ${sellPrice}, adjusting...`);
            finalPrice = sellPrice;
        }
        return finalPrice;
    }

    /**
     * Clear the price and quantity controls of one add-items row.
     * @param {Element} itemElement
     * @param {{onlyIfSet?: boolean}} [options] onlyIfSet skips controls that are
     *   already blank, so a bulk clear can count what it actually changed.
     * @returns {number} how many controls were cleared
     */
    function clearRowInputs(itemElement, { onlyIfSet = false } = {}) {
        const isSet = input => String(input && input.value != null ? input.value : '').trim() !== '';
        let cleared = 0;
        const priceDiv = itemElement.querySelector(SELECTORS.priceWrap);
        if (priceDiv) {
            priceDiv.querySelectorAll('input').forEach(input => {
                if (onlyIfSet && !isSet(input)) return;
                input.value = '';
                input.dispatchEvent(new Event('input', { bubbles: true }));
                cleared++;
            });
        }
        const amountDiv = itemElement.querySelector(SELECTORS.amountWrap);
        if (amountDiv) {
            const isQuantityCheckbox = amountDiv.querySelector(SELECTORS.quantityCheckbox);
            if (isQuantityCheckbox) {
                const checkbox = isQuantityCheckbox.querySelector('input');
                if (checkbox && checkbox.checked) {
                    checkbox.click();
                    cleared++;
                }
            } else {
                // Explicitly exclude checkboxes: a row can carry a checkbox the
                // quantity-checkbox selector did not match, and clearing that
                // would corrupt its checked state instead of clearing a quantity.
                const quantityInput = amountDiv.querySelector('input:not([type=checkbox])');
                if (quantityInput && (!onlyIfSet || isSet(quantityInput))) {
                    quantityInput.value = '';
                    // Same events as the per-item clear, so a page listener sees
                    // one consistent signal however the quantity was cleared.
                    quantityInput.dispatchEvent(new Event('input', { bubbles: true }));
                    quantityInput.dispatchEvent(new Event('keyup', { bubbles: true }));
                    cleared++;
                }
            }
        }
        return cleared;
    }

    /** Clear one row's price and quantity controls, ignoring their current state. */
    function clearItemInputs(itemElement) {
        clearRowInputs(itemElement);
    }

    /**
     * Whether the primary pointer is coarse (touch), where the native tooltip
     * behind a `title` attribute is harmful: Android WebView forwards the
     * title to the container view's tooltip, which shows as a non-touchable
     * framework popup on long press and can stay stranded across route
     * changes. Fine pointers dismiss tooltips reliably, so they keep theirs.
     * Environments without matchMedia (older engines, jsdom) count as fine.
     * @returns {boolean}
     */
    function isCoarsePointer() {
        return typeof window.matchMedia === 'function'
            && window.matchMedia('(pointer: coarse)').matches;
    }

    /**
     * Whether the device has touch input at all, whatever the primary pointer
     * is. Android WebView can synthesize the hover that raises the container's
     * tooltip from a plain tap, and some WebViews misreport `(pointer: coarse)`,
     * so hybrid devices count as touch here too.
     * @returns {boolean}
     */
    function isTouchCapable() {
        const anyCoarse = typeof window.matchMedia === 'function'
            && window.matchMedia('(any-pointer: coarse)').matches;
        return anyCoarse || window.navigator.maxTouchPoints > 0;
    }

    /**
     * Set an element's native tooltip text, removing the attribute entirely on
     * touch-capable devices (see isCoarsePointer and isTouchCapable) and when
     * there is no text. An empty `title=""` is not enough: the contract is
     * that touch devices carry no `title` for Blink to forward to the container
     * view at all. Callers keep the same text on `aria-label`, so the
     * accessible name is unaffected.
     * @param {Element} el
     * @param {string} text
     */
    function setTooltipText(el, text) {
        if (!text || isCoarsePointer() || isTouchCapable()) {
            el.removeAttribute('title');
            return;
        }
        el.title = text;
    }

    /**
     * Put a row's quick-price button back into its un-filled 'add' mode: drop the
     * red undo styling and icon, and restore the row's normal tooltip, which
     * differs for RW weapons. Both clear paths go through this so a row that was
     * cleared by hand and a row cleared by Clear All end up looking identical.
     * @param {Element} itemElement
     * @param {Element} [btn] the button, when the caller already holds a reference
     */
    function resetItemButtonToAddMode(itemElement, btn = itemElement.querySelector('.quick-price-btn button')) {
        if (!btn) return;
        const rwInfo = getRWBonusInfo(itemElement);
        btn.classList.remove('qp-btn-red');
        btn.dataset.mode = 'add';
        btn.innerHTML = getMaterialIcon('add');
        const label = rwInfo.isRanked
            ? `RW Weapon (${rwSkipLabel(rwInfo)}) — click to price manually`
            : 'Quick Add / Undo';
        btn.setAttribute('aria-label', label);
        setTooltipText(btn, label);
    }

    /**
     * Clear the price and quantity controls of every currently loaded add-items
     * row. Only rows in getVisibleItems() are affected — the page lazy-loads the
     * rest, so anything not rendered cannot be cleared.
     * @returns {number} how many rows actually had something to clear
     */
    function clearAllQuantities() {
        let rows = 0;
        let fields = 0;
        getVisibleItems().forEach(item => {
            const cleared = clearRowInputs(item, { onlyIfSet: true });
            if (cleared > 0) {
                rows++;
                fields += cleared;
                // A filled row sits in undo mode; clearing its fields without
                // resetting the button would leave it offering to undo a fill
                // that is no longer there.
                resetItemButtonToAddMode(item);
            }
        });
        setBubbleMode('fill');
        qpToast(
            rows > 0
                ? `Cleared ${rows} item${rows === 1 ? '' : 's'} (${fields} field${fields === 1 ? '' : 's'})`
                : 'Nothing to clear',
            rows > 0 ? 'success' : 'info'
        );
        return rows;
    }

    /**
     * Fill one add-items row with its calculated price and quantity.
     * @returns {Promise<boolean>} true if the price was actually filled
     */
    function fillItemPrice(itemElement) {
        const generation = runGeneration;
        const image = itemElement.querySelector('img');
        if (!image) return Promise.resolve(false);
        const itemId = getItemIdFromImage(image);
        if (!itemId) return Promise.resolve(false);
        const amountDiv = itemElement.querySelector(SELECTORS.amountWrap);
        const priceDiv = itemElement.querySelector(SELECTORS.priceWrap);
        if (!priceDiv) { warnSelectorMiss('priceWrap'); return Promise.resolve(false); }
        const priceInputs = priceDiv.querySelectorAll('input');
        if (priceInputs.length === 0) return Promise.resolve(false);

        return new Promise((resolve) => {
            fetchItemData(itemId, ({ marketValue, sellPrice }) => {
                if (generation !== runGeneration) { resolve(false); return; }
                if (marketValue > 0) {
                    const finalPrice = calculateFinalPrice(marketValue, sellPrice, CONFIG.defaultDiscount);
                    priceInputs.forEach(input => {
                        input.value = finalPrice;
                        input.dispatchEvent(new Event('input', { bubbles: true }));
                    });
                    if (amountDiv) {
                        const isQuantityCheckbox = amountDiv.querySelector(SELECTORS.quantityCheckbox);
                        if (isQuantityCheckbox) {
                            const checkbox = isQuantityCheckbox.querySelector('input');
                            if (checkbox && !checkbox.checked) checkbox.click();
                        } else {
                            const quantityInput = amountDiv.querySelector('input');
                            if (quantityInput) {
                                quantityInput.value = getQuantity(itemElement);
                                quantityInput.dispatchEvent(new Event('input', { bubbles: true }));
                                quantityInput.dispatchEvent(new Event('keyup', { bubbles: true }));
                            }
                        }
                    }
                    const btn = itemElement.querySelector('.quick-price-btn button');
                    if (btn) {
                        btn.classList.add('qp-btn-red');
                        btn.dataset.mode = 'undo';
                        btn.innerHTML = getMaterialIcon('undo');
                        btn.setAttribute('aria-label', 'Undo Quick Fill');
                        setTooltipText(btn, 'Undo Quick Fill');
                    }
                    resolve(true);
                    return;
                } else {
                    // Surface the failure on the button instead of silently doing nothing.
                    const btn = itemElement.querySelector('.quick-price-btn button');
                    if (btn && btn.dataset.mode !== 'undo') {
                        const prevTitle = btn.title;
                        btn.classList.add('qp-btn-red');
                        setTooltipText(btn, 'Price fetch failed — click to retry');
                        setTimeout(() => {
                            if (btn.dataset.mode !== 'undo') {
                                btn.classList.remove('qp-btn-red');
                                setTooltipText(btn, prevTitle);
                            }
                        }, 2500);
                    }
                }
                resolve(false);
            });
        });
    }

    // =====================================================================
    // TAB / ITEM VISIBILITY
    // =====================================================================

    /** Items in the currently visible add-items list(s), excluding tab entries. */
    function getVisibleItems() {
        const allItemsLists = document.querySelectorAll(SELECTORS.itemLists);
        let visibleItems = [];
        for (const list of allItemsLists) {
            const listStyle = window.getComputedStyle(list);
            if (listStyle.display !== 'none') {
                const items = list.querySelectorAll(SELECTORS.addItems);
                visibleItems = visibleItems.concat(Array.from(items).filter(item => !item.className.includes(SELECTORS.tabItemClass)));
            }
        }
        return visibleItems;
    }

    // =====================================================================
    // MANAGE ITEMS PAGE
    // =====================================================================

    /**
     * Fetch the market price for one manage-page item and write it into the input.
     * @returns {Promise<'updated'|'declined'|'failed'|'cancelled'>} what actually
     *          happened, so batch runs can report real counts instead of attempts.
     */
    function updateManageItemPrice(priceDiv, itemId, itemName) {
        return new Promise((resolve) => {
            const generation = runGeneration;
            const priceInput = priceDiv.querySelector(SELECTORS.managePriceInput);
            if (!priceInput) { warnSelectorMiss('managePriceInput'); resolve('failed'); return; }
            const currentPrice = parseInt(priceInput.value.replace(/,/g, ''), 10) || 0;
            priceInput.disabled = true;
            priceInput.style.opacity = '0.5';
            fetchItemData(itemId, async ({ marketValue, sellPrice }) => {
                // Restore the control even when the run was cancelled: the row can
                // still be on the page (Add and Manage share one bazaar page), and
                // a disabled input is not submitted.
                priceInput.disabled = false;
                priceInput.style.opacity = '1';
                if (generation !== runGeneration) { resolve('cancelled'); return; }
                if (marketValue <= 0) {
                    // The fatal-error toast covers every row of that run.
                    if (!queueHalted) qpToast(`Could not fetch price for ${itemName || 'this item'}`, 'error');
                    resolve('failed');
                    return;
                }
                const newPrice = calculateFinalPrice(marketValue, sellPrice, CONFIG.defaultDiscount);
                const priceDiff = Math.abs(newPrice - currentPrice);
                const percentDiff = currentPrice > 0 ? (priceDiff / currentPrice) * 100 : 100;
                if (percentDiff > CONFIG.priceDiffThreshold && currentPrice > 0) {
                    const direction = newPrice > currentPrice ? 'increase' : 'decrease';
                    const confirmed = await qpConfirm(
                        `${itemName ? itemName + '\n\n' : ''}Price ${direction} detected!\n\nCurrent: $${currentPrice.toLocaleString()}\nNew: $${newPrice.toLocaleString()}\nDifference: ${percentDiff.toFixed(1)}%\n\nUpdate to new price?`,
                        { title: 'Big price change', confirmText: 'Update price' }
                    );
                    if (!confirmed) { resolve('declined'); return; }
                    // The route may have changed while the confirm dialog was up.
                    if (generation !== runGeneration) { resolve('cancelled'); return; }
                }
                priceInput.value = newPrice;
                priceInput.dispatchEvent(new Event('input', { bubbles: true }));
                priceInput.dispatchEvent(new Event('change', { bubbles: true }));
                const borderColor = (sellPrice > 0 && newPrice === sellPrice) ? '#f0a35e' : 'var(--qp-accent)';
                priceInput.style.border = `2px solid ${borderColor}`;
                setTimeout(() => priceInput.style.border = '', 1000);
                resolve('updated');
            });
        });
    }

    /**
     * Build the per-item button container, prefixing a static RW badge dot
     * when the item is a ranked-war weapon. Shared by both bazaar pages.
     * @returns {{btnContainer: HTMLDivElement, btnInput: HTMLButtonElement}}
     */
    function buildItemButton(rwInfo, { containerClass, buttonClass, svg, normalTitle }) {
        const btnContainer = document.createElement('div');
        btnContainer.className = containerClass;
        const btnInput = document.createElement('button');
        btnInput.type = 'button';
        btnInput.innerHTML = svg;
        btnInput.className = buttonClass;
        let label;
        if (rwInfo.isRanked) {
            const dot = document.createElement('span');
            dot.className = `qp-rw-dot${rwInfo.rarity ? ` rw-${rwInfo.rarity}` : ' rw-unknown'}`;
            setTooltipText(dot, rwSkipLabel(rwInfo));
            btnContainer.appendChild(dot);
            btnContainer.appendChild(btnInput);
            label = `RW Weapon (${rwSkipLabel(rwInfo)}) — click to price manually`;
        } else {
            btnContainer.appendChild(btnInput);
            label = normalTitle;
        }
        btnInput.setAttribute('aria-label', label);
        setTooltipText(btnInput, label);
        return { btnContainer, btnInput };
    }

    function addUpdatePriceButton(manageItem) {
        if (processedManageItems.has(manageItem)) return;
        if (manageItem.className.includes(SELECTORS.tabItemClass)) return;
        const priceDiv = manageItem.querySelector(SELECTORS.managePriceWrap);
        if (!priceDiv) return;
        if (priceDiv.querySelector('.quick-update-price-btn')) {
            processedManageItems.add(manageItem);
            return;
        }
        const image = manageItem.querySelector('img');
        if (!image) return;
        const itemId = getItemIdFromImage(image);
        if (!itemId) return;

        const rwInfo = getRWBonusInfo(manageItem);
        const { btnContainer, btnInput } = buildItemButton(rwInfo, {
            containerClass: 'quick-update-price-btn',
            buttonClass: 'qp-item-btn',
            svg: getMaterialIcon('refresh'),
            normalTitle: 'Update Price'
        });

        priceDiv.style.display = 'flex';
        priceDiv.style.alignItems = 'center';
        priceDiv.appendChild(btnContainer);
        // Only now is the row usable. Marking it before the image/id checks meant
        // a lazily rendered row was skipped forever with no button.
        processedManageItems.add(manageItem);

        btnInput.addEventListener('click', async function(event) {
            event.stopPropagation();
            event.preventDefault();
            if (!CONFIG.apiKey) { showApiKeyPrompt(); return; }
            if (rwInfo.isRanked && !(await confirmRwPricing(rwInfo))) return;
            resetQueueHalt(); // an explicit row click is a fresh attempt
            updateManageItemPrice(priceDiv, itemId, getItemName(manageItem));
        });
    }

    /**
     * Walk up from a matching section heading to the nearest ancestor that
     * contains item rows — used to scope queries to one bazaar section.
     */
    function findSectionContainer(matchFn) {
        const headings = Array.from(document.querySelectorAll(SELECTORS.sectionHeadings));
        const heading = headings.find(matchFn);
        if (!heading) return null;
        let node = heading.parentElement;
        for (let i = 0; i < 5 && node && node !== document.body; i++) {
            if (node.querySelector(SELECTORS.manageItems)) return node;
            node = node.parentElement;
        }
        return null;
    }

    function getManageItems() {
        // Scoped to the "Manage your Bazaar" section specifically — a plain class-based
        // selector here also matches rows in the "Add items" section (they share the
        // same item___ classnames), which was causing the bubble to misdetect context and
        // fire updateAllManagePrices() on the add-items page. If the manage heading
        // isn't found, treat it as "no manage items" rather than falling back to a
        // document-wide scan, since a false negative here is harmless but a false
        // positive breaks the bubble.
        const container = findSectionContainer(h =>
            h.textContent.includes('Manage your Bazaar') ||
            h.textContent.includes('Manage items') ||
            h.textContent.includes('Manage Bazaar')
        );
        if (!container) return [];
        const manageItemsList = container.querySelectorAll(SELECTORS.manageItems);
        return Array.from(manageItemsList).filter(item => !item.className.includes(SELECTORS.tabItemClass));
    }

    /**
     * Torn lazy-loads bazaar rows (~48 at a time) and only renders the next
     * chunk once the last row scrolls into view, so a batch run can only see
     * the rows already in the DOM. We deliberately do NOT auto-scroll to force
     * the rest in — programmatically moving the page simulates interaction the
     * user never performed, which Torn's script rules disallow. Instead, if the
     * last rendered row still sits below the fold (so more rows may be waiting
     * to load), the caller tells the user to scroll down and run again.
     * @param {Element[]} items currently rendered rows
     * @returns {boolean} true if more rows may exist below what's loaded
     */
    function mayHaveUnloadedItems(items) {
        if (items.length === 0) return false;
        const lastRect = items[items.length - 1].getBoundingClientRect();
        return lastRect.top > window.innerHeight;
    }

    async function updateAllManagePrices() {
        resetQueueHalt();
        const generation = runGeneration;
        setBubbleBusy(true, '0%');

        // Only the rows Torn has already rendered are processed. If more may be
        // waiting below the fold, we flag it in the summary so the user can
        // scroll to load them and run again (see mayHaveUnloadedItems).
        const items = getManageItems();
        if (items.length === 0) { setBubbleBusy(false); qpToast('No items found to update!', 'error'); return; }
        const moreBelow = mayHaveUnloadedItems(items);

        // Collect the actual work first so progress and totals are accurate.
        let skippedRw = 0, skippedDollar = 0;
        const work = [];
        for (const item of items) {
            const priceDiv = item.querySelector(SELECTORS.managePriceWrap);
            const image = item.querySelector('img');
            if (!priceDiv || !image) continue;
            const itemId = getItemIdFromImage(image);
            if (!itemId) continue;
            if (CONFIG.skipRwWeapons && getRWBonusInfo(item).isRanked) { skippedRw++; continue; }
            if (CONFIG.skipDollarItems) {
                const priceInput = priceDiv.querySelector(SELECTORS.managePriceInput);
                const currentPrice = priceInput ? parseInt(priceInput.value.replace(/,/g, ''), 10) || 0 : 0;
                if (currentPrice === 1) { skippedDollar++; continue; }
            }
            work.push({ priceDiv, itemId, itemName: getItemName(item) });
        }

        let updated = 0, failed = 0, done = 0;
        for (const { priceDiv, itemId, itemName } of work) {
            if (queueHalted || generation !== runGeneration) break; // fatal error or route change
            done++;
            updateBubbleProgress(`${done}/${work.length}`);
            const result = await updateManageItemPrice(priceDiv, itemId, itemName);
            if (result === 'updated') updated++;
            else if (result === 'failed') failed++;
        }

        setBubbleBusy(false);
        // handleFatal already showed the single error toast and failed the queue;
        // a batch summary here would stack a second message on top of it.
        if (queueHalted || generation !== runGeneration) return;
        let msg = `Updated ${updated} of ${work.length} item price${work.length === 1 ? '' : 's'}`;
        if (skippedRw > 0) msg += ` — ${skippedRw} RW weapon${skippedRw > 1 ? 's' : ''} skipped`;
        if (skippedDollar > 0) msg += ` — ${skippedDollar} $1 item${skippedDollar > 1 ? 's' : ''} skipped`;
        if (failed > 0) msg += ` — ${failed} failed`;
        if (moreBelow) msg += ' — scroll down to load more items, then run again';
        qpToast(msg, failed > 0 ? 'error' : 'success', 6000);
    }

    // =====================================================================
    // ROUTE-AWARE FLOATING BUBBLE
    // =====================================================================

    let bubbleEl = null;
    let bubbleBusy = false;
    let bubbleDragging = false;
    let changelogOpen = false;
    // Add route has two user-facing states: 'fill' runs Quick Fill, 'clear' is the
    // post-fill state whose tap empties the prices and quantities of the loaded
    // rows. In memory only — a reload always starts in 'fill', and a change of
    // Add category resets it.
    let bubbleMode = 'fill';
    // Identity of the Add Items category currently loaded, as an ordered
    // signature of the rendered item IDs. Session-local, like bubbleMode.
    let lastAddCategorySignature = null;
    const BUBBLE_LONG_PRESS_MS = 350;
    const BUBBLE_DRAG_THRESHOLD = 6;
    const BUBBLE_KEYBOARD_STEP = 10;

    /**
     * The bazaar route the bubble is being rendered for. Only the two routes
     * with a batch action are supported; the base route, Personalize, and any
     * unknown route are 'unsupported' and must hide the bubble.
     */
    function getBubbleRoute(hash) {
        const route = String(hash || '').trim().split(/[/?#]/).filter(Boolean)[0];
        if (route === 'add' || route === 'manage') return route;
        return 'unsupported';
    }

    function getBubbleTab() { return getBubbleRoute(window.location.hash); }

    function getBubbleMode() { return bubbleMode; }

    /** True when the Add tap clears prices and quantities instead of running Quick Fill. */
    function isBubbleActionClear() { return bubbleMode === 'clear'; }

    function setBubbleMode(mode) {
        bubbleMode = mode === 'clear' ? 'clear' : 'fill';
        renderBubbleContent();
    }

    function clampBubblePosition(x, y) {
        const rect = bubbleEl.getBoundingClientRect();
        const maxX = window.innerWidth - rect.width - 6;
        const maxY = window.innerHeight - rect.height - 6;
        return { x: Math.min(Math.max(x, 6), Math.max(maxX, 6)), y: Math.min(Math.max(y, 6), Math.max(maxY, 6)) };
    }

    function applyBubblePosition() {
        const position = GM_getValue('chipPosition', null);
        if (!position || typeof position.x !== 'number' || typeof position.y !== 'number') return;
        const { x, y } = clampBubblePosition(position.x, position.y);
        bubbleEl.style.left = `${x}px`;
        bubbleEl.style.top = `${y}px`;
        bubbleEl.style.bottom = 'auto';
        bubbleEl.style.transform = 'none';
    }

    /** The accessible name announced for each rendered bubble state. */
    const BUBBLE_LABELS = Object.freeze({
        fill: 'Quick Fill',
        clear: 'Clear prices and quantities',
        manage: 'Update all prices',
        // Transient drag hint: the route state is restored on release/cancel.
        drag: 'Move bubble'
    });

    function renderBubbleContent() {
        if (!bubbleEl) return;
        const route = getBubbleTab();
        // Route visibility wins over every transient state — a running batch and
        // the drag hint included — so a route with no bubble never shows one.
        if (route === 'unsupported') {
            bubbleEl.classList.add('qp-bubble-hidden');
            return;
        }
        bubbleEl.classList.remove('qp-bubble-hidden');
        // A running batch owns the bubble contents (progress text) until it
        // settles; setBubbleBusy(false) re-renders the route state then.
        if (bubbleBusy) return;
        // While dragging, the settings icon hints that the gesture moves the
        // bubble; the route state is restored on release or cancel.
        if (bubbleDragging) {
            bubbleEl.innerHTML = getMaterialIcon('settings');
            bubbleEl.setAttribute('aria-label', BUBBLE_LABELS.drag);
            return;
        }
        if (route === 'manage') {
            bubbleEl.innerHTML = getMaterialIcon('refresh');
            bubbleEl.setAttribute('aria-label', BUBBLE_LABELS.manage);
        } else if (bubbleMode === 'clear') {
            bubbleEl.innerHTML = getMaterialIcon('close');
            bubbleEl.setAttribute('aria-label', BUBBLE_LABELS.clear);
        } else {
            bubbleEl.innerHTML = '<span class="qp-bubble-label">Fill</span>';
            bubbleEl.setAttribute('aria-label', BUBBLE_LABELS.fill);
        }
    }

    /**
     * Ordered signature of the Add Items rows currently loaded, derived from
     * their item IDs only. Price and quantity values are deliberately excluded so
     * editing a field can never look like a category change, and nothing here
     * touches the network. A row with no readable image falls back to its
     * position, which still changes when the loaded set changes.
     * @returns {string}
     */
    function getVisibleAddCategorySignature() {
        return getVisibleItems().map((item, index) => {
            // Same lookup fallback chain as the fill path, so a row whose image
            // sits outside div.image-wrap still contributes its real item ID
            // instead of degrading to a positional token.
            const image = item.querySelector(SELECTORS.itemImage) || item.querySelector('img');
            const itemId = image ? getItemIdFromImage(image) : null;
            return itemId == null ? `~${index}` : String(itemId);
        }).join(',');
    }

    /**
     * Whether a new signature is the same Add category as the previous one.
     * Torn lazy-loads a category's rows as the user scrolls, so the signature
     * legitimately grows within one category: an exact match or a prefix
     * extension of the previous signature is the same category. Any other
     * difference means a different category is loaded.
     */
    function isSameAddCategorySignature(previous, next) {
        if (previous === next) return true;
        return next.startsWith(`${previous},`);
    }

    function updateBubbleState() {
        // Only the Add route has loaded add-items rows to identify. On every
        // other route the identity is dropped rather than compared: the route
        // change already reset the mode, and the add rows are not rendered.
        if (getBubbleTab() === 'add') {
            const signature = getVisibleAddCategorySignature();
            // A different category on screen means the post-fill Clear action no
            // longer describes what is loaded, so the bubble offers Quick Fill
            // again. Field edits and lazy-loaded rows of the same category cannot
            // change the identity, so they never reset the mode.
            if (lastAddCategorySignature !== null && !isSameAddCategorySignature(lastAddCategorySignature, signature)) {
                setBubbleMode('fill');
            }
            lastAddCategorySignature = signature;
        } else {
            lastAddCategorySignature = null;
        }
        renderBubbleContent();
        maybeShowChangelog();
    }

    function setBubbleBusy(busy, progressText) {
        bubbleBusy = busy;
        if (!bubbleEl) return;
        bubbleEl.classList.toggle('qp-bubble-busy', busy);
        if (busy) {
            const progress = document.createElement('span');
            progress.className = 'qp-bubble-progress';
            progress.textContent = String(progressText ?? '');
            bubbleEl.replaceChildren(progress);
        } else {
            renderBubbleContent();
        }
    }

    function updateBubbleProgress(text) {
        if (bubbleBusy && bubbleEl) setBubbleBusy(true, text);
    }

    function onBubbleTap() {
        if (bubbleBusy) return;
        const route = getBubbleTab();
        // Unsupported routes have no action: never fall through to a batch run.
        if (route === 'unsupported') { renderBubbleContent(); return; }
        // Clearing prices and quantities is purely local, so it needs no API key.
        if (route === 'add' && isBubbleActionClear()) { clearAllQuantities(); return; }
        if (!CONFIG.apiKey) { showApiKeyPrompt(); return; }
        if (route === 'manage') updateAllManagePrices();
        else fillAllItems();
    }

    function onBubbleLongPress() {
        showSettingsPanel();
    }

    function createFloatingBubble() {
        if (bubbleEl) return bubbleEl;
        document.querySelectorAll('.qp-bubble').forEach(element => element.remove());
        bubbleEl = document.createElement('div');
        bubbleEl.className = 'qp-bubble';
        bubbleEl.setAttribute('role', 'button');
        bubbleEl.setAttribute('tabindex', '0');
        bubbleEl.setAttribute('aria-label', 'Quick Pricer');
        setTooltipText(bubbleEl, 'Quick Pricer');
        document.body.appendChild(bubbleEl);
        renderBubbleContent();
        applyBubblePosition();

        let longPressTimer = null;
        let activePointerId = null;
        let dragging = false;
        let didLongPress = false;
        let startX = 0;
        let startY = 0;
        let dragOffsetX = 0;
        let dragOffsetY = 0;

        const clearBubbleGesture = () => {
            if (longPressTimer !== null) clearTimeout(longPressTimer);
            longPressTimer = null;
            activePointerId = null;
            dragging = false;
            didLongPress = false;
            bubbleEl.classList.remove('qp-bubble-dragging');
            if (bubbleDragging) {
                bubbleDragging = false;
                renderBubbleContent();
            }
        };

        bubbleEl.addEventListener('pointerdown', event => {
            if (bubbleBusy || activePointerId !== null) return;
            clearBubbleGesture();
            activePointerId = event.pointerId;
            dragging = false;
            didLongPress = false;
            startX = event.clientX;
            startY = event.clientY;
            const rect = bubbleEl.getBoundingClientRect();
            bubbleEl.style.left = `${rect.left}px`;
            bubbleEl.style.top = `${rect.top}px`;
            bubbleEl.style.bottom = 'auto';
            bubbleEl.style.transform = 'none';
            dragOffsetX = event.clientX - rect.left;
            dragOffsetY = event.clientY - rect.top;
            bubbleEl.setPointerCapture(event.pointerId);
            const pointerId = event.pointerId;
            longPressTimer = setTimeout(() => {
                if (activePointerId !== pointerId) return;
                longPressTimer = null;
                didLongPress = true;
                onBubbleLongPress();
            }, BUBBLE_LONG_PRESS_MS);
        });

        bubbleEl.addEventListener('pointermove', event => {
            if (bubbleBusy || activePointerId !== event.pointerId) return;
            const movedPastThreshold = Math.hypot(event.clientX - startX, event.clientY - startY) > BUBBLE_DRAG_THRESHOLD;
            if (longPressTimer !== null && movedPastThreshold) {
                clearTimeout(longPressTimer);
                longPressTimer = null;
                dragging = true;
                bubbleDragging = true;
                bubbleEl.classList.add('qp-bubble-dragging');
                renderBubbleContent();
            }
            if (!dragging) return;
            const { x, y } = clampBubblePosition(event.clientX - dragOffsetX, event.clientY - dragOffsetY);
            bubbleEl.style.left = `${x}px`;
            bubbleEl.style.top = `${y}px`;
        });

        const endBubbleGesture = event => {
            if (bubbleBusy || activePointerId !== event.pointerId) return;
            const wasDragging = dragging;
            const wasLongPress = didLongPress;
            const rect = bubbleEl.getBoundingClientRect();
            clearBubbleGesture();
            if (wasDragging) {
                GM_setValue('chipPosition', { x: rect.left, y: rect.top });
                return;
            }
            if (!wasLongPress) onBubbleTap();
        };
        bubbleEl.addEventListener('pointerup', endBubbleGesture);
        bubbleEl.addEventListener('pointercancel', event => {
            if (activePointerId === event.pointerId) clearBubbleGesture();
        });

        bubbleEl.addEventListener('keydown', event => {
            if (event.key === 'Enter' || event.key === ' ') {
                event.preventDefault();
                onBubbleTap();
                return;
            }
            let dx = 0;
            let dy = 0;
            if (event.key === 'ArrowLeft') dx = -BUBBLE_KEYBOARD_STEP;
            else if (event.key === 'ArrowRight') dx = BUBBLE_KEYBOARD_STEP;
            else if (event.key === 'ArrowUp') dy = -BUBBLE_KEYBOARD_STEP;
            else if (event.key === 'ArrowDown') dy = BUBBLE_KEYBOARD_STEP;
            else return;
            event.preventDefault();
            const rect = bubbleEl.getBoundingClientRect();
            bubbleEl.style.bottom = 'auto';
            bubbleEl.style.transform = 'none';
            const { x, y } = clampBubblePosition(rect.left + dx, rect.top + dy);
            bubbleEl.style.left = `${x}px`;
            bubbleEl.style.top = `${y}px`;
            GM_setValue('chipPosition', { x, y });
        });
        bubbleEl.addEventListener('keyup', event => {
            if (event.key === ' ') event.preventDefault();
        });

        window.addEventListener('resize', () => {
            const position = GM_getValue('chipPosition', null);
            if (!position || typeof position.x !== 'number' || typeof position.y !== 'number') return;
            const { x, y } = clampBubblePosition(position.x, position.y);
            bubbleEl.style.left = `${x}px`;
            bubbleEl.style.top = `${y}px`;
        });
        // A route change ends the previous session's post-fill state: coming back
        // to Add must offer Quick Fill, not a Clear action for fields the user
        // may already have cleared.
        let lastRoute = getBubbleTab();
        window.addEventListener('hashchange', () => {
            const route = getBubbleTab();
            // Only a real route change discards work. jsdom/browsers also fire
            // hashchange for same-route hash edits, which must not abort a batch.
            if (route !== lastRoute) cancelPendingWork();
            lastRoute = route;
            setBubbleMode('fill');
            updateBubbleState();
        });
        return bubbleEl;
    }

    function processManageItems() {
        const items = getManageItems();
        if (items.length > 0) items.forEach(item => addUpdatePriceButton(item));
    }

    // =====================================================================
    // ADD ITEMS PAGE
    // =====================================================================

    function addQuickPriceButton(itemElement) {
        if (processedItems.has(itemElement)) return;
        const descriptionCont = itemElement.querySelector(SELECTORS.itemDescription);
        if (!descriptionCont) return;
        if (descriptionCont.querySelector('.quick-price-btn')) { processedItems.add(itemElement); return; }
        const image = itemElement.querySelector(SELECTORS.itemImage);
        if (!image) return;
        const itemId = getItemIdFromImage(image);
        if (!itemId) return;
        // Find the price inputs the same way fillItemPrice does: the price wrapper
        // can sit anywhere in the row, not necessarily inside the amount wrapper.
        // Torn's hashed layout renders amount___ and price___ as siblings.
        const priceDiv = itemElement.querySelector(SELECTORS.priceWrap);
        const priceInputs = priceDiv ? priceDiv.querySelectorAll('input') : [];
        if (priceInputs.length === 0) return;

        const rwInfo = getRWBonusInfo(itemElement);
        const { btnContainer, btnInput } = buildItemButton(rwInfo, {
            containerClass: 'quick-price-btn',
            buttonClass: 'qp-item-btn',
            svg: getMaterialIcon('add'),
            normalTitle: 'Quick Add / Undo'
        });
        btnInput.dataset.mode = 'add';

        descriptionCont.style.display = 'flex';
        descriptionCont.style.alignItems = 'center';
        descriptionCont.appendChild(btnContainer);
        // Marked only after the button is actually in the DOM, so an incomplete
        // row is retried on the next mutation instead of being skipped forever.
        processedItems.add(itemElement);

        btnInput.addEventListener('click', async function(event) {
            event.stopPropagation();
            if (btnInput.dataset.mode === 'undo') {
                clearItemInputs(itemElement);
                resetItemButtonToAddMode(itemElement, btnInput);
                return;
            }
            if (!CONFIG.apiKey) { showApiKeyPrompt(); return; }
            if (rwInfo.isRanked && !(await confirmRwPricing(rwInfo))) return;
            resetQueueHalt(); // an explicit row click is a fresh attempt
            const generation = runGeneration;
            btnInput.disabled = true;
            btnInput.style.opacity = '0.5';
            fillItemPrice(itemElement).then((filled) => {
                btnInput.disabled = false;
                btnInput.style.opacity = '1';
                // A single row tap has no batch summary to report a failure, and
                // the button's failure hint is a `title` that touch devices no
                // longer get. Match the Manage page's per-item failure toast.
                if (!filled && !queueHalted && generation === runGeneration) {
                    qpToast(`Could not fetch price for ${getItemName(itemElement) || 'this item'}`, 'error');
                }
            });
        });
    }

    async function fillAllItems() {
        resetQueueHalt();
        const generation = runGeneration;
        setBubbleBusy(true, '0%');
        // Same as Update All: only the rows Torn has already rendered are
        // processed; rows below the fold aren't in the DOM until scrolled to.
        const items = getVisibleItems();
        if (items.length === 0) {
            setBubbleBusy(false);
            qpToast('No items found to fill!', 'error');
            return;
        }
        const moreBelow = mayHaveUnloadedItems(items);
        let skippedRw = 0;
        const toFill = items.filter(item => {
            if (CONFIG.skipRwWeapons && getRWBonusInfo(item).isRanked) { skippedRw++; return false; }
            return true;
        });
        let completed = 0, filled = 0;
        const promises = toFill.map(item => fillItemPrice(item).then((ok) => {
            completed++;
            if (ok) filled++;
            updateBubbleProgress(`${completed}/${toFill.length}`);
        }));
        await Promise.all(promises);
        setBubbleBusy(false);
        // A fatal error fails every pending fill; the single error toast is
        // already up, so leave the bubble in its normal state and say no more.
        if (queueHalted || generation !== runGeneration) return;
        // The batch settled: the Add bubble now offers to clear the prices and
        // quantities it just wrote, whatever the individual fill results were.
        setBubbleMode('clear');
        const failedCount = toFill.length - filled;
        let msg = `Filled ${filled} of ${toFill.length} item${toFill.length === 1 ? '' : 's'}`;
        if (skippedRw > 0) msg += ` — ${skippedRw} RW weapon${skippedRw > 1 ? 's' : ''} skipped`;
        if (failedCount > 0) msg += ` — ${failedCount} failed`;
        if (moreBelow) msg += ' — scroll down to load more items, then run again';
        qpToast(msg, failedCount > 0 ? 'error' : 'success', 6000);
    }

    // =====================================================================
    // ITEM PROCESSING
    // =====================================================================

    function processAllItems() {
        const items = document.querySelectorAll(SELECTORS.allAddItems);
        if (items.length > 0) {
            items.forEach(item => {
                if (!item.className.includes(SELECTORS.tabItemClass)) addQuickPriceButton(item);
            });
        }
    }

    // =====================================================================
    // OBSERVER & INIT
    // =====================================================================

    let bazaarObserver = null;

    function setupObserver(bazaarRoot) {
        if (bazaarObserver) bazaarObserver.disconnect();
        bazaarObserver = new MutationObserver(() => {
            clearTimeout(mutationDebounceTimer);
            mutationDebounceTimer = setTimeout(() => {
                processAllItems();
                processManageItems();
                updateBubbleState();
            }, 300);
        });
        bazaarObserver.observe(bazaarRoot, { childList: true, subtree: true });
    }

    function initScript(bazaarRoot) {
        // Full init regardless of key state: the bubble and item buttons stay usable
        // and simply prompt for a key when clicked, instead of the script going
        // dead until a reload if the first-run prompt is dismissed.
        processAllItems();
        setupObserver(bazaarRoot);
        processManageItems();
        createFloatingBubble();
        if (CONFIG.apiKey) {
            updateBubbleState();
        } else {
            // The key prompt owns the screen first; its close path runs the
            // changelog gate so the two modals never stack on first launch.
            showApiKeyPrompt();
            renderBubbleContent();
        }
    }

    let isScriptInitialized = false;
    let rootWaitCleanup = null;

    const ROOT_WAIT_TIMEOUT_MS = 20000;

    function findBazaarRoot() {
        return document.querySelector(SELECTORS.bazaarRoot) || document.querySelector(SELECTORS.bazaarRootLegacy);
    }

    function cleanupRootWait() {
        if (!rootWaitCleanup) return;
        const cleanup = rootWaitCleanup;
        rootWaitCleanup = null;
        cleanup();
    }

    function completeInitialization(root) {
        if (isScriptInitialized) return;
        isScriptInitialized = true;
        cleanupRootWait();
        initScript(root);
    }

    function checkForBazaar() {
        if (isScriptInitialized) return;
        const root = findBazaarRoot();
        if (root) {
            completeInitialization(root);
            return;
        }
        if (rootWaitCleanup) return;

        // Multi-stage initialization fallback strategy for Torn PDA and various mobile browsers:
        // 1. MutationObserver on document.body or documentElement
        let observer = null;
        let pollingInterval = null;
        let giveUpTimer = null;
        const cleanup = () => {
            if (observer) observer.disconnect();
            if (pollingInterval) clearInterval(pollingInterval);
            if (giveUpTimer) clearTimeout(giveUpTimer);
        };
        rootWaitCleanup = cleanup;

        const target = document.body || document.documentElement;
        if (target) {
            observer = new MutationObserver(() => {
                const found = findBazaarRoot();
                if (found) completeInitialization(found);
            });
            observer.observe(target, { childList: true, subtree: true });
        }

        // 2. Polling fallback (100ms interval for up to 50 attempts = 5s)
        let attempts = 0;
        pollingInterval = setInterval(() => {
            attempts++;
            const found = findBazaarRoot();
            if (found) {
                completeInitialization(found);
            } else if (attempts >= 50) {
                clearInterval(pollingInterval);
                pollingInterval = null;
            }
        }, 100);

        // 3. Hard timeout safeguard
        giveUpTimer = setTimeout(() => {
            if (!isScriptInitialized) {
                cleanupRootWait();
                console.warn(`[BazaarQuickPricer] Bazaar container not found after ${ROOT_WAIT_TIMEOUT_MS / 1000}s — giving up`);
            }
        }, ROOT_WAIT_TIMEOUT_MS);
    }

    function init() {
        // Stage 0: Check immediately
        checkForBazaar();
        if (isScriptInitialized) return;

        // Stage 1: DOMContentLoaded listener
        if (document.readyState === 'loading') {
            document.addEventListener('DOMContentLoaded', checkForBazaar, { once: true });
        }
    }

    // Test hook: under the Node test runner (jsdom + GM_* stubs) expose the pure
    // helpers and skip booting against a live page. In the browser `module` is
    // undefined, so this block is inert there and init() runs as normal.
    if (typeof module !== 'undefined' && module.exports) {
        module.exports = {
            isValidApiKey,
            clampDiscount,
            clampThreshold,
            calculateFinalPrice,
            rwSkipLabel,
            getRWBonusInfo,
            detectRarity,
            getItemIdFromImage,
            getQuantity,
            getItemName,
            V2_BATCH_SIZE,
            mergeQueuedV2Items,
            buildV2ItemsUrl,
            parseV2ItemsResponse,
            fetchItemData,
            resetQueueHalt,
            getCachedPrice,
            cachePrice,
            clearPriceCache,
            CONFIG,
            SELECTORS,
            MATERIAL_ICONS,
            getMaterialIcon,
            getBubbleRoute,
            getBubbleMode,
            getVisibleAddCategorySignature,
            setBubbleMode,
            isBubbleActionClear,
            renderBubbleContent,
            updateBubbleState,
            setBubbleBusy,
            updateBubbleProgress,
            createFloatingBubble,
            setupObserver,
            showApiKeyPrompt,
            showChangelog,
            shouldShowChangelogForVersion,
            markChangelogSeen,
            showSettingsPanel,
            fillAllItems,
            updateAllManagePrices,
            qpConfirm,
            clearAllQuantities,
            clearItemInputs,
            buildItemButton,
            addQuickPriceButton,
            checkForBazaar,
            init
        };
        return;
    }

    init();

})();
