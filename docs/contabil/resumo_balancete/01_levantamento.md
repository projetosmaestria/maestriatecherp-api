# Resumo do balancete no SAX Web — levantamento e decisões

- **Data:** 11/12/2026
- **Pedido:** "Migre o resumo do balancete para o saxweb"
- **Chamado:** sem chamado (Refatoração)
- **Fontes:** desktop `../newsax` (ramo develop): `Forms And Units/CONTABIL/forms_cadastro/u_cadastroContasResumo.pas` e `.dfm` (TFRM_CadastroContasResumo), `Forms And Units/CONTABIL/u_relResumoBalancete.pas` e `.dfm` (TFRM_RelResumoBalancete), `u_menucontabil.pas`; histórico do git (chamados 42981/42982 de 2023 e 42810 de 2025, ALAC/Shopping); banco local (engepad e demo), só leitura.
- **Situação:** decisões aprovadas em 11/12/2026 (todas; na 6, a opção a).

## Como o desktop faz

- Dois itens no menu Contabilidade, sem conferência de permissão: "Cadastro contas p/ resumo do balancete" e "Resumo balancete".
- Cadastro: escolhe o bloco (`resumo_contabil`, combo com o ID nos 3 primeiros caracteres) e acrescenta contas do plano; "Gravar" apaga as contas do bloco e grava com `replace into resumo_contabil_contas` (sem chave única: a mesma conta podia entrar duas vezes). A aba Resumo atualiza `resumo_contabil_saldos` do mês (apaga e regrava a partir de `contabil_saldos`, só competências encerradas): empresa 1 = "condomínio", as demais = "publicidade" (sobrescrevendo, sem somar).
- Relatório (Excel): mensal com as colunas Condomínio, Publicidade e Total; anual com 12 meses somando as duas. Cada bloco com o cabeçalho (soma só das analíticas), as contas (sintética = soma das analíticas do bloco com `COD_CONTABIL LIKE 'código%'`) e as linhas fixas: Diferença I = 1 + 2 − 3 (depois do bloco 3), II = I − 4, III = II − 5, IV = III + 6 (no fim).
- Defeitos: blocos com significado fixo no código (só servia ao ALAC); colunas com `Abs()` e total com sinal; o anual subtraía o bloco 6 na diferença IV; mês em aberto ficava sem saldo; a sintética só somava as analíticas configuradas no mesmo bloco; saldos em decimal(10,2).

## Revisão do banco

- `resumo_contabil (ID, SEQUENCIA, BLOCO)`, `resumo_contabil_contas (ID, ID_BLOCO, ID_CONTA)` e `resumo_contabil_saldos (ID, ID_BLOCO, ID_CONTA, EXERCICIO, COMPETENCIA, SALDO_CONDOMINIO, SALDO_PUBLICIDADE)`, latin1, só no demo e na engepad locais, vazias. Sem chave única, sem índice nos vínculos, sem chave estrangeira (não criar: o desktop grava 0).
- `ID_CONTA` = `plano_contabil.CODIGO` (reduzido).

## Decisões aprovadas

1. Blocos configuráveis: cada bloco soma, subtrai ou não entra no resultado e pode ter uma linha de diferença depois dele, com nome. O script preenche a regra do desktop nos blocos 1 a 6.
2. Mensal: uma coluna por empresa liberada ao usuário (com o nome) e o total; anual: um mês por coluna, somando as empresas.
3. Saldo calculado na hora, como o balancete (saldo do encerramento + lançamentos até o fim do mês); competência não encerrada marcada como provisória. Nada é gravado; `resumo_contabil_saldos` fica só para o desktop.
4. Sinal pela natureza: positivo do lado natural, negativo (vermelho) invertido, igual em todas as colunas. O total do bloco usa a natureza da primeira conta do bloco.
5. Diferenças pela operação de cada bloco, iguais no mensal e no anual.
6. (opção a) Conta sintética no bloco soma todas as analíticas abaixo dela no plano; o total do bloco conta cada analítica uma vez só.
7. Duas telas: "Resumo do balancete" (relatório com filtros na tela, PDF/XLSX/CSV) e "Blocos do resumo do balancete" (configuração com ordem, nome, operação, linha de diferença e contas; auditoria e histórico).
8. Permissões novas no item 167: 167.02 Resumo do balancete e 167.03 Configurar o resumo (banco e `PERMISSOES.xml`).
9. Disponível para todas as empresas; sem blocos, a tela explica como configurar.
10. Script de banco: chave única (bloco, conta), índices, órfãos → NULL, colunas novas, saldos em decimal(15,2) (`scripts_banco/script_resumo_balancete.sql`, versão 4.3.9.7).
11. O desktop não muda (fora as permissões no XML).
12. Dados fictícios no demo, post na wiki, novidade e artefato.

## Onde ficou

- API: `services/contabil/resumo_balancete.js`, `controllers/contabil/resumo_balancete.js`, `routes/contabil/resumo_balancete.js` (`/contabil_resumo_balancete`), testes em `test/contabil/resumo_balancete.test.js`. A busca de conta contábil (`/contas_movimento/busca/conta_contabil`) aceita `sinteticas=S`.
- Front: `accounting/trial_balance_summary` (relatório) e `accounting/trial_balance_blocks` (blocos).
