# Dashboard de metas de vendas (393.06): cálculo na API e tela

Migração do `TFRM_DashboardMetasVendas` do desktop (`VENDAS/forms_consulta/u_dashboardMetasVendas.pas`, menu
Vendas > Faturamento > Dashboard Metas e botão "Dashboard" da consulta de metas). O cadastro de metas (393.01–.05) já
está no SAX Web (`/meta_venda`, tela `general/sales_goals`).

Pedido de 02/12/2026: analisar a migração. Análise aprovada com "corrija tudo" (todos os defeitos abaixo corrigidos) e
liberada a etapa 1 (serviço na API + conferência com o desktop).

## Etapas

1. **API** (enviada em 02/12/2026): `services/vendas/meta_venda/dashboard.js` + `dashboard_regras.js`, rotas `GET /meta_venda/:id/dashboard`
   e `GET /meta_venda/:id/dashboard/notas`, testes (`test/vendas/meta_venda_dashboard.test.js`) e a conferência com o desktop
   (`docs/metas/conferencia_desktop.js`).
2. **Tela** (02/12/2026): `general/sales_goals/dashboard[/<meta>]` no SAX Web (menu Vendas > Dashboard de metas), com
   seletor da meta, empresa, vendedor e visão (vendedores/departamentos), cards, tabela, gráfico acumulado × meta (clique
   na linha para ver um vendedor/departamento), notas que compõem o realizado, exportação XLSX/CSV/PDF, tela cheia e
   celular; "Dashboard da meta" no "Mais ações" das metas. Endpoint `GET /meta_venda/dashboard/metas` para o seletor
   (quem tem só a 393.06 não lista metas pela 393.01). No demo: `demo/dados/metas_vendas.js`.
3. **Dashboard de vendedores** (02/12/2026): `sales/dashboard_sellers` passa a usar `GET /meta_venda/periodo` (abaixo)
   no lugar do `/metas` antigo (marcado como obsoleto) nos números de meta: card Meta, "Realizado da meta" e situação,
   termômetro, linhas do gráfico do mês, gráfico anual (realizado da meta, faltante, teto e a linha do faturamento) e as
   colunas Meta, Realizado da meta e % atingido da tabela. Faturamento, clientes, carteira, pedidos e saldo não mudam.
4. Post da wiki e marcação no artefato da refatoração.

## Como o desktop calcula

- Grade: por empresa + vendedor (só quem tem meta e vendeu): Σ `mvto_produtos.TOTAL` − Σ desconto (− Σ ICMS com
  "Impostos") (− Σ frete com "Impostos" **e** "Fretes") − devoluções (com "Devoluções"); notas de saída não canceladas nem
  denegadas, no período da meta, da empresa da meta, das transações da meta (sem transações: qualquer saída).
- Devoluções: Σ `TOTAL` das notas de transação tipo D **que estão na lista de transações da meta**.
- Gráfico de um vendedor: uma consulta por dia gravando em `metas_analise` (por usuário), meta do dia = valor ÷ dias corridos.
- "Imprimir" sem ação; `relatorioFaturamentoPorMeta.fr3` não é chamado em lugar nenhum.
- Permissões: 393.06 abre; sem 033.17 (Ver faturamentos de outros compradores/vendedores) só o próprio vendedor.

## Defeitos corrigidos

| | Desktop | SAX Web |
|---|---|---|
| D1 | Devoluções só descontam se a transação de devolução estiver na lista da meta; meta sem transações nunca desconta (aguia: 24 de 24 metas) | Desconta as devoluções de venda (entrada, tipo D/P) dos vendedores; com devoluções na lista, só elas. Valor da devolução com a mesma regra da venda (sem o desconto, com impostos/frete conforme a meta) |
| D2 | "Fretes" subtrai o frete, que nem está no total dos itens, e só junto com "Impostos" | "Fretes" soma o frete cobrado ao valor vendido (nenhuma meta das bases medidas usa a opção) |
| D3 | "Impostos" desconta só o ICMS | Desconta os impostos que estão dentro do preço: ICMS, FCP, PIS, COFINS e, nos serviços, ISS. IPI e ST são cobrados por fora do preço e não estão no valor vendido |
| D4 | Serviços ficam de fora | Itens de `mvto_servicos` entram |
| D5 | Vendedor com meta e sem venda não aparece | Aparece com 0%; quem vendeu sem meta aparece à parte (fora do total da meta) |
| D6 | Meta repetida em cada empresa em que o vendedor vendeu (meta de todas as empresas) | Uma linha por vendedor, com o realizado de cada empresa dentro dela |
| D7 | Meta por departamento ignorada | Visão por departamento (realizado = vendedores do departamento) |
| D8 | "(TODAS)" soma empresas não liberadas ao usuário; a empresa escolhida só muda o gráfico | Só empresas liberadas; o filtro vale para tudo; meta de empresa não liberada = 404 |
| D9 | Meta do dia em dias corridos; gráfico de "todos" com meta zero | Dias úteis (segunda a sexta, como o Ranqueamento); série de todos os vendedores com meta, de um vendedor ou de um departamento |
| D10 | Grava `metas_analise` a cada gráfico (6.064 linhas na dp) | Não grava nada (uma consulta agrupada por dia) |
| D11 | Item sem linha em `mvto_tributos` some da venda (INNER JOIN) | Conta (impostos zero) |
| D12 | Sem transações na meta, conta toda saída: remessas, transferências, devolução de compra | Sem transações, só as de venda (tipo V) |
| D13 | Soma itens cancelados | Item cancelado não conta |
| D14 | NFS-e denegada conta | Não conta |

