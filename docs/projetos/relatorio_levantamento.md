# Relatório de projetos no SAX Web — levantamento e proposta

Data: 21/11/2026. **Este documento só levanta e propõe.** Nada foi alterado em código, banco ou desktop.

Pedido: criar no SAX Web a tela "Relatório de projetos" do desktop (artefato "Refatoração SAX Web": `projetos/d017` "Relatorio de Projetos", form `TFRM_RelProjetos`; e dizer se `d018` "Relatório Financeiro", `TFrmRelatorioProjetos`, vai junto).

Fontes:
- Desktop: `../newsax` (o ramo em uso na leitura era `tarefa/separacao-trava`; `git diff develop` nas pastas `PROJETO` e `RELATORIO/arquivos_de_relatorio` não mostra diferença). Arquivos latin1; as linhas citadas são as do arquivo original. Nos `.fr3`, "script l. N" é a linha dentro do `ScriptText` do relatório.
- Relatórios FastReport: `../newsax/Forms And Units/RELATORIO/arquivos_de_relatorio/*.fr3`. **O desktop carrega o `.fr3` do banco** (`publico.relatorio.ARQUIVO`, procurado por `NOME_DO_ARQUIVO`, `PDV/u_dm_fastreport.pas` 426), não do disco: na engepad o `relatorioDeProjetos.fr3` gravado é a versão "V.06" (o repositório tem a "V.08", que só acrescenta o texto dos filtros no cabeçalho e os rótulos "Total pagamentos/recebimentos").
- Banco: `engepad_*` no MySQL local (contêiner `mysql56`, porta 3307), só leitura e contagens; nenhum dado de cliente copiado.
- Permissões: `../newsax/Resources/Permissoes/PERMISSOES.xml` (CP850), `saxweb-ia/registro/permissoes.md`.
- Levantamento e decisões anteriores do cadastro: [levantamento.md](levantamento.md), [decisoes.md](decisoes.md) (decisão 18: relatório do projeto em PDF na etapa seguinte; 23: Relatório financeiro fora).

---

## 0. Resumo

- O "Relatório de projetos" do desktop é **o relatório de UM projeto** (não é uma listagem): cabeçalho do projeto e, conforme as caixas marcadas, interessados, equipe de vendas, atividades com os títulos de cada uma, lançamentos (pagar/receber) sem atividade, rede/grupo de clientes, grupo de produtos com estoque, relação de vendas (orçamento × nota fiscal) com produtos e composição, resumo da composição, resumo previsto × realizado e resumo financeiro. Só PDF (a visualização do FastReport); o botão Excel existe mas está oculto.
- Abre de dois lugares: menu Projetos > **Relatório de Projetos** (`u_menuprojetos.pas` 259-268, abre com o projeto 0 — é preciso buscar um) e o botão **Imprimir** da consulta de projetos (`u_consultaprojeto.pas` 858-866, já com o projeto da linha). O Imprimir da consulta também lista os **relatórios especiais** cadastrados para a tela (na engepad: "Relatório de Projetos Realizados", `projetosRealizados.fr3`).
- **Nenhuma permissão é conferida** (nem no form, nem no menu, nem nos relatórios especiais). A web já tem a função **1023.05 - Relatórios** em Projetos (obras), ainda sem uso.
- **Muitos defeitos no desktop** (seção 1.6): resumo financeiro com "a pagar" sempre zero, totais tirados só da última atividade, previsto × realizado com o realizado comentado, filtro "Pendentes" das atividades com SQL quebrado, estoque do grupo de produtos sempre vazio quando aberto pelo menu, nenhuma restrição por empresa. A proposta é **refazer as contas**, não copiar o FastReport.
- **"Relatório Financeiro" (d018) é outro relatório** (resultado faturamento × despesa de vários projetos por período, com rateio e plano financeiro) e já está marcado como **"fora"** no artefato. Recomendação: **tratar separado** (seção 1.5).
- **Reaproveitamento grande na web**: `projeto_resumo.js` já calcula pagar/receber/vendas/atividades com filiais e visibilidade de cada tela; `Exportacao::pdf()` aceita um corpo próprio no modelo `relatorio_pdf.php` (como a OP do PPCP e a ficha do contrato de administração); o segundo plano com notificação já existe (`Clients::relatorioAgendar/relatorioProcessar`).

---

## 1. Desktop

### 1.1 Form `TFrm_RelProjetos` (`Forms And Units/PROJETO/forms_relatorio/u_relprojetos.pas` / `.dfm`)

Título "Relatório de projetos" (dfm 5). Campos e opções (dfm 30-425; valores iniciais entre parênteses):

