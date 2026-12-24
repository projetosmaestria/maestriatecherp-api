# PPCP — custo do produto acabado no encerramento da ordem de produção

Correção de 22/11/2026 (decisão N1 do pré-preparo do Food, aprovada pelo usuário). Vale para todos os clientes do PPCP.
Arquivo: `controllers/ppcp/ordens_producao_encerramento.js` (`custoUnitarioAcabado()`, `encerrar()`, `prever()`).
Testes: `test/ppcp/custo_encerramento.test.js`.

## 1. O defeito

No encerramento, o custo unitário da entrada do produto acabado era:

```
custo unitário = soma(custo do componente × (utilizado + perdido)) ÷ QUANTIDADE DA OP
```

Só que a quantidade que entra no estoque nem sempre é a da OP: quando a última operação tem apontamento, entra o
**produzido** (`quantidadeEntrada()`, como o desktop). Com produzido ≠ previsto, o valor da entrada
(quantidade × custo unitário) deixava de fechar com o valor consumido dos componentes:

- produzido **menor** que o previsto (quebra de rendimento): custo unitário baixo demais, parte do valor dos insumos
  **some** do estoque;
- produzido **maior** que o previsto: custo unitário alto demais, o estoque ganha valor que ninguém consumiu.

O erro vai para o movimento (`mvto_produtos.VALOR_UNITARIO`, `CUSTO_MEDIO`, `ULT_CUSTO`), para o último custo e,
quando o parâmetro manda, para o custo médio do produto e para o histórico do custo.

## 2. A regra nova

```
custo unitário = consumido ÷ quantidade que entra no estoque pela OP
consumido      = soma(custo × (utilizado + perdido)) do empenho          (decisão 11 de 19/11/2026, não mudou)
quantidade     = entrada deste encerramento + o que já entrou nos encerramentos parciais
```

| Situação (`quantidadeEntrada().origem`) | Entra | Divide por | Mudou? |
|---|---|---|---|
| `ordem` — última operação sem apontamento | quantidade da OP | quantidade da OP | Não |
| `produzido` — produzido na última operação | produzido | **produzido** | **Sim**, quando produzido ≠ quantidade da OP |
| `parcial` — já houve encerramento parcial (feito no desktop) | quantidade da OP − parciais | parciais + esta entrada (= quantidade da OP) | Não |

