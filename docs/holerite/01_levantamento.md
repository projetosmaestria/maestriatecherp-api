# Financeiro > Gestão de Pessoal > Holerites no SAX Web: levantamento e decisões

- Data: 18/12/2026
- Pedido: "crie a tela Consulta Holerites no SAXweb de acordo com o desenvolvido para o desktop"
- Fontes: desktop `FINANCEIRO/forms_consulta/u_consultaHolerite.pas/.dfm`, `forms_cadastro/u_cadastroHolerite.pas`,
  `PgtoHolerite.pas`, `forms_cadastro/u_PagtoHoleriteLote.pas/.dfm`, `data_module/u_dm_holerite.pas/.dfm`,
  `u_menufinanceiro.pas` e o relatório `RELATORIO/arquivos_de_relatorio/relatorioHolerites.fr3`; base local rstelecom
  (só leitura: 2.932 holerites, 816 com pagamento).
- Situação: sem chamado, migração de tela. Depende de Vencimentos/descontos (`/vencimento_desconto`). A importação da
  planilha (TfrmPlanilhaVencDesc) é outra tela (item d058 do painel) e continua no desktop.

## O que o desktop faz

| Parte | Fonte | Resumo |
|---|---|---|
| Menu | `u_menufinanceiro.pas` | Financeiro > Gestão de Pessoal > Holerites; confere a **138.01**. |
| Consulta | `u_consultaHolerite.pas`, `u_dm_holerite.dfm` | Grid de `holerites` com funcionário, competência, líquido, título gerado (linha azul), salário base, INSS, FGTS, IRRF, somar, centro de custo e plano do título; busca por código, observação, competência, funcionário, fornecedor e plano (SQL concatenado); caixa "Pagamento gerado"; painel com tipo, documento, lançamento, vencimento, pagamento ("N dias para o venc." / atraso / data e valor pago), observação e os itens. |
| Cadastro | `u_cadastroHolerite.pas` | Funcionário (traz nome, remuneração 1 como salário base e CPF, que precisa ser válido), competência, salário base, INSS, FGTS, FGTS do mês, base/valor/faixa do IRRF (botão calcula pela `tabela_irpf`), "Somar salário base", observação e itens (vencimento/desconto, só o valor do tipo do evento). Totais: soma dos itens e, com "Somar", salário nos vencimentos e INSS + IRRF + **FGTS** nos descontos. Grava sem transação, apaga e regrava os itens. Novo 138.02, Alterar 138.03; com título gerado, não grava. Log '1'/'2' `HOLERITE - Código: X`. |
| Excluir | `btnExcluirClick` | 138.04. Título pago: recusa. Título em aberto: pergunta e apaga holerite, itens e o título com `DELETE` direto. Log '3'. |
| Gerar pagamento | `PgtoHolerite.pas` | 138.07. Fornecedor pelo CPF (`cad_forn.CNPJ LIKE '%cpf%'`, o primeiro), documento "MMAAAA/fornecedor", histórico "PAGAMENTO DE HOLERITE REFERENTE …", empresa, série, plano (TIPO 'O'), centro, tipo de pagamento, vencimento; `INSERT` em `ct_pagar` concatenado, parcela 0, lançamento hoje, competência do holerite; liga `holerites.LIG_ID_PAGAR`. Recusava `VALOR_LIQUIDO.AsInteger = 0` (R$ 0,40 não gerava). |
| Pagamento em lote | `u_PagtoHoleriteLote.pas` | 138.07. Holerites da competência sem pagamento (opcional: colaboradores do projeto), marcar todos/alguns, plano, tipo, centro, série, vencimento; cada um com fornecedor pelo CPF vira um título (parcela 1, comprador = usuário, histórico "… POR LOTE …"); sem fornecedor, mensagem e segue; líquido zero, só log. Sem transação. |
| Estornar pagamento | `ppEstornarPagamentoClick`, `dm_holerite.Estornar` | 138.08. Título pago: recusa. Senão `DELETE` do título e `LIG_ID_PAGAR = 0`. Log '5'. |
| Estornar importação | `popExcluirImportacaoPlanilhaClick` | Sem permissão. Pela `OBSERVACAO` do holerite (qualquer texto): se algum holerite com a mesma observação gerou pagamento, cancela; senão apaga todos. Log '3'. |
| Relatório | `relatorioHolerites.fr3` | Holerites por competência (ou todas), funcionário, gerado/não gerado; agrupa por competência com totais; itens opcionais. |