O desconto **não** é descontado em dobro: `mvto_produtos.TOTAL` é o valor bruto do item (`cad_nf.TOTAL_PRODUTOS`) e
`TOTAL_NF = Σ TOTAL − Σ desconto + frete + seguro + outras + IPI + ST + FCP-ST` (conferido em 7.266 notas de 4 bases).

## API

`GET /meta_venda/:id/dashboard?empresa=&vendedor=&serie=vendedor:<código>|departamento:<código>` (393.06)

- `meta`: período, empresa, cálculo, transações (quantidade e se valem para vendas/devoluções), totais das metas.
- `calendario`: dias úteis do período, decorridos (contando hoje), dias para vender (contando hoje), fração, situação A/F/E.
- `vendedores[]` e `departamentos[]`: meta, realizado, percentual, falta, esperado até hoje, projeção para o fim,
  necessário por dia útil, situação (`atingida`, `no_ritmo`, `abaixo`, `nao_atingida`, `futura`, `sem_meta`); vendedores
  com vendas/devoluções (bruto, desconto, frete, impostos, notas, valor) e o realizado por empresa.
- `totais`: dos vendedores com meta, dos departamentos com meta e o geral (todos os vendedores).
- `serie`: um ponto por dia (meta acumulada em dias úteis, realizado do dia e acumulado; sem realizado depois de hoje).
- `empresas`: as liberadas ao usuário (para o filtro); `empresas_limitadas`: o usuário não tem todas as empresas
  liberadas, então o realizado conta só as liberadas (a tela avisa).
- Sem a 033.17: só o próprio vendedor (filtro e série fixos), sem departamentos.

`GET /meta_venda/:id/dashboard/notas?vendedor=&departamento=&dia=&empresa=` (393.06): notas de venda e de devolução que
compõem o realizado (até 2.000), com os valores e o efeito no realizado.

`GET /meta_venda/periodo?ano=&mes=&empresa=&vendedores=1,2|-1&departamento=` (721.01 ou 393.06): metas do Dashboard
de vendedores. A meta de cada vendedor é distribuída pelos dias úteis do período da meta (o mês recebe a parte dos dias
úteis que caem nele; meta de mês cheio não muda; meta só de fim de semana, pelos dias corridos); o realizado segue as regras
de cada meta e só conta quem tem meta nela, no período dela, até hoje. Meta inativa não vale enquanto está em andamento
ou no futuro; depois de encerrada continua no histórico (a dp inativa as metas passadas). Devolve `resumo` do mês (como o do Dashboard de metas, com o esperado até hoje pela meta dos dias úteis já
passados), `vendedores`, `dias` (meta e realizado acumulados), `meses` (meta e realizado de cada mês do ano) e `metas`
do mês. Travas: sem 017.83, 017.13 ou 001.18 só o próprio vendedor; sem 017.83 só o departamento do usuário (quando
ele tem um); empresas liberadas. Regras puras em `periodo_regras.js`, testes em `test/vendas/meta_venda_periodo.test.js`.

`GET /meta_venda/dashboard/metas` (393.06): metas para o seletor da tela (até 300, das empresas liberadas ou de todas;
sem a 033.17, só as que têm meta para o próprio vendedor) e `atual`: a ativa vigente hoje ou, sem ela, a mais recente
já iniciada.

## Conferência com o desktop (02/12/2026, servidor de testes, só leitura)

`node docs/metas/conferencia_desktop.js <base> [ids]`: reproduz a consulta do desktop, roda o serviço novo e classifica
cada item de nota pela primeira regra em que os dois divergem. Nas 12 metas, o desktop reproduzido item a item bate com
a consulta do desktop, o novo reproduzido bate com o serviço e a soma das explicações é igual à diferença, ao centavo.

