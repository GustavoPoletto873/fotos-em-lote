export type FoundImage = { url: string; alt: string; fallback?: string };

export type Album = { id: string; title: string; cover: string; images: FoundImage[] };

export type Photo = {
  id: string;
  /** Vazio quando a foto está solta na página. */
  album: string;
  n: number;
  url: string;
  fallback?: string;
  alt: string;
  page: string;
  name: string;
  ext: string;
  status: 'wait' | 'ok' | 'fail' | 'skip';
  src: string;
  w: number;
  h: number;
  /** Versão média para ampliar, quando o original é pesado. */
  large?: string;
  /** Peso do original, quando conhecido. */
  bytes?: number;
};

export type ScanResult = { url: string; title: string; images: FoundImage[]; pages: string[]; thin?: boolean; albums?: Album[]; more?: boolean };
export type Format = 'original' | 'jpg' | 'png';
export type Delivery = 'zip' | 'files';
export type Progress = { done: number; total: number; bytes: number };
export type DownloadResult = { ok: number; failed: Photo[]; bytes: number };

export function normalizeUrl(raw: string): string | null {
  let text = raw.trim().replace(/^<|>$/g, '');
  text = text.match(/https?:\/\/\S+/i)?.[0] ?? text;
  if (!text || /\s/.test(text)) return null;
  if (!/^[a-z][a-z\d+.-]*:/i.test(text)) text = `https://${text}`;
  try {
    const url = new URL(text);
    return /^https?:$/.test(url.protocol) && url.hostname.includes('.') ? url.href : null;
  } catch {
    return null;
  }
}

export async function scan(url: string, signal?: AbortSignal, mode: 'scan' | 'render' | 'full' = 'scan'): Promise<ScanResult> {
  let res: Response;
  try {
    res = await fetch(mode === 'scan' ? '/api/scan' : '/api/render', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ url, full: mode === 'full' }),
      signal,
    });
  } catch (err) {
    if (signal?.aborted) throw err;
    throw new Error('Você parece estar sem internet. Confira a conexão e tente de novo.');
  }
  const data = await res.json().catch(() => null);
  if (!res.ok || !data) throw new Error(data?.error ?? 'Algo deu errado ao ler o site. Tente de novo.');
  return data;
}

export const proxied = (p: Pick<Photo, 'url' | 'page'>, size?: 480 | 1600) =>
  `/api/image?u=${encodeURIComponent(p.url)}&r=${encodeURIComponent(p.page)}${size ? `&t=${size}` : ''}`;

/** Miniatura feita no servidor: evita baixar o original inteiro só para mostrar. */
async function light(p: Pick<Photo, 'url' | 'page'>): Promise<Partial<Photo>> {
  const src = proxied(p, 480);
  const res = await fetch(src, { signal: AbortSignal.timeout(45_000) });
  const w = Number(res.headers.get('x-width'));
  if (!res.ok || !w) throw new Error('sem miniatura');
  await res.arrayBuffer();
  return { status: 'ok', url: p.url, src, large: proxied(p, 1600), w, h: Number(res.headers.get('x-height')), bytes: Number(res.headers.get('x-bytes')) };
}

