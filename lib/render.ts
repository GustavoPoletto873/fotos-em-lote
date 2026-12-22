import { existsSync } from 'node:fs';
import { chromium, type Browser, type Page, type Route } from 'playwright-core';
import { findAlbums, type Album } from './albums.ts';
import { extract, ImageSet, resolveUrl } from './extract.ts';
import { readCapped, safeFetch, UserError } from './safe-fetch.ts';
import { variantKey } from './variant.ts';

const PIXEL = Buffer.from('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7', 'base64');
const MORE = /^\s*(carregar|ver|mostrar|exibir|load|show|view)\s+(mais|more)(\s+\S+){0,2}\s*$/i;
const BUDGET = 35_000;
/** Rodadas de "Carregar mais": poucas na primeira leitura, para responder rápido. */
const ROUNDS = { quick: 2, full: 12 };
const MAX_REQUESTS = 500;

/** Descompactado uma vez por servidor: duas extrações juntas corrompem a partida do navegador. */
let unpacked: Promise<{ args: string[]; path: string }> | null = null;
function unpack() {
  unpacked ??= import('@sparticuz/chromium')
    .then(async ({ default: pack }) => ({ args: pack.args, path: await pack.executablePath() }))
    .catch((err) => {
      unpacked = null;
      throw err;
    });
  return unpacked;
}

/** O mesmo servidor atende vários pedidos; mais de dois navegadores juntos esgotariam a memória. */
const MAX_BROWSERS = 2;
let active = 0;
const queue: (() => void)[] = [];
async function takeSlot() {
  if (active < MAX_BROWSERS) active++;
  else await new Promise<void>((go) => queue.push(go));
}
function freeSlot() {
  const next = queue.shift();
  if (next) next();
  else active--;
}

async function launch(): Promise<Browser> {
  // O navegador não acessa a rede: o proxy não existe, e cada pedido é respondido por safeFetch,
  // que só alcança endereços públicos.
  const offline = [
    '--proxy-server=http://127.0.0.1:9',
    '--proxy-bypass-list=<-loopback>',
    '--force-webrtc-ip-handling-policy=disable_non_proxied_udp',
  ];
  if (process.env.VERCEL) {
    const { args, path } = await unpack();
    return chromium.launch({ args: [...args, ...offline], executablePath: path, headless: true });
  }
  const local = [
    'C:/Program Files/Google/Chrome/Application/chrome.exe',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/usr/bin/google-chrome',
  ].find(existsSync);
  return chromium.launch({ args: offline, executablePath: local, headless: true });
}

export type Rendered = { url: string; title: string; images: { url: string; alt: string }[]; pages: string[]; albums: Album[]; more: boolean };

/** Abre a página num navegador, para sites que se montam com JavaScript. */
export async function render(target: string, full: boolean, signal: AbortSignal): Promise<Rendered> {
  await takeSlot();
  try {
    signal.throwIfAborted();
    return await read(target, full, signal);
  } finally {
    freeSlot();
  }
}

