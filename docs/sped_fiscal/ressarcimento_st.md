# Ressarcimento de ICMS ST (etapa 4b)

Recupera o ICMS próprio e o ST pagos na compra quando a mercadoria sai para outra UF e nos demais casos previstos.
22/12/2026, sem chamado: Refatoração. Entregas 1 (banco e cálculo), 2 (rotas, permissão e tela) e 3 (C176 e E111 no
SPED) e 4 (novidade e post `saxweb-ressarcimento-de-st` na wiki, 11427) prontas.

## Decisões (22/12/2026)

1. RS com o C176 completo; PR e SC com apuração de conferência e lançamento do crédito.
2. Arquivos ADRC-ST (PR) e DRCST (SC) em etapas próprias, se houver cliente.
3. RS optante do ajuste (art. 25-B) fica fora: `empresa_parametros.ressarcimento_st_ajuste_rs = 'S'` bloqueia a apuração.
4. Tabelas novas no `principal`; as do desktop não mudam. A quantidade já usada lá é importada uma vez, por compra.
5. Um só sistema calcula por empresa: com `ressarcimento_st_saxweb = 'S'`, o C176 deixa de ler o desktop.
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
- **PR**: contas próprias, as do ADRC-ST, em `adrc_st.md` (datas, arredondamento, devoluções e Fecop). As regras abaixo
  valem para RS e SC.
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

## No SPED Fiscal (`services/sped_fiscal/ressarcimentoSt.js`)

Parâmetros da empresa (Contábil: SPED Fiscal): `ressarcimento_st_saxweb` e `sped_ajuste_ressarc_st`.

- Parâmetro em `N`, ou base sem a coluna: nada muda, o C176 vem do cálculo do desktop. Em `S`, o desktop não é lido.
- Só entra o mês **fechado**. Aberto, bloqueia a geração; sem apuração, avisa se houver venda com direito.
- Nota cancelada, item, produto ou quantidade diferentes do que foi fechado também bloqueiam.
- **RS**: um C176 por compra usada, na unidade do documento, com as quantidades somando a do C170. Não há E111: o crédito
  entra pela nota própria de CFOP 1.603 (C190), e o motor avisa se ela faltar ou tiver outro valor.
  - Campo 15 = 13 × 14; campo 17 = 9 × 16 − 15. Compra de substituído: 14 é o menor entre 9 e 12.
  - FCP (AMPARA) somado no campo 17 e campo 27 vazio.
  - Motivos: 1 outra UF, 5 exportação, 9 nova ST. Responsável: 1 remetente direto, 2 indireto, 3 a própria empresa.
  - Campos 20 a 24 (nota da retenção) e 25 e 26 (guia) vazios: o cálculo não guarda esses dados.
- **PR**: E111 com o código do parâmetro e `ADRC-ST PROTOCOLO <número>` na descrição.
- **SC**: E111 com o código do parâmetro e o número da AUC no E112 (`NUM_PROC`, `IND_PROC` 0).
- Sem código ou sem o número informado ao fechar o mês, PR e SC bloqueiam. PR e SC não geram C176.

### Fontes (lidas em 22/12/2026)

- RS: Manual para Escrituração do Ressarcimento ST da Receita Estadual, v4.0 (10/2026), itens 4 a 6 e 9.
- Guia Prático 3.1.8, C176: contas dos campos 14, 15 e 17.
- SC: Portaria SEF 396/2018, art. 13, II (SC020061 e AUC no E112), lida em site de terceiros.
- PR: tabela 5.1.1 oficial, em `adrc_st.md`.

## Limites

- RS e SC: devolução de cliente não reduz o valor calculado, só gera aviso.
- SC: a norma pede entradas suficientes para saídas mais estoque; o cálculo confere só as saídas.
- Na média (PR e SC), a quantidade já usada pelo desktop não é descontada, porque a média não consome saldo.

## A confirmar com o contador

- SC: o SC020061 e o valor a lançar. O crédito é o da AUC, que pode ser diferente do total apurado no mês.
- PR e SC: se o C176 também é exigido.
- RS: o Guia confere o campo 17 sem o FCP, e o manual do RS manda somar. Conferir no validador (PVA).
- Tratamento da devolução de uma venda já ressarcida.

## Testes

- `npx jest test/sped_fiscal/ressarcimentoSt` (C176, E111 e bloqueios).
- `npx jest test/contabil/ressarcimento_st.test.js` (regras e XML) e `ressarcimento_st_controller.test.js` (permissões e erros).
- `INTEGRACAO_PREFIXO=itressarc npm run test:integracao -- test/integracao/ressarcimento_st` (MySQL, bancos descartáveis).
- Dados fictícios do demo: `node demo/dados/ressarcimento_st.js` (um mês fechado e outro com pendências).

## Planilha da conta gráfica (23/12/2026)

- "Mais ações" > "Planilha da conta gráfica" (1066.04), em XLSX; `GET /contabil_ressarcimento_st/:id/conta_grafica` (1066.01).
- Vendas da apuração com CFOP 6.403 e CST de final 10. "ICMS a recuperar" é o ICMS próprio da compra calculado na apuração; item com
  pendência sai com zero e a situação.
- Mesmas colunas da planilha do desktop (`u_consultaSped.pas`), mais a situação. Não grava em `cad_sped`.
