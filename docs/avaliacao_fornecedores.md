# Avaliação de fornecedores (IQF)

Compras > **Avaliação de fornecedores**: nota de 0 a 100 (IQF) e classe A/B/C/D de cada fornecedor, calculadas sem
digitação a partir do que o SAX já grava, para apoiar a escolha na cotação. **Recurso opcional**, ligado pelo parâmetro
do sistema "Usar a avaliação de fornecedores". Decisões: `saxweb-ia/decisoes/compras/avaliacao_fornecedores.md`.

## Etapas

| Etapa | Conteúdo | Situação |
|---|---|---|
| 1 | Parametrização, registro por recebimento, cálculo mensal, painel com prévia | API pronta (13/11/2026) |
| 2 | Ocorrências (1030), notas manuais, previsão obrigatória e justificativa de atraso (1029.04) | pendente |
| 3 | Homologação e documentos no fornecedor, avisos de vencimento | pendente (tabelas criadas) |
| 4 | Selo e nota ponderada na cotação, no orçamento e no aplicativo; bloqueio C/D (1029.05/06) | pendente (`regras.notaCotacao` pronta) |
| 5 | Scorecard em PDF | pendente |

## Como a nota é calculada (`services/compras/avaliacao_fornecedor/regras.js`)

Por fornecedor e **categoria de compra** (grupo do produto/serviço → categoria; sem ligação, a categoria padrão), numa
janela móvel (padrão 12 meses, nunca antes da data de início), com os recebimentos dos últimos 3 meses pesando mais:

| Critério | Cálculo |
|---|---|
| Prazo / OTIF | média das notas de OTD (% no prazo) e OTIF (% no prazo e completo), pelas faixas. Entrega = fim da conferência do recebimento ou entrada da nota; no prazo = atraso ≤ tolerância ou atraso justificado como da empresa; recebimento sem previsão válida não conta |
| Qualidade | nota da aceitação (100 × (1 − devolvido ÷ recebido)) menos pontos por avaria da conferência, reclamação e não conformidade (por gravidade) |
| Preço | preço pago em % da referência (média das cotações de 12 meses; sem cotação, o último preço pago a outro fornecedor), nota pela faixa, média ponderada pelo valor |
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

Telas registradas em `TELAS` de `filtro_salvo.js` e `grid_preferencia.js` como `avaliacao_fornecedor`.

## Parâmetros do sistema (`principal.parametros_web`, assunto "Compras: avaliação de fornecedores")

`avaliacao_fornecedor_ativa`, `avaliacao_fornecedor_inicio`, `avaliacao_fornecedor_janela_meses`,
`avaliacao_fornecedor_peso_recentes`, `avaliacao_fornecedor_minimo`, `compra_previsao_entrega_obrigatoria`,
`compra_tolerancia_atraso_dias`, `avaliacao_nota_atendimento_obrigatoria`, `avaliacao_nota_conformidade_obrigatoria`,
`avaliacao_bloquear_classe_c`, `avaliacao_bloquear_classe_d`, `avaliacao_peso_preco_cotacao`.
