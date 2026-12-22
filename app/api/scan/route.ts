import { addCssImages, extract, ImageSet } from '@/lib/extract';
import { isForeignRequest, readCapped, safeFetch, toUserError, UserError } from '@/lib/safe-fetch';

export const maxDuration = 60;

export async function POST(req: Request) {
  try {
    if (isForeignRequest(req)) throw new UserError('forbidden', 'Pedido não permitido.', 403);
    const body = (await req.json().catch(() => null)) as { url?: unknown } | null;
    if (typeof body?.url !== 'string' || body.url.length > 4000) {
      throw new UserError('invalid', 'Cole o link de um site para começar.', 400);
    }

    const { res, url } = await safeFetch(body.url, {
      accept: 'text/html,application/xhtml+xml,image/*;q=0.8,*/*;q=0.5',
      signal: AbortSignal.any([req.signal, AbortSignal.timeout(25_000)]),
    });
    const type = res.headers.get('content-type') ?? '';

    if (!res.ok) {
      await res.body?.cancel().catch(() => {});
      if (res.status === 404 || res.status === 410) {
        throw new UserError('notfound', 'O site existe, mas essa página não. Confira o link.');
      }
      if ([401, 403, 405, 406, 429, 503].includes(res.status)) {
        throw new UserError('blocked', 'Esse site não deixa aplicativos lerem a página (ou ela pede login).');
      }
      throw new UserError('upstream', `O site respondeu com um erro (${res.status}). Tente de novo daqui a pouco.`);
    }
    if (type.startsWith('image/')) {
      await res.body?.cancel().catch(() => {});
      return Response.json({ url: url.href, title: url.hostname, images: [{ url: url.href, alt: '' }], pages: [] });
    }
    if (type && !/html|xml|text\/plain/.test(type)) {
      await res.body?.cancel().catch(() => {});
      throw new UserError('nothtml', 'Esse link abre um arquivo, não uma página com fotos.');
    }

    const html = decode(await readCapped(res, 10_000_000), type);
    const set = new ImageSet();
    const found = extract(html, url.href, set);

    // Fundos definidos em CSS externo. Se alguma folha falhar, segue sem ela.
    await Promise.allSettled(
      found.stylesheets.slice(0, 10).map(async (href) => {
        const css = await safeFetch(href, { accept: 'text/css,*/*;q=0.1', referer: url.href, signal: AbortSignal.timeout(6_000) });
        if (css.res.ok) addCssImages(set, new TextDecoder().decode(await readCapped(css.res, 2_000_000)), css.url.href);
        else await css.res.body?.cancel();
      }),
    );

    return Response.json({ url: url.href, title: found.title, images: set.list(), pages: found.pages, thin: found.thin });
  } catch (err) {
    const e = toUserError(err);
    return Response.json({ error: e.message, code: e.code }, { status: e.status });
  }
}

function decode(bytes: Uint8Array, contentType: string): string {
  const head = Buffer.from(bytes.subarray(0, 2048)).toString('latin1');
  const charset = contentType.match(/charset=["']?([\w-]+)/i)?.[1] ?? head.match(/<meta[^>]+charset=["']?([\w-]+)/i)?.[1] ?? 'utf-8';
  try {
    return new TextDecoder(charset).decode(bytes);
  } catch {
    return new TextDecoder().decode(bytes);
  }
}
