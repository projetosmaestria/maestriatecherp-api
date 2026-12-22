# Ressarcimento de ICMS ST (etapa 4b)

Recupera o ICMS próprio e o ST pagos na compra quando a mercadoria sai para outra UF e nos demais casos previstos.
22/12/2026, sem chamado: Refatoração. Entregas 1 (banco e cálculo) e 2 (rotas, permissão e tela) prontas;
faltam a 3 (C176 e E111 no SPED) e a 4 (wiki e novidade).

## Decisões (22/12/2026)

1. RS com o C176 completo; PR e SC com apuração de conferência e lançamento do crédito.
2. Arquivos ADRC-ST (PR) e DRCST (SC) em etapas próprias, se houver cliente.
3. RS optante do ajuste (art. 25-B) fica fora: `empresa_parametros.ressarcimento_st_ajuste_rs = 'S'` bloqueia a apuração.
4. Tabelas novas no `principal`; as do desktop não mudam. A quantidade já usada lá é importada uma vez, por compra.
5. Um só sistema calcula por empresa: com `ressarcimento_st_saxweb = 'S'`, o C176 deixa de ler o desktop (entrega 3).
6. RS pelas últimas entradas da própria empresa; PR e SC pela média do mês, buscando meses anteriores se faltar quantidade.
7. Motivos: venda para outra UF, exportação e saída interna com nova ST. Perda, roubo, isenção e insumo ficam para depois.
8. Compra com ST retido antes (CST 60, CSOSN 500): base do XML guardado; sem XML, o usuário informa e o item fica pendente.
9. Cálculo na unidade base do produto (`mvto_produtos.QUANTIDADE` já vem nela).
10. Tela "Ressarcimento de ST" em Contábil/Fiscal; mês com SPED transmitido não reabre.
11. Nota 1.603: a tela só confere o valor, não emite a nota.
12. PR: E111 com o protocolo do ADRC-ST na descrição e código vindo da tabela de ajustes, não fixo.
13. Permissão nova na faixa 1000+: Consultar, Apurar, Fechar/Reabrir, Relatórios.

## Regras (`services/contabil/ressarcimento_st/`)

- **Saídas**: espelho fiscal, NF-e e modelo 1, sem cancelada, denegada, rejeitada, não transmitida nem devolução de compra.
  Produto que nunca foi comprado com ST não entra.
- **PR e SC só calculam a venda para outra UF**: a norma lida só ampara esse caso. Exportação e nova ST geram aviso.
- **Compras**: últimos 5 anos, do espelho ou, sem ele, da nota do faturamento.
- **ST destacado**: alíquota = (ICMS + ST) ÷ base do ST. `ALIQ_SUBST` não serve (tem 0, 6 e 14 onde a real é 18).
  Fornecedor do Simples não destaca ICMS: usa a alíquota interna do XML (`pICMSST`); sem ela, pendente.
- **ST retido antes** (RS, art. 23): ICMS próprio = menor entre o valor da compra e a base retida × alíquota; ST = base
  retida × alíquota − ICMS próprio.
- **FCP**: somado ao ST no RS (campo 17 do C176); separado e fora do total no PR e em SC.
- **RS**: da compra mais recente até a data da saída para trás, até completar a quantidade. Compra pendente ou saldo
  insuficiente deixa o item inteiro pendente, sem gastar saldo.
- **Mês**: refeito por inteiro. Mudar um mês ou uma compra marca como desatualizados os abertos que dependem dele. Só fecha
  em ordem, atualizado e sem pendência; mês seguinte fechado impede mudar o anterior.

## Rotas e tela

- API `/contabil_ressarcimento_st` (`routes/contabil/ressarcimento_st.js`); leitura em `consulta.js`, cálculo e gravação em
  `index.js`. Tela do front: `accounting/ressarcimento_st` (listagem por empresa e mês, e a página de cada apuração).
- Permissão **1066**: .01 Consultar, .02 Apurar e informar o valor da compra, .03 Fechar e reabrir, .04 Relatórios. Não há
  exclusão: a apuração é refeita.
- Situação mostrada é calculada: `DESATUALIZADA`, `PENDENTE`, `PRONTA` ou `FECHADA`.
- Compra ligada a um item com **quantidade 0** em `ressarcimento_st_consumo` = falta o valor dela; é a lista "Compras sem o
  valor do ST". Informar o valor só marca para refazer os meses abertos ligados àquela compra.
- `ressarcimento_st_saxweb` ainda não aparece nos parâmetros da empresa: só terá efeito na entrega 3.

## Limites

- Devolução de cliente não reduz o valor calculado: só gera aviso.
- SC: a norma pede entradas suficientes para saídas mais estoque; o cálculo confere só as saídas.
- Na média (PR e SC), a quantidade já usada pelo desktop não é descontada, porque a média não consome saldo.

## A confirmar com o contador

- PR020211 continua válido em 2026? O PR020210 teria virado PR10000002.
- SC: código e registro do crédito. PR e SC: se o C176 também é exigido.
- Tratamento da devolução de uma venda já ressarcida.

## Testes

- `npx jest test/contabil/ressarcimento_st.test.js` (regras e XML) e `ressarcimento_st_controller.test.js` (permissões e erros).
- `INTEGRACAO_PREFIXO=itressarc npm run test:integracao -- test/integracao/ressarcimento_st` (MySQL, bancos descartáveis).
- Dados fictícios do demo: `node demo/dados/ressarcimento_st.js` (um mês fechado e outro com pendências).
