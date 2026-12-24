# Etiquetas no SAX Web — fase 1, parte A: banco e API

Data: 11/11/2026 · Base: `01_analise.md` (21 decisões aprovadas em 11/11/2026 e respostas da seção 9).
Escopo desta parte: banco, API, modelos prontos, testes e dados do demo. **Sem** front, editor, telas, wiki nem desktop
(parte B). Nada foi commitado.

## 1. O que foi feito

| Peça | Arquivo | O que faz |
|---|---|---|
| Script do banco | `scripts_banco/script_etiquetas.sql` | `publico.etiqueta_modelo`, `xlog.etiqueta_emissao`, parâmetro em `principal.empresa_parametros`, semente dos 6 modelos prontos; reexecutável, órfãos → NULL |
| Gerador da semente | `scripts/gerar_semente_etiquetas.js` | Escreve o bloco `<semente-modelos>` do script a partir de `services/etiquetas/modelos_sistema.js` (valida cada modelo antes); `--conferir` falha se estiverem diferentes |
| Gabaritos | `services/etiquetas/gabaritos.js` | Rolos (Correios 106,36 × 138,11 primeiro), Pimaco Carta e A4 (`conferir: true`) |
| Variáveis | `services/etiquetas/variaveis.js` | Catálogo por origem (PEDIDO, FATURAMENTO, CAIXA, ENDERECO, CLIENTE), com o código do desktop, a origem SQL, exemplo e permissão |
| Layout | `services/etiquetas/layout.js` | Formato e validação de mídia, layout e modelo (422 com a lista dos problemas) |
| Quantidade | `services/etiquetas/expansao.js` | Documento / volume / item / quantidade, cópias, volumes informados, volumes do produto, limite |
| PDF | `services/etiquetas/pdf.js` | pdfkit + bwip-js: página do tamanho do rolo ou folha com a grade, posição inicial, ajuste X/Y, texto, barras, QR, DataMatrix, imagem, linha, retângulo, calibração |
| Dados | `services/etiquetas/dados.js` | Consultas de pedidos, itens, notas, itens da nota, caixas da separação e logo da empresa, só filiais liberadas |
| Modelos | `services/etiquetas/modelos.js` | Leitura, listagem, inclusão, alteração, exclusão, padrão único por origem + empresa |
| Geração | `services/etiquetas/geracao.js` | Modelo + documentos → PDF, avisos, histórico das emissões |
| Modelos prontos | `services/etiquetas/modelos_sistema.js` | Os 6 layouts do sistema |
| Controller / rotas | `controllers/geral/etiquetas.js`, `routes/geral/etiquetas.js`, `endpoints.js` (`/etiquetas`) | Contrato da seção 3 |
| Parâmetros | `utils/parametros_catalogo.js` (assunto `etiquetas`) | "Imprimir etiquetas ao faturar" + modelo (empresa_parametros), casas decimais de vendas, WMS |
| Demo | `demo/dados/etiquetas.js` + `demo/gerar_dados.js` | Pedidos com volumes, caixas, NF-e com volumes e rastreio, emissões, permissões da Carla e do Rafael |
| Testes | `test/etiquetas/*.test.js` (64) e `test/integracao/etiquetas_demo.dourado.js` (9) | Seção 7 |
| Dependências | `package.json` | `pdfkit@^0.20.2` e `bwip-js@^4.11.4` (JS puro, licença MIT) |

## 2. Revisão do banco

### 2.1 Tabelas novas

`${DB_PREFIX}_publico.etiqueta_modelo` (utf8mb4, `utf8mb4_unicode_ci`: nome único sem diferenciar maiúsculas):

