'use client';

import { useEffect, useRef, useState } from 'react';
import { formatBytes, type Photo } from '@/lib/photos';
import { Icon, Ring } from './icons';

type Props = {
  photos: Photo[];
  openId: string | null;
  selected: ReadonlySet<string>;
  busy: boolean;
  onOpen: (id: string | null) => void;
  onMark: (ids: string[], on: boolean) => void;
  onDownload: (p: Photo) => void;
};

export function Viewer({ photos, openId, selected, busy, onOpen, onMark, onDownload }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const touch = useRef<{ x: number; y: number } | null>(null);
  const [copied, setCopied] = useState(false);
  const index = photos.findIndex((p) => p.id === openId);
  const p = photos[index];
  const marked = !!p && selected.has(p.id);
  const go = (step: number) => {
    const next = photos[index + step];
    if (next) onOpen(next.id);
  };

  useEffect(() => {
    const d = dialog.current!;
    if (p && !d.open) {
      d.showModal();
      // Sem isto o foco cai no Fechar, e Espaço fecharia em vez de marcar.
      d.querySelector<HTMLElement>('.v-stage')?.focus();
    }
    if (!p && d.open) d.close();
    setCopied(false);
  }, [p]);

  // Deixa as vizinhas prontas para a troca ser instantânea.
  useEffect(() => {
    for (const n of [photos[index + 1], photos[index - 1]]) {
      if (index < 0 || !n) continue;
      const img = new Image();
      img.referrerPolicy = 'no-referrer';
      img.src = n.large ?? n.src;
    }
  }, [photos, index]);

  return (
    <dialog
      ref={dialog}
      className="viewer"
      aria-label="Foto ampliada"
      onClose={() => onOpen(null)}
      onKeyDown={(e) => {
        if (!p) return;
        if (e.key === 'ArrowRight') go(1);
        else if (e.key === 'ArrowLeft') go(-1);
        else if (e.key === ' ' && !(e.target as HTMLElement).closest('button, a')) {
          e.preventDefault();
          onMark([p.id], !marked);
        }
      }}
    >
      {p && (
        <>
          <div className="v-top">
            <span className="v-count">{index + 1} de {photos.length}</span>
            <button type="button" className="round" aria-label="Fechar" onClick={() => onOpen(null)}><Icon name="x" /></button>
          </div>
          <div
            className="v-stage"
            tabIndex={-1}
            onClick={(e) => e.target === e.currentTarget && onOpen(null)}
            onTouchStart={(e) => { touch.current = { x: e.touches[0].clientX, y: e.touches[0].clientY }; }}
            onTouchEnd={(e) => {
              if (!touch.current) return;
              const dx = e.changedTouches[0].clientX - touch.current.x;
              const dy = e.changedTouches[0].clientY - touch.current.y;
              if (Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy) * 1.5) go(dx < 0 ? 1 : -1);
              touch.current = null;
            }}
          >
            <span className="photo" key={p.id} data-marked={marked || undefined}>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={p.large ?? p.src} style={p.large ? { background: `url("${p.src}") center / 100% 100%` } : undefined} width={p.w || undefined} height={p.h || undefined} alt={p.alt || p.name} referrerPolicy="no-referrer" onClick={() => onMark([p.id], !marked)} />
              {marked && <Ring seed={p.n} />}
            </span>
          </div>
          <button type="button" className="round v-nav v-prev" aria-label="Anterior" disabled={index === 0} onClick={() => go(-1)}><Icon name="left" size={26} /></button>
          <button type="button" className="round v-nav v-next" aria-label="Próxima" disabled={index === photos.length - 1} onClick={() => go(1)}><Icon name="right" size={26} /></button>
          <div className="v-bottom">
            <div className="v-info">
              <b>{p.alt || p.name}</b>
              <span>{p.w} × {p.h} px{p.ext && `, ${p.ext.toUpperCase()}`}{p.bytes ? `, ${formatBytes(p.bytes)}` : ''}</span>
            </div>
            <div className="v-actions">
              <button
                type="button" className="btn-dark"
                onClick={() => navigator.clipboard.writeText(p.url).then(() => setCopied(true), () => {})}
              >
                <Icon name={copied ? 'check' : 'copy'} /> <span>{copied ? 'Link copiado' : 'Copiar link'}</span>
              </button>
              <button type="button" className="btn-dark" disabled={busy} onClick={() => onDownload(p)}><Icon name="down" /> <span>Baixar esta</span></button>
              <button type="button" className="btn" aria-pressed={marked} onClick={() => onMark([p.id], !marked)}>{marked ? 'Desmarcar' : 'Marcar'}</button>
            </div>
          </div>
        </>
      )}
    </dialog>
  );
}
