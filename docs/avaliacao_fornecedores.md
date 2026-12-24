# Avaliação de fornecedores (IQF)

Compras > **Avaliação de fornecedores**: nota de 0 a 100 (IQF) e classe A/B/C/D de cada fornecedor, calculadas sem
digitação a partir do que o SAX já grava, para apoiar a escolha na cotação. **Recurso opcional**, ligado pelo parâmetro
do sistema "Usar a avaliação de fornecedores". Decisões: `saxweb-ia/decisoes/compras/avaliacao_fornecedores.md`.

## Etapas

| Etapa | Conteúdo | Situação |
|---|---|---|
| 1 | Parametrização, registro por recebimento, cálculo mensal, painel com prévia | enviada (13/11/2026) |
| 2 | Ocorrências (1030), notas manuais, previsão obrigatória e justificativa de atraso (1029.04) | pronta (14/11/2026) |
| 3 | Homologação e documentos no fornecedor, avisos de vencimento | pronta (14/11/2026) |
| 4 | Selo e nota ponderada na cotação, no orçamento e no aplicativo; regras de compra (homologação, C/D 1029.05/06) | pronta (14/11/2026) |
| 5 | Scorecard em PDF (SAX Web, 1029.02) | pronto (14/11/2026) |

### Etapa 2 — ocorrências, notas, previsão e atraso

- **Ocorrências** (`/fornecedor_ocorrencia`, 1030): reclamação e não conformidade descontam pontos da qualidade (faixa
  `penalidade`); não conformidade gravíssima e fraude são eliminatórias; elogio e auditoria não mudam a nota. Gravar ou
  excluir recalcula o fornecedor (`calculo.recalcularFornecedor`, do mês da ocorrência até o corrente).
  Encerrar pede o resultado do plano de ação, gravado em `RESULTADO` (`script_fornecedor_ocorrencia_resultado.sql`,
  desktop 4.3.0.8); reabrir mantém o resultado, que pode ser revisto no próximo encerramento.
- **Prévia e Mais ações das ocorrências** (24/12/2026, 10 decisões): clique na linha abre a prévia; encerrar e reabrir
  também pela listagem (1030.06); "Imprimir ocorrência" em PDF com espaço para assinaturas (1030.05); sem envio por
  e-mail por enquanto. Pedido e nota de empresa não liberada aparecem só com um aviso, e a gravação recusa um vínculo novo
  com eles (o vínculo já gravado é mantido). Sem mudança de banco nem de permissões.
- **Notas manuais** (`services/compras/avaliacao_fornecedor/notas.js`): 1 a 5, uma por pedido, tipo e usuário.
  Atendimento (A) ao finalizar o orçamento (`nota_atendimento` no corpo de `/orcamentos_compra/:id/finalizar`) ou em
  "Avaliar o fornecedor" do pedido; conformidade da entrega (C) ao encerrar a conferência do recebimento
  (`nota_conformidade` no `PUT /conferencia_recebimento/:id`, web e aplicativo). Obrigatórias pelos parâmetros (422 com
  `campo`); notas 1 e 2 obrigatórias pedem comentário. `GET /conferencia_recebimento/:id` devolve `nota_conformidade`
  (ativa, obrigatória, pergunta).
- **Previsão obrigatória** (parâmetro `compra_previsao_entrega_obrigatoria`, com a avaliação ligada): finalizar o
  orçamento e gravar os dados do pedido exigem previsão depois do dia do pedido (422).
- **Justificativa de atraso** (1029.04): `PUT /avaliacao_fornecedor/pedido/:pedido/justificativa` marca o pedido inteiro
  como atraso causado pela empresa (conta no prazo) ou retira; fica na auditoria e recalcula o fornecedor.

### Etapa 3 — homologação e documentos (`/fornecedor_homologacao`)

Situação E/H/R e criticidade (002.03 para alterar; 002.01 ou 1029.01 para ver). Documentos exigidos = os ligados às
categorias de compra que o fornecedor atende (grupos dos produtos/serviços dos orçamentos e pedidos dos últimos 24
meses). Homologar (H) exige os exigidos entregues e em dia (422 com a lista); reprovar exige o motivo. O arquivo (PDF,
JPG ou PNG, até 5 MB) fica em `principal.anexos_fornecedor` (gravado no banco, `TIPO_ARMAZENAMENTO = 'BANCO'`), para
aparecer nos anexos do cadastro do fornecedor no desktop (o desktop abre PDF só por caminho de arquivo; as imagens
abrem). `fornecedor_documento.CAMINHO_ARQUIVO` = `anexos_fornecedor:<ID_ANEXO>`. Às 07:15 o cron avisa no sino (quem
tem 1029.01) os documentos que vencem dentro dos dias de aviso do tipo ou venceram — um aviso por documento e situação.

