# Encerramento do exercício, balanço patrimonial e DRE contábil no SAX Web — levantamento e decisões

- **Data:** 24/12/2026
- **Chamado:** sem chamado (Refatoração: encerramento contábil no SAX Web)
- **Fontes:** desktop `../newsax` (ramo develop): `Forms And Units/CONTABIL/forms_cadastro/u_ApuracaoResultados.pas`, `forms_consulta/u_ConsultaCompetencia.pas` (`btnApuracaoClick`, permissão 176.01), `FuncoesContabil.pas`, `entidade/uIntegraContab.pas`, `_Shared/CadEmpresa.dfm` (aba Contabilidade/SPED, bloco "Apuração de resultados"), `Resources/Permissoes/PERMISSOES.xml`; bancos locais, só leitura.
- **Situação:** 16 decisões aprovadas em 24/12/2026. Etapas 1 (encerramento), 2 (balanço, `02_balanco.md`) e 3 (DRE contábil, `03_dre.md`) implementadas.

## Como o desktop encerra

1. Apaga e regrava `contabil_saldos` das contas de resultado (tipo R) com o movimento do mês, sem lançamentos de apuração nem de encerramento.
2. Zera cada conta R analítica contra `contabil_parametros.ID_CONTA_RESULTADO_EXERCICIO`, num lote com lançamentos tipo E.
3. Leva o resultado para `ID_CONTA_LUCRO_PREJUIZO_EXERCICIO`.
4. Grava os saldos das contas patrimoniais, marca E em competência, lotes, lançamentos e saldos e cria a competência seguinte.

Mensal ou anual por `contabil_estrutura.TIPO_COMPETENCIA`; lote no último dia do mês ou em 31/12. O desktop não tem balanço patrimonial nem DRE contábil (só o DRE gerencial, do financeiro).

### Defeitos do desktop (lidos no fonte, não executados), corrigidos na web

1. O `rollback` vem depois do `raise`: erro no meio deixa a gravação pela metade.
2. No anual, o saldo não acumula de um mês para o outro.
3. O anual soma todas as empresas (a consulta não filtra a filial).
4. Anual com dezembro já existente grava o lote com exercício e competência 0.
5. A competência seguinte é criada e conferida sem a empresa.
6. Deixa encerrar fora de ordem.
7. A conta inativa perde o saldo.
8. A conta sintética soma por prefixo sem separador (1.1 soma 1.10).
9. `TIntegracaoContab` lê a primeira linha de `contabil_estrutura`, sem a empresa.

## Decisões

**Encerramento**
1. Na web, a partir de Competências, com prévia antes de gravar.
2. Corrigir todos os defeitos do desktop, gravando tudo ou nada.
3. Ordem exigida: só encerra com o período anterior encerrado (menos o primeiro); o estorno começa pelo último.
4. Mensal ou anual por empresa, pela opção que o balancete já lê (`contabil_estrutura.TIPO_COMPETENCIA`).
5. Barrar lançamento sem conta, com conta inexistente ou em conta sintética (débito e crédito não fecham).
6. Contas e históricos em Parâmetros da empresa.
7. Permissão 176.01 para encerrar e estornar, com auditoria.

**Balanço**
8. Pela hierarquia do plano, nível de detalhe à escolha e comparação com o exercício anterior.
9. Período aberto: "Resultado do período" no patrimônio líquido e marca de provisório.
10. Avisar quando ativo e passivo não fecharem, com conferência das contas mal classificadas.

**DRE contábil**
11. Linhas configuráveis, com modelo pronto e um só cadastro para todas as empresas.
12. Mensal, acumulado ou anual, comparado ao ano anterior, sem lançamentos de encerramento; avisar conta de resultado fora das linhas.

**Geral**
13. Permissões novas 167.04 Balanço, 167.05 DRE contábil e 167.06 Configurar o DRE, também no desktop.
14. Campos de valor com 15 dígitos e tabelas das linhas do DRE.
15. Uma empresa por vez, só as liberadas; PDF, XLSX e CSV; consolidado depois.
16. ECD em outra etapa, já guardando os saldos antes do encerramento e as linhas do balanço e do DRE.

## Etapa 1: como ficou

- API: `services/contabil/encerramento.js`; `GET /competencia/:id/encerramento` (prévia) e `POST /competencia/:id/encerrar { conferencia }`. A `conferencia` da prévia volta no encerramento: se um lançamento ou parâmetro mudou, 409 e nada é gravado.
- Trava as competências e os lotes da empresa antes de ler, para um lançamento novo não ficar fora do saldo.
- Anual: entram os meses do ano ainda não encerrados; as competências que faltam são criadas.
- Resultado a zerar: saldo das contas R no exercício até o período. O que meses já encerrados deixaram sem zerar entra e a prévia avisa. Saldo que já estava na conta de apuração também é transferido.
- Período sem resultado encerra sem lote.
- Saldos: patrimoniais acumulados; contas R com o movimento do mês antes do zeramento (é o que os relatórios do desktop leem e o que a ECD pede).
- Estorno: só do último período encerrado; no anual, reabre os meses do ano encerrados juntos.
- Não se inclui nem se move competência para antes da última encerrada.
- Parâmetros: assunto "Contábil: encerramento". A linha nova de `contabil_estrutura` copia a primeira da tabela, porque o desktop e a contabilização das baixas só leem a primeira.
- Banco: `scripts_banco/script_encerramento_contabil.sql`. Sem ele, valor acima de R$ 99.999.999,99 é barrado, e o resto funciona.

## Perguntas ao contador

1. Encerram todo mês ou só em dezembro?
2. O lucro e o prejuízo vão para a mesma conta ou para contas separadas? (Hoje: a mesma, como o desktop. É a única resposta que muda o que foi feito.)
3. O CPC 51 (2027) atinge estes clientes?

Os arts. 178 e 187 da Lei 6.404/1976 foram conferidos no site do Planalto (24/12/2026). Falta conferir o manual da ECD, antes da etapa da ECD.
