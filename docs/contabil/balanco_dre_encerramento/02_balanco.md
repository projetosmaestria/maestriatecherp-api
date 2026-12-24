# Balanço patrimonial — etapa 2: como ficou

Data: 24/12/2026. Decisões 8 a 10, 13 e 15 de `01_levantamento.md` (que entra com a etapa 1, o encerramento). O desktop não tem balanço patrimonial.

## Cálculo (`services/contabil/balanco.js`)

- `GET /contabil_balanco?filial&exercicio&mes&nivel&zeradas` e `/opcoes`. Só leitura, com a permissão 167.04.
- Posição no último dia do mês escolhido, ao lado de 31/12 do ano anterior.
- Seções pelo tipo da conta: A no ativo, P no passivo, L no patrimônio líquido. A sintética soma só as analíticas do tipo da própria seção: "2 Passivo" não soma "2.4 Patrimônio líquido", mesmo com ele abaixo no plano.
- Todas as contas entram, mesmo as desmarcadas no balancete. Sem uma delas o balanço não fecha.
- Saldo das contas patrimoniais: a regra do balancete (saldo do último encerramento mais os lançamentos depois dele).
- Resultado ainda não transferido: soma dos **lançamentos** das contas R. `contabil_saldos` não serve, porque guarda o movimento do mês antes do zeramento. Com o encerramento feito, a soma dá zero. O que sobrou de exercícios anteriores aparece em linha própria.
- Provisório: competência não encerrada. Exercício anterior sem competência e sem valores não recebe a marca.
- Não fecha: mostra a diferença, a parte que vem de lançamentos em conta sintética, sem tipo, de compensação ou fora do plano, e a parte sem explicação (débito diferente de crédito, ou saldo encerrado diferente dos lançamentos).
- Conta redutora ou prejuízo aparece negativo (entre parênteses na tela e no PDF).

## Conferência do plano

É só um aviso; quem corrige é o usuário, no plano contábil. Aponta: conta sem tipo; nome de patrimônio líquido com outro tipo; grupo com nome de resultado e tipo de balanço; tipo diferente do grupo; natureza contrária ao tipo sem cara de redutora. Quando o erro é do grupo, as contas de resultado abaixo dele não são repetidas.

## Banco e permissão

- Nenhuma tabela nova. `scripts_banco/script_balanco_patrimonial_permissao.sql` inclui a 167.04.
- A 167.04 está no `PERMISSOES.xml` do desktop, depois de "Configurar o resumo" (167.03), no ramo `tarefa/balanco-patrimonial-permissao` do newsax, e foi gravada na `versao_script_sax` como 4.5.1.9 (id 3547, 24/12/2026). Sem o XML, o desktop apaga a função do catálogo quando regera as permissões.

## Testes

`test/contabil/balanco.test.js` na API, `tests/telas/balanco.spec.js` no SAX Web e a empresa 31 do demo (`demo/dados/balanco_patrimonial.js`).