| Coluna | Tipo | Observação |
|---|---|---|
| ID | int AI | PK |
| NOME / DESCRICAO | varchar(100) / varchar(255) | `uk_etiqueta_modelo_nome (NOME, ORIGEM)` |
| ORIGEM | varchar(20) | PEDIDO, FATURAMENTO, CAIXA (validado na API; varchar para as origens da fase 3 sem ALTER) |
| UNIDADE | varchar(12) | DOCUMENTO, VOLUME, ITEM, QUANTIDADE (CAIXA só VOLUME) |
| GABARITO | varchar(30) NULL | chave de `gabaritos.js`; NULL = personalizado |
| MIDIA / LAYOUT | mediumtext | JSON (MySQL 5.6 não tem tipo JSON; validado na API) |
| AJUSTE_X_MM / AJUSTE_Y_MM | decimal(5,2) | calibração (-20 a 20 mm) |
| VOLUMES_PRODUTO | char(1) | modelo por item × volumes do cadastro do produto |
| FILIAL | int NULL | NULL = todas as empresas; `idx_etiqueta_modelo_filial` |
| PADRAO | char(1) | um por origem + empresa (a API desmarca os outros na mesma transação) |
| SISTEMA / CHAVE_SISTEMA | char(1) / varchar(40) | modelos prontos; `uk_etiqueta_modelo_sistema` |
| MODELO_ORIGEM_ID | int NULL | de qual modelo foi copiado; `idx_etiqueta_modelo_copia` |
| TIPO_ETIQ_DESKTOP | int NULL | rastreio da futura importação de `tipos_etiq` |
| ATIVO | char(1) | `idx_etiqueta_modelo_origem (ORIGEM, ATIVO)` |
| USUARIO_/DATA_CADASTRO, USUARIO_/DATA_ALTERACAO | | quem/quando (hora local da API) |

`${DB_PREFIX}_xlog.etiqueta_emissao`: ID, GERACAO (16 hex, um PDF), DATA_HORA, USUARIO_ID, APELIDO, IP, MODELO_ID,
MODELO_NOME (nome na hora), ORIGEM, REGISTRO_ID (cad_orca/cad_nf), FILIAL, QTD_ETIQUETAS, FORMATO ('PDF'; 'ZPL' na fase 2),
POSICAO_INICIAL, DETALHE (cópias/volumes/itens/caixas). Índices `(ORIGEM, REGISTRO_ID)`, `(MODELO_ID)`, `(DATA_HORA)`,
`(GERACAO)`. Uma linha por documento de cada geração.

`${DB_PREFIX}_principal.empresa_parametros`: `etiqueta_imprimir_faturar char(1) 'N'` e `etiqueta_modelo_faturar int NULL`
(NULL/0 = modelo padrão de faturamento). Só se a tabela existir (criada pelo `script_separacao_caixa_parametros.sql`).

### 2.2 Chaves, vínculos e órfãos

- Sem chave estrangeira (regra do projeto): FILIAL, MODELO_ORIGEM_ID e o modelo do parâmetro são conferidos na API (422 para
  empresa inexistente ou não liberada; o modelo do parâmetro inválido faz valer o padrão).
- Órfãos não são excluídos: o script põe NULL em `etiqueta_modelo.FILIAL` (empresa que não existe), `MODELO_ORIGEM_ID`
  (modelo apagado) e `empresa_parametros.etiqueta_modelo_faturar` (modelo apagado ou 0).
- Exclusão de modelo: proibida para os prontos (422) e para modelo com emissões ou usado no parâmetro ao faturar (409, o
  caminho é inativar).
- `tipos_etiq` do desktop não é lida nem alterada.

### 2.3 Medições (engepad local, só leitura, além da seção 2.3 da análise)

| Dado | Medida | Efeito |
|---|---|---|
| `tipos_etiq` | 0 registros (também no demo) | sem importação nesta fase |
| `caixa_separacao` | 0 registros | o demo ganhou 5 caixas (uma faturada) |
| `codigo_rastreamento` | 0 registros | `{nota.rastreio}`/`{pedido.rastreio}` saem vazios; o demo tem 2 |
| `cad_nf` com chave de 44 dígitos / autorizadas / com protocolo | 19.421 / 18.414 / 12.860 de 30.413 | DANFE avisa nota sem chave e cancelada |
| `xml_fatur` com `dhRecbto` | 661 | a data/hora da autorização só sai quando o XML guardado a tem; sem ela, só o número do protocolo |
| `cad_prod.NUM_FABRICANTE` com 13 dígitos | 361 de 12.449 | modelos prontos usam Code128 para o código do produto (EAN-13 só se o cliente escolher; dígito errado não vira barra) |
| `empresa_parametros` | 1 linha | colunas novas com o padrão |

### 2.4 Onde foi aplicado

engepad e demo locais (Docker `mysql56`) em 11/11/2026, duas vezes cada, depois de testado duas vezes num banco
descartável (`ettest_*`, apagado) — inclusive reexecução com padrão/ativo/ajuste trocados pelo cliente (mantidos), nome já
usado por modelo do cliente (o pronto entra com " (sistema)") e layout do pronto alterado (restaurado). Backup de
`empresa_parametros` antes (scratchpad da sessão, `backup_etiquetas/`). **Não** foi gravado em `versao_script_sax` nem
em servidor remoto (o script usa procedure e `DELIMITER`: converter antes, conforme `scripts_banco/README.md`).