| Grupo | Opção | dfm | Variável enviada ao `.fr3` |
|---|---|---|---|
| — | Selecione um projeto (código + busca `TFRM_PesquisaProjeto`) | 269-370 | `codigoProjeto`, `ID_PROJETO` |
| — | Forma de exibição do nome do cliente/fornecedor: Razão social (padrão), Fantasia, Razão/Fantasia, Fantasia/Razão | 254-267 | `ComboBoxClienteFornecedor` |
| — | Filtrar por data de lançamento: de (vazio) até (hoje); ao sair da data inicial, a final vira o fim do mês | 381-425; pas 199-211, 230-236 | `dtDataInicial`, `dtDataFinal` |
| — | "modelo 2" | 372-379 (**`Visible = False`**) | troca para `relatorioProjetoModelo2.fr3` (pas 178-181) |
| Projeto | Imprimir lista de atividades (não) | 44-51 | `checkImprimirAtividades` |
| Projeto | Situação atividades: Pendentes / Pagos-Recebidos / Todos (Todos) — só habilitado com a lista de atividades | 100-133; pas 189-192 | `rbPendentesAtiv`, `rbRecebidosAtiv`, `rbTodosAtiv` |
| Projeto | Detalhar atividades (sim) | 64-70 | `CheckDetalharAtividades` |
| Projeto | Imprimir lançamentos sem atividades (sim) | 53-59 | `ckbLancamentos` |
| Projeto | Situação lançamentos: Pendentes / Pagos-Recebidos / Todos (Todos) | 135-167; pas 194-197 | `rbPendentes`, `rbRecebidos`, `rbTodos` |
| Projeto | Imprimir interessados (sim) | 74-80 | `CheckImprimirInteressados` |
| Projeto | Imprimir rede/grupo de clientes (não) | 84-89 | `cbxImprimirGrupoClientes` |
| Projeto | Imprimir grupo de produtos (não) | 92-97 | `cbxImprimirGrupoProdutos` |
| Vendas | Imprimir equipe de vendas (sim) | 177-183 | `CheckImprimirEquipeVendas` |
| Vendas | Imprimir resumo de vendas (sim) — **sem efeito** (a linha que o usa está comentada, script l. 14) | 187-193 | `CheckImprimirResumoVendas` |
| Vendas | Imprimir relação de vendas (sim) | 197-203 | `CheckImprimirRelacaoVendas` |
| Vendas | Imprimir produtos (não) → habilita "Composição dos produtos" (não) | 207-222; pas 184-187 | `cbxImprimirProdutos`, `cbxImprimirComposicao` |
| Financeiro | Imprimir resumo previsto/realizado (sim) | 233-239 | `cbxImprimirPrevistoRealizado` |
| Financeiro | Imprimir resumo financeiro (sim) — **sem efeito**, a seção sai sempre (script l. 17 comentada) | 243-249 | `cbxImprimirResumoFinanceiro` |
| Rodapé | Visualizar, Fechar; **Excel oculto** (`Visible = False`, sem `OnClick`) | 427-581 | — |

Também envia `Filial` = empresa selecionada no desktop (pas 168-169), usada **só** para o nome/CNPJ no cabeçalho. Não lê parâmetro `ZCAD_PARA*`/`ZCAD_EMPR*` (nenhum no `.pas`). Não confere permissão.

### 1.2 Modelo `relatorioDeProjetos.fr3` (V.08 no repositório; V.06 no banco da engepad) — "Relatório de resumo de projetos"

Cabeçalho de página: "RELATÓRIO DE RESUMO DE PROJETOS", razão social e CNPJ da empresa, data, página x de y, filtros (projeto e período). Rodapé "Relatório de Resumo de Projetos V.08". Bandas, na ordem:

