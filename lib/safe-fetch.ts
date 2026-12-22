import { lookup as dnsLookup } from 'node:dns';
import ipaddr from 'ipaddr.js';
import { Agent, fetch as undiciFetch, type Response } from 'undici';

/** Erro com mensagem pronta para mostrar a quem está usando. */
export class UserError extends Error {
  code: string;
  status: number;
  constructor(code: string, message: string, status = 422) {
    super(message);
    this.code = code;
    this.status = status;
  }
}

/** Só endereços públicos: impede usar o servidor para alcançar redes internas (SSRF). */
export function isPublicIp(ip: string): boolean {
  try {
    return ipaddr.process(ip).range() === 'unicast';
  } catch {
    return false;
  }
}

const dispatcher = new Agent({
  connect: {
    timeout: 10_000,
    // A checagem acontece na resolução usada pela própria conexão, então trocar o DNS no meio não adianta.
    lookup(hostname, options, callback) {
      dnsLookup(hostname, { ...options, all: true }, (err, addresses) => {
        if (err) return callback(err, '', 4);
        const ok = addresses.filter((a) => isPublicIp(a.address));
        if (!ok.length) {
          return callback(Object.assign(new Error('blocked address'), { code: 'EBLOCKED' }), '', 4);
        }
        if (options.all) return (callback as unknown as (e: null, a: typeof ok) => void)(null, ok);
        callback(null, ok[0].address, ok[0].family);
      });
    },
  },
});

export function parsePublicUrl(raw: string): URL {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new UserError('invalid', 'Esse endereço não parece um link válido. Confira e tente de novo.', 400);
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new UserError('invalid', 'Só consigo abrir links que começam com http ou https.', 400);
  }
  const host = url.hostname.replace(/^\[|\]$/g, '');
  const blocked =
    (ipaddr.isValid(host) && !isPublicIp(host)) ||
    host === 'localhost' ||
    /\.(localhost|local|internal)$/i.test(host) ||
    url.port !== '' ||
    (!host.includes('.') && !host.includes(':'));
  if (blocked) throw new UserError('invalid', 'Esse endereço não é um site público, então não consigo abrir.', 400);
  url.username = '';
  url.password = '';
  return url;
}

const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36';

export async function safeFetch(
  raw: string,
  opts: { accept: string; referer?: string; signal: AbortSignal; method?: string; body?: Uint8Array; headers?: Record<string, string> },
): Promise<{ res: Response; url: URL }> {
  let url = parsePublicUrl(raw);
  let { method = 'GET', body } = opts;
  for (let hop = 0; hop < 6; hop++) {
    let res: Response;
    try {
      res = await undiciFetch(url, {
        dispatcher,
        redirect: 'manual',
        signal: opts.signal,
        method,
        body,
        headers: {
          'user-agent': UA,
          accept: opts.accept,
          'accept-language': 'pt-BR,pt;q=0.9,en;q=0.8',
          ...(opts.referer ? { referer: opts.referer } : {}),
          ...opts.headers,
        },
      });
    } catch (err) {
      throw toUserError(err);
    }
    const location = res.headers.get('location');
    if (res.status >= 300 && res.status < 400 && location) {
      await res.body?.cancel().catch(() => {});
      const next = parsePublicUrl(new URL(location, url).href);
      if (next.origin !== url.origin && opts.headers) {
        const { cookie, authorization, ...rest } = opts.headers;
        opts = { ...opts, headers: rest };
      }
      if (res.status < 307 && method !== 'HEAD') [method, body] = ['GET', undefined];
      url = next;
      continue;
    }
    return { res, url };
  }
  throw new UserError('redirects', 'Esse site fica redirecionando sem parar e a página nunca abre.');
}

export function toUserError(err: unknown): UserError {
  if (err instanceof UserError) return err;
  const e = err as { name?: string; code?: string; cause?: { code?: string } };
  const code = e?.cause?.code ?? e?.code ?? '';
  if (e?.name === 'TimeoutError' || e?.name === 'AbortError' || /TIMEOUT|TIMEDOUT/.test(code)) {
    return new UserError('timeout', 'O site demorou demais para responder. Tente de novo daqui a pouco.', 504);
  }
  if (code === 'ENOTFOUND' || code === 'EAI_AGAIN') {
    return new UserError('notfound', 'Não encontrei nenhum site nesse endereço. Confira se está escrito certo.');
  }
  if (code === 'EBLOCKED') {
    return new UserError('invalid', 'Esse endereço não é um site público, então não consigo abrir.', 400);
  }
  if (/CERT|SSL|TLS|ALTNAME|SELF_SIGNED|UNABLE_TO/.test(code)) {
    return new UserError('cert', 'O certificado de segurança desse site está com problema, então não consegui abrir.');
  }
  return new UserError('network', 'Não consegui me conectar a esse site. Tente de novo daqui a pouco.', 502);
}

export async function readCapped(res: Response, max: number): Promise<Uint8Array> {
  const chunks: Uint8Array[] = [];
  let total = 0;
  if (res.body) {
    for await (const chunk of res.body) {
      chunks.push(chunk);
      total += chunk.byteLength;
      if (total >= max) break;
    }
  }
  return Buffer.concat(chunks).subarray(0, max);
}

/** Bloqueia o uso das rotas a partir de outros sites. */
export function isForeignRequest(req: Request): boolean {
  const site = req.headers.get('sec-fetch-site');
  return site !== null && site !== 'same-origin';
}
