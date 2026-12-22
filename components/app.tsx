'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  download, formatBytes, makePhoto, measure, normalizeUrl, plural, scan,
  type Album, type Delivery, type DownloadResult, type Format, type FoundImage, type Photo, type Progress,
} from '@/lib/photos';
import { variantKey } from '@/lib/variant';
import { Albums } from './albums';
import { Dock } from './dock';
import { Film } from './film';
import { Gallery } from './gallery';
import { Icon } from './icons';
import { Viewer } from './viewer';

type Site = { url: string; host: string; title: string };
type View = 'fotos' | 'grandes' | 'pequenas' | 'tudo';
type Crawl = { done: number; total: number } | null;

const PAGES_PER_ROUND = 15;
const isPhoto = (p: Photo) => Math.min(p.w, p.h) >= 200 && p.ext !== 'svg' && p.ext !== 'ico';
const inView: Record<View, (p: Photo) => boolean> = {
  fotos: (p) => p.status === 'wait' || isPhoto(p),
  grandes: (p) => p.status === 'ok' && isPhoto(p) && Math.max(p.w, p.h) >= 1200,
  pequenas: (p) => p.status === 'ok' && !isPhoto(p),
  tudo: () => true,
};
const viewNames: Record<View, string> = { fotos: 'Fotos', grandes: 'Grandes', pequenas: 'Ícones e miniaturas', tudo: 'Tudo' };

function readStore<T>(key: string, fallback: T): T {
  try {
    return JSON.parse(localStorage.getItem(key) ?? '') ?? fallback;
  } catch {
    return fallback;
  }
}
function writeStore(key: string, value: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {}
}

