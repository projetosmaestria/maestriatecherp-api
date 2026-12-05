# Serviço de tributação (`services/fiscal/tributacao/`)

Cálculo de impostos do SAX Web: substitui o `/sax/imposto` do ServiceAPI Delphi (`TImpostosPedido`). Endpoint
`POST /fiscal/impostos`; o `/pedido/imposto` usa o mesmo serviço e devolve o formato antigo. Só calcula, não grava.

Especificação: `docs/fiscal/levantamento/` (comece pelo `00_decisoes.md`; etapa 4 em `06_devolucao_importacao_permuta.md`); contrato do endpoint em `docs/fiscal/07_endpoint.md`. Referência: o valor que sai na NF-e —
`UTributos.pas` para ICMS/ST/IPI/II/PIS/COFINS/FCP por item; a tela da nota (NF.pas) para DIFAL, desoneração,
monofásico, ICMS recolhido, serviços, retenções e total; `uCalculadoraIBSCBS.pas`/`uRegraIBSCBS.pas` para IBS/CBS;
regras em `uFuncoesRegrasImpostos.pas`. Erros de programação do desktop são corrigidos aqui (cada um citado no JSDoc
como "Diferença do desktop").

## Arquivos

| Arquivo | O que faz |
|---|---|
| `numero.js` | `arred` (meio para cima, sem erro binário), `truncar`, `pct`, `imposto`, `naoNegativo`, `somar`, `num` |
| `codigos.js` | Presença e frete (códigos da NF-e × índice/letra do desktop), tipos de transação, origens com 4 % |
| `banco.js` | `consultar`/`primeira` na conexão da transação, `PUB()`/`PRI()`/`FIN()` com o nome do banco da empresa |
| `contexto.js` | `montarCabecalho` (puro) e `carregarCabecalho` (banco): origem × destino, consumidor final, presença, frete; `carregarProdutos` |
| `regras/*.js` | Uma busca de regra por imposto (etapa 1) |
| `calculo/rateio.js` | Rateio do cabeçalho entre os itens: desconto truncado, frete/seguro/outras arredondados, sobra no último item com valor |
| `calculo/desconto.js` | Desconto na base de cada imposto (`TIPO_DESC_TRIBUT` implícito × explícito, decisão 2) |
| `calculo/ipi.js` | II básico, IPI (alíquota ou por unidade) e o IPI que entra na base do ICMS |
| `calculo/icms.js` | ICMS próprio (base, redução, diferimento, CST 51, importação por dentro), recolhido, desoneração do item, crédito do Simples (CSOSN 101/201), monofásico (CST 61, R$ por unidade) |
| `calculo/st.js` | ICMS a subtrair e ICMS-ST: MVA, pauta, redução, bases duplas 1–4, CTM; ICMS próprio subtraído uma vez (decisão 1), também sem `ALIQ_SUBTR` (ponto 1 do fiscal) |
| `calculo/fcp.js` | FCP próprio (só na operação interna, ponto 5 do fiscal) e FCP-ST |
| `calculo/difal.js` | DIFAL e FCP do destino (decisão 6; FCP zerado no modo ZERO e FCP no divisor da base dupla por UF, pontos 3 e 4 do fiscal) |
| `calculo/pis_cofins.js` | PIS/COFINS de produto com o ICMS fora da base, por item (decisão 4) |
| `calculo/item.js` | Orquestra um item de produto: recebe o cabeçalho, os valores do item e as regras já buscadas e devolve tudo por imposto |
| `calculo/totais.js` | Totais da nota (ICMSTot e total da nota) como soma dos itens; `calcularTotalNota` junta produtos e serviços (retenções, IBS/CBS) |
| `calculo/ibscbs.js` | IBS estadual, IBS municipal e CBS do item (produto ou serviço): regime NENHUM, redução, diferimento, devolução, tributação regular; totais; opção `arredondamento: 'currency'` (4 casas ao par, como a classe do desktop) usada só pela pré-nota de serviço da imobiliária |
| `calculo/servico.js` | Linha de serviço (ISS com percentual de serviço e dedução, PIS/COFINS/CSLL, contribuição previdenciária, IBS/CBS) e totais/retenções da nota (IRRF, INSS, CSLL, ISS, PIS/COFINS; decisão 8) |
| `produtos.js` | `calcularProdutos(ctx, itens, opcoes)`: carrega os produtos, busca as regras (inclusive IBS/CBS), lê os parâmetros e aplica o cálculo (só leitura) |
| `servicos.js` | `calcularServicos(ctx, itens, opcoes)`: carrega os serviços, busca as regras (CFOP, PIS/COFINS 'S', ISSQN, contribuição previdenciária, IBS/CBS), lê os parâmetros e aplica o cálculo (só leitura) |
| `calculo/devolucao.js` | Devolução/retorno com a nota de origem: regras copiadas do item de origem (ICMS, IPI com o CST invertido, FCP, PIS/COFINS, IBS/CBS), regra de devolução no regime diferente, valores e saldo da devolução, tributos de origem proporcionais |
| `devolucao.js` | `carregarOrigens(ctx, itens, opcoes)`: lê o item da nota de origem (mvto_produtos, mvto_tributos, mvto_produtos_ibscbs) e o já devolvido (só leitura) |
| `calculo/importacao.js` | Reajuste do valor pela TEC, rateio de aduaneiras/IOF/Siscomex/AFRMM, despesas na base do ICMS (aduaneiras, Siscomex e AFRMM por padrão; IOF fora — ponto 16 do fiscal) |
| `calculo/permuta.js` | Cabeçalho da entrada da permuta (cliente → empresa), desconto da permuta e total/crédito da entrada |
| `permuta.js` | `calcularPermuta(ctxVenda, { venda, entrada }, opcoes)`: venda e entrada dos itens de troca (só leitura) |
| `calcular.js` | `calcular(entrada, { transaction, req })` (etapa 5): valida a entrada (422 com todos os problemas), confere a empresa nas filiais liberadas (404), monta o cabeçalho, chama produtos/serviços/permuta e junta totais e avisos |
| `transacao_venda.js` | Etapa 6: transação dos orçamentos/pedidos (parâmetro `empresa_parametros.transacao_venda`, lista do `GET /pedidos_venda/transacoes` com a restrição por vendedor, validação, regra parâmetro × informada × gravada) |
| `pedido_antigo.js` | Adaptador do `/pedido/imposto`: corpo antigo → entrada nova; resposta → JSON do Delphi (`uImpostosPedido.pas`) |
| `nota.js` | `gravarTributos(codigo, { transaction })`: relê a nota gravada (cad_nf, mvto_produtos, mvto_servicos), calcula e grava itens, `mvto_tributos`, IBS/CBS e os totais de `cad_nf` na transação da gravação (etapa 0 do faturamento) |
| `index.js` | Ponto de entrada: `calcular`, `validarEntrada`, `ErroCalculo`, `pedidoAntigo` |