### Etapa 4 — selo, nota da cotação e regras de compra (`services/compras/avaliacao_fornecedor/selo.js`)

- Selo = classe e IQF do mês mais recente calculado (geral): `GET /orcamentos_compra` (`avaliacao_classe`,
  `avaliacao_iqf`), `GET /orcamentos_compra/:id` e `/:id/resumo` (`avaliacao_fornecedor`: selo e avisos do que vai
  impedir a finalização), `GET /cotacoes_compra/:id` (`avaliacao`: selo por fornecedor e `notas`).
- Nota da cotação (decisão 12): no item, o menor custo líquido do mapa (desconto e IPI) vale 100; nota = peso do preço
  (parâmetro, padrão 60%) × nota do preço + o restante × IQF. Fornecedor sem avaliação ou em observação: IQF neutro = mínimo da
  classe B (decisão de 14/11/2026), para não ficar acima de um fornecedor bem avaliado só pelo preço.
- Ao finalizar o orçamento (`regrasDaCompra`): categoria que não aceita fornecedor sem homologação → só fornecedor H
  (409); classe D com o bloqueio ligado → 403 sem 1029.05, 422 `campo: justificativa_classe_d` sem justificativa; classe
  C com a aprovação ligada → 403 sem 1029.06. A classe e a justificativa ficam na auditoria do orçamento.

### Etapa 5 — scorecard (SAX Web)

`purchase/supplier_rating/scorecard/:fornecedor?periodo=` (1029.02): PDF com o cabeçalho padrão, IQF e classe, "como
foi calculado" por categoria, indicadores, evolução, recebimentos da janela (até 25), ocorrências e homologação.

## Como a nota é calculada (`services/compras/avaliacao_fornecedor/regras.js`)

Por fornecedor e **categoria de compra** (grupo do produto/serviço → categoria; sem ligação, a categoria padrão), numa
janela móvel (padrão 12 meses, nunca antes da data de início), com os recebimentos dos últimos 3 meses pesando mais:

| Critério | Cálculo |
|---|---|
| Prazo / OTIF | média das notas de OTD (% no prazo) e OTIF (% no prazo e completo), pelas faixas. Entrega = fim da conferência do recebimento ou entrada da nota; no prazo = atraso ≤ tolerância ou atraso justificado como da empresa; recebimento sem previsão válida não conta |
| Qualidade | nota da aceitação (100 × (1 − devolvido ÷ recebido)) menos pontos por avaria da conferência, reclamação e não conformidade (por gravidade) |
| Preço | preço pago (líquido do desconto da nota) em % da referência (média das cotações de 12 meses, já com o desconto cotado; sem cotação, o último preço líquido pago a outro fornecedor), nota pela faixa, média ponderada pelo valor |
| Atendimento | média das notas manuais 1–5 de quem compra (etapa 2) |
| Conformidade | % de recebimentos sem divergência com o pedido (preço > 1%, quantidade acima, item fora do pedido) pela faixa, com a média das notas manuais de quem recebe |

IQF = Σ nota × peso ÷ Σ pesos dos critérios **com dados** (sem dado, o peso se redistribui). Classe pelas faixas
(A ≥ 85, B ≥ 70, C ≥ 50, D). Abaixo do mínimo de recebimentos (padrão 5): "em observação", sem classe. Fraude ou não
conformidade gravíssima na janela: classe D. O `DETALHE` de cada período guarda a conta (pesos efetivos, contribuição,
indicadores, penalidades) para a tela mostrar "como foi calculado". Geral (categoria 0) = média dos IQF das categorias
ponderada pelos recebimentos.

## Tabelas (`scripts_banco/script_avaliacao_fornecedores.sql`)

`fornecedor_avaliacao_categoria`, `_categoria_grupo`, `_faixa`, `_documento`, `_documento_categoria`,
`fornecedor_homologacao`, `fornecedor_documento`, `fornecedor_avaliacao_item` (um por pedido × categoria),
`fornecedor_avaliacao_nota`, `fornecedor_ocorrencia`, `fornecedor_avaliacao_periodo` (por fornecedor, categoria e mês).
Permissões 1029 (painel), 1030 (ocorrências) e 1031 (parametrização).

