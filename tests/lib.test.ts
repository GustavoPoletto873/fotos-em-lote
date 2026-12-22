import assert from 'node:assert/strict';
import { test } from 'node:test';
import { findAlbums } from '../lib/albums.ts';
import { addCssImages, extract, ImageSet, parseSrcset } from '../lib/extract.ts';
import { isPublicIp, parsePublicUrl } from '../lib/safe-fetch.ts';

const page = 'https://www.site.com/loja/';
const urls = (html: string) => extract(html, page).images.map((i) => i.url);

test('img simples, relativo e com alt', () => {
  assert.deepEqual(extract('<img src="../a.jpg" alt=" Um  gato ">', page).images, [{ url: 'https://www.site.com/a.jpg', alt: 'Um gato' }]);
});
test('srcset usa só a maior', () => {
  assert.deepEqual(urls('<img src="/p.jpg" srcset="/m.jpg 400w, /g.jpg 1600w, /s.jpg 200w">'), ['https://www.site.com/g.jpg']);
});
test('srcset com vírgula no endereço', () => {
  assert.deepEqual(parseSrcset('https://c.com/w_1,h_2/a.jpg 1x, https://c.com/w_2,h_4/a.jpg 2x').map((c) => c.url), ['https://c.com/w_1,h_2/a.jpg', 'https://c.com/w_2,h_4/a.jpg']);
});
test('lazy-load, noscript e data URI não duplicam', () => {
  assert.deepEqual(urls('<img src="data:image/gif;base64,R0" data-src="/x.png"><noscript><img src="/x.png"></noscript>'), ['https://www.site.com/x.png']);
});
test('miniatura com link para o original', () => {
  assert.deepEqual(urls('<a href="/f.jpg"><img src="/f-300x200.jpg"></a>'), ['https://www.site.com/f.jpg']);
});
test('mesma foto em vários tamanhos vira uma', () => {
  assert.deepEqual(urls('<img src="/f.jpg?w=300"><img src="/f.jpg?w=900"><img src="/h-150x150.jpg"><img src="/h.jpg">'), ['https://www.site.com/f.jpg?w=900', 'https://www.site.com/h.jpg']);
});
test('fotos diferentes por query continuam separadas', () => {
  assert.equal(urls('<img src="/i.php?id=1"><img src="/i.php?id=2">').length, 2);
});
test('next/image, background, script escapado e og', () => {
  assert.deepEqual(
    urls('<meta property="og:image" content="/og.png"><img src="/_next/image?url=%2Fn.jpg&w=640&q=75"><div style="background:url(\'/bg.webp\')"></div><script>x={"u":"https:\\/\\/cdn.com\\/z.jpg?v=1"}</script>').sort(),
    ['https://cdn.com/z.jpg?v=1', 'https://www.site.com/bg.webp', 'https://www.site.com/n.jpg', 'https://www.site.com/og.png'],
  );
});
test('css externo ignora fontes', () => {
  const s = new ImageSet();
  addCssImages(s, 'a{background:url(../i/a.png)} @font-face{src:url(f.woff2)}', 'https://s.com/css/x.css');
  assert.deepEqual(s.list().map((i) => i.url), ['https://s.com/i/a.png']);
});
test('links internos', () => {
  assert.deepEqual(extract('<a href="/a">1</a><a href="/a#x">2</a><a href="https://o.com/">3</a><a href="/d.pdf">4</a><a href="/logout">5</a>', page).pages, ['https://www.site.com/a']);
});
test('bloqueia endereços internos', () => {
  for (const ip of ['127.0.0.1', '10.0.0.1', '169.254.169.254', '192.168.0.1', '::1', '::ffff:127.0.0.1', 'fd00::1', '0.0.0.0', '100.64.0.1']) assert.equal(isPublicIp(ip), false, ip);
  assert.equal(isPublicIp('8.8.8.8'), true);
  for (const u of ['http://localhost', 'http://127.1/', 'http://2130706433/', 'http://[::1]/', 'file:///etc/passwd', 'http://a.com:22/', 'http://x.internal/']) assert.throws(() => parsePublicUrl(u), u);
});
test('página de wiki não vira foto e miniatura fica de reserva', () => {
  assert.deepEqual(urls('<a href="/wiki/Ficheiro:Gato.jpg"><img src="/t/250px-Gato.jpg"></a>'), ['https://www.site.com/t/250px-Gato.jpg']);
  assert.equal(extract('<a href="/f.jpg"><img src="/mini.jpg"></a>', page).images[0].fallback, 'https://www.site.com/mini.jpg');
});
test('recortes do mesmo original (thumbor) viram um', () => {
  assert.deepEqual(urls('<img src="https://t.com/a=/300x200/https://i.com/x/f.jpg"><img src="https://t.com/b=/0x0:900x900/1080x608/https://i.com/x/f.jpg"><img src="https://t.com/c=/300x200/https://i.com/x/g.jpg">'), ['https://t.com/b=/0x0:900x900/1080x608/https://i.com/x/f.jpg', 'https://t.com/c=/300x200/https://i.com/x/g.jpg']);
});

test('álbuns vindos em JSON', () => {
  const json = { items: [
    { id: 7, title: 'Festa <b>2026</b>', img: 'https://c.com/capa.jpg', gallery: [{ id: 1, thumb: '/t1.jpg', file: 'https://c.com/files%2F%2Fa.jpeg' }, { id: 2, file: 'https://c.com/b.jpeg' }] },
    { id: 8, title: 'Uma foto só', img: 'https://c.com/x.jpg', gallery: [{ file: 'https://c.com/y.jpg' }] },
  ], title: 'Lista' };
  const albums = findAlbums(json, page);
  assert.equal(albums.length, 1);
  assert.equal(albums[0].id, '7');
  assert.equal(albums[0].title, 'Festa 2026');
  assert.equal(albums[0].cover, 'https://c.com/capa.jpg');
  assert.deepEqual(albums[0].images.map((i) => i.url), ['https://c.com/files%2F%2Fa.jpeg', 'https://c.com/b.jpeg']);
});
test('reconhece página montada por JavaScript', () => {
  assert.equal(extract('<body><div id="root"></div><script src="/a.js"></script></body>', page).thin, true);
  assert.equal(extract('<body><p>' + 'texto '.repeat(80) + '</p><script src="/a.js"></script></body>', page).thin, false);
});