## 3. Contrato da API (`/etiquetas`, todas com `verificarjwt`)

| Método e rota | Permissão | Corpo / query | Resposta |
|---|---|---|---|
| `GET /gabaritos` | — | | `{ data: [{ chave, nome, grupo, conferir?, observacao?, tipo, papel, etiqueta, colunas, linhas, margem, espaco }] }` |
| `GET /catalogo/:origem` | — (custos marcados) | | `{ origem, rotulo, unidades: [{ chave, rotulo }], grupos: [{ grupo, variaveis: [{ chave, rotulo, tipo, exemplo, nivel, desktop?, permissao?, bloqueado?, mensagem? }] }], origens }` |
| `GET /modelos` | — (as telas de geração listam) | `texto, origem (lista), unidade (lista), ativo (S padrão / N / vazio = todos), sistema, padrao=S, filial, codigos, ordem [{campo,ordem}], offset, limit, somente_total=1, layout=1` | `{ total, data: [modelo sem layout (elementos = quantidade) ou com layout] }`; só modelos de todas as empresas ou das liberadas |
| `GET /modelos/:id` | — | | modelo completo + `emissoes` |
| `POST /modelos` | 085.02 | modelo (seção 4) | 201 + modelo; 422 `{ message, problemas: [] }` |
| `PUT /modelos/:id` | 085.03 | campos a mudar | modelo; pronto do sistema: só `padrao`, `ativo`, `filial`, `ajuste_x`, `ajuste_y` (outro campo → 422 "use Copiar") |
| `DELETE /modelos/:id` | 085.04 | | `{ ok }`; 422 pronto; 409 com emissões ou no parâmetro ao faturar |
| `POST /modelos/:id/copiar` | 085.02 | `{ nome?, filial? }` | 201 + cópia (`modelo_origem_id`, padrão N) |
| `GET /modelos/exportar` | 085.01 | `ids=1,2,3` ou os filtros da listagem (`texto, origem, unidade, ativo, sistema, avancado`) | arquivo da seção 3.1 (`X-Arquivo` e `Content-Disposition` com o nome sugerido); 404 modelo de empresa não liberada; 422 acima de 50 |
| `POST /modelos/importar` | 085.02 | `{ arquivo, nome_arquivo?, bytes?, simular? }` | seção 3.1 |
| `POST /gerar` | PEDIDO/CAIXA: 322.01 **ou** 017.27; FATURAMENTO: 112.01 **ou** 033.11 | ver abaixo | `application/pdf` inline |
| `POST /previa` | 085.01/.02/.03 ou a da origem | `{ modelo_id }` e/ou layout em edição (`origem, unidade, gabarito|midia, layout, ajuste_x/y`), `registro?`, `volumes?`, `quantidade?` (exemplos, até 1 página), `posicao_inicial?` | PDF; sem histórico |
| `POST /calibracao` | 085.01/.02/.03 ou de geração | `{ modelo_id | gabarito | midia, ajuste_x?, ajuste_y? }` | PDF com borda, cruz e número de cada etiqueta |
| `GET /documentos/:origem` | a da origem | `ids=1,2,3, setor?, incluir_faturadas=S` | `{ faltam, data: [{ id, rotulo, filial, volumes, cliente, cidade_uf, cancelada, autorizada, tem_chave, itens: [{ seq, codigo, descricao, unidade, quantidade, quantidade_texto, volumes_produto, separada }] , caixas: [{ id, numero, codigo_barras, peso, faturada }] }] }` |
| `GET /emissoes` | a da origem | `origem, registros=1,2, limit` | `{ data: [{ id, geracao, data_hora, usuario, modelo_id, modelo_nome, registro_id, filial, quantidade, formato, posicao_inicial, detalhe }] }` |
| `GET /parametros/faturar` | — (filial liberada) | `filial` | `{ filial, imprimir: 'S'|'N', modelo: { id, nome, unidade } | null, impressao_direta: false }` |

`POST /etiquetas/gerar`:

```json
{
  "modelo_id": 3,                     // ou "origem": "FATURAMENTO" para usar o padrão da origem (da empresa > de todas)
  "registros": [
    { "id": 18817 },                                   // volumes do documento
    { "id": 18820, "volumes": 2 },                     // documento sem volumes: quantidade informada
    { "id": 43, "copias": 2, "itens": [ { "seq": 1, "copias": 3 }, { "seq": 2, "volumes": 2 } ] },   // modelo por item
    { "id": 43, "caixas": [87, 88] }                   // caixa da separação: só estas caixas
  ],
  "copias": 1,                        // padrão para os documentos
  "posicao_inicial": 1,               // 1..colunas × linhas (folha já usada em parte)
  "extras": { "texto1": "Frágil", "texto2": "", "texto3": "" },   // F0–F2
  "setor": 1,                         // local do produto (item.local)
  "incluir_faturadas": false,         // caixas já faturadas
  "simular": false                    // true: só { total, paginas, por_documento, avisos, modelo }
}
```

