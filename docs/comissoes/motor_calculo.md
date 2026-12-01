# Motor de cálculo da comissão — levantamento do desktop e o serviço da API

Data: 29/11/2026. Etapa A dos pendentes das comissões (decisões 2, 11, 16, 21 e seção 5 de [`decisoes.md`](decisoes.md)).
Serviço: `services/vendas/comissao_calculo/`. Comparação com o gravado pelo desktop: `scripts/comissoes_comparar_desktop.js`.

## 1. Onde o desktop calcula

| Rotina | Fonte | Grava | Quando |
|---|---|---|---|
| Gerador de comissões s/faturamento (344) | `_Shared/uComissaoUtils.pas` `gerarComissao` + `ComissaoAutoFat` (358-835, 970-2232) | `comis_nf` → `comis_ger`, `comis_pgto`, `vend_nf` | Menu do gerador, por período e vendedor |
| Gravação da nota | `VENDAS/FuncoesVendas.pas` `GeraComissaoNF` (15901-17570) | idem | Ao faturar (NF, venda rápida, faturamento em lote) |
| Gerador s/pedido (344, com `COMIS_ORC = S`) | `VENDAS/GeradorComisOrca.pas` `ComissaoAutoFat` (442-790) | `comis_orca` → `comis_gerorca`, `vend_orca`, depois `comis_nf`/`comis_ger` das notas | Menu do gerador s/pedido |
| Gravação do pedido | `FuncoesVendas.pas` `GeraComissaoOrcamento` (17590-18420) | `comis_gerorca` (com `PARCELA_ID`) | Ao gravar o pedido |
| "Comissões dos produtos/serviços" (Gerenciador) | `VENDAS/GerencComiss.pas` 1327-2570 + `ComisProdServ.pas` | só mostra (o "Recalcular" copia a regra para a grade) | Janela por item |
| Escolha da regra | `_Shared/uComisVende.pas` `RegraComissaoNew` (565-909) | — | Todas as rotinas acima |
| Base do item | `uComisVende.pas` `ValorBaseCalculo` (973) e `FuncaoRentabProdutoNew` (930) | — | Todas |

O serviço segue o **gerador s/faturamento** (origem `gerador`, a do "Recalcular pela regra") e reproduz a **gravação da nota**
(origem `faturamento`) para a comparação com o que está gravado. O pedido segue o gerador s/pedido.

## 2. Regras, na ordem do desktop (nota)

1. **A nota entra?** Não cancelada, NF-e não denegada e a transação gera comissão (`transacoes.COMISSAO = 'S'`), ou a nota
   referencia outra (`REFERENCIAR = 'S'`) cuja transação gera comissão. Nota com comissão já paga não é recalculada pelo gerador.
2. **Vendedores**: `vend_nf` agrupado por vendedor, na ordem do `SEQ`. Comissionado = cadastro **atual** do colaborador
   (`cad_vend.COMISSIONADO <> 'N'`; vazio conta como comissionado). `QTDE_COMIS` = quantos são comissionados. Mais de um →
   venda **compartilhada** (`VENDA_COMPART = 'C'`); se algum for indicação (`cad_vend.TIPO = 'I'`), a regra tem de ser de indicação.
3. **Dados da venda** (iguais para todos os itens): desconto total (`DESC_PROD + DESC_SERV`, em valor e em % arredondado a
   2 casas), % do ICMS (`VALOR_ICMS / BASE_ICMS`), prazo médio da nota, juros do cliente (`cad_clie.PERC_ACRESC`) e da forma de
   pagamento (`cad_fpgt.ACRESCIMO`, ignorado na devolução).
4. **Títulos a receber**: todos os `ct_receb` da nota (na devolução que referencia outra nota, os da nota devolvida). Sem
   título, uma linha vazia. Valor para a comissão = o pago na baixa parcial, senão o valor. Com mais de um título, a base de
   cada item é dividida na proporção do título (uma linha de `comis_ger` por título, com `CONTA_RECEBER_ID`).