## Contrato das regras (`regras/<imposto>.js`)

```js
const regra = await require('./regras/icms').buscar(ctx, item, { transaction });
```

- `ctx`: o objeto de `contexto.montarCabecalho` (`empresaId`, `transacao { id, codigo, tipo, entSai, ... }`, `origem` e
  `destino` `{ uf, suframa, atividade, regime, contribuinte, fisicaJuridica, ibge }`, `empresa { ..., tipoDescontoTributos,
  regimeServico }`, `consumidorFinal`, `presenca` e `frete` (códigos da NF-e), `presencialSemFrete`, `ufDestinoEfetiva`,
  `clienteId`, `tipoParceiro`, `interestadual`, `importacao`, `exportacao`).
- `item`: `{ produto }` (linha de `contexto.carregarProdutos`: `codigo, grupo, subgrupo, marca, classFiscal, tipo, origem,
  cest, ppb`) ou `{ servico }` para serviço; outras chaves quando a regra precisar (ex.: `cfopId`).
- Devolve um objeto simples em camelCase com `regraId` (0 quando não há regra) e todos os valores que o desktop devolve
  nos parâmetros `var`, já com os padrões explícitos de "sem regra". Nunca lança erro por falta de regra.
- A escolha entre as linhas candidatas fica numa função pura exportada (ex.: `escolher(linhas, entrada)`) quando a
  ordem não puder ficar inteira no SQL, para ser testada sem banco.
