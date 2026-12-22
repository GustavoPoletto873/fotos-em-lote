import { isForeignRequest, safeFetch, toUserError, UserError } from '@/lib/safe-fetch';

export const maxDuration = 120;

const MAX_BYTES = 80_000_000;
const BY_EXT: Record<string, string> = {
  jpg: 'image/jpeg', jpeg: 'image/jpeg', jfif: 'image/jpeg', png: 'image/png', webp: 'image/webp', avif: 'image/avif',
  gif: 'image/gif', svg: 'image/svg+xml', bmp: 'image/bmp', ico: 'image/x-icon', tif: 'image/tiff', tiff: 'image/tiff',
};

/** Entrega uma imagem de outro site, para o navegador conseguir salvar mesmo sem CORS. */
export async function GET(req: Request) {
  try {
    if (isForeignRequest(req)) throw new UserError('forbidden', 'Pedido não permitido.', 403);
    const params = new URL(req.url).searchParams;
    const referer = params.get('r');
    const { res, url } = await safeFetch(params.get('u') ?? '', {
      accept: 'image/avif,image/webp,image/png,image/svg+xml,image/*,*/*;q=0.5',
      referer: referer && /^https?:\/\//.test(referer) ? referer : undefined,
      signal: AbortSignal.any([req.signal, AbortSignal.timeout(110_000)]),
    });

    let type = (res.headers.get('content-type') ?? '').split(';')[0].trim().toLowerCase();
    if (!type || type === 'application/octet-stream' || type === 'binary/octet-stream') {
      type = BY_EXT[url.pathname.split('.').pop()?.toLowerCase() ?? ''] ?? type;
    }
    const length = Number(res.headers.get('content-length') ?? 0);
    if (!res.ok || !res.body || !type.startsWith('image/') || length > MAX_BYTES) {
      await res.body?.cancel().catch(() => {});
      throw new UserError('noimage', 'Essa imagem não está disponível.', 502);
    }

    let total = 0;
    const limiter = new TransformStream<Uint8Array, Uint8Array>({
      transform(chunk, ctrl) {
        total += chunk.byteLength;
        if (total > MAX_BYTES) ctrl.error(new Error('too large'));
        else ctrl.enqueue(chunk);
      },
    });
    return new Response((res.body as unknown as ReadableStream<Uint8Array>).pipeThrough(limiter), {
      headers: {
        'content-type': type,
        'cache-control': 'private, max-age=3600',
        // SVG pode ter script: aberto direto, nada executa.
        'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; sandbox",
        'content-disposition': 'attachment',
        'x-content-type-options': 'nosniff',
      },
    });
  } catch (err) {
    const e = toUserError(err);
    return Response.json({ error: e.message, code: e.code }, { status: e.status });
  }
}