5. **Para cada vendedor × produto × título** (produtos: mesmo o vendedor não comissionado é calculado, mas não gravado):
   - valor do item = `UNITARIO × QUANTIDADE − DESCONTO` (ou sem tirar o desconto com `COMISSAO_VALOR_BRUTO_ITEM = S`);
   - **situação do item**: cortesia (C), garantia (G) e repasse direto (D) sem comissão quando a transação não comissiona
     (`COMIS_CORTESIA/GARANTIA/REPASSE_PROD|SERV = 'N'`); `R` nunca. O % fica zero e o resto do estado fica o do item anterior;
   - **regra** (seção 3), com a venda compartilhada sem regra tentando de novo como geral;
   - **base** = `ValorBaseCalculo(BASE_COMIS)` × incidência da regra; menos o **ICMS da nota inteira** se a regra desconta o
     ICMS; zero se a transação não calcula (`CalculaComissao`); dividida por `QTDE_COMIS` se a base compartilhada da regra é
     "D"; proporcional ao título;
   - **comissão** = base × % da regra.
6. **Serviços**: igual, só para vendedores comissionados; o item bloqueado também volta a base compartilhada para "D".
7. **Gravação**: `comis_ger` com a base arredondada a 2 casas (`ROUND` do MySQL) e a comissão em 7 casas; só vendedores
   comissionados; a regra que dá crédito ao cliente (`GERAR_CREDITO`) grava comissão zero e lança `cred_clie`.
   Depois `comis_pgto` (uma por nota ou por título, `TIPO_PGTO_COMIS`) e os totais em `vend_nf`.
8. **Faixa de valores** (`COMISSAO_POR_FAIXA_DE_VALOR = S` e regra com faixa): o gerador roda duas vezes; na segunda, o % é o
   da primeira faixa cujo "valor até" cobre a soma da base das comissões a pagar do mesmo mês (`PERIODO_COMISSAO_FAIXA_VALORES`).

### Estado herdado entre itens (fiel ao desktop)

O desktop guarda %, regra, base compartilhada, incidência, desconto do ICMS e crédito em variáveis da rotina. Item **sem regra**
fica com % 0 e base compartilhada "D", mas **a incidência é a da última regra encontrada** (no começo, zero). Por isso, nas bases
medidas, quase todos os itens sem regra têm `BASE = 0` em `comis_ger`, e os que vêm depois de um item com regra têm a base cheia.
O serviço reproduz isso (`incidencia_inicial`, padrão 0) — é o que dá o mesmo resultado que o desktop.

## 3. Escolha da regra (`RegraComissaoNew`)

Condições (todas): rentabilidade (valor ou % da margem do item sem juros), desconto (total da venda ou do item, por % ou
valor, entre o inicial e o final), ICMS (valor ou %), prazo médio; cliente (geral; condicional por domínio
estadual/interestadual/internacional, pessoa, consumidor final e atividade; específica por cliente, região ou subregião);
centro de custo, transação (com a empresa), empresa, série, forma de pagamento, tipo de recebimento (**só com
`TIPO_PGTO_COMIS = P`**), vendedor e tabela de preço; produto (geral; condicional por grupo, subgrupo, marca, classificação
fiscal, fornecedor e tipo; específica por produto, classificação, marca, subgrupo ou grupo) ou serviço (geral; específica
por serviço ou grupo); venda compartilhada e indicação.

Prioridade (ORDER BY do desktop): aplicação em produtos (E, C, G, N), em serviços, sub-aplicação de produtos e de serviços,
tabela, vendedor, forma de pagamento, série, transação, empresa, centro de custo, região e sub-região, e depois as condições
(com condição antes de sem condição; sinais na ordem `=, >=, <=, >, <`; valores crescentes). O MySQL ordena os ENUM pela
posição, e o serviço faz igual.

% da regra: fixo; ou variável pela LBV (`TIPO_PERC = V`: % × margem da venda ÷ margem de tabela, ou a LBV fixa da regra),
com teto no % da regra se `LIMIT_COMIS` da regra = S; ou a faixa de valores.

## 4. Parâmetros que o motor lê