Cabeçalhos da resposta (expostos ao CORS): `X-Etiquetas-Total`, `X-Etiquetas-Paginas`, `X-Etiquetas-Geracao`,
`X-Etiquetas-Avisos` (JSON com `encodeURIComponent`: EAN inválido, nota cancelada ou sem chave, custo sem 009.11).

Erros: 403 `{ message (com o caminho da permissão — "ou" entre as alternativas), permissoes }`; 404 documento de empresa
não liberada ou inexistente `{ message, faltam: [ids] }`; 422 `{ message }` (modelo inativo, origem diferente, documento de
outra empresa que a do modelo, sem volumes `{ sem_volume: ['Nota 1-2114'] }`, posição inicial, limite de 2.000 etiquetas
ou 500 documentos, caixa inexistente).

### 3.1 Exportar e importar a configuração (outra base de cliente)

Serviço sem banco: `services/etiquetas/transferencia.js`; testes em `test/etiquetas/transferencia.test.js` e
`test/integracao/etiquetas_transferencia_demo.dourado.js`. Tela: "Exportar configuração" (Mais ações da linha e da
prévia, menu Exportar com os selecionados ou os filtrados, tela do modelo) e "Importar configuração" (cabeçalho).

Arquivo (`.json`, UTF-8; o front grava indentado e, se passar de 2 MB, compacto):

```json
{
  "formato": "saxweb-etiqueta", "versao": 1, "aplicacao": "SAX Web", "exportado_em": "2026-11-11T14:30:05-03:00", "quantidade": 1,
  "modelos": [{
    "nome": "Correios do cliente", "descricao": "", "origem": "PEDIDO", "unidade": "VOLUME", "gabarito": "ROLO_CORREIOS_106X138",
    "midia": { "tipo": "rolo", "papel": { "largura": 106.36, "altura": 138.11 }, "etiqueta": { "largura": 106.36, "altura": 138.11 },
               "colunas": 1, "linhas": 1, "margem": { "superior": 0, "esquerda": 0 }, "espaco": { "horizontal": 0, "vertical": 0 } },
    "layout": { "versao": 1, "elementos": [
      { "id": "e1", "tipo": "texto", "x": 3, "y": 3, "largura": 60, "altura": 8, "texto": "Pedido {pedido.numero}", "...": "..." },
      { "id": "e2", "tipo": "imagem", "origem": "arquivo", "dados": "data:image/png;base64,iVBORw0...", "x": 70, "y": 3, "largura": 30, "altura": 15 } ] },
    "ajuste_x_mm": 0, "ajuste_y_mm": 0, "volumes_produto": "N"
  }]
}
```

- **Não vai** o que é da base do cliente: `id`, `filial`, `padrao`, `ativo`, `sistema`/`chave_sistema`, usuários, datas,
  `modelo_origem_id`, emissões, `TIPO_ETIQ_DESKTOP`. Modelo pronto do sistema sai como modelo comum.
- **Imagens**: o layout já guarda a imagem "arquivo" como data URI (PNG/JPG até ~300 KB), que vai no arquivo; a "logo da
  empresa" vai só como referência e usa a logo da base onde for impressa (aviso na importação).
- **Limites**: 2 MB por arquivo (`bytes` = tamanho do arquivo informado pela tela; sem ele, o JSON compacto) e 50 modelos.
  `versao` maior que a da instalação → 422 pedindo para atualizar; `formato` diferente → 422 "não é uma configuração".

Importação (`POST /modelos/importar`):

- Cada modelo passa por `layout.validarModelo` (a mesma do cadastro) com `desconhecidas: 'aviso'`: variável fora do
  catálogo vira **aviso** (no PDF sai em branco; barras/QR sem valor não são impressos) — mas um `PUT` posterior do
  modelo volta a exigir que ela seja trocada ou removida. Os demais problemas recusam o modelo.