export function makePhoto(img: FoundImage, page: string, n: number, album?: { id: string; title: string; pos: number }): Photo {
  let path = new URL(img.url).pathname;
  try {
    path = decodeURIComponent(path);
  } catch {}
  const base = path.split('/').filter(Boolean).pop() ?? 'foto';
  const m = base.match(/^(.*)\.(jpe?g|jfif|png|webp|avif|gif|svg|bmp|ico|tiff?)$/i);
  const ext = (m?.[2] ?? '').toLowerCase().replace(/^(jpeg|jfif)$/, 'jpg');
  const raw = m?.[1] ?? base;
  // Nome só com código não diz nada: usa o do álbum, numerado.
  const coded = /^([a-z]{1,8}[-_])?[\da-f-]{16,}$/i.test(raw);
  const name = (album && coded ? `${album.title.slice(0, 80)} ${String(album.pos).padStart(3, '0')}` : raw).replace(/[\\/:*?"<>|\x00-\x1f]+/g, '-').replace(/^\.+/, '').trim().slice(0, 90) || 'foto';
  return { id: album ? `${album.id}|${img.url}` : img.url, album: album?.id ?? '', n, url: img.url, fallback: img.fallback, alt: img.alt, page, name, ext, status: 'wait', src: img.url, w: 0, h: 0 };
}

/** Descobre o tamanho real e se a imagem abre direto ou só passando pelo servidor. */
export async function measure(p: Photo): Promise<Partial<Photo>> {
  // Fotos de álbum costumam vir direto da câmera, com vários MB.
  if (p.album) {
    try {
      return await light(p);
    } catch {}
  }
  const attempt = (src: string) =>
    new Promise<Partial<Photo>>((resolve, reject) => {
      const img = new Image();
      const timer = setTimeout(() => {
        finish(reject);
        img.src = '';
      }, 8_000);
      const finish = (fn: (v: Partial<Photo>) => void) => {
        clearTimeout(timer);
        img.onload = img.onerror = null;
        // Pixel de rastreamento não é foto.
        fn({ status: img.naturalWidth <= 2 && img.naturalHeight <= 2 ? 'skip' : 'ok', src, w: img.naturalWidth, h: img.naturalHeight });
      };
      img.referrerPolicy = 'no-referrer';
      img.onload = () => finish(resolve);
      img.onerror = () => finish(reject);
      img.src = src;
    });
  // Se a versão grande não existir, fica com a que o site mostra.
  for (const url of p.fallback ? [p.url, p.fallback] : [p.url]) {
    // Página https não carrega imagem http: vai direto pelo servidor.
    const mixed = location.protocol === 'https:' && url.startsWith('http:');
    if (!mixed) {
      try {
        return { ...(await attempt(url)), url };
      } catch {}
    }
    try {
      return await light({ url, page: p.page });
    } catch {}
    try {
      return { ...(await attempt(proxied({ url, page: p.page }))), url };
    } catch {}
  }
  return { status: 'fail' };
}

/* ---------- download ---------- */

const noCors = new Set<string>();

async function fetchBlob(p: Photo, signal: AbortSignal): Promise<Blob> {
  const host = new URL(p.url).host;
  if (!noCors.has(host) && !(location.protocol === 'https:' && p.url.startsWith('http:'))) {
    try {
      const res = await fetch(p.url, { signal, referrerPolicy: 'no-referrer', credentials: 'omit' });
      if (res.ok) {
        const blob = await res.blob();
        if (blob.type.startsWith('image/')) return blob;
      }
    } catch {
      if (signal.aborted) throw new DOMException('', 'AbortError');
      noCors.add(host);
    }
  }
  const res = await fetch(proxied(p), { signal });
  if (!res.ok) throw new Error('indisponível');
  return res.blob();
}

const EXT_BY_TYPE: Record<string, string> = {
  'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/avif': 'avif', 'image/gif': 'gif',
  'image/svg+xml': 'svg', 'image/bmp': 'bmp', 'image/x-icon': 'ico', 'image/vnd.microsoft.icon': 'ico', 'image/tiff': 'tiff',
};

async function convert(blob: Blob, format: Format): Promise<Blob> {
  const type = format === 'jpg' ? 'image/jpeg' : 'image/png';
  // GIF perderia a animação, então fica como está.
  if (format === 'original' || blob.type === type || blob.type === 'image/gif') return blob;
  const href = URL.createObjectURL(blob);
  try {
    const img = new Image();
    img.src = href;
    await img.decode();
    const canvas = document.createElement('canvas');
    canvas.width = img.naturalWidth || 512;
    canvas.height = img.naturalHeight || 512;
    const ctx = canvas.getContext('2d')!;
    if (format === 'jpg') {
      ctx.fillStyle = '#fff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
    }
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    return (await new Promise<Blob | null>((r) => canvas.toBlob(r, type, 0.93))) ?? blob;
  } catch {
    return blob;
  } finally {
    URL.revokeObjectURL(href);
  }
}

function save(blob: Blob, name: string) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 60_000);
}

type DirHandle = {
  getFileHandle(n: string, o: { create: boolean }): Promise<{ createWritable(): Promise<{ write(b: Blob): Promise<void>; close(): Promise<void> }> }>;
};

export async function download(
  photos: Photo[],
  opts: { format: Format; delivery: Delivery; siteName: string; signal: AbortSignal; onProgress: (p: Progress) => void },
): Promise<DownloadResult> {
  const { format, signal } = opts;
  const single = photos.length === 1;
  const zip = opts.delivery === 'zip' && !single;

  // Precisa vir antes de qualquer espera: o navegador só abre a escolha de pasta logo após o clique.
  let dir: DirHandle | null = null;
  const picker = (window as unknown as { showDirectoryPicker?: (o: object) => Promise<DirHandle> }).showDirectoryPicker;
  if (!zip && !single && picker) dir = await picker.call(window, { mode: 'readwrite', id: 'fotos-em-lote' });

  const files: ({ name: string; input: Blob } | null)[] = photos.map(() => null);
  const used = new Set<string>();
  const failed: Photo[] = [];
  let bytes = 0;
  let done = 0;
  let next = 0;

  const worker = async () => {
    while (next < photos.length) {
      signal.throwIfAborted();
      const i = next++;
      const p = photos[i];
      try {
        const blob = await convert(await fetchBlob(p, signal), format);
        const ext = EXT_BY_TYPE[blob.type] ?? (p.ext || 'jpg');
        let name = `${p.name}.${ext}`;
        for (let k = 2; used.has(name.toLowerCase()); k++) name = `${p.name} (${k}).${ext}`;
        used.add(name.toLowerCase());
        bytes += blob.size;
        if (dir) {
          const w = await (await dir.getFileHandle(name, { create: true })).createWritable();
          await w.write(blob);
          await w.close();
        } else files[i] = { name, input: blob };
      } catch (err) {
        if (signal.aborted) throw err;
        failed.push(p);
      }
      opts.onProgress({ done: ++done, total: photos.length, bytes });
    }
  };
  await Promise.all(Array.from({ length: 6 }, worker));
  signal.throwIfAborted();

  const ready = files.filter((f) => f !== null);
  if (zip && ready.length) {
    const { downloadZip } = await import('client-zip');
    save(await downloadZip(ready).blob(), `${opts.siteName}-fotos.zip`);
  } else {
    for (const f of ready) {
      save(f.input, f.name);
      if (ready.length > 1) await new Promise((r) => setTimeout(r, 250));
    }
  }
  return { ok: photos.length - failed.length, failed, bytes };
}

export function formatBytes(n: number) {
  const mb = n / 1_000_000;
  return mb >= 1 ? `${mb.toLocaleString('pt-BR', { maximumFractionDigits: 1 })} MB` : `${Math.max(1, Math.round(n / 1000))} KB`;
}

export const plural = (n: number, one: string, many: string) => `${n.toLocaleString('pt-BR')} ${n === 1 ? one : many}`;