| Parâmetro | Nível | Efeito no cálculo |
|---|---|---|
| `BASE_COMIS` | sistema | Base do item (C, U, V, VJ, RC, RCJ, RU, RUJ). |
| `COMISSAO_VALOR_BRUTO_ITEM` | sistema | Valor do item com ou sem o desconto. |
| `TIPO_PGTO_COMIS` | sistema | Por parcela: o tipo de recebimento entra na regra; a faixa usa o título; o pedido divide pelas parcelas. |
| `COMISSAO_POR_FAIXA_DE_VALOR` + `PERIODO_COMISSAO_FAIXA_VALORES` | sistema | Faixa de valores (só no gerador). |
| `BASE_COMPART` | sistema | **Só** na gravação da nota de devolução que considera a origem (comissão proporcional). O gerador usa a base compartilhada **da regra**. |
| `BASE_PEDIDO_COMPART` | sistema | **Nenhum**: nenhuma rotina de cálculo lê (só a tela de parâmetros grava). |
| `LIMIT_COMIS` | sistema | Não muda o cálculo; é o teto da edição manual por item. |
| `COMIS_ORC` | sistema | Não muda o cálculo; decide o gerador (s/faturamento ou s/pedido) e os menus. |
| `COBRANCA_FRETE` | empresa | Só na comissão a pagar por parcela (despesas tiradas de cada parcela), não nos itens. |

Todos já estão no catálogo (`utils/parametros_catalogo.js`, assunto Comissões); as explicações foram ajustadas nesta etapa
(o "Recalcular pela regra" do SAX Web e o que `BASE_COMPART`/`BASE_PEDIDO_COMPART` realmente fazem).

## 5. Tabelas lidas

`principal`: `parametros`, `empresas` (UF), `regras_comis`, `itens_regra_comis`, `faixa_valores_regra_comissao`, `cad_nf`,
`transacoes` (da nota e da devolvida), `mvto_produtos` (TIPO = F), `mvto_servicos`, `vend_nf`, `for_prod`, `comis_ger` (da
nota devolvida), `comis_pgto` (faixa), `cad_orca`, `pro_orca`, `ser_orca`, `vend_orca`, `par_orca`.
`publico`: `cad_clie`, `clientes_subregiao`, `subregioes`, `cad_fpgt`, `cad_prod`, `cad_serv`, `cad_vend`.
`financeiro`: `ct_receb`, `cred_clie`.

## 6. Diferenças entre as rotinas do desktop (reproduzidas como "origem")

| Ponto | Gerador (`gerador`) | Gravação da nota (`faturamento`) |
|---|---|---|
| Valor do item | `UNITARIO × QTDE` (4 casas) | `RoundDec(UNITARIO × QTDE, 2)` |
| Situação do produto | C/G/D conforme a transação, R nunca | C, D e G sempre sem comissão |
| Situação do serviço | conforme a transação | não olha |
| Serviço por título | divide se há mais de um título | divide se o título tem valor |
| Arredondamento do serviço | 7 casas | `Round` do Delphi a 2 casas |
| Devolução "considerar a origem" | pela regra | proporcional à comissão da nota devolvida (`BASE_COMPART`) |
| Quem é gravado | comissionado ≠ "N" | comissionado = "S" |
| Faixa de valores | soma do mês | não calcula (passa zero) |

O "Recalcular" do Gerenciador do desktop (`GerencComiss.pas`) ainda tem diferenças próprias: considera compartilhada só a do
vendedor de `SEQ = 1` nos serviços, conta os vendedores por `vend_nf.COMISSIONADO`, não olha a situação dos serviços, mantém a
base gravada na comissão por parcela e passa como "total do período" a base da linha. O SAX Web usa o gerador em todos os casos.

## 7. Defeitos do desktop encontrados

1. A regra só de serviço (produtos "não aplicável") perde para a regra geral, porque a prioridade de produtos vem antes da de
   serviços no ORDER BY. **Reproduzido** (é o resultado que o desktop grava).
2. Item sem regra herda a incidência da regra anterior (ver 2). **Reproduzido**.
3. "Descontar ICMS" tira o ICMS da nota inteira de cada item. **Reproduzido**.
4. No "Comissões s/Produtos no Pedido" do Gerenciador, o valor do item passado para a regra é o do item anterior
   (`ValorBrutoLiquidoUtilizado` calculado depois da regra). **Não copiado** (o SAX Web usa o gerador).
