# Fase 2 do plano de impostos: andamento (09/11/2026)

Complementa os anexos A a E e `plano_calculo_impostos_fase1_andamento.md`. O Delphi continua só em leitura; nada foi gravado em banco. Nada foi ligado à API ainda (o `POST /pedido/imposto` continua chamando o serviço do desktop).

## 1. Entregue

Em `api/services/impostos/`:

| Arquivo | Conteúdo |
|---|---|
| `calculo/item.js` | **Motor puro** por item (sem banco): IPI (alíquota, valor, Lei 400, desconto tipo I/E), ICMS (base, diferimento, recolhimento), DIFAL, ICMS-ST (MVA, pauta, subtração, variante CTM), PIS, COFINS, FCP e total líquido. Conversão de `TItemImpostosPedido.calcular`, com `decimal.js`. |
| `entrada.js` | Normaliza o item do JSON: produto (código ou número do fabricante), unidade de medida (`unid_prod`: sigla informada, senão a padrão de saída), fatores e valor bruto. Mensagens de erro do Delphi. |
| `calculadora.js` | `CalculadoraImpostos.calcularDocumento(entrada)`: carrega empresa e destinatário, resolve as regras **como o serviço atual** (transação 0, tipo 'V'), roda o motor, resolve o CFOP e devolve o JSON no formato do serviço (Anexo A). Somente leitura. |
| `index.js` | Exporta `CalculadoraImpostos`, `ErroImposto`, `dinheiro`. |

Testes: `test/impostos/calculo.test.js` (22 casos calculados à mão, incluindo os marcados PARIDADE) e `dinheiro.test.js`: **31 de 31 passando**.

Scripts: `scripts/impostos_testar_calculo.js` (motor x corpus, com a regra gravada no item), `scripts/impostos_e2e.js` (calculadora completa, com resolução de regra no banco, x corpus).

## 2. Resultado: motor puro x corpus (427 itens de saída, regra gravada no item)

Itens com **todos os 14 campos** iguais ao desktop: **279 de 427 (65,3%)**.

| Campo | Exato | Diferente |
|---|---|---|
| Recolhimento de ICMS | 100,0% | 0 |
| Base do ST | 98,1% | 6 |
| Base e valor do IPI | 97,2% / 94,1% | 12 / 23 |
| FCP (base e valor) | 97,7% | 10 |
| DIFAL (4 casas) | 95,6% | 3 (+16 de 1 centavo) |
| Valor do ST | 94,1% | 25 |
| Valor do ICMS | 91,1% (92,3% com o "para consumo" da nota) | 33-38 |
| PIS/COFINS valor | 90,4% (91,3-91,6% com o consumo da nota) | 36-40 |
| ICMS base | 87,8% (89,0% com o consumo da nota) | 43-48 |
| PIS/COFINS base | 85,5% | 62 |

As diferenças que sobram têm explicação conhecida (Anexo D, D.8, e Fase 0, seção 3): a tela usa opções da regra que o serviço ignora (frete, desconto, base de PIS/COFINS cheia, base do FCP, FCP-ST); em itens com ST cuja regra não soma o IPI à base do ST o motor devolve IPI 0 (reprodução do Delphi, ainda a confirmar); o desktop mantém base de ICMS mesmo com ICMS zero.

## 3. Resultado: calculadora completa ponta a ponta (454 itens de saída, regras de hoje)

| | |
|---|---|
| Itens calculados sem erro | 454 de 454 |
| Itens com os 12 campos iguais ao desktop (±0,005) | 89 (19,6%) |
| ICMS, IPI e PIS/COFINS escolhidos = os gravados | 127 itens; destes, 61 (48%) com todos os campos iguais |
| Alguma regra escolhida é outra | 327 itens; destes, 28 (9%) com todos os campos iguais |
| CFOP igual ao gravado | 317 de 454 (70%) |

Leitura: a concordância baixa vem da **escolha de regra**, não da conta. Com as regras gravadas no item, o motor acerta 65% dos itens em todos os campos; pelo caminho completo do serviço (transação 0, cadastro do cliente, regras de hoje), só 28% dos itens têm as três regras iguais às da tela. Isso pode ser (a) o serviço realmente escolher regras diferentes da tela, (b) deriva de regras/cadastro desde a nota, (c) imposto digitado à mão na tela (83 itens de ICMS sem regra gravada), ou (d) erro de leitura meu. **Sem uma amostra de respostas reais do serviço (D1) não dá para separar (a) de (d).**

## 4. Pontos de paridade que dependem do gabarito do serviço (D1)

1. IPI zerado pelo bloco de ST (Anexo D, D.8 item 1).
2. Código da transação enviado como 0 às regras de ICMS, IPI, PIS/COFINS e FCP (só o CFOP recebe a transação real).
3. Variáveis não inicializadas (`pessoaDestino`, `cfopID`, `transacaoID`, acumuladores de PIS/COFINS).
4. Base de PIS/COFINS pela base do ICMS (reduzida) em vez da base cheia da tela.
5. Frete e desconto sempre na base do ICMS (ignora `SOMA_FRETE_BASE_ICMS` e `SUBTRAIR_DESCONTO_BASE_ICMS`).

