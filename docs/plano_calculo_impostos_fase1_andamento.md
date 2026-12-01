# Fase 1 do plano de impostos: andamento (09/11/2026)

Complementa `plano_calculo_impostos.md` e os anexos A a E. O Delphi continua só em leitura; nada foi gravado em banco.

## 1. Decisões registradas (resposta do Edmilson em 09/11/2026)

| # | Decisão |
|---|---|
| D1 | Exportar o log do serviço (`xlog.log`, ação '1', "API DE IMPOSTOS") para usar como gabarito do serviço atual: autorizado. Busca em andamento nos bancos de teste do 241. |
| D2 | Correções fiscais seguem **SAX → Node** (nunca só no Node). |
| D3 | O Edmilson opera o vigia de sincronia (`scripts/impostos_sync_sax.js`). |
| D4 | Diferença aceita no modo `comparar`: **zero centavo**. |
| D5 | Cliente piloto: **dp**. |
| D6 | Primeira versão com **tudo** (ICMS, ST, DIFAL, FCP, IPI, PIS, COFINS, ISS, retenções, IBS/CBS). |
| D7 | Entrada: recalcular só nas transações marcadas para validar as regras; nas demais manter os valores do XML. |
| D8 | Versionar arquivos de teste: **tarefa separada, fora deste plano** (interpretação: nada do corpus é versionado por enquanto; `test/impostos/golden/` fica só local). |
| D9 | Telas que exibem os campos novos: tarefa separada, fora deste plano. |
| D10 | Próximo passo: Fase 1. |

## 2. O que a Fase 1 entregou até agora

Em `api/services/impostos/`:

| Arquivo | Conteúdo |
|---|---|
| `dinheiro.js` | `decimal.js` (versão 10.4.3, fixa); `D`, `roundDec` (meia-casa para longe do zero), `currency` (4 casas, empate para o par), `pct`. |
| `enc_subst.js` | `EncSubst` do Delphi (marcador de PPB nas justificativas). |
| `banco.js` | `dbDaEmpresa()`: acesso somente leitura, com injeção de `db` para uso em API, testes e scripts. |
| `regras/produto.js` | atributos do produto usados pelas regras. |
| `regras/ipi_ii.js` | `resolverRegraIpiII` (conversão de `RegraIPIeII_New`). |
| `regras/icms.js` | `resolverRegraIcms` (conversão de `RegraICMS_New`, com pauta, Simples mensal, DIFAL fixo e EncSubst). |
| `regras/pis_cofins.js` | `resolverRegraCofins` (PIS, COFINS e CSLL; conversão de `RegraCofins`). No serviço atual, `:GRUP` de serviço fica sem valor (reproduzido). |
| `regras/fcp.js` | `resolverRegraFcp`. |
| `regras/cfop.js` | `resolverRegraCfop` (CFOP completo, ex. "6.401"). Desvio documentado: lista de CFOPs vazia devolve '' (no Delphi daria erro de SQL). |
| `regras/iss.js` | `resolverRegraIss`. Ainda sem comparação com o corpus (não há ISS nos itens de produto). |
| `contexto.js` | Empresa e destinatário (cliente/fornecedor, por código ou CPF/CNPJ), com as mensagens de erro do Delphi. |

Testes: `test/impostos/dinheiro.test.js`, 9 de 9 passando. Scripts: `scripts/impostos_validar_regras.js` (resolvedores x corpus), `scripts/impostos_sync_sax.js`, `scripts/impostos_extrair_corpus.js`.

`package.json` ganhou `decimal.js` 10.4.3 (backups dos `package*.json` anteriores no scratchpad da sessão).

## 3. Validação dos resolvedores contra o corpus (saídas, exceto o grupo "sem imposto")

Compara o código da regra que o Node escolhe com o `REGRA_ICMS`/`REGRA_IPI` gravado pelo desktop no item (454 itens de saída, 5 clientes).

