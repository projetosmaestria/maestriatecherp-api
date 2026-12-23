# Modelos de documentos (SAX Web)

Editor visual de modelos de **orçamento, pedido, contrato, ordem de serviço e devolução de venda** (Parâmetros > Modelos de documentos) e o **motor
único** que monta o documento para o PDF (Dompdf do front), e-mail, WhatsApp ou assinatura eletrônica.

| Peça | Arquivo |
|---|---|
| Catálogo (tipos, variáveis, listas, blocos prontos) | `services/documentos/catalogo.js` |
| Motor (validação, repetição, condições, página) | `services/documentos/motor.js` |
| Limpeza do HTML (lista de permissões) | `services/documentos/html_seguro.js` |
| Formatação (moeda, extenso, datas, CPF/CNPJ...) | `services/documentos/formatar.js` |
| Dados de orçamento/pedido/contrato | `services/documentos/provedores/venda.js` |
| Dados da ordem de produção (PPCP) | `services/documentos/provedores/producao.js` + blocos em `producao_texto.js`; emissão e reimpressão em `services/ppcp/emissao_ordem.js` |
| Importação dos modelos HTML do desktop | `services/documentos/importacao_desktop.js` + `marcadores_desktop.json` |
| Cadastro (CRUD, versões, liberação, padrão) | `services/documentos/modelos.js` |
| HTTP | `controllers/geral/documento_modelo.js`, `documento_modelo_filtros.js`, `routes/geral/documento_modelo.js` |
| Banco | `scripts_banco/script_modelos_documentos.sql` (tabelas só da web + permissão 1034) |
| Front | `../saxweb3.0/app/Controllers/Param/Document_models.php`, `public/dist/js/param/document_models/`, `public/dist/js/helpers/documentos.js` |
| Testes | `test/geral/documento_modelo.test.js`, `test/geral/documento_modelo_ordem_producao.test.js` |

## Tipos de documento

Todos são registros de `cad_orca` lidos pelo `GET /pedidos_venda/:id` (mesmas permissões de consulta e visibilidade da
tela de vendas). O tipo sai do registro, como no desktop (`uFuncoesImpressaoOrcamento.pas`, TIPO_DOC):

| Tipo | Registro | Desktop | Lista de marcadores | Imprimir (desktop) | Tela web com "Imprimir com modelo" |
|---|---|---|---|---|---|
| `orcamento_venda` | TIPO 1/2 em aberto | OV | LIST_OUTROS | 017.09 | Vendas > Orçamentos |
| `pedido_venda` | TIPO 1/2 aprovado em diante | PV | LIST_OS | 019.08 | Vendas > Pedidos |
| `contrato_venda` | TIPO 4 | C | LIST_OUTROS | 017.09 / 019.08 (finalizado) | Vendas > Contratos (a ligar) |
| `ordem_servico` | TIPO 3, em qualquer fase | OS | LIST_OS | 017.09 / 019.08 (já pedido) | Vendas > Ordens de serviço e Pedidos (pedido de OS) |
| `devolucao_venda` | TIPO 5 | DV | LIST_OUTROS | 017.09 / 019.08 (já pedido) | não há tela web de devoluções: só o render |

Grupos próprios: **Ordem de serviço** (`os.*`: tipo, externa/interna, datas e horas de aprovação, início e término,
técnicos, defeito/solução, garantia, NF de entrada, pedido do cliente), **Produto do cliente** (`equipamento.*`, de
`publico.prod_clie` por `cad_orca.COD_PROD_OS`), **Check-lists** (lista `checklists`, de `principal.check_os` +
`publico.checklists`/`itens_check`, com os itens marcados juntos em `checklist.itens`) e, na devolução,
`documento.origem` (`cad_orca.ORCAMENTO_ORIGEM_ID`). A lista `itens` aparece como "Peças" na OS e "Itens devolvidos" na
devolução. Blocos prontos: dados da OS, produto do cliente, check-lists, termo de devolução.

### Ordem de produção (`ordem_producao`)

O registro é uma ordem de `producoes`, não de `cad_orca`: `disponiveis`, `render` e `previa` recebem `tipo=ordem_producao`
junto com `registro`. Tela: PPCP > Ordens de produção > Mais ações > Imprimir com modelo (`imprimirComModelo(codigo, { tipo: "ordem_producao" })`).

