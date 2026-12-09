/**
 * dsh-model-hide — Host half.
 *
 * The model picker is built from `ctx.llm.listModels(provider)` (the session
 * controller's catalog projects exactly that), so filtering one entry is a
 * per-model hide: the route, its credential and its model profile all stay in
 * the configuration, and only the advertised catalog loses the entry. Nothing
 * is written to the profile, so a hidden model can always be brought back from
 * Settings > Models without retyping its id.
 *
 * The hidden set lives in `~/.dsh/model-hide.json` (`"<route>/<modelId>"`
 * strings) and is applied in memory, so toggling a checkbox takes effect for
 * the next catalog read instead of restarting the adapter plugin.
 */
import { existsSync, readFileSync, writeFileSync, mkdirSync, renameSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, dirname } from 'node:path';

export const name = 'dsh-model-hide';
export const inject = ['llm', 'webServer'];

const PREFIX = '/__dsh/model-hide';
const STORE_PATH = join(homedir(), '.dsh', 'model-hide.json');

/** @returns {string[]} stored keys, or [] when the file is absent/damaged. */
function loadKeys() {
  try {
    if (!existsSync(STORE_PATH)) return [];
    const parsed = JSON.parse(readFileSync(STORE_PATH, 'utf8'));
    const list = Array.isArray(parsed) ? parsed : parsed && Array.isArray(parsed.hidden) ? parsed.hidden : [];
    return list.filter((key) => typeof key === 'string' && key.length > 0 && key.length < 300);
  } catch {
    return [];
  }
}

/** @param {string[]} keys */
function saveKeys(keys) {
  mkdirSync(dirname(STORE_PATH), { recursive: true });
  const temp = STORE_PATH + '.tmp';
  writeFileSync(temp, JSON.stringify({ hidden: keys }, null, 2) + '\n', 'utf8');
  renameSync(temp, STORE_PATH);
}

function json(res, status, value) {
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
  });
  res.end(JSON.stringify(value));
}

/** Only a page served by this DSH may write; the framework fence already ran. */
function originAllowed(req) {
  const origin = req.headers?.origin;
  if (origin === undefined || origin === '') return true;
  if (origin === 'dsh-app://app') return true;
  try {
    const url = new URL(origin);
    return ['http:', 'https:'].includes(url.protocol) && url.host === req.headers.host && url.origin === origin;
  } catch {
    return false;
  }
}

async function readBody(req) {
  let size = 0;
  const chunks = [];
  for await (const chunk of req) {
    size += chunk.length;
    if (size > 64 * 1024) throw Object.assign(new Error('body too large'), { status: 413 });
    chunks.push(chunk);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
  } catch {
    throw Object.assign(new Error('invalid json'), { status: 400 });
  }
}

