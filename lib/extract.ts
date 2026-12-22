import * as cheerio from 'cheerio';
import { embeddedUrl, PATH_SIZE, PX_SIZE, variantKey } from './variant.ts';

export type FoundImage = { url: string; alt: string; fallback?: string };
export type Extracted = { title: string; images: FoundImage[]; pages: string[]; stylesheets: string[]; thin: boolean };

export const IMG_EXT = /\.(?:jpe?g|jfif|png|webp|avif|gif|svg|bmp|ico|tiff?)$/i;
const MAX_IMAGES = 1500;

export function resolveUrl(raw: string | undefined, base: string): string | null {
  const value = raw?.trim();
  if (!value || /^(data|blob|javascript|about|mailto|tel):/i.test(value) || value.startsWith('#')) return null;
  try {
    let url = new URL(value, base);
    // Otimizadores do Next.js embrulham o original: pega o arquivo de verdade.
    if (/\/_next\/image\/?$/.test(url.pathname) && url.searchParams.get('url')) {
      url = new URL(url.searchParams.get('url')!, url);
    }
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
    url.hash = '';
    return url.href;
  } catch {
    return null;
  }
}

/** Largura sugerida pelo endereço; sem marca de tamanho, assume que é o original. */
function urlWidth(href: string): number {
  if (embeddedUrl(href)) {
    const sizes = [...href.matchAll(/\/(\d+)x(\d+)(?=\/)/g)].pop();
    return sizes ? Number(sizes[1]) || Number(sizes[2]) || 100_000 : 100_000;
  }
  const url = new URL(href);
  const path = url.pathname.match(PATH_SIZE);
  if (path && (path[1] || path[2])) return Number(path[1] ?? path[2]);
  const px = url.pathname.match(PX_SIZE);
  if (px) return Number(px[1]);
  for (const k of ['w', 'width', 'sw', 'h', 'height', 'resize', 'size']) {
    const n = parseInt(url.searchParams.get(k) ?? '', 10);
    if (n) return n;
  }
  return 100_000;
}

export function parseSrcset(value: string | undefined): { url: string; size: number }[] {
  if (!value) return [];
  const out: { url: string; size: number }[] = [];
  // Endereços podem conter vírgulas, então o separador é "vírgula + espaço" ou vírgula após o descritor.
  const re = /\s*,*\s*(\S*[^\s,])(?:\s+([\d.]+)([wx]))?\s*(?:,|$)/g;
  for (const m of value.matchAll(re)) out.push({ url: m[1], size: m[2] ? Number(m[2]) : 1 });
  return out;
}