- Valores "*" são indiferentes; "N" nos campos de aplicação quer dizer "não se aplica" (decisão 12: como o desktop).
- SQL sempre com `replacements` (nunca concatenar valores) e nome completo das tabelas.

## Cálculo dos produtos (etapa 2)

```js
const { calcularProdutos } = require('./produtos');
const { itens, totais, avisos } = await calcularProdutos(ctx, [
	{ produto: 123, quantidade: 2, valorUnitario: 50, desconto: 0 },
], { transaction, cabecalho: { desconto: 10, frete: 25 }, somarOutrasDespesasBaseIcms: false });
```

- Os módulos de `calculo/` são puros (sem banco) e testados em `test/fiscal/calculo_*.test.js`.
- Ordem por item: II/IPI → ICMS → ICMS a subtrair e ST → desoneração → DIFAL → FCP/FCP-ST → crédito do Simples →
  PIS/COFINS → monofásico → total do item. O rateio do cabeçalho vem antes.
- Arredondamento: `numero.arred` (meio para cima) uma vez em cada valor final que o XML grava com 2 casas (bases,
  valores); valores intermediários não são arredondados.
- Item: `{ cfop, ii, ipi, icms (com recolhimento, desoneracao, creditoSimples), icmsSubtracao, icmsSt, fcp, fcpSt,
  difal (com fcp do destino), monofasico, pis, cofins, ibscbs, total }`, cada um com CST/base/alíquota/valor.
- Totais: soma dos itens já arredondados; `totalNota` = produtos − descontos + frete + seguro + outras + IPI + IPI
  devolvido + ST + FCP-ST (itens que mandam somar) + ICMS recolhido − desonerado (com "reter") + PIS/COFINS marcados.
- Parâmetros lidos (somente leitura): `parametros.CALCULO_DIFAL_INTERESTADUAL`, `param_nfe.VENDA_ESTADUAL_OP_PRESENCIAL`,
  `empresas.TIPO_DESC_TRIBUT` (quando o cabeçalho não traz), `parametros_web.difal_ufs_fcp_divisor` (UFs que somam o FCP
  no divisor da base dupla do DIFAL; catálogo `utils/parametros_catalogo.js`, assunto `fiscal`, nível sistema; sem a
  tabela ou vazio = nenhuma), `regras_ativ.CTM` (regra com CTM) e o ICMS-ST da última entrada (PIS/COFINS sem a ST).
- Pontos do fiscal aprovados em 11/11/2026 (`docs/fiscal/levantamento/00_decisoes.md`): ST sem `ALIQ_SUBTR` deduz o ICMS
  próprio (1); modo ZERO zera também o FCP do destino (3); FCP no divisor da base dupla para as UFs do parâmetro (4); FCP
  próprio só quando a UF de origem = UF de destino efetiva (5); PIS/COFINS CST 49 com alíquota 0 sem base (9); transação
  sem tributos calcula o IBS/CBS pela regra (14), também com `tributos: 'N'` na entrada (caixa "Tributos" do pedido;
  `opcoes.tributos = false` em `calcularProdutos`/`calcularServicos`).
- Avisos: "Sem regra de ICMS para a transação X" (ICMS zerado, decisão 1 da etapa 1), produto não encontrado e
  transação que não calcula tributos (ICMS, IPI e PIS/COFINS zerados; IBS/CBS pela regra, com a base total − desconto).

## Serviços e IBS/CBS (etapa 3)

```js
const { calcularServicos } = require('./servicos');
const { calcularTotalNota } = require('./calculo/totais');
const s = await calcularServicos(ctx, [
	{ servico: 39, quantidade: 1, valorUnitario: 1000, desconto: 0, status: 'A', percentualServico: 0 },
], { transaction, cabecalho: { desconto: 0, deducoesIss: 0 }, municipioIncidenciaIss: 4113700,
	responsavelRetencaoIss: 'T', subtrair: { iss: true, inss: false, irrf: false, csll: false } });
const total = calcularTotalNota({ produtos: p.totais, servicos: s.totais });
```

