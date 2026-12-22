import { render } from '@/lib/render';
import { isForeignRequest, parsePublicUrl, toUserError, UserError } from '@/lib/safe-fetch';

export const maxDuration = 90;

/** Leitura demorada, com navegador: usada quando o HTML sozinho não traz as fotos. */
export async function POST(req: Request) {
  try {
    if (isForeignRequest(req)) throw new UserError('forbidden', 'Pedido não permitido.', 403);
    const body = (await req.json().catch(() => null)) as { url?: unknown; full?: unknown } | null;
    if (typeof body?.url !== 'string' || body.url.length > 4000) {
      throw new UserError('invalid', 'Cole o link de um site para começar.', 400);
    }
    const url = parsePublicUrl(body.url);
    return Response.json(await render(url.href, body.full === true, AbortSignal.any([req.signal, AbortSignal.timeout(75_000)])));
  } catch (err) {
    if (!(err instanceof UserError)) console.error('render', err);
    const e = toUserError(err);
    return Response.json({ error: e.message, code: e.code }, { status: e.status });
  }
}