- Gabarito desconhecido com `midia` no arquivo: aviso e fica com as medidas (mídia personalizada); sem `midia`, recusado.
- Avisos também para logo da empresa e variáveis de custo (009.11).
- Sempre modelos **novos** (`INSERT`; nunca altera um existente): `filial` NULL (todas), `padrao` N, `ativo` S,
  `modelo_origem_id` NULL. Nome repetido na origem (sem diferenciar maiúsculas nem acentos, como a coluna) ou repetido
  dentro do arquivo ganha ` (importado)`, ` (importado 2)`… (cabendo nos 100 caracteres).
- `simular: true` → 200 `{ arquivo: { nome, versao, exportado_em, quantidade }, total, validos, renomeados, recusados,
  modelos: [{ indice, nome_original, nome, renomeado, origem, origem_rotulo, unidade, unidade_rotulo, tamanho,
  gabarito_nome, elementos, imagens, avisos: [], problemas: [], situacao: 'criar'|'recusado' }] }` sem gravar.
- Sem `simular` → 201 com o mesmo corpo + `criados` e o `id` de cada modelo criado (uma transação para todos os válidos;
  os recusados ficam de fora). Nenhum válido → 422 `{ message, problemas: ['Modelo 1 ("A"): ...'], modelos }`.
- Auditoria `I` em cada modelo criado, com o campo "Importado do arquivo" = `<nome do arquivo> (exportado em ...)`.

## 4. Formato do modelo, da mídia e do layout

Modelo (`POST/PUT /modelos`): `{ nome, descricao, origem, unidade, gabarito | midia, layout, ajuste_x, ajuste_y,
volumes_produto: 'S'|'N', filial: null|n, padrao: 'S'|'N', ativo: 'S'|'N' }`.

Mídia (mm):

```json
{ "tipo": "rolo", "papel": { "largura": 106.36, "altura": 138.11 }, "etiqueta": { "largura": 106.36, "altura": 138.11 },
  "colunas": 1, "linhas": 1, "margem": { "superior": 0, "esquerda": 0 }, "espaco": { "horizontal": 0, "vertical": 0 } }
```

Rolo sem `papel`: a API calcula (linha de etiquetas + margem dos dois lados); folha exige o papel e a grade tem de caber
(tolerância 0,5 mm). Com `gabarito` e sem `midia`, vale a do gabarito.

Layout (mm a partir do canto superior esquerdo da etiqueta; `rotacao` gira o conteúdo dentro da caixa, que fica onde foi
desenhada — em 90/270 o texto corre ao longo da altura):

| Tipo | Campos (além de `id, tipo, x, y, largura, altura, rotacao`) |
|---|---|
| `texto` | `texto` (fixo com `{grupo.campo}`), `fonte` sans/serif/mono, `tamanho` pt (4–200), `negrito`, `italico`, `alinhamento` esquerda/centro/direita/justificado, `vertical` topo/meio/base, `ajuste` quebrar (padrão)/reduzir/cortar, `linhas_max`, `maiusculas` (só na impressão), `ocultar_vazio`, `cor` #RRGGBB, `escala` 50–100 % (condensado) |
| `variavel` | `chave`, `prefixo`, `sufixo` + as opções do texto |
| `barras` | `simbologia` code128 (padrão)/ean13/ean8/code39/itf14/interleaved2of5, `valor`, `mostrar_texto`, `tamanho_texto` |
| `qrcode` / `datamatrix` | `valor`, `correcao` L/M/Q/H (QR) |
| `imagem` | `origem` logo_empresa (LOGOMARCA ou LOGONFE da empresa do documento) / arquivo (`dados` data URI PNG/JPG até ~300 KB), `ajuste` conter/preencher |
| `linha` | `espessura` mm; vai de (x, y) a (x + largura, y + altura) |
| `retangulo` | `espessura`, `preenchido` (faixa preta para texto branco), `raio`, `cor` |
| `seta` | `valor` com a direção (C, B, D, E, CD, CE, BD, BE) ou `{endereco.seta_codigo}`, `cor`; polígono vetorial girado na caixa (diagonal a 80%); vazio = sem seta, direção desconhecida = aviso |

Fontes: Helvetica, Times e Courier padrão do PDF (WinAnsi: acentos do português ok). O texto é impresso como está no
cadastro. Variável desconhecida, variável de item fora de modelo por item/quantidade e campos inválidos → 422 (na
importação de arquivo, a variável desconhecida é só aviso — seção 3.1).

## 5. Variáveis (resumo; lista completa em `GET /catalogo/:origem`)