export function App() {
  const [text, setText] = useState('');
  const [phase, setPhase] = useState<'home' | 'scanning' | 'ready'>('home');
  const [slow, setSlow] = useState(false);
  const [deep, setDeep] = useState<'no' | 'running' | 'done'>('no');
  const [notice, setNotice] = useState('');
  const [albums, setAlbums] = useState<Album[]>([]);
  // null mostra a lista de álbuns; '' são as fotos soltas da página.
  const [album, setAlbum] = useState<string | null>('');
  const [error, setError] = useState('');
  const [site, setSite] = useState<Site | null>(null);
  const [photos, setPhotos] = useState<Photo[]>([]);
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const [view, setView] = useState<View>('fotos');
  const [type, setType] = useState('');
  const [sort, setSort] = useState<'page' | 'size'>('page');
  const [cell, setCell] = useState(200);
  const [openId, setOpenId] = useState<string | null>(null);
  const [recents, setRecents] = useState<string[]>([]);
  const [pagesLeft, setPagesLeft] = useState(0);
  const [crawl, setCrawl] = useState<Crawl>(null);
  const [format, setFormat] = useState<Format>('original');
  const [delivery, setDelivery] = useState<Delivery>('zip');
  const [progress, setProgress] = useState<Progress | null>(null);
  const [result, setResult] = useState<DownloadResult | null>(null);

  const session = useRef(new AbortController());
  const crawlAbort = useRef<AbortController | null>(null);
  const dlAbort = useRef<AbortController | null>(null);
  const keys = useRef(new Set<string>());
  const pageQueue = useRef<string[]>([]);
  const pagesSeen = useRef(new Set<string>());
  const toMeasure = useRef<Photo[]>([]);
  const running = useRef(0);
  const updates = useRef(new Map<string, Partial<Photo>>());
  const flushTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const loadedUrl = useRef('');
  const albumsRef = useRef<Album[]>([]);
  const pageUrl = useRef('');

  /* ----- medição das imagens, em fila e com atualização agrupada ----- */
  const pump = useCallback(() => {
    const { signal } = session.current;
    while (running.current < 10 && toMeasure.current.length) {
      const p = toMeasure.current.shift()!;
      running.current++;
      measure(p).then((patch) => {
        if (signal.aborted) return;
        running.current--;
        updates.current.set(p.id, patch);
        flushTimer.current ??= setTimeout(() => {
          flushTimer.current = null;
          const batch = updates.current;
          updates.current = new Map();
          setPhotos((list) => list.map((x) => (batch.has(x.id) ? { ...x, ...batch.get(x.id) } : x)));
        }, 120);
        pump();
      });
    }
  }, []);

  const addImages = useCallback((images: FoundImage[], page: string, from?: Album) => {
    const fresh: Photo[] = [];
    for (const [i, img] of images.entries()) {
      const key = (from ? `${from.id}|` : '') + variantKey(img.url);
      if (keys.current.has(key)) continue;
      keys.current.add(key);
      fresh.push(makePhoto(img, page, keys.current.size, from && { id: from.id, title: from.title, pos: i + 1 }));
    }
    if (!fresh.length) return;
    setPhotos((list) => [...list, ...fresh]);
    // O que acabou de ser aberto passa na frente.
    toMeasure.current.unshift(...fresh);
    pump();
  }, [pump]);

  const addPages = useCallback((pages: string[]) => {
    for (const p of pages) {
      const key = p.replace(/^https?:\/\/(www\.)?/, '').replace(/\/$/, '');
      if (pagesSeen.current.has(key) || pagesSeen.current.size > 600) continue;
      pagesSeen.current.add(key);
      pageQueue.current.push(p);
    }
    setPagesLeft(pageQueue.current.length);
  }, []);

  const showAlbum = useCallback((id: string | null) => {
    const target = albumsRef.current.find((a) => a.id === id);
    if (target) addImages(target.images, pageUrl.current, target);
    setAlbum(target ? target.id : id === '' || !albumsRef.current.length ? '' : null);
    setView('fotos');
    setType('');
    setResult(null);
    window.scrollTo({ top: 0 });
  }, [addImages]);

  const openAlbum = (id: string | null) => {
    const q = `?url=${encodeURIComponent(loadedUrl.current)}`;
    history.pushState(null, '', id === null ? q : `${q}&album=${encodeURIComponent(id)}`);
    showAlbum(id);
  };

  const reset = useCallback(() => {
    session.current.abort();
    session.current = new AbortController();
    crawlAbort.current?.abort();
    dlAbort.current?.abort();
    keys.current.clear();
    pageQueue.current = [];
    pagesSeen.current.clear();
    toMeasure.current = [];
    running.current = 0;
    updates.current.clear();
    if (flushTimer.current) clearTimeout(flushTimer.current);
    flushTimer.current = null;
    loadedUrl.current = '';
    albumsRef.current = [];
    setAlbums([]);
    setAlbum('');
    setDeep('no');
    setNotice('');
    setPhotos([]);
    setSelected(new Set());
    setView('fotos');
    setType('');
    setSort('page');
    setOpenId(null);
    setPagesLeft(0);
    setCrawl(null);
    setProgress(null);
    setResult(null);
    setError('');
  }, []);

  const goHome = useCallback(() => {
    reset();
    setPhase('home');
    setSite(null);
    setText('');
    setTimeout(() => input.current?.focus(), 50);
  }, [reset]);

  const start = useCallback(async (raw: string, push = true, albumId: string | null = null) => {
    const url = normalizeUrl(raw);
    if (!url) {
      setError(raw.trim() ? 'Isso não parece um link. Tente algo como loja.com.br/produto.' : 'Cole o link de um site para começar.');
      input.current?.focus();
      return;
    }
    reset();
    setText(url);
    setPhase('scanning');
    setSite({ url, host: new URL(url).hostname.replace(/^www\./, ''), title: '' });
    setSlow(false);
    window.scrollTo({ top: 0 });
    const { signal } = session.current;
    const slowTimer = setTimeout(() => !signal.aborted && setSlow(true), 6000);
    try {
      let found = await scan(url, signal);
      if (signal.aborted) return;
      let trouble = '';
      if (found.thin) {
        setDeep('running');
        try {
          const full = await scan(found.url, signal, 'render');
          found = { ...full, images: [...full.images, ...found.images] };
          setDeep(full.more ? 'no' : 'done');
        } catch (err) {
          if (signal.aborted) return;
          setDeep('no');
          trouble = `Não consegui abrir a página completa, então pode faltar foto. ${(err as Error).message}`;
        }
        if (signal.aborted) return;
      }
      setNotice(trouble);
      setSite({ url: found.url, host: new URL(found.url).hostname.replace(/^www\./, ''), title: found.title });
      addPages([found.url]);
      pageQueue.current = [];
      addPages(found.pages);
      pageUrl.current = found.url;
      loadedUrl.current = url;
      albumsRef.current = found.albums ?? [];
      setAlbums(albumsRef.current);
      addImages(found.images, found.url);
      showAlbum(albumId);
      setPhase('ready');
      if (push) history.pushState(null, '', `?url=${encodeURIComponent(url)}`);
      setRecents((old) => {
        const list = [url, ...old.filter((u) => u !== url)].slice(0, 4);
        writeStore('recentes', list);
        return list;
      });
    } catch (err) {
      if (signal.aborted) return;
      setPhase('home');
      setSite(null);
      setError((err as Error).message);
      setTimeout(() => input.current?.select(), 50);
    } finally {
      clearTimeout(slowTimer);
    }
  }, [addImages, addPages, reset, showAlbum]);

  /** Reabre a página num navegador, para achar o que só aparece com clique ou rolagem. */
  const searchDeeper = async () => {
    const { signal } = session.current;
    setDeep('running');
    setNotice('');
    try {
      const full = await scan(pageUrl.current, signal, 'full');
      if (signal.aborted) return;
      const before = keys.current.size;
      addImages(full.images, full.url);
      addPages(full.pages);
      const extra = keys.current.size - before;
      const lists = full.albums ?? [];
      const known = new Set(albumsRef.current.map((a) => a.id));
      const older = lists.filter((a) => !known.has(a.id));
      if (older.length) {
        // Entrou pela primeira vez um álbum: mostra a lista. Senão, não tira a pessoa de onde está.
        const first = !known.size;
        albumsRef.current = [...albumsRef.current, ...older];
        setAlbums(albumsRef.current);
        if (first) showAlbum(null);
        else setNotice(`${plural(older.length, 'álbum entrou', 'álbuns entraram')} no fim da lista.`);
      } else if (known.size) setNotice('Não há álbuns mais antigos.');
      else setNotice(extra ? `${plural(extra, 'imagem nova entrou', 'imagens novas entraram')} na folha.` : 'Abri a página completa e não apareceu nenhuma foto nova.');
      setDeep('done');
    } catch (err) {
      if (signal.aborted) return;
      setDeep('no');
      setNotice((err as Error).message);
    }
  };

  useEffect(() => {
    setRecents(readStore<string[]>('recentes', []));
    setCell(readStore('tamanho', window.innerWidth < 600 ? 120 : 200));
    setFormat(readStore<Format>('formato', 'original'));
    setDelivery(readStore<Delivery>('entrega', 'zip'));
    const fromUrl = () => {
      const params = new URLSearchParams(location.search);
      const url = params.get('url');
      if (url && url === loadedUrl.current) showAlbum(params.get('album'));
      else if (url) start(url, false, params.get('album'));
      else goHome();
    };
    if (new URLSearchParams(location.search).has('url')) fromUrl();
    window.addEventListener('popstate', fromUrl);
    return () => window.removeEventListener('popstate', fromUrl);
  }, [start, goHome, showAlbum]);

  // Colar ou soltar um link em qualquer lugar da tela já começa a busca.
  useEffect(() => {
    const paste = (e: ClipboardEvent) => {
      const url = normalizeUrl(e.clipboardData?.getData('text') ?? '');
      const el = e.target as HTMLElement;
      if (!url || (el instanceof HTMLInputElement && el.value && el.selectionEnd! - el.selectionStart! < el.value.length)) return;
      e.preventDefault();
      start(url);
    };
    const over = (e: DragEvent) => e.preventDefault();
    const drop = (e: DragEvent) => {
      e.preventDefault();
      const url = normalizeUrl(e.dataTransfer?.getData('text/uri-list') || e.dataTransfer?.getData('text') || '');
      if (url) start(url);
    };
    document.addEventListener('paste', paste);
    document.addEventListener('dragover', over);
    document.addEventListener('drop', drop);
    return () => {
      document.removeEventListener('paste', paste);
      document.removeEventListener('dragover', over);
      document.removeEventListener('drop', drop);
    };
  }, [start]);

  /* ----- o que aparece na folha ----- */
  const alive = useMemo(() => photos.filter((p) => p.album === album && (p.status === 'ok' || p.status === 'wait')), [photos, album]);
  const waiting = alive.filter((p) => p.status === 'wait').length;
  const broken = photos.filter((p) => p.album === album && p.status === 'fail').length;
  const counts = useMemo(() => {
    const c = {} as Record<View, number>;
    for (const v of Object.keys(inView) as View[]) c[v] = alive.filter(inView[v]).length;
    return c;
  }, [alive]);
  const types = useMemo(() => [...new Set(alive.map((p) => p.ext).filter(Boolean))].sort(), [alive]);
  const activeView: View = view === 'fotos' && !counts.fotos ? 'tudo' : view;
  const visible = useMemo(() => {
    const list = alive.filter((p) => inView[activeView](p) && (!type || p.ext === type));
    return sort === 'size' ? list.sort((a, b) => b.w * b.h - a.w * a.h) : list;
  }, [alive, activeView, type, sort]);
  const visibleOk = useMemo(() => visible.filter((p) => p.status === 'ok'), [visible]);
  const targets = useMemo(
    () => (selected.size ? photos.filter((p) => p.status === 'ok' && selected.has(p.id)) : visibleOk),
    [photos, selected, visibleOk],
  );
  const markedBy = useMemo(() => {
    const map = new Map<string, number>();
    for (const p of photos) if (selected.has(p.id)) map.set(p.album, (map.get(p.album) ?? 0) + 1);
    return map;
  }, [photos, selected]);
  const current = albums.find((a) => a.id === album);
  const choosing = album === null;
  const allMarked = visibleOk.length > 0 && visibleOk.every((p) => selected.has(p.id));

  const mark = useCallback((ids: string[], on: boolean) => {
    setResult(null);
    setSelected((old) => {
      const set = new Set(old);
      for (const id of ids) on ? set.add(id) : set.delete(id);
      return set;
    });
  }, []);
  const markAll = useCallback(() => mark(visibleOk.map((p) => p.id), !allMarked), [mark, visibleOk, allMarked]);
  const invert = () => {
    setResult(null);
    setSelected((old) => new Set(visibleOk.filter((p) => !old.has(p.id)).map((p) => p.id)));
  };

  useEffect(() => {
    if (phase !== 'ready' || choosing) return;
    const key = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement && e.target.type !== 'range') return;
      if (document.querySelector('dialog[open]')) return;
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'a') {
        e.preventDefault();
        markAll();
      } else if (e.key === 'Escape') setSelected(new Set());
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [phase, choosing, markAll]);

  const run = useCallback(async (list: Photo[]) => {
    if (!list.length || dlAbort.current) return;
    const ctrl = new AbortController();
    dlAbort.current = ctrl;
    setResult(null);
    setProgress({ done: 0, total: list.length, bytes: 0 });
    try {
      const r = await download(list, {
        format, delivery, signal: ctrl.signal,
        siteName: (current?.title ?? site?.host ?? 'site').replace(/[\\/:*?"<>|\x00-\x1f]+/g, '-').trim(),
        onProgress: (p) => !ctrl.signal.aborted && setProgress(p),
      });
      if (!ctrl.signal.aborted) setResult(r);
    } catch (err) {
      // Cancelar (ou fechar a escolha de pasta) não é erro.
      if ((err as Error).name !== 'AbortError') setResult({ ok: 0, failed: list, bytes: 0 });
    } finally {
      if (dlAbort.current === ctrl) {
        dlAbort.current = null;
        setProgress(null);
      }
    }
  }, [delivery, format, site, current]);

  const morePages = async () => {
    const ctrl = new AbortController();
    crawlAbort.current = ctrl;
    const batch = pageQueue.current.splice(0, PAGES_PER_ROUND);
    setPagesLeft(pageQueue.current.length);
    setCrawl({ done: 0, total: batch.length });
    let done = 0;
    const worker = async () => {
      while (batch.length && !ctrl.signal.aborted) {
        const page = batch.shift()!;
        try {
          const found = await scan(page, ctrl.signal);
          if (ctrl.signal.aborted) {
            batch.push(page);
            break;
          }
          addImages(found.images, found.url);
          addPages(found.pages);
        } catch {
          if (ctrl.signal.aborted) {
            batch.push(page);
            break;
          }
        }
        done++;
        setCrawl((c) => c && { ...c, done });
      }
    };
    await Promise.all([worker(), worker(), worker()]);
    if (crawlAbort.current !== ctrl || session.current.signal.aborted) return;
    crawlAbort.current = null;
    // Páginas que ficaram para trás ao parar voltam para a fila.
    if (batch.length && pagesSeen.current.size) pageQueue.current.unshift(...batch);
    setPagesLeft(pageQueue.current.length);
    setCrawl(null);
  };

  const pasteFromClipboard = async () => {
    try {
      const clip = await navigator.clipboard.readText();
      setText(clip.trim());
      start(clip);
    } catch {
      input.current?.focus();
      setError('O navegador não liberou a área de transferência. Use Ctrl+V no campo acima.');
    }
  };

  const form = (compact: boolean) => (
    <form
      className={compact ? 'bar' : 'bar bar-big'}
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        start(text);
      }}
    >
      <label className="sr" htmlFor="link">Link do site</label>
      <input
        id="link" ref={input} type="url" inputMode="url" autoComplete="off" spellCheck={false} autoFocus={!compact}
        placeholder="Cole aqui o link do site" value={text} disabled={phase === 'scanning'}
        aria-invalid={!!error} aria-describedby={error ? 'link-error' : undefined}
        onFocus={(e) => compact && e.target.select()}
        onChange={(e) => {
          setText(e.target.value);
          setError('');
        }}
      />
      {!compact && !text && (
        <button type="button" className="btn-soft" onClick={pasteFromClipboard}>
          <Icon name="paste" /> Colar
        </button>
      )}
      <button type="submit" className="btn" disabled={phase === 'scanning'}>
        <span>{compact ? 'Buscar' : 'Buscar fotos'}</span> <Icon name="arrow" />
      </button>
    </form>
  );

  if (phase !== 'ready') {
    const scanning = phase === 'scanning';
    return (
      <main className="home">
        <div className="home-top">
          <p className="brand">Fotos em Lote</p>
          <h1>Cole o link.<br />Leve as fotos.</h1>
          {form(false)}
          <div className="under" aria-live="polite">
            {scanning ? (
              <p className="status">
                <span className="pulse" />
                {deep === 'running' ? 'Este site monta a página aos poucos. Estou abrindo tudo, leva uns 20 segundos…' : slow ? `${site?.host} está demorando para responder. Continuo tentando…` : `Procurando fotos em ${site?.host}…`}
                <button type="button" className="link" onClick={goHome}>Cancelar</button>
              </p>
            ) : error ? (
              <p className="error" id="link-error" role="alert">{error}</p>
            ) : recents.length ? (
              <div className="recents">
                <span>Recentes</span>
                {recents.map((u) => (
                  <button key={u} type="button" onClick={() => start(u)} title={u}>
                    {u.replace(/^https?:\/\/(www\.)?/, '').replace(/\/$/, '')}
                  </button>
                ))}
              </div>
            ) : (
              <p className="hint">Você vê todas as fotos da página antes e escolhe quais quer baixar.</p>
            )}
          </div>
        </div>
        <Film scanning={scanning} />
      </main>
    );
  }

  const nothing = !alive.length && !waiting;
  return (
    <main className="sheet">
      <header className="top">
        <button type="button" className="brand" onClick={() => { history.pushState(null, '', '/'); goHome(); }} title="Voltar ao início">Fotos em Lote</button>
        {form(true)}
      </header>
      {error && <p className="error error-top" id="link-error" role="alert">{error}</p>}

      <section className="intro">
        <div>
          {albums.length > 0 && !choosing && (
            <button type="button" className="back" onClick={() => openAlbum(null)}><Icon name="left" size={18} /> Todos os álbuns</button>
          )}
          <h1>{current?.title || site?.title || site?.host}</h1>
          <p aria-live="polite">
            <a href={site?.url} target="_blank" rel="noreferrer">{site?.host} <Icon name="out" size={14} /></a>
            {choosing
              ? <span>{plural(albums.length, 'álbum encontrado', 'álbuns encontrados')}, {plural(albums.reduce((n, a) => n + a.images.length, 0), 'foto', 'fotos')} no total</span>
              : waiting > 0
              ? <span>Abrindo fotos, faltam {waiting}…</span>
              : <span>{plural(alive.length, 'imagem encontrada', 'imagens encontradas')}{broken > 0 && `, ${plural(broken, 'não abriu', 'não abriram')}`}</span>}
          </p>
        </div>
        {albums.length > 0 && !choosing ? null : crawl ? (
          <div className="crawl">
            <span>Lendo páginas: {crawl.done} de {crawl.total}</span>
            <progress max={crawl.total} value={crawl.done} aria-label="Páginas lidas" />
            <button type="button" className="link" onClick={() => crawlAbort.current?.abort()}>Parar</button>
          </div>
        ) : (
          <div className="intro-more">
            {deep !== 'done' && (
              <button type="button" className="btn-soft" onClick={searchDeeper} disabled={deep === 'running'} title="Abre a página num navegador, rola até o fim e procura álbuns">
                {deep === 'running' ? <><span className="pulse" /> {albums.length ? 'Buscando álbuns, leva até um minuto…' : 'Abrindo a página completa…'}</> : <><Icon name="search" /> {albums.length ? 'Buscar álbuns mais antigos' : 'Procurar fotos escondidas'}</>}
              </button>
            )}
            {pagesLeft > 0 && !albums.length && (
              <button type="button" className="btn-soft" onClick={morePages}>
                <Icon name="layers" /> Buscar em mais {plural(Math.min(pagesLeft, PAGES_PER_ROUND), 'página', 'páginas')} do site
              </button>
            )}
          </div>
        )}
      </section>
      {notice && <p className="notice" role="status">{notice}</p>}

      {choosing ? (
        <Albums albums={albums} loose={photos.filter((p) => p.album === '' && p.status === 'ok').length} page={pageUrl.current} marked={markedBy} onOpen={openAlbum} />
      ) : nothing ? (
        <section className="empty">
          <h2>Nenhuma foto apareceu nesta página</h2>
          <p>
            Alguns sites, como redes sociais, só mostram as fotos depois do login, e isso não dá para ler daqui.
            {deep !== 'done' ? ' Tente primeiro “Procurar fotos escondidas”.' : pagesLeft > 0 ? ' Vale buscar nas outras páginas do site.' : ' Tente o link de uma página específica, como um produto ou uma galeria.'}
          </p>
          <button type="button" className="btn" onClick={() => input.current?.focus()}>Tentar outro link</button>
        </section>
      ) : (
        <>
          <div className="tools">
            <div className="tabs" role="group" aria-label="Mostrar">
              {(Object.keys(inView) as View[]).map((v) => (v === activeView || (counts[v] > 0 && !(v === 'tudo' && counts.tudo === counts.fotos))) && (
                <button key={v} type="button" aria-pressed={v === activeView} onClick={() => setView(v)}>
                  {viewNames[v]} <b>{counts[v]}</b>
                </button>
              ))}
            </div>
            <div className="tools-right">
              {types.length > 1 && (
                <select aria-label="Tipo de arquivo" value={type} onChange={(e) => setType(e.target.value)}>
                  <option value="">Todos os tipos</option>
                  {types.map((t) => <option key={t} value={t}>{t.toUpperCase()}</option>)}
                </select>
              )}
              <select aria-label="Ordem" value={sort} onChange={(e) => setSort(e.target.value as 'page' | 'size')}>
                <option value="page">Ordem da página</option>
                <option value="size">Maiores primeiro</option>
              </select>
              <label className="zoom">
                <span className="sr">Tamanho das miniaturas</span>
                <i className="sq sq-s" />
                <input type="range" min={96} max={360} step={4} value={cell} onChange={(e) => { setCell(+e.target.value); writeStore('tamanho', +e.target.value); }} />
                <i className="sq" />
              </label>
              <button type="button" className="btn-soft" onClick={markAll} disabled={!visibleOk.length} title="Ctrl+A">
                {allMarked ? 'Desmarcar todas' : 'Marcar todas'}
              </button>
              {selected.size > 0 && !allMarked && <button type="button" className="btn-soft" onClick={invert}>Inverter</button>}
            </div>
          </div>

          {visible.length ? (
            <Gallery photos={visible} selected={selected} cell={cell} onMark={mark} onOpen={setOpenId} />
          ) : (
            <section className="empty">
              <h2>Nada com esse filtro</h2>
              <button type="button" className="btn-soft" onClick={() => { setView('tudo'); setType(''); }}>Mostrar tudo</button>
            </section>
          )}

        </>
      )}
      {(choosing ? selected.size > 0 || progress || result : !nothing) && (
          <Dock
            targets={targets} marked={selected.size} progress={progress} result={result}
            format={format} delivery={delivery}
            onFormat={(f) => { setFormat(f); writeStore('formato', f); }}
            onDelivery={(d) => { setDelivery(d); writeStore('entrega', d); }}
            onClear={() => setSelected(new Set())}
            onDownload={() => run(targets)} onRetry={() => result && run(result.failed)}
            onCancel={() => dlAbort.current?.abort()} onDismiss={() => setResult(null)}
          />
      )}

      <Viewer
        photos={visibleOk} openId={openId} selected={selected} busy={!!progress}
        onOpen={setOpenId} onMark={mark} onDownload={(p) => run([p])}
      />
      <p className="sr" role="status">{selected.size > 0 && `${plural(selected.size, 'foto marcada', 'fotos marcadas')}`}{result && ` Download pronto: ${result.ok} fotos, ${formatBytes(result.bytes)}`}</p>
    </main>
  );
}
