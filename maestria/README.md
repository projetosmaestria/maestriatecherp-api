# Atualizações do SaxWeb no MaestriaTech

O MaestriaTech (api e front) é uma cópia do SaxWeb da Xkey com a marca e o layout do MaestriaTech. Tudo o que entra na
master do SaxWeb vem para cá por `maestria/sincronizar.js`; **nada do MaestriaTech vai para o SaxWeb** (o remoto
`saxweb` fica sem endereço de envio; levar algo de volta só por pedido expresso, à mão).

## Atualizar

Na pasta `MaestriaTech/api`, com a api e o front sem alterações pendentes e na `master`:

```bash
node maestria/sincronizar.js            # traz o SaxWeb para a api e o front (sem enviar)
node maestria/sincronizar.js --enviar   # e envia a master para o GitHub do MaestriaTech
node maestria/sincronizar.js --repo=front
```

Com conflito, o script para, lista os arquivos (com as marcas `<<<<<<<`, `=======`, `>>>>>>>`) e guarda o estado em
`.git/MAESTRIA_SINCRONIZACAO.json`. Resolva os arquivos e rode `node maestria/sincronizar.js --concluir` (com `--enviar`
para enviar). O `--concluir` confere a sintaxe dos arquivos que mudaram (`node --check`; `php -l` no front, com o PHP do
WAMP ou o de `PHP_BIN`) e recusa arquivo com marca de conflito.

Depois de atualizar a api, rode `npm install` (o SaxWeb pode ter acrescentado bibliotecas) e os testes.

## Como funciona

1. O remoto `saxweb` aponta para o Bitbucket da Xkey (`projetos-xkey/api` e `projetos-xkey/saxweb3.0`).
2. A última atualização é o ponto comum (merge-base) entre a master e o `saxweb/master`. Na primeira vez, `--ligar`
   grava um commit de ligação com o commit do SaxWeb de onde a cópia de 01/12/2026 saiu (api `22968c7b`, front
   `c9987596`), sem mudar arquivo nenhum.
3. Para cada arquivo que mudou no SaxWeb desde então, as regras de `marca.js` são aplicadas à versão anterior e à nova,
   e o merge de 3 vias é feito com a versão do MaestriaTech: chega só o que o SaxWeb mudou, já com os nomes do
   MaestriaTech, e o que o MaestriaTech mudou fica. Conflito só onde os dois mexeram no mesmo trecho.
4. Arquivos de layout (`layout` em `marca.js`: logos, ícones, favicon, banner, certificados) ficam sempre na versão do
   MaestriaTech.
5. O commit "Atualização do SaxWeb até ..." tem o SaxWeb como segundo pai; a próxima atualização começa dali.

## Regras da marca (`marca.js`)

Levantadas da troca de nome feita à mão (front `adff0b2a`; api `9f78c342`, `885ca041`, `11c15ac7`):

- **front**: troca em todos os arquivos de texto, menos "SAX desktop" e "SAX Separação" e o link da wiki da Xkey.
  "SAX Web"/"SAX" viram "Maestria ERP", "Xkey" vira "MaestriaTech", "XKEYchat" vira "MaestriaTech Chat"; cores do
  tema (`#375265` → `#1e1d3f`, `#758da6` → `#06afa8`...), contatos e ícones.
- **api**: só dentro dos textos entre aspas dos `.js` (mensagens, rótulos e URLs) e no `.env.example`; nunca em nomes
  de variáveis, chaves, comentários, nem em textos que são códigos gravados no banco (`'XKEYCHAT'`, `'SAXWEB:tela'`,
  `'SAX Web'` como origem no log do desktop). "SAX Web"/"SAX" viram "MaestriaTech"; `saxweb_app/` vira
  `maestriaerp_app/`.

Conferidas contra a troca manual: no front, 14 de 1.712 linhas diferem (casos pontuais da troca manual); na api as
diferenças são comentários (que as regras não trocam) e trechos em que a troca manual não foi uniforme.

Se a troca automática errar um texto, ajuste a regra em `marca.js` (vale para as próximas atualizações) e corrija o
arquivo num commit normal.