| Base | Meta | Período | Desktop | Novo | Diferença explicada por |
|---|---|---|---:|---:|---|
| aguia | 24 | out/2026 | 769.329,10 | 829.505,06 | D4 +132.874,08 · D11 +36.960,00 · D3 −69.467,52 · D12 −29.608,25 · D1 −10.582,35 |
| aguia | 23 | set/2026 | 1.129.005,58 | 1.112.315,93 | D4 +141.109,02 · D3 −106.662,19 · D12 −15.984,00 · D1 −35.152,48 |
| aguia | 15 | ago/2026 | 1.071.051,27 | 1.004.732,07 | D4 +33.292,37 · D3 −99.611,56 |
| dp | 68 | nov/2026 | 4.265.009,28 | 4.265.272,92 | D1 +263,64 |
| dp | 67 | out/2026 | 4.702.250,01 | 4.702.746,02 | D1 +496,01 |
| dp | 66 | set/2026 | 4.764.603,82 | 4.764.845,09 | D1 +241,27 |
| zangraf_xkey | 9 | nov/2026 | 123.075,51 | 128.826,16 | D4 +5.750,65 |
| zangraf_xkey | 8 | out/2026 | 799.654,85 | 818.276,30 | D4 +20.948,99 · D12 −2.339,54 · D11 +12,00 |
| zangraf_xkey | 7 | set/2026 | 821.002,73 | 823.385,83 | D4 +3.981,64 · D12 −1.649,54 · D11 +51,00 |
| faprint | 42 | jun/2026 | 736.170,50 | 918.356,38 | D11 +198.378,96 · D1 −15.541,08 · D12 −652,00 |
| faprint | 41 | mai/2026 | 754.415,05 | 931.785,74 | D11 +187.174,30 · D1 −9.778,61 · D12 −25,00 |
| faprint | 40 | abr/2026 | 694.946,63 | 835.637,46 | D11 +158.390,80 · D1 −16.863,67 · D12 −836,30 |

Outros achados da conferência:
- D6: o desktop mostrava meta repetida de R$ 450 mil e R$ 900 mil (aguia, metas 24 e 15), R$ 5,06 milhões (dp) e
  R$ 1,27 milhão (faprint, meta 40).
- D5: na dp, 37 vendedores com meta e só 29 na grade do desktop (os outros não venderam).
- Na dp (metas com transações), a diferença das devoluções (D1) é o desconto: o desktop desconta o total bruto da
  devolução; o novo, o valor líquido.
- Tempo (dp, novembro, 39 vendedores): dashboard em ~0,5 s, notas de um vendedor em ~0,8 s; a soma das notas do vendedor
  é igual ao realizado dele.

## Banco

Nenhuma mudança. Chaves e índices de `metas_vendedor` (único vendedor + meta) e `metas_transacao` (único transação +
empresa + meta) conferidos na dp; sem órfãos nem repetidos. `metas_analise` continua só para o desktop.

## Desktop

Não alterado (só consulta, será descontinuado): o dashboard do desktop continua com os defeitos acima, então os números
do SAX Web e do desktop ficam diferentes nas bases medidas. Explicar no post da wiki.

## Conferência do Dashboard de vendedores (02/12/2026, servidor de testes, só leitura)

`node docs/metas/conferencia_periodo.js <base> <ano> [meses]` compara o painel antigo (meta = toda meta que toca o mês,
inteira; realizado = TOTAL_NF das notas de cliente das transações com GERAR_BI, de todos os vendedores) com o novo.

| Base | Mês | Meta antes | Meta depois | Realizado antes | Realizado depois | % antes | % depois |
|---|---|---|---|---|---|---|---|
| aguia | set/2026 | 1.750.000,00 | 1.750.000,00 | 4.114.139,53 | 1.112.315,93 | 235,1% | 63,6% |
| aguia | out/2026 | 1.750.000,00 | 1.750.000,00 | 3.696.231,39 | 829.505,06 | 211,2% | 47,4% |
| dp | set/2026 | 5.550.008,00 | 5.550.008,00 | 6.372.138,21 | 4.764.845,09 | 114,8% | 85,9% |
| dp | out/2026 | 5.210.008,00 | 5.210.008,00 | 6.040.553,10 | 4.702.746,02 | 115,9% | 90,3% |
| dp | nov/2026 | 5.210.008,00 | 5.210.008,00 | 4.873.741,49 | 4.265.272,92 | 93,5% | 81,9% |
| zangraf_xkey | set/2026 | 1.682.000,00 | 1.682.000,00 | 1.260.949,38 | 823.385,83 | 75,0% | 49,0% |
| zangraf_xkey | out/2026 | 1.682.000,00 | 1.682.000,00 | 1.262.131,43 | 818.276,30 | 75,0% | 48,6% |
| faprint | abr/2026 | 835.000,00 | 835.000,00 | 899.001,07 | 835.637,46 | 107,7% | 100,1% |

- Meta: igual nas quatro bases, porque todas cadastram metas de mês cheio; a diferença aparece só em meta que cruza meses.
- Realizado depois: o mesmo do Dashboard de metas (tabela acima, ao centavo). A queda vem sobretudo de o painel antigo somar
  todos os vendedores, com ou sem meta (aguia, out/2026: R$ 2.770.841,52 de 288 notas de vendedores sem meta contra
  R$ 925.389,87 de quem tem meta), e o TOTAL_NF (IPI, ST e frete); depois, as regras D1–D14.
- faprint tem metas de R$ 1.765,00 (mai/2026) e R$ 975,00 (jun/2026): parece erro de digitação no cadastro (% acima de 50.000%).
- Tempo do serviço: 0,3 a 1,9 s (ano inteiro + mês).