- Linha: líquido = total − desconto; PIS/COFINS/CSLL = líquido × alíquota da regra de PIS/COFINS (família 'S');
  base do ISS = líquido × percentual de serviço ÷ 100 (se > 0) − parte da dedução; ISS = base × alíquota da regra de
  ISSQN; retido quando a regra retém ou o responsável é TOMADOR (o responsável informado prevalece); contribuição
  previdenciária (regra `regras_contribprev`) informativa; IBS/CBS com a base líquido − ISS da linha (decisão 10).
- Linhas consideradas: aprovadas (A) e cortesia/garantia/repasse com `transacoes.CUSTO_*_SERV = 'S'`; as demais ficam
  zeradas e fora do total.
- Percentual de serviço: o informado; senão `cidades_cliente` (cliente × IBGE do destino) na saída; com o município de
  incidência informado, o do cliente nesse município (ponto 10 do fiscal; `manterPercentualComMunicipioIncidencia: false`
  zera, como o desktop — D7).
- Nota: IRRF = líquido × `parametros.IRRF` (prestador regime normal e tomador PJ); INSS = Σ base da linha (com o
  percentual da linha) × `parametros.INSS`; PIS/COFINS/CSLL retidos (regra com "reter valor") só se a soma ≥ o maior
  valor mínimo de retenção das regras retidas (abaixo, retenção 0 e aviso; os tributos próprios continuam).
- Decisão 8: tudo é sempre calculado; `subtrair.{iss, inss, irrf, csll}` só decide o que sai do total (padrão: só o ISS
  retido). PIS/COFINS/CSLL retidos pela regra sempre saem; a caixa CSLL sem CSLL retido subtrai o CSLL total.
- Transação sem tributos (ou `tributos: false`): ISS, PIS/COFINS/CSLL e retenções = 0; IBS/CBS da linha considerada
  pela regra, com a base líquido − 0 de ISS (D30, ponto 14 do fiscal).
- IBS/CBS (`calculo/ibscbs.js`): alíquota efetiva = alíquota − alíquota × redução (4 casas); valor cheio, diferido,
  devolvido (só com a flag da regra; nunca negativo) e regular com 2 casas por item; regime NENHUM zera a base. Produto:
  base = total − desconto − ICMS (decisão 5), em `calcularItem` (`ibscbs`) e em `calcularTotais` (`totais.ibscbs`);
  regras do Map sem `ibscbs` = sem regra. Não entra no total do item nem da nota.
- Totais dos serviços: `servicos, desconto, liquido, baseIss, iss, issRetido, pis, cofins, csll, irrf, inss,
  contribuicaoPrevidenciaria, retencoes { pis, cofins, csll, valorMinimo, abaixoDoMinimo, subtrair, subtraido, total },
  ibscbs, totalNota, issCabecalho (responsável, item da lista e situação de Londrina da 1ª linha) }`.
- `calcularTotalNota`: total dos produtos − PIS/COFINS retidos dos produtos + líquido dos serviços − retenções que saem
  do total; IBS/CBS de produtos + serviços.
- Parâmetros lidos (somente leitura): `parametros.IRRF`, `parametros.INSS`, `transacoes.CUSTO_CORTESIA_SERV /
  CUSTO_GARANTIA_SERV / CUSTO_REPASSE_SERV`, `cidades_cliente.PERC_SERVICO`, `cad_serv` (grupo e item da lista).
- Testes: `test/fiscal/calculo_servicos_ibscbs.test.js`; conferência com a engepad em
  `docs/fiscal/levantamento/04_servicos_ibscbs.md`, seção 6.

## Devolução, importação e permuta (etapa 4)

Especificação e conferência: `docs/fiscal/levantamento/06_devolucao_importacao_permuta.md`.