| Modo | ICMS igual | IPI igual |
|---|---|---|
| **tela** (transação real, como a NF) | 289 de 454 (63,7%) | 328 de 454 (72,2%) |
| **serviço** (transação 0, tipo 'V', como `/sax/imposto`) | 271 de 454 (59,7%) | 343 de 454 (75,6%) |
| só notas emitidas depois da última alteração das regras do cliente, modo tela | 162 de 206 (78,6%) | 228 de 302 (75,5%) |

Causas das diferenças no modo tela (ICMS, 165 itens diferentes):

| Causa | Itens |
|---|---|
| Imposto aplicado **sem regra gravada** (digitado, alterado à mão ou importado) | 83 |
| Regra gravada **alterada depois da nota** (deriva no tempo) | 34 |
| Regra gravada não casa hoje e não mudou depois da nota (troca manual na tela, ou cadastro do cliente mudou) | 21 |
| Sem regra gravada, mas já havia regra na data da nota | 12 |
| Regra gravada foi apagada | 7 |
| Regra gravada é candidata, mas outra tem prioridade (ordem/empate) | 4 |
| Sem regra gravada; a regra de hoje é posterior à nota | 4 |

### 3.1 PIS/COFINS, FCP e CFOP (454 itens de saída, grupo "sem imposto" excluído)

| Resolvedor | Modo tela | Modo serviço |
|---|---|---|
| PIS/COFINS (`REGRA_COFINS`) | **448 de 454 (98,7%)** | 296 de 454 (65,2%) |
| FCP (`REGRA_FCP`) | **444 de 454 (97,8%)** | 439 de 454 (96,7%) |
| CFOP (comparado com o CFOP gravado no item) | **378 de 454 (83,3%)** | (igual à tela: o CFOP usa a transação real) |
| Entradas que recalculam (5 itens) | COFINS 5/5, FCP 5/5, IPI 5/5, CFOP 3/5, ICMS 0/5 | |

**Achado importante:** o resolvedor de PIS/COFINS bate quase sempre pelo caminho da tela (98,7%) e cai para 65,2% pelo caminho do serviço. Testei a hipótese do tipo de pessoa não inicializado (D.8 item 3): a taxa não muda. A causa é o **código da transação enviado como 0**: regras de PIS/COFINS aplicadas a uma transação específica (`APLIC_TRANS = 'E'`) nunca são escolhidas pelo serviço, e no corpus isso atinge cerca de 1/3 dos itens. O JSON que a web manda já traz `codigo_transacao`, mas o serviço não o repassa às regras (só ao CFOP). Pela decisão D2, isso é uma limitação do SAX a corrigir **no SAX** e replicar no Node; o Node reproduz o comportamento atual até lá. Também é o ponto que mais depende do gabarito do serviço (D1): se o serviço de fato descarta a transação, a web hoje aplica regras diferentes das da NF em ~1/3 dos itens.

Leitura: cerca de 78% das diferenças (128 de 165) são deriva no tempo ou imposto sem regra, **não erro do port**. Restam ~37 itens (8% dos 454) sem explicação nos dados (21 + 12 + 4). O corpus **não prova** que o resolvedor está certo; ele não mostra erro evidente. Para fechar, falta o gabarito do serviço (D1).

Confirma por dados o que o código indicava (Anexo B.3): **o caminho do serviço difere do da tela** nas regras ICMS aplicadas por transação específica (`APLIC_TRANS = 'E'`), que o serviço nunca escolhe.

## 4. Pendências da Fase 1

- Resolvedores restantes: `RegraContribPrev` e `RegraICMS_Devolucao` (ainda por ler) e IBS/CBS (`TRegraIBSCBS.CreateBuscaRegra*`, lido no Anexo do plano, seção 8).
- `entrada.js` (validação do JSON de entrada, fator e valor bruto, unidade de medida do produto) e o cálculo propriamente dito (Fase 2).
- Causa dos 17% de CFOP diferente do gravado (378 de 454 batem): não investigada (provável deriva de regra ou CFOP alterado à mão).
- Conferir os ~37 itens sem explicação com o gabarito do serviço (D1).
- Entrada: poucos casos (5); procurar mais clientes com a validação ligada.
- Sem SUFRAMA e sem Simples mensal no corpus: casos sintéticos.