| Origem | Grupos |
|---|---|
| PEDIDO | Pedido (número, data, código externo, identificação, tipo, situação, previsão, volumes, pesos, valor, vendedor, contato, informação de entrega, transportadora, rastreio), Cliente, Entrega (endereço de entrega do cliente quando o CEP de entrega está preenchido, como o desktop), Item (código, barras = nº fabricante, referência, descrição, reduzida, complemento, grupo, marca, unidade, quantidade, separada, peso, preço unitário, preço da tabela, **custo médio e último custo com 009.11**, local no setor, ordem de compra, contato, volumes do produto), Volume, Empresa, Textos digitados, Outros |
| FATURAMENTO | Nota (número, número com 9 dígitos, série, série-número, chave e chave formatada, protocolo, data da autorização, autorização/contingência, aviso de homologação, emissão, saída, tipo de operação, natureza, valores, pesos, peso por volume, volumes, espécie, marca, numeração, pedido, identificação, pedido de compra automático, rastreio, dados adicionais), Destinatário (cliente ou fornecedor), Entrega (endereço da nota; senão o de entrega do cliente; fornecedor: o dele), Transporte, Item, Volume, Empresa (emitente), Textos digitados, Outros |
| CAIXA | Caixa (número n/total entre todas as caixas do pedido, código, código de barras, peso, quantidade, faturada) + Pedido, Cliente, Entrega, Volume, Empresa, Textos, Outros |
| ENDERECO | Endereço do estoque (código — o que o aplicativo lê no QR Code —, nome, área, setor de endereçamento, área/setor, setor de estoque, empresa, código da empresa, seta em texto e em código) + Empresa, Textos, Outros. Só DOCUMENTO (uma por endereço × cópias); inativos não são impressos (aviso; todos inativos 422). Geração com 1039.05, pela tela de Endereços (`POST /enderecamento/etiquetas`, marcados ou filtrados, até 500) ou por `/gerar` (docs/enderecamento/decisoes.md, etapa 4) |
| CLIENTE | Mala direta de clientes (Utilitários > Etiquetas > 086 - Clientes, TForm_EtiqClientes): Cliente (código, nome, apelido, CPF/CNPJ, RG/IE, endereço escolhido na geração — principal, cobrança ou entrega; cobrança/entrega sem rua usam o principal —, rua e número, complemento, bairro, CEP, cidade, UF, país, telefones, e-mail, contato principal, nascimento, vendedor), Sócio (nome, CPF, nascimento; com `mala_direta.tipo = SOCIOS` uma etiqueta por sócio), Mala direta (quantidade e dados adicionais 1–3 digitados por cliente na tela) + Empresa (a da geração, do modelo ou a primeira liberada), Textos, Outros. Só DOCUMENTO; até 2.000 clientes por geração; geração com 086.01, pela tela Clientes (mala direta) (`GET /mala_direta/clientes`, docs/mala_direta/01_levantamento.md) |

## 6. Regras de quantidade e impressão

Como na análise (4.7): DOCUMENTO × cópias; VOLUME pelos volumes informados > do documento (fração arredonda para cima);
sem volumes → 422 com a lista para a tela pedir a quantidade; ITEM × cópias do item (com "volumes do produto" pela regra
do desktop: inteiro = VOLUMES, fracionado = trunc(VOLUMES × quantidade), mínimo 1), numeradas n/total no documento;
QUANTIDADE uma por unidade; CAIXA uma por caixa não faturada (ou as escolhidas). Limite de 2.000 etiquetas e 500
documentos por geração. Posição inicial só na primeira página. Ajuste X/Y desloca a grade toda.

Modelos prontos (padrão: ✔): Correios – pedido por volume ✔, Correios – faturamento por volume, DANFE simplificado –
etiqueta por volume ✔ (NT 2020.004: chave em Code128-C e numérica, protocolo/contingência, emitente com CNPJ/IE/UF,
número, série, emissão, tipo de operação, destinatário com CPF/CNPJ/IE/UF e endereço, valor total, volume, peso,
transportadora), Caixa da separação 100 × 70 ✔, Item do pedido 100 × 50, Endereçamento Pimaco 6183 (endereço de entrega do
pedido), Endereço do estoque 100 × 50 ✔ (nome grande, área/setor, setor de estoque, seta e QR Code com o código).

## 7. Testes