| Seção | Consulta (dataset) | Campos impressos | Quebra / totais | Mostrada quando |
|---|---|---|---|---|
| Projeto | `Projetos`: `projeto` + `cad_clie` (cliente) + `cad_vend` (responsável) + `redes_grupos` + `cad_pgru`, `WHERE ID_PROJETO = :codigoProjeto` | Nome; observações (`OBS_DESCRICAO`); prazos estimados e reais (início/fim); responsável (código/nome); cliente (código/razão social); qtde estimada de clientes; faturamento estimado; grupo de clientes; grupo de produtos | um registro | sempre |
| Interessados | `Interessados`: `projeto_interessado` + `cad_vend` | Nome, telefone, e-mail | — | Imprimir interessados |
| Equipe de vendas | `EquipeVendas`: `comis_orca` + `cad_orca` (do projeto) + `cad_vend` | Vendedor (código/nome), comissão | **uma linha por comissão de cada orçamento** (o vendedor repete; o rodapé não tem total) | Imprimir equipe de vendas |
| Atividades | `Atividades` (script l. 163-189): `projeto_atividades` com subconsultas da soma de `VALOR_PAGO` em `ct_receb`/`ct_pagar` da atividade, na situação e período escolhidos; **só atividades com entrada ou saída > 0** | Atividade (código/descrição), previsto receita (`RECEBIMENTO_ESTIMADO`), previsto despesa (`CUSTO_ESTIMADO`), entrada, saída, saldo | rodapé "Total da atividade" | Imprimir lista de atividades |
| ↳ Recebimentos da atividade | `RecebimentosAtividades` (script l. 192-199): `ct_receb` por `ID_ATIVIDADE` | Lançamento, documento, cliente (código/nome), valor, valor pago, data do pagamento | por atividade | Detalhar atividades |
| ↳ Pagamentos da atividade | `PagamentosAtividades` (script l. 201-208): `ct_pagar` por `ID_ATIVIDADE` | Lançamento, documento, fornecedor (código/fantasia), valor, valor pago, data do pagamento | por atividade | Detalhar atividades |
| Pagamentos sem atividade | `Pagamentos` (script l. 210-216): `ct_pagar` do projeto com `ID_ATIVIDADE` nulo/0 | idem | "Total pagamentos" (valor, pago) | Imprimir lançamentos sem atividades |
| Recebimentos sem atividade | `Recebimentos` (script l. 218-225) | idem (cliente) | "Total recebimentos" | idem |
| Rede/grupo de clientes | `GrupoClientes`: `cad_clie WHERE REDE_GRUPO = grupo do projeto` | Nº da linha, código, nome (na forma escolhida) | — | Imprimir rede/grupo de clientes e o projeto tem grupo |
| Grupo de produtos | `GrupoProdutos`: `cad_prod WHERE GRUPO = grupo do projeto` + estoque atual (`prod_setor` dos setores `EST_ATUAL = 'X'` **do vendedor `<Vendedor_Usuario>`**) | Nº, produto, descrição, estoque atual | — | Imprimir grupo de produtos e o projeto tem grupo |
| Relação de vendas | `OrcaNF`: **todos** os `cad_orca` do projeto (qualquer tipo e situação, inclusive cancelados) + `pedidos_nf`/`cad_nf`/`series` + cliente + vendedor; custo do orçamento = Σ `pro_orca.CUSTO_MEDIO × QUANTIDADE`, custo da NF = Σ `mvto_produtos.CUSTO_MEDIO × QUANTIDADE` | Pedido, cliente (na forma escolhida), vendedor (código-apelido), **orçamento**: data, custo, valor; **faturamento**: NF-série, data, custo, valor; diferença (valor orçado − faturado, só com NF) | agrupado pelo projeto; rodapé "Quantidade de pedidos"; ordem cliente, vendedor | Imprimir relação de vendas |
| ↳ Produtos do pedido | `ProdOrcaNF`: `pro_orca` × `mvto_produtos` da NF (mesmo item/produto) | Produto, qtde/unid/custo/valor orçado × qtde/unid/custo/valor faturado | por pedido | Imprimir produtos |
| ↳ Composição do produto | `CompOrcaNF`: `comp_orca` × `comp_nf` | Seq., subproduto, descrição, unid, qtde orçada × qtde faturada | por item | Composição dos produtos |
| Resumo da composição | `ResumoCompOrca`: soma de `comp_orca`/`comp_nf` por produto e subproduto de todos os pedidos do projeto | Produto; seq., subproduto, unid, qtde orçada, qtde faturada | quebra por produto | Composição dos produtos |
| Resumo previsto/realizado | variáveis do script | Pagamentos: previsto = `custo_estimado` **da atividade corrente** (a última lida), realizado **vazio** (código comentado, script l. 282-292), diferença; Recebimentos: previsto = faturamento estimado do projeto, realizado vazio, diferença | — | Imprimir resumo previsto/realizado |
| Resumo financeiro | variáveis do script (l. 357-409) | Pagamentos: total a pagar, total pago, total despesas; Recebimentos: total a receber, total recebido, total receitas; saldo (vermelho se negativo) | — | **sempre** |

Situações (script l. 66-145, iguais para atividades e lançamentos):
- **Pendentes** — receber: `VALOR_PAGO = 0`, valor maior que o desconto, sem inadimplência, caução ou cartório; pagar: `VALOR_PAGO` 0/nulo, desconto ≠ valor, sem data de pagamento, sem inadimplência.
- **Pagos/Recebidos** — receber: `VALOR_PAGO > 0` (ou quitado por desconto) com data de pagamento; pagar: `VALOR_PAGO > 0` ou desconto = valor com data de pagamento.
- **Todos** — sem condição de situação.
- O período (`DATA_LANCAMENTO entre`) **sempre** é aplicado; com a data inicial vazia vale de 30/12/1899 até a final (hoje, por padrão).

### 1.3 Modelo 2 (`relatorioProjetoModelo2.fr3`, V.01) — oculto

Checkbox oculto no form (dfm 379) e o arquivo **não está** no cadastro de relatórios da engepad. Feito para um cliente (consultas com o banco do cliente fixo no `.fr3`): projeto com esforço/custo/receita estimado × real, vendedor do cliente, observação geral; "Custo financeiro" (pagamentos sem atividade) e "Simulação de fábrica" (recebimentos sem atividade), **sem as notas modelo 55**, total "Receitas − Despesas" e linhas de assinatura ("Por estarem de comum acordo... Vendedor / Gestor financeiro").

### 1.4 Relatórios especiais (menu do Imprimir da consulta)