- **Encerramento parcial + final**: todas as parcelas da mesma OP ficam com o mesmo custo unitário (consumido ÷ tudo que
  entra pela OP). A parcela final **não** absorve a diferença das parcelas anteriores (não se usa "consumido − valor já
  entrado" ÷ parcela final): essa conta daria custo distorcido, até negativo, numa parcela pequena. O parcial (424.08)
  não muda o custo médio; ele é tratado no encerramento (seção 7).
- **Sem quantidade entrando** (parciais já cobriram a OP, ou quantidade zero): não há entrada, não há custo e não há
  divisão por zero (`unitario = 0`, nada é gravado no custo).
- **Perda e retalho**: a perda do componente (apontada ou informada no ajuste) está no `PERDIDO` do empenho e continua
  no consumido — o custo dela é rateado pelo que entrou. O retalho apontado não entra na conta (como antes).
- **Parâmetro do custo médio** (`CALC_CUSTO_MEDIO_ORDEM_PRODUC`): não mudou. "Alterar automaticamente" altera; "Não
  alterar" não altera (o movimento leva o custo novo, o cadastro do produto fica); "Perguntar" altera só com a resposta
  da tela (`alterar_custo_medio`), e o encerramento automático não altera. A média ponderada continua
  `(estoque antes × custo médio atual + quantidade que entrou × custo unitário) ÷ estoque novo`; com encerramento
  parcial, ver a seção 7.
- **Estorno** (`ordens_producao_acoes.estornar`): não mudou e desfaz o mesmo valor. Ele não refaz a conta: devolve o
  custo médio e o último custo de antes (gravados no log e no histórico do custo do próprio encerramento), apaga o
  histórico e desfaz os movimentos pela rotina única de estoque.
- **Prévia** (`GET /ordens_producao/:id/encerramento`): passou a devolver `custo_previsto`
  `{ consumido, quantidade, unitario }`, pela mesma função do encerramento (utilizado ainda não informado vale o
  previsto). A resposta do `encerrar()` (uso interno) devolve `custoAcabado` no mesmo formato. Campos novos; nada foi
  retirado.

## 3. Como o desktop faz (referência, só consulta)

O relato inicial dizia que o desktop já dividia pela quantidade produzida. **Não divide**: o desktop tem o mesmo defeito.

`newsax/Forms And Units/PCP/u_dm_ordem_producao.pas` (a cópia usada pelo `Project/Sax_desenvolvimento.dpr`),
`Tdm_ordem_producao.MovimentarEstoqueProdutoAcabado`:

- linhas 632–640 — custo unitário:
  `SELECT (SUM(PP.CUSTO * (PP.QUANTIDADE + PP.PERDIDO))/P.QUANTIDADE) AS CUSTO_MEDIO` → `CUSTO_PARCIAL`
  (previsto + perdido, dividido pela **quantidade da OP**, sempre);
- linhas 676–702 — quantidade da entrada no encerramento completo: quantidade da OP − soma dos parciais; sem parcial, a
  soma do produzido na última operação; sem apontamento, a quantidade da OP;
- linhas 751–753 — `VALOR`, `CUSTO_MEDIO` e `ULT_CUSTO` do movimento = `CUSTO_PARCIAL`;
- linha 816 — custo médio: `((ESTOQUE × CUSTO_MEDIO) + (QtdeProduzida × CUSTO_PARCIAL)) ÷ NOVO_ESTOQUE`.

`newsax/Forms And Units/PCP/u_consultaOrdemProducao.pas`:

- linhas 477–481 — encerramento completo: chama `MovimentarEstoqueProdutoAcabado(produto, OP, QUANTIDADE da OP, 0, setor)`;
- linhas 3134–3138 — encerramento parcial: uma chamada por apontamento ainda não encerrado, com o `PRODUZIDO` daquele
  apontamento. Cada parcela entra com o **mesmo** `CUSTO_PARCIAL` (÷ quantidade da OP); não há rateio do que sobra;
- linhas 3114–3126 — se o produzido total é igual à quantidade da OP, o "parcial" vira o encerramento completo.

Diferenças que ficam entre web e desktop: o consumido (web: utilizado + perdido, decisão 11; desktop: previsto +
perdido) e, a partir desta correção, o divisor quando o produzido difere da quantidade da OP. O desktop não recebe
ajuste (será descontinuado).

## 4. Prova (banco descartável local, mesmo cenário da prova A do Food)

OP de 5,2 kg, consumido R$ 134,50 (4 kg × 30 + 0,6 L × 20 + 0,1 kg × 25), produto com 2 kg a R$ 26,00 de custo médio.

| Produzido | | Custo unitário gravado | Valor da entrada | Custo médio depois | Valor do estoque |
|---|---|---|---|---|---|
| 4,8 kg (menor) | antes | 25,86538 | 124,15 | 25,90497 | 176,15 |
| | **depois** | **28,02083** | **134,50** | **27,42647** | **186,50** |
| 5,2 kg (igual) | antes e depois | 25,86538 | 134,50 | 25,90277 | 186,50 |
| 5,6 kg (maior) | antes (pela conta antiga) | 25,86538 | 144,85 | — | + 10,35 a mais |
| | **depois** | **24,01786** | **134,50** | — | fecha com o consumido |

No caso de 4,8 kg sumiam R$ 10,35 do valor do estoque (7,7%, a quebra de rendimento). Estorno depois da correção:
custo médio e último custo voltam para 26,00, saldo volta para 2 kg e os 4 movimentos são desfeitos.

## 5. Impacto no histórico

OPs já encerradas com entrada diferente da quantidade da OP ficaram com o custo unitário da entrada errado — pelo SAX
Web e pelo desktop (mesma conta). O custo médio só foi afetado onde o encerramento alterou o custo médio.

Consulta de leitura para medir numa base (trocar `${DB_PREFIX}`; não grava nada):

```sql
SELECT o.CODIGO op, o.PRODUTO, o.QUANTIDADE qtd_op, e.entrou, e.entradas, e.data_mvto,
       ROUND(e.valor_entrada, 2) valor_entrada_gravado,
       ROUND(c.consumido, 2) consumido_utilizado, ROUND(c.previsto, 2) consumido_previsto
FROM ${DB_PREFIX}_producao.producoes o
JOIN (SELECT m.CHAVE_MVTO, SUM(m.QUANTIDADE) entrou, SUM(m.QUANTIDADE * m.VALOR_UNITARIO) valor_entrada,
             MIN(m.DATA_MVTO) data_mvto, COUNT(*) entradas
      FROM ${DB_PREFIX}_principal.mvto_produtos m
      WHERE m.TIPO = 'P' AND m.ENT_SAI = 'E' AND m.LOTE_MONTAGEM_ID IS NULL
        AND IFNULL(m.COMPLEMENTO, '') NOT LIKE 'Retalho%'
      GROUP BY m.CHAVE_MVTO) e ON e.CHAVE_MVTO = o.CODIGO
JOIN (SELECT a.PRODUCAO, SUM(a.CUSTO * (a.UTILIZADO + a.PERDIDO)) consumido,
             SUM(a.CUSTO * (a.QUANTIDADE + a.PERDIDO)) previsto
      FROM ${DB_PREFIX}_producao.ajuste_empenho a GROUP BY a.PRODUCAO) c ON c.PRODUCAO = o.CODIGO
WHERE o.SITUACAO = 'E' AND ABS(e.entrou - o.QUANTIDADE) > 0.0005
ORDER BY e.data_mvto;
```

(`consumido_utilizado` é a base do SAX Web; `consumido_previsto` a do desktop. A diferença para
`valor_entrada_gravado` é o valor que sumiu ou sobrou. O movimento com fator de unidade diferente de 1 precisa de
conferência manual.)

Medição na cópia local da base de testes (engepad, 22/11/2026): 1.069 OPs encerradas, 295 com entrada de produção;
**3** (1%) com entrada diferente da quantidade da OP — 2 entraram a mais e 1 a menos —, todas de 2023, encerradas pelo
desktop, em 3 produtos. Nenhuma pelo SAX Web.

### Recomendação

**Corrigir daqui para frente; não reprocessar em lote.**

- o custo médio é uma média móvel: depois da OP vieram compras, outras produções, vendas e fechamentos. Regravar o
  movimento antigo não corrige o custo médio de hoje, e recalcular a cadeia inteira mexeria em custo de mercadoria
  vendida de períodos já fechados (estoque, DRE, fiscal);
- o estorno confere o custo gravado pelo encerramento: alterar o histórico por fora quebraria essa conferência;
- o volume medido é pequeno e antigo.

Onde a medição de um cliente mostrar casos recentes e relevantes (ex.: operação de alimentação, em que produzido ≠
previsto é o normal), tratar produto a produto: estornar e encerrar de novo a OP enquanto o custo médio ainda é o do
encerramento (o estorno já recusa quando mudou), ou corrigir o custo médio atual do produto pela tela de custo, com
histórico. Rodar a consulta acima na base do cliente antes de decidir.

## 6. Pendências

- Registrar a decisão em `saxweb-ia/decisoes/ppcp/` (pull request) e citar esta regra na skill `dominio-ppcp`.
- Feito em 24/12/2026: a janela Encerrar ordem do SAX Web mostra o custo dos componentes e o custo unitário previsto, refeitos ao
  digitar (`custo` de cada componente na prévia; `utils/custo_previsto.js`). O aplicativo não tem essa janela: só encerra pelo apontamento.

## 7. Custo médio com encerramento parcial (correção de 23/12/2026)

O encerramento final ponderava só a última parcela: as unidades que já tinham entrado pelos parciais ficavam no custo médio
antigo. OP de 10 a R$ 28,00, custo médio de R$ 100,00 e sem estoque: R$ 78,40 com parciais de 3 e 4, R$ 28,00 sem parcial. Quando
os parciais cobriam tudo o que foi produzido, o custo médio nem era atualizado.

```
do parcial   = o menor entre (parciais da OP no setor − o que já está no histórico do custo da OP) e o saldo do setor
custo médio  = ((saldo antes − do parcial) × custo atual + (entrada + do parcial) × custo unitário da OP) ÷ saldo novo
```

- Parcial que já saiu do estoque não entra na média. Havendo estoque antigo junto, a conta supõe que saiu primeiro o antigo.
- O parcial do desktop com "Alterar automaticamente" já muda o custo e grava o histórico: por isso o desconto.
- Sem entrada no encerramento, o custo médio e o último custo são atualizados pelo custo da OP; nenhum movimento é criado.
- O valor dos movimentos dos parciais não muda (custo previsto da OP naquele momento). O estorno restaura o custo como antes.
- Ordens já encerradas não são recalculadas.
