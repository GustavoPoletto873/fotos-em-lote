'use client';

import { memo, useEffect, useRef } from 'react';
import type { Photo } from '@/lib/photos';
import { Icon, Ring } from './icons';

type Props = {
  photos: Photo[];
  selected: ReadonlySet<string>;
  cell: number;
  onMark: (ids: string[], on: boolean) => void;
  onOpen: (id: string) => void;
};

export function Gallery({ photos, selected, cell, onMark, onOpen }: Props) {
  const grid = useRef<HTMLUListElement>(null);
  const last = useRef<string | null>(null);
  const drag = useRef<{ from: string; on: boolean; moved: boolean } | null>(null);
  const swallow = useRef(false);
  const any = selected.size > 0;

  useEffect(() => {
    const up = () => {
      swallow.current = !!drag.current?.moved;
      drag.current = null;
      setTimeout(() => (swallow.current = false), 0);
    };
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', up);
    return () => {
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', up);
    };
  }, []);

  const idAt = (t: EventTarget) => (t as HTMLElement).closest<HTMLElement>('[data-id]')?.dataset.id;
  const between = (a: string, b: string) => {
    const i = photos.findIndex((p) => p.id === a);
    const j = photos.findIndex((p) => p.id === b);
    if (i < 0 || j < 0) return [b];
    return photos.slice(Math.min(i, j), Math.max(i, j) + 1).filter((p) => p.status === 'ok').map((p) => p.id);
  };

  return (
    <ul
      ref={grid}
      className="grid"
      data-any={any || undefined}
      style={{ '--cell': `${cell}px` } as React.CSSProperties}
      onPointerDown={(e) => {
        const id = idAt(e.target);
        if (e.pointerType === 'touch' || e.button !== 0 || e.shiftKey || !id || (e.target as HTMLElement).closest('.open')) return;
        drag.current = { from: id, on: !selected.has(id), moved: false };
      }}
      onPointerOver={(e) => {
        // Arrastar o mouse passa o lápis em todas as fotos do caminho.
        const d = drag.current;
        const id = idAt(e.target);
        if (!d || !id || !(e.buttons & 1) || (id === d.from && !d.moved)) return;
        if (!d.moved) onMark([d.from], d.on);
        d.moved = true;
        last.current = id;
        if (photos.find((p) => p.id === id)?.status === 'ok') onMark([id], d.on);
      }}
      onClick={(e) => {
        const id = idAt(e.target);
        if (!id || swallow.current) return;
        if ((e.target as HTMLElement).closest('.open')) return onOpen(id);
        if (!(e.target as HTMLElement).closest('.pick')) return;
        if (e.shiftKey && last.current) onMark(between(last.current, id), true);
        else onMark([id], !selected.has(id));
        last.current = id;
      }}
      onDoubleClick={(e) => {
        const id = idAt(e.target);
        if (id && (e.target as HTMLElement).closest('.pick')) onOpen(id);
      }}
      onKeyDown={(e) => {
        const li = (e.target as HTMLElement).closest('li');
        if (!li) return;
        if (e.key === 'Enter' && (e.target as HTMLElement).classList.contains('pick')) {
          e.preventDefault();
          return onOpen(li.dataset.id!);
        }
        const cols = getComputedStyle(grid.current!).gridTemplateColumns.split(' ').length;
        const step = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -cols, ArrowDown: cols }[e.key];
        if (!step) return;
        e.preventDefault();
        const items = grid.current!.children;
        items[[...items].indexOf(li) + step]?.querySelector<HTMLElement>('.pick')?.focus();
      }}
    >
      {photos.map((p, i) => <Tile key={p.id} photo={p} pos={i + 1} marked={selected.has(p.id)} />)}
    </ul>
  );
}

const Tile = memo(function Tile({ photo: p, pos, marked }: { photo: Photo; pos: number; marked: boolean }) {
  if (p.status === 'wait') return <li className="tile" data-id={p.id} data-wait="" aria-hidden="true"><span className="pick" /><span className="edge">{pos}</span></li>;
  const label = p.alt || p.name;
  return (
    <li className="tile" data-id={p.id} data-marked={marked || undefined}>
      <button type="button" className="pick" role="checkbox" aria-checked={marked} aria-label={`${label}, ${p.w} por ${p.h}`} title={label}>
        <span className="photo">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={p.src} width={p.w || undefined} height={p.h || undefined} alt="" loading="lazy" decoding="async" referrerPolicy="no-referrer" draggable={false} />
          {marked && <Ring seed={p.n} />}
        </span>
      </button>
      <span className="edge"><b>{pos}</b><span>{p.w}×{p.h}</span></span>
      <button type="button" className="open" aria-label={`Ampliar ${label}`} title="Ampliar"><Icon name="search" size={18} /></button>
    </li>
  );
});
