# Fotos em Lote

Cole o link de um site, veja todas as fotos da página e baixe todas ou só as escolhidas, em ZIP ou arquivos soltos.

## Rodar

```bash
npm install
npm run dev        # http://localhost:3000
npm test           # extração de imagens e bloqueio de endereços internos
npm run typecheck
```

Não usa banco de dados nem variáveis de ambiente.

## Como funciona

- `app/api/scan`: lê o HTML e o CSS da página e devolve as imagens. Tamanhos diferentes da mesma foto viram uma só, a maior.
- `app/api/render`: abre a página num navegador (Chromium) quando ela é montada por JavaScript. Rola, clica em "Carregar mais" e reconhece álbuns nos dados que o site carrega.
- `app/api/image`: entrega uma imagem quando o site de origem não permite que o navegador a baixe direto.
- `lib/safe-fetch.ts`: todo acesso externo passa por aqui. Só aceita endereços públicos, com checagem a cada redirecionamento e na resolução de DNS.
- `lib/photos.ts`: medição, conversão de formato e montagem do ZIP, tudo no navegador.

## Limites

Não encontra fotos que exigem login, e alguns sites bloqueiam a leitura. Para rodar `app/api/render` no seu computador é preciso ter o Google Chrome instalado.

Respeite os direitos autorais das fotos que baixar.
