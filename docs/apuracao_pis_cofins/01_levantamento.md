# Apuração do PIS/PASEP e da COFINS no SAX Web — levantamento e decisões

- Data: 12/12/2026
- Pedido: "migre a Apuração PIS/PASEP e COFINS para o saxweb"
- Fontes: desktop `../newsax` (ramo develop), `Forms And Units/CONTABIL/ApuracaoPisPasep.pas` e `.dfm`,
  `Forms And Units/u_menucontabil.pas`, `Resources/Permissoes/PERMISSOES.xml` e `CONTABIL-TREEVIEW.TRV`; banco demo e
  base de testes local consultados só para leitura (sem dados copiados para este documento).
- Situação: decisões aprovadas em 12/12/2026 ("Aprovado, sem chamado: Melhoria interna"), com as opções recomendadas.

## O que o desktop faz

Um único form (`TForm_ApuracaoPisPasep`) atende dois menus de Contábil > Escrita Fiscal > Relatórios
(`u_menucontabil.pas:653-678`): "Apuração PIS/PASEP" (`iTagPis = 3`) e "Apuração COFINS" (`iTagPis = 1`). A tag só troca o
imposto mostrado (CST, alíquota e valor do PIS ou da COFINS; as duas bases aparecem sempre).

- **Filtros** (`.dfm`): empresa (padrão "(Todas)"), período (mês atual; ao sair da data inicial, a final vai para o fim do
  mês), entrada/saída (padrão saída), transações e séries em listas de marcar (as séries se limitam às `SERIE1..5` das
  transações marcadas, `CheckListBoxTransacoesClickCheck`) e ordenar por CFOP ou CST (padrão CST).
- **Dados** (`BuscarDados`, linhas 78-190): `mvto_produtos` + `cad_nf` + `transacoes` + `series` + `mvto_tributos`
  (`PROD_SERV = 'P'`) + `cad_prod`/`class_fiscal`; `series.GERAR = 'S'`, `CANCELADA = 'N'`, sentido por `transacoes.ENT_SAI`;
  saída pela `DATA_EMISSAO`, entrada pela `DATA_SAIDA_ENTRADA`. Só produtos (serviços não entram).
- **Saída** (`RelExcel` e `RelHTML`, linhas 445-923): um item por linha (data, modelo, número, total da nota, total dos
  produtos, chave, produto, descrição, NCM, CFOP, CST, base PIS, base COFINS, alíquota e valor), subtotal por CST ou CFOP e
  total geral.
- **Permissão**: nenhuma conferida; não há item no catálogo para esses menus (a 366 é o Gerador Multifiltros).
- **Parâmetros** (`ZCAD_PARA*`/`ZCAD_EMPR*`): nenhum lido pelo form (só `ZCAD_EMPRRAZAO_SOCIAL` no título do HTML).
- **Menu de contexto / relatórios especiais**: não existem.

### Defeitos do desktop (corrigidos na web)

1. Agrupado por CST, ordena por `CST_PIS, CST_COFINS` mas quebra pelo CST do imposto mostrado: na COFINS, um mesmo CST
   aparece em vários subtotais quando os CSTs dos dois impostos diferem.
2. A alíquota da linha de total vem do registro seguinte.
3. Não filtra `mvto_produtos.TIPO = 'F'`.
4. "(Todas)" inclui empresas que o usuário não tem liberadas.
5. O total dos produtos da nota se repete em cada item.

## Decisões aprovadas (12/12/2026)

1. Uma tela, `accounting/pis_cofins_assessment`, com PIS e COFINS lado a lado (opção a), no molde da Apuração do ICMS.
2. Grid do resumo por CST (par CST do PIS + CST da COFINS) ou por CFOP, com descrição, notas, itens, total dos itens, base,
   alíquota (quando única) e valor de cada imposto e o total geral; o clique abre os itens do grupo. Sem seleção, filtro
   avançado, escolha de colunas e prévia.
3. Filtros: empresa (uma ou todas as liberadas), período (mês atual), saídas/entradas (segmentado, saídas), agrupar por
   CST/CFOP, transações e séries (seleção múltipla; séries limitadas às transações escolhidas).
4. Regras: itens TIPO F, série que gera livro, não canceladas; base do imposto de `mvto_tributos`, sem ela a base combinada
   `BASE_PIS_COFINS`; item com alíquota e sem `mvto_tributos` entra com zero e um aviso com a contagem (sem rateio).
5. Os cinco defeitos acima corrigidos.
6. Só produtos, como o desktop (opção a).
7. Uma direção por vez, sem saldo de créditos e débitos (opção a).
8. Exportação: XLSX (abas Resumo e Itens), CSV dos itens e PDF com os itens por grupo, subtotais, resumo e total geral
   (até 3.000 itens; acima disso o PDF traz só o resumo).
9. Permissão nova 1051 - Apuração de PIS/COFINS (01 Acessar), no catálogo, no `PERMISSOES.xml` e na `CONTABIL-TREEVIEW.TRV`;
   script `scripts_banco/script_apuracao_pis_cofins_permissoes.sql`, versão do desktop 4.4.0.1 (id 3429).
10. Entrega completa: dados fictícios no demo, testes da API e de tela, post da wiki, novidade e artefato.
11. Ramo `tarefa/apuracao-pis-cofins` criado a partir de `tarefa/apuracao-icms-ncm` (opção a); o pull request entra depois
    do merge daquele.

## Pendências

- Serviços (decisão 6) e o saldo de créditos e débitos (decisão 7) ficaram fora desta entrega.
