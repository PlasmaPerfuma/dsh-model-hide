/**
 * dsh-model-hide — Browser half.
 *
 * The provided model list already renders every model of a provider under
 * Settings > Models > <provider> > 自定义设置, so the hide switch belongs on
 * those very rows instead of a separate list at the bottom of the page.
 *
 * There is no slot per model row, only one extension area per provider card
 * ('settings.models.provider-card', dispatched with entryKey = the adapter's
 * settings namespace). This half registers that area for every configured
 * namespace and, inside each card, adds one eye button to every model row
 * it finds. The checkbox is a real control in the row's own grid, so it tracks
 * the list while models are added, renamed or reordered.
 *
 * One card has no expandable rows at all: DeepSeek Account lists its catalog
 * straight from the signed-in account, so there is nothing to attach a per-row
 * switch to. That card gets a provider-wide switch in its own action area,
 * which hides or restores every model of the provider at once ('<route>/*').
 *
 * State lives in the host half (~/.dsh/model-hide.json); this page only mirrors
 * it and posts the whole hidden set back on every toggle.
 */
window.__ModuleLoader__.load({
  id: 'dsh-model-hide',
  factory: (require) => {
    const module = { exports: {} };
    const exports = module.exports;
    const React = require('react');

    const PREFIX = '/__dsh/model-hide';
    const SLOT = 'settings.models.provider-card';
    /** Adapter plugin ids that ship configured providers; used until /routes answers. */
    const SEED_NAMESPACES = ['llm-pi-ai', 'llm-deepseek', 'llm-deepseek-account'];
    /** Visible = the model is in the picker; click hides it. Hidden paints red. */
    const VISIBLE_TITLE = '这个模型正常出现在模型选择器里，点击隐藏';
    const HIDDEN_TITLE = '已隐藏：不出现在模型选择器里，点击恢复';
    const STYLE_ID = 'dsh-model-hide-style';
    /**
     * Cards whose catalog cannot be expanded into per-model rows (the signed-in
     * account lists what the account offers). They get one provider-wide switch
     * instead, stored as "<route>/*".
     */
    const PROVIDER_WIDE_ROUTES = ['deepseek-account'];
    const ALL_MODELS = '/*';
    /** Reported to the host so a live page can say which build it is running. */
    const BUILD = '1.0.2';

    function api(path) {
      return new URL('.' + PREFIX + path, document.baseURI).pathname;
    }

    async function call(path, init) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 8000);
      try {
        const response = await fetch(api(path), {
          credentials: 'same-origin',
          ...init,
          signal: controller.signal,
          headers: { 'content-type': 'application/json', ...(init && init.headers) },
        });
        const data = await response.json().catch(() => ({}));
        if (!response.ok || data.ok === false) throw new Error(data.error || 'HTTP ' + response.status);
        return data;
      } finally {
        clearTimeout(timer);
      }
    }

    /** The hidden set, shared by every provider card on the page. */
    const store = (() => {
      let hidden = new Set();
      let loaded = false;
      let pending = null;
      /** Clicks made before the server's list arrived; replayed on top of it. */
      const intents = new Map();
      let retryTimer = null;
      let attempts = 0;
      const listeners = new Set();

      const notify = () => {
        for (const listener of [...listeners]) {
          try {
            listener();
          } catch {
            /* a card may already be gone */
          }
        }
      };

      /** Write the whole set; the snapshot is restored verbatim when the server refuses it. */
      const post = async (snapshot) => {
        try {
          const data = await call('/set', { method: 'POST', body: JSON.stringify({ hidden: [...hidden] }) });
          hidden = new Set(Array.isArray(data.hidden) ? data.hidden : [...hidden]);
          loaded = true;
          notify();
          return null;
        } catch (error) {
          hidden = snapshot;
          notify();
          return String((error && error.message) || error) || '保存失败';
        }
      };

      const scheduleRetry = () => {
        if (loaded || retryTimer !== null) return;
        attempts += 1;
        // 1s, 2s, 4s, 8s, then a steady 15s: a host that is still starting up
        // recovers on its own instead of leaving the page stuck on empty.
        const delay = Math.min(15000, 1000 * Math.pow(2, Math.min(attempts - 1, 4)));
        retryTimer = setTimeout(() => {
          retryTimer = null;
          void load();
        }, delay);
      };

      const load = () => {
        if (loaded) return Promise.resolve();
        if (pending !== null) return pending;
        pending = call('/state')
          .then((data) => {
            hidden = new Set(
              Array.isArray(data.hidden) ? data.hidden.filter((key) => typeof key === 'string') : [],
            );
            loaded = true;
            attempts = 0;
            if (intents.size > 0) {
              // Merge, never replace: a click made while syncing must not drop
              // the entries the server just told us about.
              const snapshot = hidden;
              for (const [key, next] of intents) {
                if (next) hidden.add(key);
                else hidden.delete(key);
              }
              intents.clear();
              notify();
              void post(snapshot);
            }
          })
          .catch((error) => {
            console.warn('[dsh-model-hide] could not read hidden models, retrying', error);
            scheduleRetry();
          })
          .finally(() => {
            pending = null;
            notify();
          });
        return pending;
      };

      const has = (key) => hidden.has(key);

      const toggle = async (key, next) => {
        // Not loaded yet: remember the click, paint it, and let the retry loop
        // persist it on top of the real list. Nothing is written blind, and the
        // user sees no error for a transient read failure.
        if (!loaded) {
          intents.set(key, next);
          hidden = new Set(hidden);
          if (next) hidden.add(key);
          else hidden.delete(key);
          notify();
          if (retryTimer === null) void load();
          return null;
        }
        const snapshot = hidden;
        hidden = new Set(hidden);
        if (next) hidden.add(key);
        else hidden.delete(key);
        notify();
        return post(snapshot);
      };

      const subscribe = (listener) => {
        listeners.add(listener);
        return () => listeners.delete(listener);
      };

      return { load, has, toggle, subscribe };
    })();

    const ICON_VISIBLE =
      '<span data-dshmh-icon="visible"><svg viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M1.7 8S4 3.9 8 3.9 14.3 8 14.3 8 12 12.1 8 12.1 1.7 8 1.7 8Z"/><circle cx="8" cy="8" r="1.9"/></svg></span>';
    const ICON_HIDDEN =
      '<span data-dshmh-icon="hidden"><svg viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6.4 3.6A6.6 6.6 0 0 1 8 3.4c4 0 6.3 4.6 6.3 4.6a13.5 13.5 0 0 1-2.2 2.9"/><path d="M9.8 12.2A6.6 6.6 0 0 1 8 12.6C4 12.6 1.7 8 1.7 8a13.5 13.5 0 0 1 2.4-3"/><path d="M6.6 6.6a2 2 0 0 0 2.8 2.8"/><path d="M2.6 2.6l10.8 10.8"/></svg></span>';

    const RULES = [
      '[data-dshmh-cell]{box-sizing:border-box;align-self:center;display:inline-flex;align-items:center;justify-content:center;flex:none;width:28px;height:28px;padding:0;border:0;border-radius:var(--dsw-radius-sm);background:transparent;color:var(--dsw-alias-label-tertiary);cursor:pointer;transition:color .15s,background-color .15s,box-shadow .15s}',
      '[data-dshmh-cell] [data-dshmh-icon]{display:inline-flex;width:16px;height:16px}',
      '[data-dshmh-cell] [data-dshmh-icon="hidden"]{display:none}',
      '@media (hover:hover){[data-dshmh-cell]:hover{background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-primary)}}',
      '[data-dshmh-cell]:focus-visible{outline:2px solid color-mix(in srgb,currentColor 55%,transparent);outline-offset:1px}',
      '[data-dshmh-cell][data-dshmh-on]{color:#d2453b;background:color-mix(in srgb,currentColor 13%,transparent);box-shadow:inset 0 0 0 1px color-mix(in srgb,currentColor 42%,transparent)}',
      '[data-dshmh-cell][data-dshmh-on] [data-dshmh-icon="visible"]{display:none}',
      '[data-dshmh-cell][data-dshmh-on] [data-dshmh-icon="hidden"]{display:inline-flex}',
      '@media (hover:hover){[data-dshmh-cell][data-dshmh-on]:hover{color:#d2453b;background:color-mix(in srgb,currentColor 20%,transparent)}}',
      '[data-dshmh-cell][data-dshmh-error]{color:#b8791f;background:color-mix(in srgb,currentColor 14%,transparent);box-shadow:inset 0 0 0 1px color-mix(in srgb,currentColor 45%,transparent)}',
      '[data-dshmh-row][data-dshmh-row]{grid-template-columns:auto minmax(0,1.4fr) minmax(0,1fr) auto auto auto}',
      '[data-dshmh-row][data-dshmh-hidden] > :not([data-dshmh-cell]){opacity:.5}',
      '@container model-row (max-width:440px){[data-dshmh-row][data-dshmh-row]{grid-template-columns:auto minmax(0,1fr) auto auto auto}}',
    ];
    const CSS = RULES.join('\n');

    function ensureStyle() {
      if (document.getElementById(styleId()) !== null) return;
      const style = document.createElement('style');
      // A foreign tag carrying our id would silently swallow the whole sheet.
      style.id = STYLE_ID + '-' + BUILD;
      document.head.appendChild(style);
      const sheet = style.sheet;
      if (sheet === null) {
        style.textContent = CSS;
        return;
      }
      for (let index = 0; index < RULES.length; index += 1) {
        try {
          sheet.insertRule(RULES[index], sheet.cssRules.length);
        } catch {
          /* a rejected rule only matters if every rule fails; the fallback below covers that */
        }
      }
      // A sheet that rejected everything still has to paint something.
      if (sheet.cssRules.length === 0) style.textContent = CSS;
    }

/** Look up a theme token; the literals are the dark-theme values, used if the token is missing. */
    function token(name, fallback) {
      const value = getComputedStyle(document.body).getPropertyValue(name);
      return value !== null && value.trim() !== '' ? value.trim() : fallback;
    }

    /** Inline geometry: the button must look right even if the <style> sheet never takes effect. */
    function applyFrame(button) {
      const style = button.style;
      style.boxSizing = 'border-box';
      style.alignSelf = 'center';
      style.display = 'inline-flex';
      style.alignItems = 'center';
      style.justifyContent = 'center';
      style.flex = 'none';
      style.width = '28px';
      style.height = '28px';
      style.padding = '0';
      style.border = '0';
      style.borderRadius = '6px';
      style.cursor = 'pointer';
      style.transition = 'color .15s,background-color .15s,box-shadow .15s';
      for (const icon of button.querySelectorAll('[data-dshmh-icon]')) {
        icon.style.width = '16px';
        icon.style.height = '16px';
      }
    }

    /** Which eye shows, and the tint of the whole button: grey and quiet, or red and struck through. */
    function applyTone(button, isHidden, isHovered) {
      const style = button.style;
      if (isHidden) {
        style.color = '#d2453b';
        style.background = isHovered ? 'rgba(210, 69, 59, 0.2)' : 'rgba(210, 69, 59, 0.13)';
        style.boxShadow = 'inset 0 0 0 1px rgba(210, 69, 59, 0.42)';
      } else {
        style.color = isHovered ? token('--dsw-alias-label-primary', '#f9fafb') : token('--dsw-alias-label-tertiary', '#adb2b8');
        style.background = isHovered ? token('--dsw-alias-interactive-bg-hover', 'rgba(255, 255, 255, 0.08)') : 'transparent';
        style.boxShadow = 'none';
      }
      const visible = button.querySelector('[data-dshmh-icon="visible"]');
      const hidden = button.querySelector('[data-dshmh-icon="hidden"]');
      if (visible !== null) visible.style.display = isHidden ? 'none' : 'inline-flex';
      if (hidden !== null) hidden.style.display = isHidden ? 'inline-flex' : 'none';
    }

    function styleId() {
      return STYLE_ID + '-' + BUILD;
    }

    /** Did every rule we ship actually survive into the page's stylesheet? */
    function sheetHealthy() {
      const tag = document.getElementById(styleId());
      try {
        return tag !== null && tag.sheet !== null && tag.sheet.cssRules.length >= RULES.length;
      } catch {
        return false;
      }
    }

    /**
     * Last-resort placement: if the stylesheet lost rules, reserve the cell's own
     * column inline so the button sits in the row instead of wrapping below it.
     */
    function ensureGrid(row) {
      if (sheetHealthy()) return;
      const container = row.parentElement;
      const width = container === null ? 0 : container.getBoundingClientRect().width;
      // Same breakpoints as the card's own container query; the name field folds on narrow cards.
      const columns =
        width > 0 && width < 440
          ? 'auto minmax(0, 1fr) auto auto auto'
          : 'auto minmax(0, 1.4fr) minmax(0, 1fr) auto auto auto';
      if (row.style.gridTemplateColumns !== columns) row.style.gridTemplateColumns = columns;
      row.setAttribute('data-dshmh-grid', '');
    }

    function buildCell() {
      const button = document.createElement('button');
      button.type = 'button';
      button.setAttribute('data-dshmh-cell', '');
      button.setAttribute('aria-pressed', 'false');
      button.setAttribute('aria-label', VISIBLE_TITLE);
      button.title = VISIBLE_TITLE;
      button.innerHTML = ICON_VISIBLE + ICON_HIDDEN;
      applyFrame(button);
      applyTone(button, false, false);
      button.addEventListener('mouseenter', () => {
        if (button.hasAttribute('data-dshmh-on')) return;
        applyTone(button, false, true);
      });
      button.addEventListener('mouseleave', () => {
        applyTone(button, button.hasAttribute('data-dshmh-on'), false);
      });
      button.addEventListener('click', (event) => {
        event.preventDefault();
        event.stopPropagation();
        const key = button.getAttribute('data-dshmh-key') || '';
        if (key.length === 0) return;
        void store.toggle(key, !store.has(key)).then((failure) => {
          if (failure !== null && failure !== undefined && failure !== '') flash(button, failure);
        });
      });
      return button;
    }

    function flash(button, message) {
      button.setAttribute('data-dshmh-error', '');
      button.title = message;
      button.style.color = '#b8791f';
      button.style.background = 'rgba(184, 121, 31, 0.14)';
      button.style.boxShadow = 'inset 0 0 0 1px rgba(184, 121, 31, 0.45)';
      clearTimeout(button.dshmhTimer);
      button.dshmhTimer = setTimeout(() => {
        button.removeAttribute('data-dshmh-error');
        paint(button.parentElement, button, button.getAttribute('data-dshmh-key') || '');
      }, 4000);
    }

    function paint(row, cell, key) {
      const isHidden = store.has(key);
      if (cell.getAttribute('aria-pressed') !== (isHidden ? 'true' : 'false')) {
        cell.setAttribute('aria-pressed', isHidden ? 'true' : 'false');
        cell.setAttribute('aria-label', isHidden ? HIDDEN_TITLE : VISIBLE_TITLE);
        cell.title = isHidden ? HIDDEN_TITLE : VISIBLE_TITLE;
      }
      if (isHidden) {
        cell.setAttribute('data-dshmh-on', '');
        if (row !== null) row.setAttribute('data-dshmh-hidden', '');
      } else {
        cell.removeAttribute('data-dshmh-on');
        if (row !== null) row.removeAttribute('data-dshmh-hidden');
      }
      if (!cell.hasAttribute('data-dshmh-error')) applyTone(cell, isHidden, false);
    }

    /**
     * Keeps the provider-wide switch in place on a card that has no model rows.
     * The card's own action area (the span that already right-aligns Edit and
     * Remove) is where it belongs, so it reads as one more control of that row.
     * @param host - the provider card element.
     * @param routeId - the provider route key.
     */
    function syncProviderSwitch(host, routeId) {
      const wanted = PROVIDER_WIDE_ROUTES.includes(routeId) && host.querySelector('[data-row-key]') === null;
      const head = host.firstElementChild;
      const actions = head === null ? null : head.lastElementChild;
      // A head with a single child has no action area yet; nothing to attach to.
      const usable = wanted && actions !== null && actions !== head.firstElementChild;
      const existing = host.querySelector('[data-dshmh-provider-cell]');
      if (!usable) {
        if (existing !== null) existing.remove();
        return;
      }
      let cell = existing;
      if (cell === null) {
        cell = buildCell();
        cell.setAttribute('data-dshmh-provider-cell', '');
        actions.appendChild(cell);
      } else if (cell.parentElement !== actions) {
        actions.appendChild(cell);
      }
      const key = routeId + ALL_MODELS;
      if (cell.getAttribute('data-dshmh-key') !== key) cell.setAttribute('data-dshmh-key', key);
      paint(null, cell, key);
    }

    const ROW_CACHE = new WeakMap();

    /**
     * The entry's own grid, i.e. the row element that holds the model fields.
     * Class names are CSS-module hashes, so this looks at layout instead: the
     * nearest grid container that still contains the model id input.
     * @param entry - an element carrying data-row-key.
     */
    function rowOf(entry) {
      const cached = ROW_CACHE.get(entry);
      if (cached !== undefined && cached.isConnected && entry.contains(cached)) return cached;
      const input = entry.querySelector('input');
      if (input === null) return null;
      const close = input.parentElement !== null ? input.parentElement.parentElement : null;
      let found = null;
      if (close !== null && getComputedStyle(close).display === 'grid') found = close;
      if (found === null) {
        for (const node of entry.querySelectorAll('*')) {
          if (node.querySelector('input') === null) continue;
          if (getComputedStyle(node).display !== 'grid') continue;
          found = node;
          break;
        }
      }
      if (found === null) found = close !== null ? close : entry;
      ROW_CACHE.set(entry, found);
      return found;
    }

    /**
     * Keep one hide switch on every model row of one provider card.
     * @param host - the provider card element (nearest <li>).
     * @param routeId - the provider route key, the first half of a stored key.
     */
    function attach(host, routeId) {
      ensureStyle();
      let frame = 0;
      let dead = false;

      function scan() {
        frame = 0;
        if (dead) return;
        for (const entry of host.querySelectorAll('[data-row-key]')) {
          const row = rowOf(entry);
          if (row === null) continue;
          if (!row.hasAttribute('data-dshmh-row')) row.setAttribute('data-dshmh-row', '');
          ensureGrid(row);
          const field = row.querySelector('input');
          const modelId = field !== null && typeof field.value === 'string' ? field.value.trim() : '';
          let cell = row.querySelector('[data-dshmh-cell]');
          if (modelId.length === 0) {
            if (cell !== null) cell.remove();
            continue;
          }
          const key = routeId + '/' + modelId;
          if (cell === null) {
            cell = buildCell();
            row.appendChild(cell);
          }
          if (cell.getAttribute('data-dshmh-key') !== key) cell.setAttribute('data-dshmh-key', key);
          paint(row, cell, key);
        }
        syncProviderSwitch(host, routeId);
      }

      function schedule() {
        if (dead || frame !== 0) return;
        frame = requestAnimationFrame(scan);
      }

      const unsubscribe = store.subscribe(schedule);
      const observer = new MutationObserver(schedule);
      observer.observe(host, { childList: true, subtree: true });
      const onInput = (event) => {
        const target = event.target;
        if (target instanceof HTMLInputElement && target.closest('[data-row-key]') !== null) schedule();
      };
      host.addEventListener('input', onInput, true);
      void store.load().then(schedule, schedule);
      scan();

      return () => {
        dead = true;
        unsubscribe();
        observer.disconnect();
        host.removeEventListener('input', onInput, true);
        if (frame !== 0) cancelAnimationFrame(frame);
        for (const cell of host.querySelectorAll('[data-dshmh-cell]')) cell.remove();
        for (const cell of host.querySelectorAll('[data-dshmh-provider-cell]')) cell.remove();
        for (const row of host.querySelectorAll('[data-dshmh-row]')) {
          row.removeAttribute('data-dshmh-row');
          row.removeAttribute('data-dshmh-hidden');
          row.removeAttribute('data-dshmh-grid');
          row.style.gridTemplateColumns = '';
        }
      };
    }

    /** One provider card's extension area: an invisible anchor that owns the row switches. */
    function ProviderCardExtras(props) {
      const provider = props && props.provider ? props.provider : null;
      const routeId = provider !== null && typeof provider.provider === 'string' ? provider.provider : '';
      const ref = React.useRef(null);
      React.useEffect(() => {
        const node = ref.current;
        if (routeId.length === 0 || node === null) return undefined;
        const host = node.closest('li') || node.parentElement;
        if (host === null) return undefined;
        return attach(host, routeId);
      }, [routeId]);
      return React.createElement('div', { ref, 'data-dshmh-anchor': routeId, style: { display: 'contents' } });
    }

    /** Settings namespaces this install declares, so every card gets an extension area. */
    async function loadNamespaces() {
      try {
        const data = await call('/routes');
        const namespaces = [];
        for (const card of Array.isArray(data.cards) ? data.cards : []) {
          const namespace = card && card.settingsNs;
          if (typeof namespace === 'string' && namespace.length > 0 && !namespaces.includes(namespace)) namespaces.push(namespace);
        }
        return namespaces;
      } catch (error) {
        console.warn('[dsh-model-hide] could not read provider namespaces', error);
        return [];
      }
    }

    exports.apply = (ctx) => {
      if (ctx === undefined || ctx === null || typeof ctx.inject !== 'function') return;
      ensureStyle();
      ctx.inject(['slots'], (scoped) => {
        scoped.slots.inject(SLOT, () => {
          const registered = new Set();
          const add = (namespace) => {
            if (registered.has(namespace)) return;
            registered.add(namespace);
            try {
              scoped.slots.register({ name: SLOT, key: namespace }, ProviderCardExtras);
            } catch (error) {
              registered.delete(namespace);
              console.warn('[dsh-model-hide] could not extend provider card ' + namespace, error);
            }
          };
          for (const namespace of SEED_NAMESPACES) add(namespace);
          void loadNamespaces().then((namespaces) => {
            for (const namespace of namespaces) add(namespace);
          });
        });
      });
    };

    return module.exports;
  },
});
