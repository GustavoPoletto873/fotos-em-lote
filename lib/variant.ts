const SIZE_PARAMS = new Set(['w', 'h', 'width', 'height', 'q', 'quality', 'dpr', 'fit', 'resize', 'size', 'auto', 'fm', 'format', 'crop', 'ssl', 'strip', 'zoom', 'sw', 'sh', 'sm']);
export const PATH_SIZE = /[-_](\d{2,4})?x(\d{2,4})?(?:_crop_\w+)?(?:@\dx)?(?=\.\w+$)/i;
export const PX_SIZE = /\/(\d{2,4})px-/;

/** Chave igual para a mesma foto em tamanhos diferentes. */
export function variantKey(href: string): string {
  // Thumbor e parecidos: /assinatura/1080x608/https://site.com/foto.jpg. O que identifica é o endereço de dentro.
  const inner = embeddedUrl(href);
  if (inner) return variantKey(inner);
  const url = new URL(href);
  const path = url.pathname.replace(PATH_SIZE, '').replace(PX_SIZE, '/px-');
  const query = [...url.searchParams]
    .filter(([k]) => !SIZE_PARAMS.has(k.toLowerCase()))
    .map(([k, v]) => `${k}=${v}`)
    .sort()
    .join('&');
  return `${url.host}${path}?${query}`;
}

export function embeddedUrl(href: string): string | null {
  const at = href.split('?')[0].lastIndexOf('/http');
  const inner = at > 8 ? href.slice(at + 1).match(/^https?:\/\/?([^/]+\.[^/]+\/.*\.(?:jpe?g|png|webp|avif|gif))$/i) : null;
  return inner ? `https://${inner[1]}` : null;
}