5. Em `GeraComissaoOrcamento`, o % de desconto do item usa uma variável nunca preenchida. **Não copiado**.
6. Empate de prioridade entre regras: o desktop pega a primeira que o MySQL devolver; o serviço pega o menor código e marca
   `empate` (a tela avisa).
7. `BASE_PEDIDO_COMPART` não é lido por nenhuma rotina.

## 8. Comparação com o desktop (`scripts/comissoes_comparar_desktop.js`)

Só leitura (sessão `READ ONLY`, só `SELECT`, `ROLLBACK` no fim). Para cada nota da amostra, o script calcula as quatro
variantes do desktop (gerador × gravação da nota; incidência inicial 0 × 100) e compara com `comis_ger` (`COD_PED = 0`) linha a
linha (vendedor × tipo × item × título), com tolerância de 1 centavo na base e na comissão. Saída só com códigos.

```
node scripts/comissoes_comparar_desktop.js --env <.env> --prefixo <base> --amostra 600 --semente 11 [--desde 2026-01-01] [--com-comissao] [--vendedor N]
```

### Resultado (29/11/2026)

| Base | Amostra | Notas idênticas | Linhas idênticas | Linhas com comissão > 0 idênticas |
|---|---|---|---|---|
| engepad (local; 0 regras, BASE_COMIS V, por parcela) | 221 notas (todas) | 201 (91,0%) | 573 de 758 (75,6%) | — (nenhuma comissão > 0) |
| chavencomga (241; 1 regra, BASE_COMIS U, por faturamento) — aleatória 2021–2026 | 600 notas | 504 (84,0%) | 3.510 de 3.794 (92,5%) | 7 de 173 |
| chavencomga — comissões de 2026 (a regra de hoje já existia) | 8 notas (todas com comissão) | 8 (100%) | 42 de 42 (100%) | 42 de 42 (100%) |

Variante que mais acertou: gerador com incidência inicial 0 (589 das 600 notas); 11 notas só batem com a gravação da nota ou
com a incidência herdada de uma regra anterior (o desktop reaproveita a incidência entre notas no mesmo lote do gerador).

Todas as divergências foram explicadas por **dados alterados depois do cálculo** (nenhuma por regra do motor):

| Motivo (script) | Linhas | Explicação |
|---|---|---|
| `regra_do_desktop_excluida_ou_restrita_depois` | 154 | Em 2022–2023 os vendedores 31, 41, 50 e 51 tinham 1% (comissão gravada = 1% da base); hoje a única regra (1) vale só para o vendedor 46. |
| `titulos_a_receber_mudaram_depois` | 86 | A baixa parcial e a renegociação criaram títulos novos na nota depois do cálculo; o motor divide pelos títulos de hoje. |
| `regra_criada_ou_ampliada_depois` | 61 | Vendedor 46 em 2022–2023: gravado sem regra (base 0, incidência 0); a regra 1 foi criada depois. |
| `vendedor_hoje_nao_comissionado` | 55 | Colaborador marcado como não comissionado depois (o motor lê o cadastro atual, como o desktop). |
| `nota_fora_do_calculo_hoje (transacao_sem_comissao)` | 10 (4 notas) | A transação deixou de gerar comissão; calculando como se gerasse, as 4 notas batem. |
| `base_zero_no_calculo_incidencia_herdada` | 4 | Base cheia sem regra no desktop: incidência de uma regra (hoje excluída) de outra nota do mesmo lote. |

Na engepad (sem regras), as divergências são notas cuja transação deixou de gerar comissão (180 linhas; 17 de 19 notas
bateriam), canceladas depois (2), títulos alterados (2) e vendedor não comissionado (3).

Limitação: a chavencomga tem uma regra só (fixa, geral para produtos, vendedor e transações específicos), então as condições
(desconto, rentabilidade, ICMS, prazo, região, LBV, faixa, crédito) estão cobertas pelos testes com casos fictícios
(`test/vendas/comissao_calculo.test.js`), não pela comparação. Vale repetir o script numa base com mais regras.