- O menu é montado pela consulta padrão a partir de `relatorio_formularios` + `formularios` + `relatorio` com o nome do form (`PEDAGOGICO/forms_padrao/u_consultapadrao.pas` 309-341), **sem permissão**. Para a consulta de projetos, `itemSubMenuImprimirClick` (`u_consultaprojeto.pas` 998-1101) passa as variáveis do resumo da tela (quantidades/médias de vendas, totais pagos/recebidos, usuário, empresa) quando o arquivo é `relatorioDeProjetos.fr3` ou `relatorioProjetosDireitosAutorais.fr3`; para os demais, só empresa, código e descrição do projeto.
- Cadastrados na engepad: `FRM_ConsultaProjeto` → **"Relatório de Projetos Realizados"** (id 19, `projetosRealizados.fr3`); `FRM_ConsultaResumoProjeto` → "Relatório de resumo dos projetos" (id 15, outra tela). Existem ainda no banco, sem vínculo com a tela: "Relatório de Projetos" (13) e "Relatório de Projeto Simulador" (20). Nenhum especial para `FRM_RelProjetos`.
- Outros `.fr3` de projetos no repositório, de clientes específicos e não cadastrados na engepad: `relatorioDeProjetos_tagliari.fr3`, `relatorioDeProjetos_Stanis.fr3`, `relatorioProjetosDireitosAutorais.fr3`, `relatorioProjetoFaturamento.fr3`, `relatorioProjetoSimulador.fr3`.

**"Projetos realizados"** (`projetosRealizados.fr3`, V.02) — é uma **listagem de vários projetos**, para quem usa o simulador (formaturas):
- Diálogo próprio do `.fr3`: data de **cadastro**, **assinatura** ou **evento** (período, padrão hoje a hoje); filtrar por cidade do cliente (lista de cidades); ordem: código, descrição, cidade, data de cadastro.
- Colunas: código, descrição, fantasia do cliente, cidade, UF, data de cadastro, data de assinatura, data do evento, representante, faturamento estimado, custo estimado (Σ `CUSTO_ESTIMADO` das atividades, crédito positivo e débito negativo), qtde de formandos (`QTDE_CLIENTE_ESTIMADO`), qtde de fotos (`projeto_simulador.QTDE_PRODUTO`), valor por formando (custo ÷ formandos), % do faturamento (custo × 100 ÷ faturamento). Rodapé: total de projetos e soma do valor por formando.
- **Defeitos**: os filtros por data de assinatura e de evento usam `P.DATA_ASSINATURA`/`P.DATA_EVENTO`, colunas que não existem em `projeto` (estão em `projeto_simulador`) → erro de SQL; a soma "valor por formando" soma médias.
- Na engepad: 0 simuladores, nenhum projeto com qtde de clientes estimada e atividades sem custo estimado — o relatório sai vazio de números.

### 1.5 "Relatório Financeiro" (`TFrmRelatorioProjetos`, `forms_relatorio/u_relatorioprojetos.pas` / `.dfm`) — d018