```js
// Devolução/retorno com a nota de origem (decisão 2 da etapa 1)
await calcularProdutos(ctx, [
	{ produto: 123, quantidade: 5, origem: { nota: 32811, item: 1 } },  // ou { nota, movimento } / só { nota } (liga pelo produto)
], { transaction, devolucao: { notaOrigem: 32811, ignorarNota: 0, despesasDaOrigem: false } });

// Importação: TEC com que o valor foi formado e despesas (informativas; na base só com a opção)
await calcularProdutos(ctx, [{ produto: 9, quantidade: 2, valorUnitario: 550, tecInformada: 10 }], {
	cabecalho: { importacao: { aduaneiras: 90, iof: 0, siscomex: 154.23, afrmm: 6.12 } }, // despesasImportacaoNaBaseIcms: padrão = aduaneiras, Siscomex e AFRMM
});

// Permuta: venda + entrada dos itens de troca
const { calcularPermuta } = require('./permuta');
await calcularPermuta(ctxVenda, { venda: [...], entrada: [...] }, { transaction, transacaoPermuta: 70, cabecalhoEntrada: { frete: 0 } });
```

- **Devolução com origem**: regras de todos os impostos copiadas do item de origem (`mvto_produtos`; IBS/CBS de
  `mvto_produtos_ibscbs`; CST do IPI convertido entre entrada e saída); CFOP buscado; valores recalculados com as
  alíquotas copiadas sobre a quantidade devolvida; desconto proporcional à quantidade; sem quantidade = o saldo.
  Devolução de venda (D de entrada): IPI como IPI devolvido (vIPIDevol) por padrão, ponto 17 do fiscal (`ipi_devolvido`
  do item prevalece; retorno e devolução de compra copiam `IPI_DEVOLVIDO` da origem); o IPI devolvido continua nas
  bases do ICMS e da ST como o IPI da venda.
  Regime diferente na devolução de saída: ICMS da regra de devolução (sem ela, o copiado e aviso). Origem sem CST de
  ICMS: ICMS pela busca. Avisos: item de origem não achado (→ busca de regras), quantidade acima do saldo. Saída extra
  no item: `devolucao { nota, item, movimento, quantidadeOrigem, devolvida, saldo, regimeDiferente, icmsBuscado,
  ipiDevolvido, tributosOrigemProporcionais }`.
- **Devolução sem origem** (decisão 3): regra de ICMS de devolução com a mesma busca e a mesma ordem da venda, só com o
  tipo de transação exato; regra de IPI no sentido da operação original (`regras/ipi.sentido`) com o CST convertido.
- **Importação**: reajuste pela TEC (`importacao.reajusteTec` no item), aduaneiras/IOF/Siscomex/AFRMM no item
  (`importacao`) e em `totais.importacao`, fora do total; aduaneiras, Siscomex e AFRMM na base do ICMS por padrão (LC
  87/96, art. 13, V — ponto 16 do fiscal; o IOF fora); `despesasImportacaoNaBaseIcms`: `false` = nenhuma, lista = só as
  escolhidas; "total da nota = base do ICMS" por item marcado.
- **Permuta**: entrada com origem = cliente e destino = empresa, transação de permuta (ID próprio), despesas próprias e o
  mesmo cálculo de item; `permuta { transacao, totalEntrada, retencoesEntrada, totalVenda, credito, desconto }`; com
  `TOTAL_ENTRADA_DESCONTO_PERMUTA` (ou `totalEntradaComoDesconto`) o total da entrada vira desconto na venda.
- Parâmetros lidos (somente leitura): `transacoes.TOTAL_ENTRADA_DESCONTO_PERMUTA`, `TRANS_PERMUTA`, `TRIBUT` da permuta;
  `regras_icms.CTM` e `regras_fcp` (base e "somar no total") pelo código gravado no item de origem.
- Testes: `test/fiscal/calculo_devolucao_importacao.test.js`.

## Endpoint (etapa 5)

Contrato, mapeamento do formato antigo e teste de ponta a ponta: `docs/fiscal/07_endpoint.md`.

```js
const tributacao = require('../../services/fiscal/tributacao');
const r = await tributacao.calcular(req.body, { req });
// { cabecalho, produtos: { itens, totais }, servicos: { itens, totais }, permuta, total, avisos }
const antigo = await tributacao.pedidoAntigo.calcular(corpoDoPedido, { req }); // formato do Delphi
```