- **Permissão**: 424.04 para imprimir e 424.10 para reimprimir (vale para o relatório fixo, o modelo e o que o desktop
  já emitiu: `impressao_relatorios`, conferido em `emissao_ordem.js`). Vale a visibilidade do PPCP (empresas liberadas e,
  sem a 400.12, só as próprias ordens). Cada impressão entra em `impressao_relatorios` e no histórico da ordem; a prévia não conta.
- **Variáveis próprias**: `ordem.*`, `produto.*` e as listas `componentes_op` (`material.*`), `operacoes_op` (`operacao.*`),
  `apontamentos_op`, `pedidos_op`, `caracteristicas_op`, `imagens_op`, `recursos_op`, `maquinas_op` e `operadores_op`. Não há
  cliente, itens nem totais de venda. Código de barras (`ordem.barras`, `operacao.barras`, Code 128) e imagens só são
  gerados quando o modelo usa. PDF anexado à ordem não sai no documento.
- **Diferenças do desktop**: apontamentos vêm de `apontamento_detalhe` (o desktop lê `cad_apon`, sem uso) e máquinas e
  operadores vêm dos recursos das operações da ordem (`maq_rec` e `operad_rec` não existem na estrutura atual).
- Modelos matriciais e a impressão automática em pasta continuam só no desktop.

## Sintaxe do modelo

O modelo é HTML (gravado limpo, UTF-8, em `principal.documento_modelo`: corpo, cabeçalho e rodapé + página em JSON).

| Recurso | Como fica no HTML | No editor |
|---|---|---|
| Variável | `{{cliente.nome}}` | etiqueta travada "Cliente › Nome / razão social" |
| Outro formato | `{{totais.geral\|extenso}}` (formatos de `formatar.js`) | — |
| Imagem do cadastro | `<img src="{{empresa.logo}}">` | imagem "Logomarca" de exemplo |
| Repetição | `<tr data-repetir="itens">` (ou `servicos`, `parcelas`, `checklists` na OS; também num `<p>`/`<div>`) — dentro dela valem `{{item.*}}`, `{{servico.*}}`, `{{parcela.*}}`, `{{checklist.*}}` | botão "Repetir" na barra |
| Condição | `data-se="cliente.email" data-se-op="preenchido\|vazio\|igual\|diferente\|maior\|menor" data-se-valor="…"` em qualquer elemento | botão "Mostrar só se…" |
| Quebra de página | `<hr class="doc-quebra">` | botão "Quebra de página" |
| Tabela sem bordas | `<table class="doc-sem-borda">` (por padrão as tabelas têm borda fina) | botão "Bordas" |
| Página X de Y | `{{pagina.numero}}`, `{{pagina.total}}` (cabeçalho/rodapé) | grupo Página |
| Marcador do desktop sem tradução | `<span class="doc-revisar" data-revisar="»C7[000]">` — não sai no documento | amarelo |

Regras do motor: só as variáveis do catálogo do tipo são trocadas (nada fora dele chega ao documento); os valores
entram **escapados** (texto do cadastro nunca vira HTML); quebra de linha vira `<br>`; lista vazia remove a linha
repetida; "tem valor" considera zero como vazio; números aceitam `1.500,00` e datas `dd/mm/aaaa` na comparação.
A gravação recusa (422) variável inexistente, variável de lista fora da linha repetida, formato inexistente e
condição de comparação sem valor.

Limpeza (`html_seguro.js`): o HTML é lido em árvore e reescrito só com marcas/atributos/estilos permitidos — sem
script, style, iframe, eventos (`on…`), `javascript:`, `url()` em estilo; imagens só embutidas (`data:image/png|jpeg|gif`)
ou variável de imagem; links só http(s)/mailto. Modelos antigos (`<FONT>`, `<CENTER>`, células sem fechamento, texto
solto dentro de tabela) são acertados como o navegador faria.

## Catálogo

`GET /documento_modelo/catalogo/:tipo` devolve os grupos (Empresa, Cliente, Entrega, Documento, Vendedor, Usuário,
Itens, Serviços, Parcelas, Totais, Contrato — só no contrato —, Assinaturas, Página) com chave, rótulo, formato,
descrição e um exemplo fictício, as listas, os blocos prontos e o CSS base. Para acrescentar uma variável: inclua a
linha em `catalogo.js` (grupo, chave, rótulo, formato) e o valor no provedor (`provedores/venda.js`, `montarDados`).

## Endpoints

