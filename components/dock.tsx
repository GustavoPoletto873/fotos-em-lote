'use client';

import { formatBytes, plural, type Delivery, type DownloadResult, type Format, type Photo, type Progress } from '@/lib/photos';
import { Icon } from './icons';

type Props = {
  targets: Photo[];
  marked: number;
  progress: Progress | null;
  result: DownloadResult | null;
  format: Format;
  delivery: Delivery;
  onFormat: (f: Format) => void;
  onDelivery: (d: Delivery) => void;
  onClear: () => void;
  onDownload: () => void;
  onRetry: () => void;
  onCancel: () => void;
  onDismiss: () => void;
};

export function Dock(props: Props) {
  const { targets, marked, progress, result, format, delivery } = props;
  const n = targets.length;
  const weight = targets.reduce((sum, p) => sum + (p.bytes ?? 0), 0);
  const size = weight > 5_000_000 ? `, cerca de ${formatBytes(weight)}` : '';

  if (progress) {
    const pct = progress.done / progress.total;
    return (
      <div className="dock" style={{ '--p': pct } as React.CSSProperties}>
        <div className="dock-fill" />
        <p className="dock-say">
          <b>{pct === 1 ? 'Finalizando…' : `Baixando ${progress.done} de ${progress.total}`}</b>
          <span>{progress.bytes > 0 && formatBytes(progress.bytes)}</span>
        </p>
        <button type="button" className="btn-dark" onClick={props.onCancel}>Cancelar</button>
      </div>
    );
  }

  if (result) {
    const bad = result.failed.length;
    return (
      <div className="dock">
        <p className="dock-say">
          <b>{result.ok ? `${plural(result.ok, 'foto baixada', 'fotos baixadas')}` : 'Não consegui baixar'}</b>
          <span>{bad ? `${plural(bad, 'foto falhou', 'fotos falharam')}. O site pode ter bloqueado.` : formatBytes(result.bytes)}</span>
        </p>
        {bad > 0 && <button type="button" className="btn-dark" onClick={props.onRetry}>Tentar de novo</button>}
        <button type="button" className="btn" onClick={props.onDismiss}>Continuar</button>
      </div>
    );
  }

  return (
    <div className="dock">
      <div className="dock-say">
        <b>{marked ? plural(marked, 'foto marcada', 'fotos marcadas') : 'Nenhuma marcada'}</b>
        {marked
          ? <span><button type="button" className="link" onClick={props.onClear}>Desmarcar</button>{size}</span>
          : <span>Clique nas fotos para escolher{size && ` (todas: ${formatBytes(weight)})`}</span>}
      </div>
      <div className="dock-opts">
        <label>
          <span>Formato</span>
          <select value={format} onChange={(e) => props.onFormat(e.target.value as Format)}>
            <option value="original">Original</option>
            <option value="jpg">JPG</option>
            <option value="png">PNG</option>
          </select>
        </label>
        <label>
          <span>Entrega</span>
          <select value={delivery} onChange={(e) => props.onDelivery(e.target.value as Delivery)}>
            <option value="zip">Um ZIP</option>
            <option value="files">Arquivos soltos</option>
          </select>
        </label>
      </div>
      <button type="button" className="btn dock-go" disabled={!n} onClick={props.onDownload}>
        <Icon name="down" />
        {marked ? `Baixar ${plural(n, 'foto', 'fotos')}` : n === 1 ? 'Baixar a foto' : `Baixar todas (${n})`}
      </button>
    </div>
  );
}