- `POST /fiscal/impostos` (`routes/fiscal/impostos.js`, `controllers/fiscal/impostos.js`): 200 com o cálculo; 422
  `{ message, erros }`; 404 empresa não liberada ao usuário (`utils/filiais_usuario.js`); 503 falha inesperada.
- Sem `transacao` (etapa 6): com cliente, vale a transação padrão da empresa (`empresa_parametros.transacao_venda`,
  `transacao_venda.js`); sem ela, venda `V` de código 0 como o Delphi (`contexto.TRANSACAO_VENDA_SEM_CODIGO`) e o aviso
  "Sem transação: ..." (o adaptador antigo não recebe o aviso). Com fornecedor, a transação continua obrigatória (422).
- Decisão 1 da etapa 4: `transacoes.SOMAR_FRETE_DEVOLUCAO = 'S'` liga frete/seguro/outras proporcionais na devolução
  com origem (`opcoesDevolucao`; `devolucao.despesas_da_origem` prevalece). Decisão 7: acima do saldo, só aviso.
- Cada item de produto traz `regra` (`produtos.resumoRegra`): incidências do PIS/COFINS, "subtrair desconto da base do
  IPI", alíquota e incidência do DIFAL e a incidência da ST como estão na regra (o formato antigo devolve).
- `/pedido/imposto` (`services/vendas/pedidos.js` `imposto`) usa só o adaptador; não há repasse ao Delphi (o SAX desktop é
  apenas referência de regra; a antiga chave `IMPOSTO_DELPHI` foi removida).
- Opções só para testes/conferência: `regras`, `regrasServicos`, `parametros`, `parametrosServicos`, `percentuais`.
- Testes: `test/fiscal/endpoint_impostos.test.js` (validação, resposta, filiais, adaptador com os corpos reais da web e
  do app, controller) e `test/fiscal/pedido_imposto_rota.test.js` (troca Node/Delphi e erros do `/pedido/imposto`).

## Teste dourado (dados fictícios no demo)

`npm run test:dourado` (`jest.dourado.config.js`, `test/integracao/fiscal_dourado.dourado.js`): 27 cenários com o
resultado feito à mão (`test/integracao/fiscal_dourado_cenarios.js`) — ICMS tributado e com redução, ST por MVA (com
redução, com IPI na base, base dupla, CTM, sem alíquota de subtração), DIFAL com base dupla e única (com e sem o FCP no
divisor), origem importada com 4 %, modo ZERO, FCP, FCP-ST e FCP do destino, Simples CSOSN 101 com alíquota mensal,
desoneração, monofásico, desconto implícito × explícito, rateio do cabeçalho, devolução com a nota de origem (IPI
devolvido), transação sem tributos (IBS/CBS) — contra os bancos `demo_*` (dados de `demo/dados/fiscal_dourado.js`,
recriados a cada execução) e o `POST /fiscal/impostos` em processo. Contas, resultado e pontos para decisão:
`docs/fiscal/09_teste_dourado.md`.

## Etapa 6: transação e gravação do pedido (6A–6C)

Proposta, decisões e andamento: `docs/fiscal/08_etapa6_proposta.md`.

```js
// Gravação do pedido (controllers/vendas/pedido_venda_gravacao.js), dentro da transação do banco
const r = await tributacao.calcular(impostosPedido.entradaDoCalculo({ filial, cliente, transacao, consumidorFinal, presenca, frete,
	despesas, produtos, servicos, subtrair }), { transaction, req, incluirRegras: true });
impostosPedido.cabecalhoImpostos(r);                 // colunas de cad_orca
impostosPedido.colunasProduto(r.produtos.itens[0]);  // colunas de pro_orca (precisa de incluirRegras)
impostosPedido.linhaIbsCbs(r.produtos.itens[0].ibscbs); // pro_orca_ibscbs / ser_orca_ibscbs
impostosPedido.totalGeral({ resultado: r, despesas, acrescimo, temProdutos }); // TOTAL_GERAL (fórmula do desktop)
```

- `incluirRegras` (opção de `calcular`, `calcularProdutos` e `calcularServicos`): cada item traz `regras` (as regras
  aplicadas inteiras — justificativas, indicadores de base e de soma no total). O endpoint não manda.