| Método e rota | Permissão | Para quê |
|---|---|---|
| `GET /documento_modelo` (+ `/filtros`) | 1034.01 | listagem (texto, tipo, filial, situação, filtro avançado, colunas) |
| `GET/POST/PUT/DELETE /documento_modelo[/:id]` | 1034.01/.02/.03/.04 | cadastro; DELETE tudo ou nada (padrão ativo → 409) |
| `POST /documento_modelo/:id/padrao` | 1034.07 | padrão do tipo e da empresa |
| `GET /documento_modelo/:id/versoes[/:versao]`, `POST …/:versao/restaurar` | 1034.01 / .03 | versões (cada gravação guarda a anterior; 50 últimas) |
| `GET /documento_modelo/desktop[?tipo=]`, `GET /documento_modelo/desktop/:codigo` | 1034.06 | modelos HTML do desktop e a conversão (não grava) |
| `POST /documento_modelo/previa` | 1034.01 | HTML do modelo em edição com dados fictícios ou um registro (`registro`) |
| `GET /documento_modelo/disponiveis?registro=` | — (escolha ao imprimir) | modelos ativos e liberados ao usuário, padrão primeiro |
| `POST /documento_modelo/render { registro, modelo? }` | 017.09 (orçamento/contrato em aberto), 019.08 (pedido/contrato finalizado) ou 424.04/424.10 (`tipo: ordem_producao`) | **documento pronto** para outras telas |

Liberação (como `principal.usuario_configuracao_impressao` do desktop): quem não é supervisor só usa os modelos com
"liberado para todos" ou liberados a ele (`documento_modelo_usuario`). Empresa: 0 = todas; o padrão da empresa vale
antes do de "todas".

## Como uma tela usa o render (ex.: Contratos)

O render já confere a leitura do registro (a mesma do `GET /pedidos_venda/:id`: empresa/setor liberados, "ver de
outros vendedores", consulta da fase), a permissão de imprimir e a liberação do modelo; o tipo (orçamento, pedido ou
contrato) sai do próprio registro.

1. **PDF no navegador** (o mais simples): no front, `imprimirComModelo(codigo)` de
   `public/dist/js/helpers/documentos.js` — busca `GET /documento_modelo/disponiveis?registro=`, deixa escolher quando
   houver mais de um (o padrão vem marcado) e abre `param/document_models/imprimir?registro=&modelo=` (PDF pelo
   Dompdf, com o "Página X de Y" e a logomarca BMP convertida). Na tela de Contratos basta um item no Mais ações/prévia:
   `["imprimir-modelo", "fa-file-pdf", "Imprimir com modelo (PDF)"]` → `imprimirComModelo(codigo)`.
2. **PDF no servidor do front** (e-mail, anexo, assinatura): `POST documento_modelo/render` com `{ registro, modelo }`
   (modelo opcional = padrão) pelo `curl_opts()` do usuário; a resposta traz `html`, `orientacao`, `titulo`,
   `nome_arquivo` e `modelo`. Gere o PDF como `Document_models::gerarPdf()` (Dompdf, `isRemoteEnabled` falso, A4,
   segunda montagem quando houver `doc-pag-total`).
3. **Na API** (ex.: assinatura eletrônica do contrato): `modelos.escolher(req, 'contrato_venda', filial, modelo)` +
   `provedores/venda.carregar(req, codigo)` + `motor.montar(modelo, tipo, dados, titulo)` — o mesmo caminho do render.

Respostas de erro: 403 (sem 017.09/019.08), 404 (registro não visível; sem modelo liberado — a mensagem diz onde
cadastrar), 422 (registro de outro tipo de cad_orca, sem modelo no SAX Web), 409 (base sem o script).

## Importação dos modelos do desktop

