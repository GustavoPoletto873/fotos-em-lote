import { IMG_EXT, resolveUrl, type FoundImage } from './extract.ts';
import { variantKey } from './variant.ts';

export type Album = { id: string; title: string; cover: string; images: FoundImage[] };

type Json = unknown;
type Obj = Record<string, Json>;

const TITLE_KEYS = ['title', 'titulo', 'título', 'name', 'nome', 'headline', 'caption', 'legenda', 'label'];
const MAX_ALBUMS = 300;
const isObj = (v: Json): v is Obj => !!v && typeof v === 'object' && !Array.isArray(v);

function imageUrl(v: Json, base: string): string | null {
  if (typeof v !== 'string' || v.length > 2000 || !/^(https?:)?\/|^[\w-]+\//.test(v)) return null;
  const url = resolveUrl(v, base);
  return url && IMG_EXT.test(new URL(url).pathname) ? url : null;
}

/** A melhor imagem de um item: prefere o original e evita miniatura. */
function pick(item: Json, base: string): string | null {
  const direct = imageUrl(item, base);
  if (direct || !isObj(item)) return direct;
  let best: string | null = null;
  let score = -1;
  const look = (obj: Obj, depth: number) => {
    for (const [key, value] of Object.entries(obj)) {
      const url = imageUrl(value, base);
      if (url) {
        const s = /thumb|small|mini|icon|avatar|preview|low/i.test(key) ? 0 : /orig|full|large|big|high|hd|max/i.test(key) ? 2 : 1;
        if (s > score) [best, score] = [url, s];
      } else if (isObj(value) && depth < 2) look(value, depth + 1);
    }
  };
  look(item, 0);
  return best;
}

const titleOf = (obj: Obj): string => {
  for (const key of TITLE_KEYS) {
    const value = obj[key];
    const text = isObj(value) ? value.rendered : value;
    if (typeof text === 'string' && text.trim()) return text.replace(/<[^>]*>/g, '').replace(/\s+/g, ' ').trim().slice(0, 160);
  }
  return '';
};

/** Procura, nos dados que o site carrega, objetos com um título e uma lista de fotos. */
export function findAlbums(json: Json, base: string): Album[] {
  const found: Album[] = [];
  let visited = 0;

  // Devolve se este trecho contém algum álbum; quem contém álbuns não é um álbum.
  const walk = (node: Json, depth: number): boolean => {
    if (depth > 12 || ++visited > 200_000 || found.length >= MAX_ALBUMS || !node || typeof node !== 'object') return false;
    let inside = false;
    for (const child of Object.values(node)) inside = walk(child, depth + 1) || inside;
    if (inside || !isObj(node)) return inside;

    const title = titleOf(node);
    if (!title) return false;
    const images = new Map<string, FoundImage>();
    for (const value of Object.values(node)) {
      if (!Array.isArray(value)) continue;
      for (const item of value.slice(0, 2000)) {
        const url = pick(item, base);
        if (url && !images.has(variantKey(url))) images.set(variantKey(url), { url, alt: isObj(item) ? titleOf(item) : '' });
      }
    }
    if (images.size < 2) return false;
    const list = [...images.values()];
    const own = Object.values(node).map((v) => imageUrl(v, base)).find(Boolean);
    const rawId = node.id ?? node._id ?? node.slug;
    const id = typeof rawId === 'string' || typeof rawId === 'number' ? String(rawId) : title;
    found.push({ id, title, cover: own ?? list[0].url, images: list });
    return true;
  };
  walk(json, 0);
  return found;
}