- Mapeamento cálculo → colunas do desktop: `services/vendas/pedido_impostos.js` (puro). Transação: `transacao_venda.js`.
- `POST/PUT /pedidos_venda` recalculam e ignoram os impostos do corpo (decisão 7); pedido aprovado não recalcula (17).
- `GET /pedidos_venda/transacoes?filial=`: `{ parametro, transacoes, restrita_ao_vendedor }` (decisão 4).
- Parâmetro no catálogo `utils/parametros_catalogo.js` (assunto Vendas, por empresa, tipo `transacao`); o
  `GET /parametros_sistema/empresa/:filial` manda `opcoes` com as transações da empresa e a gravação confere a escolhida.
- `POST /mvto_tributo` responde 410 (decisão 18). A saída de emergência `IMPOSTO_DELPHI` (decisão 21) foi removida: o Node não usa o Delphi.
- Testes: `test/fiscal/etapa6_pedido.test.js` (sem banco) e `test/integracao/pedido_venda_impostos.dourado.js` (gravação
  contra o demo, no `npm run test:dourado`).

## Etapa 0 do faturamento: tributos gravados na nota (`nota.js`)

Decisões de 05/12/2026. Toda gravação de nota (hoje a nota de entrada do `POST /faturamentos`; depois a nota de saída e o
faturamento de pedido) grava cabeçalho e itens e, **na mesma transação**, chama `gravarTributos(codigo, { transaction })`:

1. Relê `cad_nf`, `mvto_produtos` (TIPO `F`) e `mvto_servicos` e monta a entrada do cálculo (`entradaDaNota`): quantidade e
   unitário voltam para a unidade do item (÷/× `FATOR_QTDE`), `TOTAL` é o bruto (como o desktop), frete/seguro/outras do
   cabeçalho são rateados pelo cálculo, presença e frete do formato do desktop para o da NF-e.
2. Calcula com `calcular(entrada, { incluirRegras: true, regrasInformadas })`. Item com **impostos digitados**
   (`REGRA_ICMS = 0` e CST de 3 ou 4 caracteres) usa as próprias colunas como regras (`regrasDigitadas`); o IBS/CBS segue a
   regra. `regrasInformadas` é só opção interna: o corpo do `POST /fiscal/impostos` nunca a recebe.
3. Apaga e regrava `mvto_tributos` (uma linha P por produto e S por serviço, como `TTributos.NewRecalcular_Tributos`, mais o
   DIFAL por item), `mvto_produtos_ibscbs` / `mvto_servico_ibscbs`, as colunas de regra e alíquota dos itens (o item digitado
   só recebe as despesas rateadas e os valores) e os totais de `cad_nf` com o `TOTAL_NF` do cálculo (+ adicional financeiro).
   O CFOP escolhido na tela prevalece; sem ele, o da regra, com ponto. Grava só as colunas que existem na base.

Quem grava a nota confere a digitação: `itens[].tributos` (`colunasDigitadas`, 422 com todos os problemas) só com a
transação de impostos digitados (`TRANSF_IMPOSTOS = 'S'`) ou a permissão 033.19 (403 com o caminho). Os impostos mandados
pelo front nunca são gravados direto. Erro do cálculo vira 422 e nada é gravado.

Conferência só de leitura na engepad (gravações capturadas, sem escrever), em 05/12/2026: saídas pela regra 37 de 39 notas
iguais ao desktop (as 2 são devoluções de compra em que o desktop refez PIS/COFINS depois de copiar a origem — levantamento
06); itens digitados 40 de 40; entradas 26 de 30 (as 4 são notas importadas do XML do fornecedor, que o desktop não
calcula — a importação do XML fica para depois).

O motor antigo `services/impostos/` (e os scripts `scripts/impostos_*.js` e os planos `docs/plano_calculo_impostos*.md`)
foi removido em 05/12/2026: a pré-nota de serviço da imobiliária (`services/imobiliaria/ordem_repasse_prenota.js`) passou a
usar este serviço, com o gravado conferido igual ao do motor antigo (engepad: 10.125 combinações de CFOP/COFINS/ISS e
7.200 de IBS/CBS).