`config_impressao` (publico, FORMATO 'H'; tipos OV, PV, C): o texto (latin1, `¤` = `"`, `¥` = `\`; há bancos em que
foi gravado em UTF-8, e `textoDoBanco` usa o UTF-8 quando os bytes são UTF-8 válido) é convertido assim:

- `»XX[nnn]` → variável pela lista do tipo do desktop: **LIST_OUTROS** (C, DV, OC, OV, PC) ou **LIST_OS** (OS, PV, LT)
  — o mesmo código muda de sentido (ex.: S0 = código do solicitante × série do produto). Tabela em
  `importacao_desktop.js` (`COMUNS`, `SO_OUTROS`, `SO_OS`, `SERIES_FIXAS`, `NA_REPETICAO`); rótulos dos 505/490 códigos
  em `marcadores_desktop.json` (tirados do `CadConfigImpressao.dfm`). **Todos os códigos têm tradução** (o teste do
  jest confere): os que o desktop imprime em branco nos documentos de venda (»S0/»S1 na LIST_OUTROS, »XJK do pedido de
  compra) saem do modelo com um aviso (`EM_BRANCO`).
- linha só com `»»[PROD]` / `[SERV]` / `[PARC]` / `[GRAD]` / `[CONT]` / `[SOCIO]` / `[VEND]` / `[SUBP]` / `[PARCS]` →
  `data-repetir` no `<tr>` da linha seguinte (ou um `<div>` em volta). `»»[PROD]` + linha + `»»[COMP]` + linha vira o
  produto com a composição dentro (`<tbody data-repetir="itens">` e `data-repetir="composicao"`), como o check-list com
  os itens; `»»[COMP]` sem a linha do produto antes fica para revisar.
- ordem de produção (TIPO_DOC PR): os códigos são os do `ImprimirProducaoConf` (`u_consultaOrdemProducao.pas`), numa tabela
  só dela (`SO_PR`, `REPETICOES_PR`, `NA_REPETICAO_PR`), porque o mesmo código tem outro sentido nas demais listas. A
  repetição aceita `»[COMP]` ou `»»[COMP]` em qualquer ponto da linha; `[PROD]` e `[USUA]` não repetem (a linha só perde
  o marcador). Custos do processo, tributos e previsões, que o desktop imprime em branco, saem com aviso.
- séries de posição fixa do desktop (`ProxCampo`): »Q00–»Q39 → `classificacao_fixa.p01_codigo`... (10 classificações
  fiscais), »V00–»V47 → `parcela_fixa.p01_*` (12 parcelas), »W15–»W62 → `parcela_servico_fixa.p01_*`.
- ordem de serviço (LIST_OS): »R0–»R9, »S0–»S2, »T1, »T10–»T16, técnico »ZZ/»YY/»WW e »AA0 viram `os.*`/`equipamento.*`;
  »F4/»N9 viram `os.defeito`/`os.solucao`; `»»[CHEC]` vira `data-repetir="checklists"` (»S3, »S4, »Q9) e
  `»»[CHEC]` + linha + `»»[ITEN]` + linha, o check-list com uma linha por item; »T2 é o lote do produto locado; »Ê3
  fora da linha do produto é o código do responsável pela coleta. Na devolução e nos tipos sem check-list, os
  marcadores e a repetição da OS ficam para revisar;
- `<img src="logo.jpg">` → `{{empresa.logo}}`; tabela sem `BORDER` ganha `doc-sem-borda`; largura fixa `[010]` é
  ignorada (aviso).
- o que não tem equivalente vira `doc-revisar` (amarelo, não sai no documento) e volta em `pendentes`.

Os dados dessas variáveis (veículo, vendedores do documento, endereço do vendedor e de quem imprime, unidades 1/2/3 e
de menor fator, custos, preço de tabela, ICMS, garantia, lotes, referências, pesos, edição de periódico, composição e
subprodutos, parcelas de serviço, séries fixas e totais) vêm de `provedores/venda_extras.js`, com as mesmas consultas
de `uFuncoesImpressaoOrcamento.pas`. Cada consulta é isolada (uma coluna ou tabela que falta numa base só deixa aquela
variável em branco) e a foto do produto e o estoque real só são lidos quando o modelo usa `item.foto` /
`item.estoque_real` (`completar` no `render` e na `previa`).

Nos 9 modelos HTML da base de testes (2 OC, 1 OV, 5 PC, 1 PV): 398 marcadores traduzidos e 16 para revisar
(código de barras, identificação 1, "aprovado" do item/serviço, grupo do serviço, ICMS-ST unitário, total unitário +
tributos, estoque e código do setor). A base de testes não tem modelo HTML de OS nem de devolução: a tradução da OS
foi conferida com o modelo de OS do demo (24 traduzidos, 2 para revisar: »T2 e »»[ITEN]) e com o teste do jest. Rodar localmente: `MODELOS_DESKTOP_DIR=<pasta com os .html> npx jest test/geral/documento_modelo`.

## Dompdf: o que o editor oferece e o PDF reproduz

Negrito, itálico, sublinhado, tamanho e cor da fonte, alinhamento, listas, tabelas (larguras, bordas, cor de fundo),
imagens embutidas, quebra de página, cabeçalho e rodapé repetidos (`position: fixed` na margem) e "Página X de Y".
Fonte única DejaVu Sans (acentos e símbolos); sem flexbox/grid, sem imagens externas.