## Revisão do banco

- `holerites`: CODIGO, LIG_ID_FUNC (FK `cad_vend`), DATA_CADASTRO, COMPETENCIA char(7) "MM/AAAA", valores decimal(10,2),
  LIG_ID_PAGAR, OBSERVACAO varchar(200), SOMAR_SAL_BASE (**falta em bancos antigos**, ex. rstelecom: a API lê a
  estrutura com `SHOW COLUMNS` e grava sem a coluna). Índices em LIG_ID_FUNC, COMPETENCIA e LIG_ID_PAGAR.
- `itens_holerite`: LIG_ID_HOLERITE (FK), ITEM (único por holerite), COD_VENC_DESC, VENCIMENTO, DESCONTO.
- `tabela_irpf`/`tabela_irpf_faixas` no banco principal (cadastro em Imobiliária > Tabelas do IRPF); vazias na base local.
- rstelecom: 1 holerite ligado a título que já não existe (tratado como "Título excluído": o estorno só solta o holerite).
- Consulta com os joins do desktop em ~50 ms na base local. **Sem script.**

## Defeitos do desktop corrigidos na web

1. SQL concatenado em toda a tela → parâmetros.
2. Gravações sem transação (cadastro, exclusão com título, lote, estorno da importação) → uma transação por operação.
3. Exclusão do holerite e estorno do pagamento apagavam o título direto, sem olhar lançamento em conta, remessa de
   pagamento ou alçada → mesma exclusão do Contas a pagar (`contas_pagar.bloqueiosExclusao` + `excluir`, gatilho 45000
   vira 409).
4. Lote: o funcionário com dois holerites na competência gerava só um (a seleção era por funcionário e ficava o código
   do primeiro com o valor do segundo) → seleção por holerite.
5. Lote: o filtro por projeto repetia o holerite quando o colaborador estava mais de uma vez no projeto → `EXISTS`.
6. Lote parcial (pulava quem não tinha fornecedor e gravava o resto) → tudo ou nada, com a prévia mostrando quem não
   pode gerar e por quê.
7. Fornecedor por `CNPJ LIKE '%cpf%'` (achava qualquer documento que contivesse os dígitos) → igualdade dos dígitos,
   preferindo o ativo de menor código e avisando quando há mais de um.
8. "Sem valor" conferido com `AsInteger` (recusava líquidos abaixo de R$ 1) → recusa só o que não tem valor.
9. IRRF: a última faixa sem valor final não calculava (vazio virava 0) → vale para qualquer base acima.
10. Estorno da importação aceitava qualquer observação (ex.: "ADIANTAMENTO" apagaria todos os holerites com esse
    texto) e não pedia permissão → só holerite com "Importação da Planilha …" e a 138.04.
11. Totais aceitos como vinham da tela → recalculados na API; item com valor do tipo errado recusado.
12. Sem permissão na consulta da API → 138.01 em todas as leituras (são dados de salário).
13. Auditoria (antes/depois) além dos logs do desktop.

## Mantido como no desktop (para conferir depois)

- Com "Somar salário base", o **FGTS entra nos descontos** do funcionário (como o `TotalizaValores`). O FGTS é encargo
  do empregador e não costuma ser descontado; a web mantém a conta para os totais baterem com o desktop.
- O CPF inválido do funcionário vira aviso na tela (o desktop parava ao sair do campo, mas deixava gravar).

## Web

- API `/holerite` (`routes/financeiro/holerite.js`, `controllers/financeiro/holerite.js`, `services/financeiro/holerite/`).
- `baixa/titulo.inserirPagar` ganhou `comprador` (opcional) para o lote.
- Tela `financial/payslips` (saxweb3.0): listagem com segmentos de situação, filtro avançado, colunas, exportação
  XLSX/CSV/PDF (relatório agrupado por competência, itens opcionais), detalhe, cadastro, gerar/estornar pagamento,
  pagamento em lote e estorno da importação.
- Testes: `test/financeiro/holerite.test.js`.