## 5. Pendências

- Gabarito do serviço: busca de `API DE IMPOSTOS` no log dos bancos de teste (D1), com janela recente pelo índice de data; se não houver, exportar de produção.
- Itens fora do motor: ST com subtração de ST de entrada anterior (consulta pronta, ainda não comparada) e ST variante CTM (precisa do CNAE do cliente; implementada, sem caso no corpus).
- ISS, retenções (INSS/IRRF/CSLL) e IBS/CBS (D6: primeira versão com tudo): resolvedores de ISS e IBS/CBS prontos/lidos; falta o cálculo e a conferência.
- Devolução e entrada pelas regras da transação (D7).
- ~~Ligação à API com `IMPOSTOS_MOTOR`~~: feita (seção 6). Falta ligar o piloto `dp` em `comparar` no servidor da API (depende de você, ver 6.3) e acompanhar o log.
- Mapeamento da modalidade de frete (`StrToFreteCompradorSax`) para o número que o CFOP e o ICMS esperam: hoje só 'S' = 5.

## 6. Ligação à API (Fase 3, parte 1): despachante com três modos

### 6.1 O que mudou no código existente

- `services/vendas/pedidos.js`: a função que chama o serviço do desktop foi **renomeada** para `impostoDelphi` (corpo intacto) e `module.exports.imposto` passou a ser um despachante de 3 linhas que chama `services/impostos` (`motor.calcular(params, impostoDelphi)`). Os dois chamadores (`controllers/vendas/pedido.js`, rota `POST /pedido/imposto`, e `controllers/financeiro/mvto_tributo.js`) continuam iguais.
- Novos: `services/impostos/motor.js` (despachante), `services/impostos/comparar.js` (comparação com zero centavo) e `services/impostos/index.js` (exporta `motor`).
- **Padrão sem configuração = `delphi`**: o comportamento é exatamente o de hoje.

### 6.2 Modos (`IMPOSTOS_MOTOR`, por empresa)

| Modo | O que faz |
|---|---|
| `delphi` (padrão) | só o serviço do SAX desktop |
| `comparar` | o desktop responde (resposta, tempo e erros inalterados); o Node calcula em segundo plano numa cópia do corpo e grava **uma linha JSON por chamada** em `logs/impostos_comparar.log` (igual / diferente, até 40 diferenças por campo, ou `erro_no_node`). Falha do Node nunca afeta a resposta. |
| `node` | só a `CalculadoraImpostos` (a virar depois da sua aprovação e do período em `comparar`) |

Tolerância da comparação: **zero centavo** (valores em 2 casas; D4). Também compara regra, CST e CFOP.

### 6.3 Como ligar o piloto `dp` (você)

No `.env` do servidor da API, uma linha por empresa (o nome usa o prefixo em maiúsculas):

```
EMPRESA_DP_IMPOSTOS_MOTOR=comparar
```

e reiniciar a API. Para voltar, apague a linha (ou `delphi`). A chave **não** está no `.env.example` de propósito: o `dotenv-safe` exige que toda chave do exemplo exista no `.env` e a API não subiria sem ela.

O log fica em `logs/impostos_comparar.log` (já ignorado pelo git pelo padrão `*.log`); outro caminho com `IMPOSTOS_COMPARAR_LOG`. Cada chamada em `comparar` faz as consultas de regra do Node além das do desktop (só leitura, empresa piloto).

### 6.4 Testes

`test/impostos/motor.test.js` e a comparação: 13 casos (modo padrão, modo desconhecido, `node`, `comparar` igual / diferente / erro do Node / erro do desktop, cópia do corpo, tolerância de centavo). Total de impostos: **44 de 44 passando**.

## 7. Primeiro gabarito real do serviço (D1)

A busca no log (`<prefixo>_xlog.log`, ação '1', "API DE IMPOSTOS") nos 113 bancos de teste do 241 achou **6 chamadas, todas no `dp` (o piloto), em 05/11/2026 entre 13:49 e 13:50**. Script: `scripts/impostos_gabarito_servico.js <prefixo>` (relê as chamadas, roda a `CalculadoraImpostos` com a mesma requisição e compara com a resposta registrada, zero centavo). As chamadas ficam em `test/impostos/golden/servico/` (**local, não versionar**: têm código de cliente e de produto).

**Resultado: 6 de 6 idênticas ao serviço real.** Limite da prova: as 6 chamadas são a **mesma requisição repetida** (filial 6, 1 item de R$ 698,26, ICMS 12%, regra de IPI sem tributação, PIS/COFINS pela base sem ICMS), ou seja, **um cenário só**. Valida a plumbing, a escolha de regra nesse caso, o ICMS simples e PIS/COFINS com índice de incidência 1; não valida ST, IPI com valor, DIFAL, FCP, desconto, frete, base reduzida nem diferimento.

### O que o log revelou sobre o contrato real