export function cssUrls(css: string): string[] {
  return [...css.matchAll(/url\(\s*(?:"([^"]*)"|'([^']*)'|([^)"']*))\s*\)/gi)].map((m) => m[1] ?? m[2] ?? m[3]);
}

export class ImageSet {
  private map = new Map<string, FoundImage & { width: number }>();
  private aliases = new Set<string>();

  add(url: string | null, alt = '', others: string[] = [], fallback?: string) {
    if (!url) return;
    const key = variantKey(url);
    for (const o of others) {
      const k = variantKey(o);
      if (k === key) continue;
      this.aliases.add(k);
      this.map.delete(k);
    }
    if (this.aliases.has(key)) return;
    const width = urlWidth(url);
    const prev = this.map.get(key);
    if (prev) {
      if (width > prev.width) Object.assign(prev, { url, width });
      prev.alt ||= alt;
      prev.fallback ??= fallback;
    } else if (this.map.size < MAX_IMAGES) {
      this.map.set(key, { url, alt, width, fallback });
    }
  }

  list(): FoundImage[] {
    return [...this.map.values()].map(({ url, alt, fallback }) => ({ url, alt, ...(fallback && fallback !== url ? { fallback } : {}) }));
  }
}

const isImagePath = (href: string | null): href is string => !!href && IMG_EXT.test(new URL(href).pathname);

/** Link para o arquivo da foto. Páginas de wiki ("Ficheiro:Gato.jpg") terminam em .jpg mas são HTML. */
const isFileLink = (href: string | null): href is string =>
  isImagePath(href) && !/\/[\p{L}_]+:[^/]+$/u.test(decodeSafe(new URL(href).pathname));

export function addCssImages(set: ImageSet, css: string, base: string) {
  for (const raw of cssUrls(css)) {
    const url = resolveUrl(raw, base);
    if (isImagePath(url)) set.add(url);
  }
}

export function extract(html: string, pageUrl: string, set = new ImageSet()): Extracted {
  const $ = cheerio.load(html, { scriptingEnabled: false });
  const base = resolveUrl($('base[href]').attr('href'), pageUrl) ?? pageUrl;
  const abs = (v: string | undefined) => resolveUrl(v, base);

  $('img, amp-img, image').each((_, el) => {
    const $el = $(el);
    const alt = ($el.attr('alt') ?? '').replace(/\s+/g, ' ').trim().slice(0, 200);
    const best = (sets: (string | undefined)[]) =>
      sets.flatMap(parseSrcset).sort((a, b) => b.size - a.size).map((c) => abs(c.url)).filter((u) => u !== null);

    const full = ['data-zoom-image', 'data-large_image', 'data-full', 'data-full-src', 'data-orig-file', 'data-original']
      .map((a) => abs($el.attr(a)));
    const link = abs($el.closest('a').attr('href'));
    const own = best(['srcset', 'data-srcset', 'data-lazy-srcset'].map((a) => $el.attr(a)));
    const sources = best(
      $el.closest('picture').find('source').toArray().flatMap((s) => [$(s).attr('srcset'), $(s).attr('data-srcset')]),
    );
    const plain = ['data-src', 'data-lazy-src', 'data-lazy', 'src', 'href', 'xlink:href'].map((a) => abs($el.attr(a)));

    const all = [isFileLink(link) ? link : null, ...full, ...own, ...sources, ...plain].filter((u) => u !== null);
    if (all.length) set.add(all[0], alt, all.slice(1), all[1]);
  });

  $('[style*="url("]').each((_, el) => {
    for (const raw of cssUrls($(el).attr('style') ?? '')) set.add(abs(raw));
  });
  for (const attr of ['data-bg', 'data-background', 'data-background-image', 'data-image', 'poster']) {
    $(`[${attr}]`).each((_, el) => {
      const value = $(el).attr(attr) ?? '';
      const url = abs(value.includes('url(') ? cssUrls(value)[0] : value);
      if (isImagePath(url)) set.add(url);
    });
  }
  $('a[href]').each((_, el) => {
    const url = abs($(el).attr('href'));
    if (isFileLink(url)) set.add(url);
  });
  $('meta[property^="og:image"], meta[name^="twitter:image"], meta[itemprop="image"]').each((_, el) => {
    const value = $(el).attr('content');
    if (value && /^(https?:)?\/|\.\w{3,4}$/.test(value)) set.add(abs(value));
  });
  $('style').each((_, el) => addCssImages(set, $(el).text(), base));

  $('script:not([src])').each((_, el) => {
    const text = $(el).text().replace(/\\u002[fF]/g, '/').replace(/\\u0026/g, '&').replace(/\\+\//g, '/');
    const re = /https?:\/\/[^\s"'<>\\(){}|^`]+?\.(?:jpe?g|png|webp|avif|gif)(?![\w.])(?:\?[^\s"'<>\\(){}|^`]*)?/gi;
    for (const m of text.matchAll(re)) set.add(abs(m[0].replaceAll('&amp;', '&')));
  });
  $('link[rel~="icon"], link[rel="apple-touch-icon"], link[rel="image_src"]').each((_, el) => set.add(abs($(el).attr('href'))));

  const bare = (h: string) => h.replace(/^www\./, '');
  const here = new URL(pageUrl);
  const pages = new Set<string>();
  $('a[href]').each((_, el) => {
    const href = abs($(el).attr('href'));
    if (!href || pages.size >= 300) return;
    const url = new URL(href);
    const ext = url.pathname.match(/\.(\w{2,5})$/)?.[1];
    if (bare(url.hostname) !== bare(here.hostname) || url.port) return;
    if (ext && !/^(html?|php|aspx?|jsp)$/i.test(ext)) return;
    if (/\b(logout|sair|signout|login|entrar|cart|carrinho|checkout)\b/i.test(url.pathname)) return;
    if (url.pathname === here.pathname && url.search === here.search) return;
    pages.add(href);
  });

  const stylesheets = $('link[rel~="stylesheet"]').toArray().map((el) => abs($(el).attr('href'))).filter((u) => u !== null);
  const title = ($('meta[property="og:site_name"]').attr('content') || $('title').first().text() || here.hostname)
    .replace(/\s+/g, ' ').trim().slice(0, 120);

  // Quase nenhum texto no HTML: a página é montada por JavaScript.
  const body = $('body').clone();
  body.find('script, style, noscript, template').remove();
  const thin = body.text().replace(/\s+/g, ' ').trim().length < 300 && $('script').length > 0;

  return { title, images: set.list(), pages: [...pages], stylesheets: [...new Set(stylesheets)], thin };
}

function decodeSafe(s: string) {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
}