## Rotinas (`services/compras/avaliacao_fornecedor/cron.js`)

A cada 10 minutos: coleta os pedidos com nota cadastrada ou conferência encerrada na última hora (inclusive notas do SAX
desktop) e recalcula o mês corrente desses fornecedores. Às 02:30: recalcula o mês de todos; no dia 1 fecha o mês
anterior. "Recalcular" no painel (1029.03) refaz tudo desde o início, em segundo plano, com aviso no sino. Medido na
engepad em 13/11/2026: coleta de 3.821 pedidos em 53 s; cálculo de 273 fornecedores em 0,6 s.

## Endpoints

| Método | Rota | Permissão | O quê |
|---|---|---|---|
| GET | `/avaliacao_fornecedor` | 1029.01 (export 1029.02) | painel: `periodo`, `categoria`, `texto`, `classe`, `avancado`, `colunas`, `ordem`, `offset`, `limit`, `somente_total`; responde `ativa` |
| GET | `/avaliacao_fornecedor/filtros` | — | catálogo do filtro avançado |
| GET | `/avaliacao_fornecedor/situacao` | 1029.01 | ligada, início, categorias, classes, períodos calculados, permissões |
| GET | `/avaliacao_fornecedor/:fornecedor/resumo?periodo=` | 1029.01 | prévia: geral + categorias com `detalhe`, evolução 12 meses, últimos recebimentos, homologação |
| GET | `/avaliacao_fornecedor/:fornecedor/recebimentos` | 1029.01 | recebimentos avaliados (até 500) |
| POST | `/avaliacao_fornecedor/recalcular` | 1029.03 | recálculo em segundo plano (202) |
| GET | `/avaliacao_fornecedor_parametros` | 1031.01 | categorias, faixas, penalidades, classes, documentos, grupos, parâmetros |
| PUT | `/avaliacao_fornecedor_parametros/categorias` | 1031.02 | lista completa (422 validação; 409 categoria com recebimentos) |
| PUT | `/avaliacao_fornecedor_parametros/faixas` | 1031.02 | faixas, penalidades e classes |
| PUT | `/avaliacao_fornecedor_parametros/documentos` | 1031.02 | documentos (409 se entregue por fornecedor) |
| GET | `/avaliacao_fornecedor/pedido/:pedido/notas` | 028.01/028.09 ou 1029.01 | notas do pedido, se são obrigatórias, quem pode dar |
| PUT | `/avaliacao_fornecedor/pedido/:pedido/notas` | A: 028.01, C: 028.09 (ou 1029.01) | `{ tipo, nota, observacao }` |
| PUT | `/avaliacao_fornecedor/pedido/:pedido/justificativa` | 1029.04 | `{ atraso_empresa: S\|N, justificativa }` |
| GET/PUT | `/fornecedor_homologacao/:fornecedor` | 002.01 ou 1029.01 / 002.03 | homologação |
| POST/PUT/DELETE | `/fornecedor_homologacao/:fornecedor/documentos[/:id]` | 002.03 | documentos (arquivo nos anexos do fornecedor) |
| GET | `/fornecedor_homologacao/:fornecedor/documentos/:id/arquivo` | 002.01 ou 1029.01 | arquivo |
| * | `/fornecedor_ocorrencia` | 1030 | ocorrências (listagem, cadastro, encerrar/reabrir) |
| GET | `/fornecedor_ocorrencia/:id/resumo` | 1030.01 (`imprimir=1`: 1030.05) | prévia: contato (002.01), classe do mês (1029.01), pedido, nota e outras ocorrências |

Telas registradas em `TELAS` de `filtro_salvo.js` e `grid_preferencia.js` como `avaliacao_fornecedor`.

## Parâmetros do sistema (`principal.parametros_web`, assunto "Compras: avaliação de fornecedores")

`avaliacao_fornecedor_ativa`, `avaliacao_fornecedor_inicio`, `avaliacao_fornecedor_janela_meses`,
`avaliacao_fornecedor_peso_recentes`, `avaliacao_fornecedor_minimo`, `compra_previsao_entrega_obrigatoria`,
`compra_tolerancia_atraso_dias`, `avaliacao_nota_atendimento_obrigatoria`, `avaliacao_nota_conformidade_obrigatoria`,
`avaliacao_bloquear_classe_c`, `avaliacao_bloquear_classe_d`, `avaliacao_peso_preco_cotacao`.