async function read(target: string, full: boolean, signal: AbortSignal): Promise<Rendered> {
  const deadline = Date.now() + BUDGET;
  const browser = await launch();
  const close = () => void browser.close().catch(() => {});
  signal.addEventListener('abort', close, { once: true });
  try {
    const context = await browser.newContext({
      viewport: { width: 1440, height: 1000 },
      locale: 'pt-BR',
      serviceWorkers: 'block',
      acceptDownloads: false,
    });
    const page = await context.newPage();
    const albums = new Map<string, Album>();
    const loaded = new Set<string>();
    let requests = 0;
    let pending = 0;
    let lastActivity = Date.now();
    let opened = false;

    context.on('page', (p) => void (p !== page && p.close().catch(() => {})));
    page.on('dialog', (d) => void d.dismiss().catch(() => {}));

    const answer = async (route: Route) => {
      const req = route.request();
      const type = req.resourceType();
      const isMain = req.isNavigationRequest() && req.frame() === page.mainFrame();
      if (type === 'image') {
        // Só interessa o endereço; baixar a foto aqui seria desperdício.
        if (/^https?:/.test(req.url())) loaded.add(req.url());
        return route.fulfill({ status: 200, contentType: 'image/gif', body: PIXEL });
      }
      // Depois de aberta, a página não pode nos levar para outro endereço.
      if (['media', 'font', 'websocket', 'manifest'].includes(type) || (isMain && opened) || ++requests > MAX_REQUESTS) return route.abort();

      pending++;
      try {
        const { host, connection, 'content-length': _l, 'accept-encoding': _e, ...headers } = await req.allHeaders();
        const { res, url } = await safeFetch(req.url(), {
          accept: headers.accept ?? '*/*',
          method: req.method(),
          body: req.postDataBuffer() ?? undefined,
          headers: Object.fromEntries(Object.entries(headers).filter(([k]) => !k.startsWith(':'))),
          signal: AbortSignal.any([signal, AbortSignal.timeout(15_000)]),
        });
        const body = Buffer.from(await readCapped(res, 12_000_000));
        const out: Record<string, string> = {};
        for (const [k, v] of res.headers) {
          if (!/^(content-encoding|content-length|transfer-encoding|connection|set-cookie)$/.test(k)) out[k] = v;
        }
        const cookies = res.headers.getSetCookie();
        if (cookies.length) out['set-cookie'] = cookies.join('\n');
        if (/json/.test(out['content-type'] ?? '') && (type === 'xhr' || type === 'fetch')) {
          try {
            for (const a of findAlbums(JSON.parse(body.toString('utf8')), url.href)) {
              const old = albums.get(a.id);
              if (!old || a.images.length > old.images.length) albums.set(a.id, a);
            }
          } catch {}
        }
        await route.fulfill({ status: res.status, headers: out, body });
      } catch {
        await route.abort().catch(() => {});
      } finally {
        pending--;
        lastActivity = Date.now();
      }
    };
    await context.route('**/*', (route) => answer(route).catch(() => {}));

    const settle = async (max: number) => {
      const end = Math.min(Date.now() + max, deadline);
      while (Date.now() < end && (pending > 0 || Date.now() - lastActivity < 700)) await page.waitForTimeout(100);
    };

    try {
      await page.goto(target, { waitUntil: 'domcontentloaded', timeout: 25_000 });
    } catch {
      throw new UserError('timeout', 'O site demorou demais para abrir. Tente de novo daqui a pouco.', 504);
    }
    opened = true;
    lastActivity = Date.now();
    await settle(12_000);

    // Rola a página e clica em "Carregar mais" enquanto aparecer coisa nova.
    let idle = 0;
    for (let round = 0; round < (full ? ROUNDS.full : ROUNDS.quick) && idle < 2 && Date.now() < deadline - 3000; round++) {
      const before = loaded.size + albums.size;
      await loadMore(page);
      lastActivity = Date.now();
      await settle(6000);
      idle = loaded.size + albums.size > before ? 0 : idle + 1;
    }

    const set = new ImageSet();
    const found = extract(await page.content(), page.url(), set);
    for (const url of loaded) set.add(resolveUrl(url, page.url()));

    const list = [...albums.values()];
    const inAlbum = new Set(list.flatMap((a) => [a.cover, ...a.images.map((i) => i.url)]).map(variantKey));
    return {
      url: page.url(),
      title: found.title,
      images: set.list().filter((i) => !inAlbum.has(variantKey(i.url))),
      pages: found.pages,
      albums: list,
      more: idle === 0 && !full,
    };
  } finally {
    signal.removeEventListener('abort', close);
    await browser.close().catch(() => {});
  }
}

async function loadMore(page: Page) {
  await page
    .evaluate(async (source) => {
      const re = new RegExp(source, 'i');
      const step = Math.max(600, innerHeight * 0.9);
      for (let y = scrollY, n = 0; y < document.documentElement.scrollHeight && n < 25; y += step, n++) {
        scrollTo(0, y);
        await new Promise((r) => setTimeout(r, 40));
      }
      const button = [...document.querySelectorAll<HTMLElement>('button, [role="button"], a, input[type="button"]')].find((el) => {
        const text = el instanceof HTMLInputElement ? el.value : el.innerText;
        const href = el.getAttribute('href');
        return re.test(text ?? '') && el.offsetParent !== null && !(el as HTMLButtonElement).disabled && (!href || href.startsWith('#') || href.startsWith('javascript'));
      });
      button?.click();
    }, MORE.source)
    .catch(() => {});
}
