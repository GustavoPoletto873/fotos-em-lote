'use client';

import { useState } from 'react';
import { plural, proxied, type Album } from '@/lib/photos';

type Props = {
  albums: Album[];
  loose: number;
  page: string;
  marked: ReadonlyMap<string, number>;
  onOpen: (id: string) => void;
};

const plain = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();

export function Albums({ albums, loose, page, marked, onOpen }: Props) {
  const [query, setQuery] = useState('');
  const shown = albums.filter((a) => plain(a.title).includes(plain(query.trim())));
  return (
    <section>
      <div className="albums-head">
        <h2>Escolha um álbum</h2>
        {albums.length > 8 && (
          <input type="search" aria-label="Buscar álbum pelo nome" placeholder="Buscar álbum pelo nome" value={query} onChange={(e) => setQuery(e.target.value)} />
        )}
      </div>
      <ul className="albums">
        {shown.map((a) => {
          const n = marked.get(a.id);
          return (
            <li key={a.id}>
              <button type="button" className="album" onClick={() => onOpen(a.id)}>
                <span className="album-cover">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={proxied({ url: a.cover, page }, 480)} alt="" loading="lazy" decoding="async" referrerPolicy="no-referrer"
                    onError={(e) => {
                      const img = e.currentTarget;
                      if (!img.dataset.retry) {
                        img.dataset.retry = '1';
                        img.src = a.cover;
                      } else img.style.visibility = 'hidden';
                    }}
                  />
                </span>
                <b>{a.title}</b>
                <span className="album-n">{plural(a.images.length, 'foto', 'fotos')}{n ? <em>{plural(n, 'marcada', 'marcadas')}</em> : null}</span>
              </button>
            </li>
          );
        })}
      </ul>
      {!shown.length && <p className="hint">Nenhum álbum com esse nome.</p>}
      {loose > 0 && <button type="button" className="btn-soft" onClick={() => onOpen('')}>Ver {plural(loose, 'imagem solta', 'imagens soltas')} da página</button>}
    </section>
  );
}