- `npx jest test/etiquetas` — 64 testes sem banco: mídia e gabaritos (todos cabem; folhas marcadas para conferir),
  layout (normalização, 422 de variável, de item fora da unidade, de tipo/rotação/simbologia/imagem), modelo (todos os
  problemas numa resposta, alteração parcial), modelos prontos válidos e dentro da etiqueta, campos da NT 2020.004 no
  DANFE, expansão (as 4 unidades, cópias, volumes informados, sem volume, volumes do produto, caixa, limite), PDF (MediaBox
  em pontos 301,49 × 391,49 e A4 595,28 × 841,89, posição das etiquetas e dos elementos, rotação, quebra de página,
  posição inicial, ajuste X/Y, reduzir/cortar/maiúsculas com acento, Code128 de 44 dígitos = 277 módulos, QR, EAN-13
  com dígito errado vira aviso, calibração, todos os prontos com os exemplos), variáveis e formatação (DANFE:
  protocolo, homologação, contingência, peso por volume, frete), controller (403 com caminho, 422, nome repetido,
  auditoria, pronto só muda padrão/ajuste, 409 na exclusão, resumo do layout no log) e semente igual aos modelos prontos.
- `node --no-turbo-escape node_modules/jest/bin/jest.js -c jest.dourado.config.js test/integracao/etiquetas_demo` — 9
  testes contra o demo (API em processo): PDF de pedidos (5 páginas do tamanho do rolo), pedido sem volume, nota Correios,
  DANFE de 3 notas (6 etiquetas), caixas (só as não faturadas, "2/3" e "3/3"), item, Pimaco a partir da posição 9 (2
  folhas Carta), Carla sem 112.01 (403), Rafael sem a empresa 2 (404), copiar/alterar/excluir com log (I e A, "alterados:
  extra1"), prévia, calibração, parâmetro ao faturar e histórico. Apaga o que gravou. `ETIQUETAS_SAIDA=/pasta` guarda os PDFs.
- `npx jest test/fiscal test/marketplace` e a suíte inteira: sem regressão (a única falha, `test/compra/fornecedor.test.js`,
  já existia: `expect.toEqual` e variáveis de ambiente do antigo envio de WhatsApp, removido em 14/11/2026).

## 8. O que a parte B (front) precisa

1. **Proxy do PDF**: `/api/request` não serve para binário — método no controller do CI que faz o `curl` (POST JSON) e
   devolve `application/pdf` inline, repassando os cabeçalhos `X-Etiquetas-*` (como `ProductionOrders::etiquetas`).
   Mostrar `X-Etiquetas-Avisos` junto do PDF (modal com iframe, "Imprimir" e "Baixar", aviso de "Tamanho real / 100%").
2. **Modelos de etiqueta** (listagem padrão Fornecedores em Parâmetros > Configurações de etiquetas, decisão 13): filtros
   (texto, origem, unidade, situação, sistema), Colunas e Filtro avançado (criar catálogos `CAMPOS`/`COLUNAS` na API e
   registrar em `TELAS` de `filtro_salvo.js`/`grid_preferencia.js` — **não feito nesta parte**: a listagem aceita hoje só
   os filtros simples), Exportar (XLSX/CSV/PDF pelo `App\Libraries\Exportacao` com `GET /modelos?limit=-1`), prévia lateral
   com miniatura (`POST /previa` com `modelo_id`), "Copiar" nos prontos, selo "Sistema" e "Padrão".
3. **Editor** (SVG + interact.js, mm no `viewBox`): mídia a partir de `GET /gabaritos` (mostrar o aviso das folhas
   `conferir`), elementos da seção 4, painel de variáveis de `GET /catalogo/:origem` (cadeado em `bloqueado`), "Pré-visualizar
   PDF" (`POST /previa` com o layout em edição e, opcional, um documento real), "Folha de calibração" (`POST /calibracao`),
   validação local leve e a do servidor (422 `problemas`). Para a fidelidade do texto, usar no editor fontes com as
   métricas de Helvetica/Times/Courier (Liberation Sans/Serif/Mono ou Arimo/Tinos/Cousine). Modelo pronto: abrir só para
   ver e oferecer "Copiar"; permitir trocar padrão, ativo, empresa e ajuste X/Y.
4. **Geração a partir do pedido e do faturamento**: "Mais ações → Imprimir etiquetas" nas listagens de Pedidos (017.27) e
   Faturamentos (033.11) com seleção múltipla, e as telas próprias (322.01 Etiquetas – Pedidos; 112.01 Etiquetas –
   Faturamentos, com os filtros do desktop): escolha do modelo (padrão pré-selecionado, `GET /modelos?origem=&filial=`),
   grade de documentos/itens/caixas de `GET /documentos/:origem` (cópias, volumes, itens marcados), campo de volumes quando
   a resposta 422 traz `sem_volume`, textos F0–F2, setor, posição inicial clicando na miniatura da folha, contagem antes de
   gerar (`simular: true`), coluna "Etiqueta impressa" via `GET /emissoes`.
5. **Parâmetro ao faturar**: aparece sozinho em Empresas > Parâmetros da empresa (assunto "Etiquetas"); hoje o modelo é um
   campo numérico (código) — melhor um tipo `etiqueta_modelo` com a lista dos modelos de faturamento (como o tipo
   `transacao`). Depois de faturar, o front consulta `GET /etiquetas/parametros/faturar?filial=` e, com `imprimir = 'S'`,
   chama `POST /etiquetas/gerar` com o modelo devolvido e abre o PDF (o faturamento fica em `controllers/vendas`/`services/fiscal`,
   de outra frente).
6. **Permissões** (`permissoes_grupos()` do Permission_helper): grupos 085 (Configurações > 085 - Configurações de
   etiquetas), 322 (Utilitários > Etiquetas > 322 - Pedidos), 112 (Utilitários > Etiquetas > 112 - Faturamentos) e as funções
   017.27 e 033.11 nos grupos existentes; nunca ocultar (Swal "Acesso negado").
7. **Auditoria**: incluir `etiqueta_modelo` em `App\Controllers\Param\UserLog::CADASTROS` (nome "Modelos de etiqueta",
   tela do registro) e a seção "Histórico de alterações" no editor (`iniciarHistorico({ tabela: 'etiqueta_modelo', ... })`).
8. **Wiki**: "SAX Web: modelos de etiquetas" e "SAX Web: etiquetas de pedidos e faturamentos" com prints do demo
   (`node demo/dados/etiquetas.js` depois de reiniciar a API demo com `demo/subir.sh`, para a cópia de exemplo do modelo
   dos Correios ser criada pela API) e atualizar os posts das duas telas de parâmetros.
9. **Outros**: regenerar o Swagger (`npm run swagger-autogen`) quando o `swagger_output.json` das outras frentes estiver
   estável; converter o script para `versao_script_sax` quando for liberar aos clientes.

## 9. Origens da ordem de serviço, do recebimento e da produção (24/12/2026)

Cinco origens novas, que cobrem os tipos de etiqueta do desktop sem equivalente no SAX Web. Ficou fora do escopo o lote de
envio. Sem mudança de estrutura no banco (`ORIGEM` é varchar(20)): só entram os 5 modelos prontos.

| Origem | Registro | Permissão (gerar) | Onde se imprime | Modelo pronto |
|---|---|---|---|---|
| ORDEM_SERVICO | `cad_orca.CODIGO` com `TIPO = 3` | 017.27 | Ordens de serviço: botão Etiquetas (marcadas), Mais ações e a visualização | Ordem de serviço 100 × 70 |
| RECEBIMENTO | `ct_receb.CODIGO` | 151.01 | Recebimentos: Cobrança > Etiquetas (marcados) e Mais ações; Cobranças: Mais ações | Recebimento (cobrança) - Pimaco 6180 |
| ENTRADA | `apontamento_entrada.ID_ENTRADA` | 400.08 | Operações/Apontamentos: Mais ações > Etiquetas das entradas | Entrada da operação 100 × 50 |
| APONTAMENTO | `apontamento_detalhe.ID_APONTAMENTO` | 400.08 | Operações/Apontamentos: Mais ações > Etiquetas dos apontamentos | Apontamento da operação 100 × 50 |
| ORDEM_PRODUCAO | `producoes.CODIGO` | 400.08 | Ordens de produção: botão Etiquetas (marcadas) e Mais ações > Etiquetas com modelo | Ordem de produção 100 × 50 |

- Todas têm só a unidade DOCUMENTO: uma etiqueta por registro, vezes as cópias.
- Variáveis em `services/etiquetas/variaveis_operacionais.js`; leitura em `services/etiquetas/dados_operacionais.js`. Valem
  as mesmas regras de acesso das telas (empresas liberadas, visibilidade da OS, do título e da produção): registro sem
  acesso responde como não encontrado.
- `GET /documentos/:origem` devolve `resumo`, o texto que identifica o registro na janela de geração.
- A etiqueta fixa da operação (code128 e impressora da célula) e a do produto da OP continuam como estavam.
- Bases já implantadas: `scripts_banco/versao_sax/script_etiquetas_tipos_novos.sql`.
- Testes: `test/etiquetas/operacionais.test.js` e `test/integracao/etiquetas_operacionais_demo.dourado.js`.