/** @param {import('@deepseek-ai/cordis').Context} ctx */
export function apply(ctx) {
  const llm = ctx.llm;
  const hidden = new Set(loadKeys());
  const originalListModels = llm.listModels;
  /** Unfiltered catalog read — the settings list and the picker differ only here. */
  const rawListModels = (provider) => originalListModels.call(llm, provider);

  const patched = async (provider) => {
    const models = await rawListModels(provider);
    if (hidden.size === 0) return models;
    // '<route>/*' hides a whole provider: its card has no per-model rows to switch.
    if (hidden.has(provider + '/*')) return [];
    return models.filter((model) => !hidden.has(provider + '/' + model.id));
  };
  llm.listModels = patched;
  ctx.effect(() => () => {
    if (llm.listModels === patched) llm.listModels = originalListModels;
  });

  const disposers = [];
  const handler = (method, fn) => async (req, res) => {
    if (String(req.method ?? '').toUpperCase() !== method) {
      json(res, 405, { ok: false, error: 'method not allowed' });
      return;
    }
    if (!originAllowed(req)) {
      json(res, 403, { ok: false, error: 'same-origin requests only' });
      return;
    }
    try {
      await fn(req, res);
    } catch (error) {
      if (!res.headersSent) json(res, error?.status ?? 500, { ok: false, error: String(error?.message ?? error) });
      else res.destroy();
    }
  };
  const route = (suffix, method, fn) => {
    disposers.push(ctx.webServer.register({ kind: 'exact', path: PREFIX + suffix, handler: handler(method, fn) }));
  };

  /**
   * Provider cards dispatch their extension area with `entryKey = settingsNs`,
   * so the client half needs the namespaces this install actually declares
   * before it can register one extension area per card.
   */
  route('/routes', 'GET', async (_req, res) => {
    let cards = [];
    try {
      const directory = typeof llm.listConfigurableProviders === 'function' ? llm.listConfigurableProviders() : [];
      cards = directory
        .filter((entry) => entry && typeof entry.settingsNs === 'string' && entry.settingsNs.length > 0)
        .map((entry) => ({
          route: String(entry.provider ?? ''),
          settingsNs: entry.settingsNs,
          displayName: String(entry.displayName ?? entry.provider ?? ''),
        }));
    } catch (error) {
      json(res, 200, { ok: true, cards: [], error: String(error?.message ?? error) });
      return;
    }
    json(res, 200, { ok: true, cards });
  });

  route('/state', 'GET', async (req, res) => {
    // Enumerating every provider awaits each adapter's catalog; one slow or
    // unconfigured provider used to push this past the client's 8s budget.
    // The page only needs 'hidden', so the catalog is opt-in.
    if (!String(req.url ?? '').includes('providers=1')) {
      json(res, 200, { ok: true, hidden: [...hidden].sort() });
      return;
    }
    const providers = [];
    for (const provider of llm.listProviders()) {
      const entry = { id: provider.id, name: provider.name, models: [] };
      try {
        const models = await rawListModels(provider.id);
        entry.models = models.map((model) => ({
          id: model.id,
          name: model.name,
          ...(typeof model.description === 'string' ? { description: model.description } : {}),
        }));
      } catch (error) {
        entry.error = String(error?.message ?? error);
      }
      providers.push(entry);
    }
    json(res, 200, {
      ok: true,
      hidden: [...hidden].sort(),
      providers: providers.filter((provider) => provider.models.length > 0 || provider.error !== undefined),
    });
  });

  /**
   * Last self-report POSTed by a live settings page. The desktop renderer has
   * no remote-debugging port, so the page itself is the only witness to what
   * it actually computed (style tag present, cell colors, row grid).
   */
  let diag = null;
  disposers.push(
    ctx.webServer.register({
      kind: 'exact',
      path: PREFIX + '/debug',
      handler: async (req, res) => {
        if (!originAllowed(req)) {
          json(res, 403, { ok: false, error: 'same-origin requests only' });
          return;
        }
        const method = String(req.method ?? '').toUpperCase();
        if (method === 'GET') {
          json(res, 200, {
            ok: true,
            receivedAt: diag === null ? null : new Date(diag.at).toISOString(),
            build: diag === null ? null : diag.build,
            report: diag === null ? null : diag.report,
          });
          return;
        }
        if (method !== 'POST') {
          json(res, 405, { ok: false, error: 'method not allowed' });
          return;
        }
        try {
          const body = await readBody(req);
          diag = { at: Date.now(), build: typeof body.build === 'string' ? body.build : '', report: body };
          json(res, 200, { ok: true });
        } catch (error) {
          json(res, error?.status ?? 500, { ok: false, error: String(error?.message ?? error) });
        }
      },
    }),
  );

  route('/set', 'POST', async (req, res) => {
    const body = await readBody(req);
    if (!body || !Array.isArray(body.hidden)) {
      json(res, 400, { ok: false, error: 'hidden must be an array' });
      return;
    }
    const next = body.hidden.filter((key) => typeof key === 'string' && key.length > 0 && key.length < 300);
    const touched = new Set();
    for (const key of [...hidden, ...next]) {
      const slash = key.indexOf('/');
      if (slash > 0) touched.add(key.slice(0, slash));
    }
    hidden.clear();
    for (const key of next) hidden.add(key);
    saveKeys([...hidden].sort());
    // The model picker caches its catalog; a bare write would not reach it.
    for (const provider of touched) {
      try {
        ctx.emit('llm/models-updated', provider);
      } catch {
        /* older hosts do not forward this event */
      }
    }
    json(res, 200, { ok: true, hidden: [...hidden].sort() });
  });

  ctx.effect(() => () => {
    for (const dispose of disposers) {
      try {
        dispose();
      } catch {
        /* route already gone */
      }
    }
  });
}