1. **Requisição:** os números chegam como **texto** (`"filial_id":"6"`, `"quantidade":"1"`, `"valor_unitario":"698.26"`); `desconto` e `incidencia_lei_400_ipi` como número; `lei_400_ipi` booleano. A web **não envia `codigo_transacao`, `indicador_presenca` nem `frete`**: por isso o CFOP volta vazio (`"cfop":""`). Nessa chamada, portanto, a questão da transação 0 (Anexo D, D.8) não aparece: mesmo corrigido o serviço, a web teria de passar a enviar o código da transação.
2. **Resposta:** **todo valor é texto com 2 casas** (`"valor_pis":"10.14"`, `"incidencia_pis":"1.00"`); só `item`, `produto_id` e os `regra_*` são números, `subtrair_desconto_base_ipi` é booleano. Isso contraria a leitura inicial (4 casas): o desktop devolve 2 casas. A saída da `CalculadoraImpostos` foi ajustada para esse formato (texto, `toFixed(2)` meia-casa para longe do zero) e fixada em teste com esta resposta (`test/impostos/formato_servico.test.js`).
3. **Confirma na prática** a leitura do código para PIS/COFINS com índice de incidência diferente de 0: base = base do ICMS − ICMS (698,26 − 83,79 = 614,47) e valor sem passar pelo arredondamento intermediário (10,1388 → "10.14").

### O que continua sem gabarito do serviço

ST (MVA, pauta, subtração), IPI com valor, Lei 400, DIFAL, FCP, desconto, frete e despesas, base reduzida, diferimento, itens com várias linhas, a zeragem do IPI pelo bloco de ST (D.8 item 1) e a escolha de regra por transação. O `comparar` ligado no `dp` em produção passa a produzir esse gabarito com uso real (seção 6.3).

Testes: **48 de 48 passando** (`test/impostos/`).

## 8. IBS/CBS (D6: primeira versão com tudo): produtos

### 8.1 Entregue

| Arquivo | Conteúdo |
|---|---|
| `regras/ibs_cbs.js` | `resolverRegraIbsCbsProduto` e `resolverRegraIbsCbsServico` (conversão de `TRegraIBSCBS.CreateBuscaRegra` e `CreateBuscaRegraServico`): consulta por prioridade em `regra_ibscbs` com as tabelas de itens, UFs e atividades; devolve a regra completa com o regime da situação tributária e o código da classificação. Sem regra: alíquotas 0, regime padrão. |
| `calculo/ibs_cbs.js` | `calcularItemIbsCbs` (alíquota efetiva = alíquota − redução; diferimento; valor = base × efetiva − diferimento; devolução; tributação regular), `totalizarIbsCbs` e `baseIbsCbsProduto`. Campos Currency de 4 casas. |
| `calculadora.js` | IBS/CBS **opcional**: `calcular_ibscbs: true` no corpo do pedido. A resposta ganha o objeto `ibscbs` por item e no total (chaves novas, valores em texto com 2 casas); o contrato atual não muda. Sem o pedido, nenhuma consulta extra. |

**Resposta à pergunta em aberto da seção 8 do plano (composição da base):** a base do IBS/CBS de um produto é **total do item − desconto − ICMS do item** (`NF.pas`, `calcularIBSCBS`, linha 6383). A tela usa o tipo e o código REAIS da transação; o Node faz o mesmo quando `codigo_transacao` é informado. Valor devolvido (`valor_tributo_devolvido_*`) ainda não é lido do pedido (hoje 0).

### 8.2 Validação contra o que o desktop gravou (`mvto_produtos_ibscbs`)

`scripts/impostos_testar_ibscbs.js <prefixo>`: refaz o cálculo de cada item de saída com a regra gravada no item e compara base e valores (zero centavo). 500 itens mais recentes por cliente:

| Cliente | Itens com todos os campos iguais | Observação |
|---|---|---|
| **dp (piloto)** | **500 de 500 (100%)** | base = total − desconto − ICMS confere em 500 |
| engepad | 498 de 500 (99,6%) | 2 diferenças de 1 centavo na base |
| eletran2015 | 496 de 500 (99,2%) | |
| belka2018 | 472 de 500 (94,4%) | base gravada maior que a calculada em alguns itens |
| nortefer | 438 de 500 (87,6%) | alguns itens com base gravada negativa ou bem menor (dado anômalo) |
| chavencomga | 409 de 500 (81,8%) | base gravada = total do item (sem descontar o ICMS) em ~18% dos itens |

Leitura: a fórmula e a composição da base batem 100% no cliente piloto (registros recentes). Nos outros clientes, as diferenças se concentram em itens em que a base gravada **não** descontou o ICMS (provavelmente gravados por versão anterior da tela, antes da NT 2026.008 ou conforme parâmetro da empresa) e em poucos dados anômalos; vale conferir com quem mantém o desktop se a regra "descontar o ICMS" depende de configuração.

### 8.3 Pendências do IBS/CBS

- Serviço (`servicos[]` no pedido, ainda sem esse campo no contrato) e CT-e.
- Valor devolvido informado no pedido.
- Conferir a escolha de regra (`regra_ibscbs`) contra a gravada no item, como foi feito para ICMS/IPI.
- Testes: `test/impostos/ibs_cbs.test.js` (11 casos). Total de impostos: **59 de 59 passando**.