- Menu Projetos > Relatório Financeiro (`u_menuprojetos.pas` 248-257), sem permissão. Título do form também "Relatório de Projetos".
- Aba "Faturamento x Projetos" — "Relatório Resultado Financeiro" (`relatorioProjetoFinanceiro.fr3`, V.07): empresa (Todas ou uma; com `ZCAD_PARAEXIGIR_EMPRESA = S` abre na `ZCAD_EMPRFILIAL`, pas 394-396), projeto (opcional), período por lançamento/vencimento/pagamento/**competência**, situação (todos/recebidos/pendentes), "Exibir sem projeto", "Listar todos os itens do plano financeiro" (sem ela, só contas com `plano_financeiro.TOTAL_RESULT = 'S'`), "Exibir rateios" (oculto). Uma linha por **projeto ativo**: faturamento (receber), despesa (pagar), resultado; totais. Considera o **rateio** (`ct_rateio.PROJETO_ID`/`mv_conta_rateio`) e ignora títulos agrupados. Botão Excel (OLE) com o mesmo resultado só dos pagos.
- Aba "Projetos": botão Visualizar responde "em desenvolvimento..." e aborta (pas 276-277).
- **Conclusão: é outro relatório** (vários projetos, resultado por período, rateio e plano financeiro) e não reaproveita nada do d017 além da busca de projeto. O artefato já o marca como `situacao: "fora"`. Recomendação: **separado**, numa tarefa própria (ou junto com o "Resumo dos projetos", que é a mesma família "vários projetos × números").

### 1.6 Defeitos do desktop (não copiar)

1. Resumo financeiro: "total a pagar" = `fValorTotalAPagar − fValorTotalAPagar` = **sempre 0** (script l. 366); "total receitas" usa o valor total a receber e "total despesas" só o pago, então o saldo mistura previsto e realizado (l. 371-373).
2. Os totais do resumo vêm do rodapé da **última atividade impressa** (l. 357-386); só quando o projeto não tem atividades eles vêm dos lançamentos sem atividade (l. 393-409). Lançamentos sem atividade nunca somam quando há atividades.
3. Previsto × realizado: o realizado está comentado (l. 282-292) e o previsto de pagamentos é o custo da atividade corrente, não a soma.
4. Atividades "Pendentes": falta a aspa que fecha a data final no filtro de recebimentos (l. 74) → erro de SQL ao escolher Pendentes com a lista de atividades.
5. Atividades: a lista só traz as que têm entrada/saída > 0 com **valor pago**; com "Pendentes" as subconsultas somam `VALOR_PAGO` de títulos pendentes (= 0) → nenhuma atividade aparece.
6. Grupo de produtos aberto pelo menu ou pelo form: `Vendedor_Usuario` não é enviado (pas 107-176) → estoque sempre vazio; só o Imprimir especial da consulta envia o usuário.
7. Relação de vendas com orçamentos cancelados e de qualquer tipo; custo da NF somando `mvto_produtos` de todas as linhas da NF (sem filtrar o tipo de movimento).
8. Equipe de vendas sem agrupar nem totalizar (uma linha por comissão de cada pedido).
9. Nenhuma restrição por empresa nem pelas regras de visibilidade de Vendas, Contas a pagar e Contas a receber.
10. "Imprimir resumo de vendas" e "Imprimir resumo financeiro" não fazem nada.
11. Os `.fr3` guardados no banco podem ser diferentes dos do repositório (engepad: V.06 × V.08).

---

## 2. O que a web já tem e o que reaproveitar

| Peça | Onde | Uso no relatório |
|---|---|---|
| Cadastro de projetos (listagem, prévia, Mais ações) | `app/Controllers/Financial/Projects.php` (rotas `financial/projects*` e `project/projects*`, Routes.php 438-443 e 917-921); `public/dist/js/financial/projects/utils/{listagem,detalhe,acoes}.js` (`acoes.js` linha 8 já diz "O relatório do projeto (Imprimir do desktop) fica para a etapa seguinte") | atalho "Relatório do projeto" no Mais ações, no rodapé da prévia e na visualização; seleção múltipla da grid |
| Permissão 1023.05 (Relatórios) | `PERMISSOES.xml` 3312-3319 (`Relatórios` é a 5ª função), `FINANCEIRO-TREEVIEW.TRV` 28 | permissão do relatório; hoje só a exportação da listagem a usa |
| Números do projeto | `../api/controllers/geral/projeto_resumo.js` (`financeiro`, `vendas`, `atividades`, `PERMISSOES`, blocos `bloqueado` com o caminho) | mesmas regras de pago/aberto, filiais (`filiais.condicao`), visibilidade de contas a pagar (`fornecedor_colaborador`), contas a receber (`acessoRecebimentos`) e vendas (`pedido_venda_parametros.visibilidade`, 017.03/019.03/017.13/019.09); títulos agrupados uma vez |
| Leitura do projeto completo | `GET /projeto/:id` (`controllers/geral/projeto.js`): status, interessados, clientes vinculados, cidades, planejamento, grupos, textos já convertidos de RTF | cabeçalho do relatório |
| PDF com corpo próprio no modelo padrão | `App\Libraries\Exportacao::pdf(..., ['corpo' => $html, 'estilos' => ..., 'total' => 1])` + `app/Views/includes/relatorio_pdf.php` (logo, empresa, emissão, usuário, filtros, páginas) | moldes: `Ppcp/ProductionOrders::relatorio()` (`ppcp/production_orders/relatorio_op.php`) e `Realty/Administration_contracts` (`relatorio_ficha.php`) |
| Página de relatório com opções + segundo plano | `General/Clients::relatorio/relatorioGerar/relatorioAgendar/relatorioProcessar` + `App\Libraries\RelatorioClientes` + `app/Views/general/clients/relatorio.php` + `public/dist/js/general/clients/relatorio.js`; notificações (`Notificacoes`, `ArquivosGerados`) | página "Relatório de projetos" e envio para o sino acima do limite |
| Relatório de vários selecionados com limite | Compras > Orçamentos, "Análise de compras" (`Purchase/Purchase_quotes.php` 56, até 10) | vários projetos selecionados num PDF só |
| Planilha com várias abas | `Exportacao::planilha(arquivo, Spreadsheet)` | XLSX com uma aba por seção |
| Busca de projeto | `helpers/buscas/financeiro.js` (`configBuscaProjeto`, `textoProjeto`) | campo "Projeto" da página |
| Telas de destino | Contas a pagar/receber e Vendas filtráveis por projeto (Mais ações do cadastro) | não muda |

Não existe na web nem na API nenhum mecanismo de "relatórios especiais" (`relatorio_formularios`): o `.fr3` não roda fora do desktop.

---

## 3. Revisão do banco (só o que o relatório lê)

Nenhuma tabela nova nem coluna nova. Medido na engepad local:

| Tabela (banco) | Uso | Índice para o relatório | Volume / medição |
|---|---|---|---|
| `projeto` (publico) | cabeçalho | PK `ID_PROJETO` (+ índices do `script_projetos_cadastro.sql`) | 1.291 projetos; **não tem `FILIAL`** (cadastro compartilhado); 1 com grupo de clientes, 0 com grupo de produtos, 0 com simulador, 1 com faturamento estimado, 2 com observação |
| `projeto_interessado` (publico) | interessados | `IDX_PROJETO_INTERESSADO_PROJETO` ok | 1.321 (44 órfãos e 4 pares repetidos já medidos; a API lê sem repetir) |
| `projeto_atividades` (publico) | atividades | `IDX_PROJETO_ATIVIDADES_PROJETO` ok | 7 atividades; `CUSTO_ESTIMADO` e `RECEBIMENTO_ESTIMADO` **nulos em todas** |
| `ct_pagar` (financeiro) | pagamentos | `ID_PROJETO`, `ID_ATIVIDADE`, `FILIAL`, `DATA_LANCAMENTO` ok | 5.483 títulos com projeto (de 49.388); **máx. 389 por projeto**, média 6; 0 com atividade; 8 com projeto inexistente; 2 empresas |
| `ct_receb` (financeiro) | recebimentos | `ID_PROJETO`, `ID_ATIVIDADE`, `FILIAL`, `DATA_LANCAMENTO` ok | 5.233 com projeto (de 7.255); **máx. 1.342 por projeto**, média 5; 0 com atividade; 7 órfãos |
| `ct_rateio` / `mv_conta_rateio` (financeiro) | só se o relatório considerar rateio (decisão 7) | `ct_rateio` **sem índice em `PROJETO_ID`** (só `PAGAR_ID`, `RECEBER_ID`); `mv_conta_rateio.RATEIO_ID` ok | 152 rateios com projeto, 0 órfãos |
| `cad_orca` (principal) | relação de vendas | `IDX_PROJETO` (`ID_PROJETO`) ok; `PROJETO_SERVICO_ID` sem índice (a API já usa as duas colunas na prévia) | 2.118 orçamentos com projeto (de 2.859) em 871 projetos; **máx. 1.043 por projeto**; 7 órfãos |
| `pro_orca`, `comp_orca`, `pedidos_nf`, `cad_nf`, `mvto_produtos`, `comp_nf`, `series` (principal) | produtos, composição e NF | `pro_orca.ORCAMENTO`, `comp_orca(ORCAMENTO,SEQUENCIA)`, `pedidos_nf.PEDIDO`/`NF`, `mvto_produtos.CHAVE_MVTO`, `comp_nf(CHAVE_MVTO,SEQUENCIA)` ok | máx. **932 itens** de orçamento num projeto |
| `comis_orca` (principal) | equipe de vendas | `INDEX_COMISORCA` (`COD_PED`) ok | 480 comissões em pedidos com projeto |
| `cad_clie` / `redes_grupos`, `cad_prod` / `prod_setor` / `setores` | grupo de clientes / produtos e estoque | `cad_clie.REDE_GRUPO` e `cad_prod.GRUPO`: conferir na implementação se a seção entrar | quase sem uso na engepad |
| `projeto_simulador` (publico) | só "Projetos realizados" | PK | 0 registros |
| `relatorio`, `relatorio_formularios`, `formularios` (publico) | relatórios especiais do desktop | — | ids 13, 15, 19, 20 de projetos; o `.fr3` fica no `ARQUIVO` (longblob) |

Conclusões:
- **Nenhum script de banco é necessário** para o relatório de um projeto: todos os vínculos lidos têm índice. Só se o relatório considerar o rateio (decisão 7) valeria um índice `ct_rateio(PROJETO_ID)` — script só de estrutura, permitido pela resposta 5 do cadastro.
- **Volume**: um único projeto pode passar de **2.700 linhas** (1.342 recebimentos + 389 pagamentos + 1.043 pedidos, e até 932 itens com "produtos"). O PDF desses projetos precisa do segundo plano (decisão 9).
- **Órfãos** (títulos e orçamentos com projeto inexistente): não aparecem (o relatório parte do projeto). Nada a corrigir (resposta 5 do cadastro: nenhum dado alterado).
- A base de teste quase não usa atividades, grupos, simulador nem planejamento: os prints da wiki dependem de dados do demo (`demo/dados/projetos.js` a ampliar).

---

## 4. Decisões (para aprovação)

1. **Escopo e d018.** Recomendação: este trabalho é só o **d017 "Relatório do projeto"** (um projeto por vez, ou vários selecionados). O **d018 "Relatório financeiro"** (resultado faturamento × despesa de vários projetos por período, com rateio e plano financeiro) continua **separado e "fora"**, como está no artefato; se for pedido, entra junto com o "Resumo dos projetos" numa tarefa própria.
2. **Nome.** Desktop: "Relatório de projetos" no menu e "Relatório de resumo de projetos" no PDF. Proposta: **"Relatório do projeto"** no PDF e nos atalhos (é de um projeto) e **"Relatório de projetos"** no menu (página com a escolha do projeto). Alternativa: manter "Relatório de projetos" em tudo.
3. **Onde fica.** Proposta (a): **página própria** `project/projects/relatorio` (e `financial/projects/relatorio`, mesmo controller, como o cadastro), no menu do módulo **Projetos (7)** num grupo novo "Relatórios" (como o desktop: Projetos > Relatório de Projetos), **mais atalhos** no cadastro: Mais ações da linha, rodapé da prévia, botão "Imprimir" na visualização do projeto e ação da seleção múltipla da grid (abrem a página já com o(s) projeto(s)). No **Financeiro** não entra item novo de menu (acessa pela tela de Projetos). (b) Só os atalhos, sem página/menu. (c) Também um item em Financeiro > Relatórios.
4. **Permissão.** Usar a **1023.05 - Relatórios** (já existe no catálogo, no XML e no TRV) — **sem código novo** (o 1042 continua livre). O desktop não confere nada. Seções com números de outras telas seguem a permissão delas, como na prévia: pagamentos 115.01, recebimentos 102.01, vendas/equipe/produtos 017.03 ou 019.03; sem a permissão, a seção sai no PDF com o aviso "sem permissão" e o caminho (sem ocultar o relatório). A API confere tudo de novo (`GET /projeto/:id/relatorio` com 403/404).
5. **Filtros e opções da página** (seguindo o desktop, com os ajustes):
   - Projeto (busca compartilhada `configBuscaProjeto`; obrigatório) — ou os selecionados na listagem.
   - Período de lançamento (opcional; **vazio = sem limite**, diferente do desktop, que corta em "hoje").
   - Situação dos lançamentos: Pendentes / Pagos-recebidos / Todos (segmentos), **uma só** para atividades e lançamentos sem atividade (o desktop tem duas). Alternativa: manter as duas.
   - Seções (caixas, com os padrões do desktop): Interessados (sim), Atividades (não) + Detalhar títulos das atividades (sim), Lançamentos sem atividade (sim), Equipe de vendas (sim), Relação de vendas (sim) + Produtos (não) + Composição (não), Rede/grupo de clientes (não), Grupo de produtos (não), Resumo previsto × realizado (sim), Resumo financeiro (sim — passa a respeitar a caixa).
   - Nome do cliente/fornecedor: **sem o combo**; segue a regra das telas (fantasia em destaque com a razão social abaixo). Alternativa: manter as 4 formas.
   - As escolhas ficam salvas no navegador (sessionStorage) e "Limpar" volta ao padrão.
6. **Conteúdo do PDF** (modelo `relatorio_pdf.php`, retrato, filtros no cabeçalho; uma página por projeto quando forem vários):
   - Cabeçalho do projeto: os campos do desktop **mais** status, situação (ativo), fornecedor, centro de custo, planejamento (esforço/custo/receita estimado × real, como o modelo 2) e clientes vinculados/cidades; observações = `OBS_DESCRICAO` (texto já convertido do RTF).
   - Atividades: previsto receita/despesa, entrada, saída e saldo **somando os títulos da situação escolhida** (pagos: valor pago; pendentes: valor em aberto; todos: valor), com total geral; títulos de cada atividade quando "Detalhar".
   - Lançamentos sem atividade: pagar e receber separados, com totais (valor, pago).
   - Relação de vendas: só orçamentos/pedidos **não cancelados** (cancelados fora — ou opção "incluir cancelados"), com as colunas do desktop (pedido, cliente, vendedor, orçamento: data/custo/valor; faturamento: NF-série, data, custo, valor; diferença), quantidade e totais; produtos e composição como no desktop.
   - Equipe de vendas: **agrupada por vendedor** (base e comissão somadas, quantidade de pedidos).
   - Grupo de produtos: estoque atual das **empresas liberadas** ao usuário (não dos setores do vendedor). Rede/grupo de clientes: código e nome.
   - Resumo previsto × realizado: previsto = Σ custo estimado das atividades (ou custo estimado do planejamento quando não há atividades) e faturamento estimado; realizado = pago e recebido do projeto; diferença.
   - Resumo financeiro **corrigido**: pagar (total, pago, em aberto), receber (total, recebido, em aberto), saldo realizado (recebido − pago) e saldo previsto (total a receber − total a pagar) — as mesmas contas da prévia.
7. **Rateio.** O relatório do desktop **não** considera `ct_rateio` (o Relatório financeiro considera). Proposta: (a) **seguir a prévia e o desktop** — título pelo `ID_PROJETO` dele, sem rateio — e avisar na wiki; (b) considerar a parte rateada para o projeto (exige o índice `ct_rateio(PROJETO_ID)` e muda a prévia também, para não haver dois números).
8. **Defeitos do desktop** (seção 1.6): corrigir todos na web (itens 1 a 10), sem mexer no desktop. Listar no post da wiki as diferenças que o usuário vai notar (a pagar não é mais zero, cancelados fora, empresas liberadas).
9. **Segundo plano.** A API conta as linhas antes (`somente_total`): até **1.000 linhas** (títulos + pedidos + itens das seções marcadas) o arquivo sai na hora; acima, a página cria a notificação "P" e o servidor gera em segundo plano (`ArquivosGerados`, sino, baixar por `notificacoes/baixar/:id`), como o Relatório de clientes. Vários projetos selecionados: **até 10 por vez** (como a Análise de compras).
10. **Formatos.** (a) **PDF** (principal) **e XLSX com uma aba por seção** (Projeto, Atividades, Títulos, Vendas, Produtos...) via `Exportacao::planilha()`; **sem CSV** (um relatório em seções não cabe num CSV só). (b) Só PDF. (c) PDF + XLSX + CSV só com os lançamentos. Recomendo (a).
11. **Filiais.** Projeto é cadastro compartilhado (sem `FILIAL`), mas títulos, pedidos, notas e estoque seguem `filiais.condicao(req, '<tabela>.FILIAL')` e as regras de visibilidade de cada tela (as mesmas de `projeto_resumo.js`). O cabeçalho mostra a empresa do login (padrão do `relatorio_pdf.php`). Diferente do desktop, que não filtra.
12. **Parâmetros.** O form não lê `ZCAD_PARA*`/`ZCAD_EMPR*`. Proposta: nenhum parâmetro novo. `PRODUTOS_PARA_RESUMO_PROJETOS` (resumo da consulta) **não se aplica** a este relatório no desktop; manter assim (o relatório mostra todos os produtos) — ou aplicar à relação de vendas para bater com a prévia (pergunta 3). Atualizar só o texto do parâmetro no catálogo dizendo onde vale.
13. **Modelo 2** (oculto, de um cliente, sem NF modelo 55 e com assinaturas): **fora**.
14. **"Projetos realizados" (relatório especial).** É uma listagem de vários projetos para quem usa o simulador (formandos, fotos, evento). Opções: (a) **fora agora**; quando um cliente pedir, cobrir pela própria listagem de Projetos acrescentando aos catálogos `COLUNAS`/`CAMPOS` (`projeto_filtros.js`) os campos do simulador (data de assinatura, data do evento, representante, qtde de fotos), custo estimado das atividades, valor por formando e % do faturamento — a exportação XLSX/CSV/PDF da listagem faz o resto (recomendado); (b) fazer agora como "modelo" do relatório; (c) criar um mecanismo de relatórios especiais na web (não recomendado: o `.fr3` não roda fora do desktop). Os demais `.fr3` de clientes (tagliari, Stanis, direitos autorais, faturamento, simulador) ficam fora.
15. **Banco.** Nenhum script (salvo o índice da decisão 7b). Nenhum dado alterado.
16. **Demo e testes.** Ampliar `demo/dados/projetos.js`: projeto com atividades com custo/receita estimados e títulos pagos/pendentes ligados a elas, títulos sem atividade, pedidos faturados e não faturados com produtos e composição, comissões, grupo de clientes e de produtos, e um projeto grande o bastante para o segundo plano. Testes jest da API (403 sem 1023.05, 404 projeto/empresa, seção bloqueada sem 115.01/102.01/017.03, contas do resumo financeiro, situação pendente/paga, filiais) e a página em `tests/telas/rotas.js`.
17. **Wiki e artefato.** Post novo "SAX Web: relatório de projetos" (`saxweb-relatorio-de-projetos`, categorias SAXWEB + Financeiro), com o botão Ajuda na página; citar no post do cadastro (5867). No artefato: d017 com `rota_web`, permissões 1023.05, filiais, exportação, filtros, ajuda; `relatorios_especiais` conforme a decisão 14; d018 continua "fora".

### Fora desta tarefa
Relatório financeiro (d018), Resumo dos projetos, Simulação, Repasse financeiro (408), modelo 2, "Projetos realizados" (salvo decisão 14b), demais `.fr3` de clientes, mecanismo de relatórios especiais na web.

## 5. Perguntas ao usuário

1. Algum cliente usa hoje o "Relatório de projetos" do desktop (e com quais seções)? A engepad quase não tem atividades, grupos e simulador — se houver um cliente de referência, convém medir na base dele antes de fechar as seções.
2. O "Projetos realizados" é usado por algum cliente (formaturas/simulador)? Define a decisão 14.
3. A relação de vendas deve seguir `PRODUTOS_PARA_RESUMO_PROJETOS` como a prévia (só pedidos com produtos marcados) ou mostrar todos, como o desktop?
4. Cancelados na relação de vendas: fora sempre ou opção "incluir cancelados"?
5. A comissão da equipe de vendas pode aparecer para quem só tem a consulta de orçamentos/pedidos, ou exige outra permissão (ex.: a de comissões)?
6. Rateio: título rateado entre projetos entra pela parte do projeto (decisão 7b) ou fica como hoje?

## 6. Etapas propostas

1. **API**: `GET /projeto/:id/relatorio` (opções na query; 1023.05; seções com as permissões de cada tela; filiais e visibilidade; `somente_total` para a contagem), montado sobre `projeto_resumo.js`; testes jest; demo ampliado.
2. **Front**: página "Relatório de projetos" (controller `Financial/Projects::relatorio*`, rotas `financial/` e `project/`, menu do módulo 7), PDF com corpo próprio no `relatorio_pdf.php`, XLSX por abas, segundo plano com notificação, atalhos no Mais ações/prévia/visualização/seleção múltipla; celular; `tests/telas/rotas.js`.
3. **Entrega**: post da wiki com prints do demo, artefato (d017) e backlog.
