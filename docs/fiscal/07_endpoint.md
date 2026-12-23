# 07 — Endpoint de impostos (etapa 5)

Etapa 5 da migração do `/sax/imposto` (ServiceAPI Delphi, `TImpostosPedido`) para a API Node (11/11/2026). Base:
`levantamento/00_decisoes.md` (contrato: endpoint novo `POST /fiscal/impostos`; `/pedido/imposto` passa a usá-lo e
devolve o formato atual; sem modo sombra; presença e frete com os códigos da NF-e) e `levantamento/05_cabecalho_gravacao_testes.md`
(cabeçalho, contrato do Delphi, consumidores).

| Peça | Arquivo |
|---|---|
| Ponto único do cálculo | `services/fiscal/tributacao/calcular.js` (`calcular(entrada, { transaction, req })`), exportado por `services/fiscal/tributacao/index.js` |
| Endpoint novo | `routes/fiscal/impostos.js` + `controllers/fiscal/impostos.js`, registrado em `endpoints.js` (`/fiscal/impostos`), Swagger (tag Fiscal) |
| Adaptador do formato antigo | `services/fiscal/tributacao/pedido_antigo.js`; ligado em `services/vendas/pedidos.js` (`imposto`) e `controllers/vendas/pedido.js` |
| Saída de emergência | `IMPOSTO_DELPHI=S` (ou `EMPRESA_<PREFIXO>_IMPOSTO_DELPHI=S`) → `pedidos.impostoDelphi` (repasse antigo); comentado no `.env.example`, desligado por padrão |
| Testes | `test/fiscal/endpoint_impostos.test.js`, `test/fiscal/pedido_imposto_rota.test.js` |

Só calcula: nenhuma gravação no banco.

---

## 1. `POST /fiscal/impostos` — entrada

Headers como as outras rotas (`x-access-token`, e `token-api-sax` quando a instalação exigir; middleware `verificarjwt`).
Números podem vir como número ou texto (`"12.5"` ou `"1.234,56"`). Chaves em `snake_case`; os itens aceitam também os
nomes em camelCase do serviço.

| Campo | Obrigatório | O que é |
|---|---|---|
| `empresa_id` | sim | `empresas.FILIAL`; precisa estar entre as filiais liberadas ao usuário |
| `cliente_id` / `cliente_cpfcnpj` ou `fornecedor_id` / `fornecedor_cpfcnpj` | sim (um deles) | parceiro da operação |
| `transacao` | sim | `transacoes.CODIGO` da empresa (o ID para o IBS/CBS é resolvido na API). A de permuta não vale aqui (vai em `permuta.transacao`) |
| `consumidor_final` | não | `S`/`N`; sem ele, o do cadastro (cliente `CONSUMIDOR_FINAL`, fornecedor `PARA_CONSUMO`; entrada de cliente = N) |
| `presenca` | não | `indPres` da NF-e: 0, 1, 2, 3, 4, 5 ou 9; sem ele, o do cliente (≠ −1) ou o da empresa |
| `frete` | não | `modFrete` da NF-e: 0, 1, 2, 3, 4 ou 9; sem ele, o do cliente ou o da empresa (conhecimento = 1) |
| `data_emissao` | não | data (alíquota mensal do Simples, vigência da contribuição previdenciária) |
| `tributos` | não | `S`/`N` (caixa "Tributos" do pedido, `cad_orca.TRIBUTOS`); `N` = como a transação que não calcula tributos, em produtos e serviços: ICMS, IPI, PIS/COFINS, ISS e retenções zerados e o IBS/CBS pela regra (ponto 14 do fiscal). Na permuta, só a venda |
| `cabecalho` | não | `desconto`, `frete`, `seguro`, `outras`, `valor_desoneracao` (rateados entre os produtos; informado = substitui o valor dos itens), `importacao: { aduaneiras, iof, siscomex, afrmm }`, `desconto_servicos`, `deducoes_iss` |
| `produtos[]` | um de produtos/serviços/permuta | `sequencia` (eco; única), `produto`, `quantidade`, `valor_unitario`, `valor_produtos` (opcional), `desconto` (total do item), `frete`, `seguro`, `outras`, `padronizado`, `fator_tributavel`, `ipi_devolvido`, `origem: { nota, item, movimento }` (devolução: sem quantidade = o saldo), `tec_informada`, `despesas_importacao` |
| `servicos[]` | idem | `sequencia`, `servico`, `quantidade`, `valor_unitario`, `valor`, `desconto`, `status` (A, C, G, D, P), `percentual_servico`, `nbs` |
| `servico` | não | `municipio_incidencia_iss`, `responsavel_retencao_iss` (P/T), `subtrair: { iss, inss, irrf, csll }`, `valores: { inss, irrf }` (retidos digitados em R$, no lugar da alíquota dos parâmetros), `tributos` (N = sem tributos só nos serviços; o `tributos` do topo vale para os dois), `item_lista_servico`, `nbs`, `cnae` |
| `devolucao` | não | `nota_origem` (vale para todos os itens), `ignorar_nota` (nota em edição), `despesas_da_origem` (S/N; padrão = `transacoes.SOMAR_FRETE_DEVOLUCAO`) |
| `permuta` | não | `transacao` (de permuta, TIPO P), `itens[]` (itens de troca, mesmo formato de produtos), `cabecalho: { frete, seguro, outras }` da entrada, `total_entrada_como_desconto` (padrão `transacoes.TOTAL_ENTRADA_DESCONTO_PERMUTA`), `inss`, `irrf`. Só com produtos |
| `opcoes` | não | `somar_outras_despesas_base_icms`, `somar_ipi_base_icms_devolucao`, `reter_desoneracao` (padrão S), `despesas_importacao_na_base_icms` (S/N ou lista; omitida ou S = aduaneiras, Siscomex e AFRMM na base do ICMS da importação, IOF fora; N = nenhuma — ponto 16 do fiscal) |

`produtos[].tributos` (desde 05/12/2026, etapa 0 do faturamento): impostos digitados do item, no formato da nota
(`cst` com a origem, `aliquota_icms`, `incidencia_icms`, `aliquota_st`, `margem_st`, `incidencia_st`, `cst_ipi`,
`aliquota_ipi`, `tipo_ipi` A/V, `cst_pis`, `aliquota_pis`, `cst_cofins`, `aliquota_cofins`, `aliquota_fcp`;
`services/fiscal/tributacao/digitados.js`). O item usa esses valores no lugar das regras (o IBS/CBS segue a regra, salvo o digitado em `produtos[].ibscbs` ou `servicos[].tributos.ibscbs`: ver `docs/nota_entrada/07_complementos.md`); inválido
dá 422. Só calcula: quem grava confere a permissão (033.19 ou transação de impostos digitados).

Limite: 500 itens por lista.

### Exemplo

```json
{
  "empresa_id": 1, "cliente_id": 4396, "transacao": 34, "consumidor_final": "N", "presenca": 0, "frete": 0,
  "data_emissao": "2026-10-01",
  "cabecalho": { "frete": 0, "seguro": 0, "outras": 0 },
  "produtos": [
    { "sequencia": 1, "produto": 2640, "quantidade": 2, "valor_unitario": 50, "desconto": 0 }
  ]
}
```

## 2. Saída

```json
{
  "cabecalho": { "empresaId": 1, "transacao": { "id": 34, "codigo": 34, "tipo": "O", "entSai": "S", "calculaTributos": true },
    "tipoParceiro": "C", "parceiroId": 4396, "invertida": false, "origem": { "uf": "PR", "...": "..." }, "destino": { "...": "..." },
    "consumidorFinal": "N", "presenca": 0, "frete": 0, "presencialSemFrete": false, "ufDestinoEfetiva": "PR",
    "interestadual": false, "importacao": false, "exportacao": false },
  "produtos": {
    "itens": [ { "sequencia": 1, "item": 1, "produto": 2640, "quantidade": 2, "valorUnitario": 50, "valorProdutos": 100,
      "desconto": 0, "frete": 0, "seguro": 0, "outras": 0, "liquido": 100, "cfop": { "regraId": 3, "cfop": "5949" },
      "ii": {}, "ipi": {}, "icms": {}, "icmsSubtracao": {}, "icmsSt": {}, "fcp": {}, "fcpSt": {}, "difal": {}, "monofasico": {},
      "pis": {}, "cofins": {}, "pisCofins": {}, "ibscbs": {}, "importacao": {}, "total": 100,
      "regra": { "incidenciaPis": 0, "incidenciaCofins": 0, "subtrairDescontoBaseIpi": false, "aliquotaDifal": 0, "incidenciaDifal": 100, "incidenciaSt": 0 },
      "devolucao": "(só na devolução com origem)" } ],
    "totais": { "produtos": 100, "desconto": 0, "baseIcms": 0, "icms": 0, "baseIcmsSt": 0, "icmsSt": 0, "baseIpi": 0, "ipi": 0,
      "basePis": 0, "pis": 0, "baseCofins": 0, "cofins": 0, "baseDifal": 0, "difal": 0, "baseFcp": 0, "fcp": 0, "icmsRecolhido": 0,
      "ibscbs": {}, "importacao": {}, "totalNota": 100, "...": "..." }
  },
  "servicos": null,
  "permuta": null,
  "total": { "produtos": 100, "servicos": 0, "retencoes": { "total": 0, "...": "..." }, "ibscbs": {}, "total": 100 },
  "avisos": []
}
```

- Os objetos de cada imposto são os do serviço (`README.md` do serviço: etapa 2 produtos, etapa 3 serviços e IBS/CBS,
  etapa 4 devolução/importação/permuta), em camelCase. `servicos` = `{ itens, totais }` de `calcularServicos`;
  `permuta` = `{ transacao, totalEntrada, retencoesEntrada, totalVenda, credito, desconto, entrada: { cabecalho, itens, totais } }`.
- `regra` (novo nesta etapa, em `produtos.js`): dados da regra que não aparecem nos valores e que o formato antigo devolve.
- `avisos`: sem regra de ICMS para a transação (decisão 1 da etapa 1), produto/serviço não encontrado (item sem impostos),
  transação que não calcula tributos ou de impostos digitados, quantidade devolvida acima do saldo (decisão 7 da etapa 4:
  só aviso no cálculo; a gravação bloqueia na etapa 6), regime diferente sem regra de devolução, retenção abaixo do mínimo.

## 3. Erros

| Status | Quando | Corpo |
|---|---|---|
| 422 | Qualquer problema da entrada: **todos** juntos (cabeçalho do banco — empresa, cliente/fornecedor, transação, presença, frete — e itens, valores, opções) | `{ "message": "Não foi possível calcular os impostos", "erros": ["Cliente não encontrado", "Transação 999 não encontrada na empresa 1", "Produto 1: quantidade inválida (-1)", ...] }` |
| 404 | Empresa não liberada ao usuário em Colaboradores > Liberação de filial (`utils/filiais_usuario.js`; supervisor e acesso restrito veem todas). Conferido antes de qualquer consulta da empresa, como a leitura de registro de empresa não liberada | `{ "message": "Empresa não encontrada", "erros": [...] }` |
| 503 | Falha inesperada (ex.: banco indisponível) | `{ "message": "Não foi possível calcular os impostos. Tente novamente." }` |

Sem permissão própria (é a consulta que pedido, orçamento e nota usam, como o `/pedido/imposto` de hoje).

Decisões da etapa 4 ligadas em `calcular.js`: (1) na devolução com a nota de origem, frete, seguro e outras proporcionais
à quantidade devolvida quando a transação tem `transacoes.SOMAR_FRETE_DEVOLUCAO = 'S'` (o parâmetro é **da transação**,
por empresa; `devolucao.despesas_da_origem` na entrada prevalece; valor do cabeçalho informado continua sendo rateado);
(7) quantidade acima do saldo: só aviso.

---

## 4. Formato antigo: `POST /pedido/imposto` (adaptador)

Consumidores: pedido web (`sales_modules/impostos.js` `GetImpostos`/`Impostos`; gravação em `sales_new.js`, `salvar.js`,
`checklist.js`), celular (`sales_mobile.js`), faturamento de entrada (`entry_note.js` importa e não usa) e o orçamento do
app (`impostos_venda.dart` `corpoImpostos`/`daResposta`/`impostosDoItem`). Nenhum consumidor foi alterado.

### 4.1 Entrada antiga → nova

| Antigo (o que os consumidores mandam) | Novo | Observação |
|---|---|---|
| `filial_id` | `empresa_id` | PK decodificada (`COD_HASHED`) |
| `cliente_id`, `fornecedor_id`, `cliente_cpfcnpj`, `fornecedor_cpfcnpj` | iguais | |
| `codigo_transacao` (o Delphi aceitava; ninguém manda) | `transacao` | sem ela: venda `V` com código 0, como o Delphi (`uImpostosPedido` l. 610–633) → CFOP vazio e regras que exigem a transação não valem (etapa 6: parâmetro da empresa) |
| `indicador_presenca` (índice do combo; −1 = padrão) | `presenca` (`indPres`) | 6 → 9; o 9 que a web grava para "outros" é aceito como 9; outro valor → padrão + aviso |
| `frete` (letra C, F, T, R, D, S) | `frete` (`modFrete` 0, 1, 2, 3, 4, 9) | letra desconhecida → padrão + aviso |
| `consumidor_final` (S/N; ninguém manda) | igual | |
| `valor_frete_total`, `valor_seguro_total` | `cabecalho.frete`, `cabecalho.seguro` | rateados pelo líquido (corrige o erro 1 do levantamento 05: a web repetia o total em cada item e o Delphi somava N vezes) |
| `produtos[].outras_despesas` (a web repete o total do pedido) | `cabecalho.outras` se o valor for igual em todos os itens; senão por item | também `outras_despesas_total` se um consumidor mandar |
| `produtos[].valor_frete`, `seguro` sem o total | igual em todos = total; diferentes = por item | |
| `produtos[].sequencia`, `produto_id`, `quantidade`, `valor_unitario`, `desconto` (total do item) | `sequencia`, `produto`, `quantidade`, `valor_unitario`, `desconto` | |
| `valor_total_liquido`, `lei_400_ipi`, `incidencia_lei_400_ipi`, `fator_quantidade`, `numero_fabricante` | ignorados | o valor é quantidade × unitário (como o Delphi); Lei 400: decisão 3 (IPI cheio); fator = 1 em todos; código de fabricante não é mandado |

### 4.2 Resposta (campo a campo, Delphi → Node)

Totais (`TImpostosPedido.toJSONString`):

| Delphi | Node (`produtos.totais`) |
|---|---|
| `base_pis` / `valor_pis` | `basePis` / `pis` |
| `base_cofins` / `valor_cofins` | `baseCofins` / `cofins` |
| `base_difal` / `valor_difal` | `baseDifal` / `difal` |
| `base_icms` / `valor_icms` | `baseIcms` / `icms` |
| `base_icmsst` / `valor_icmsst` | `baseIcmsSt` / `icmsSt` (ST líquida, decisão 1) |
| `base_ipi` / `valor_ipi` | `baseIpi` / `ipi` |
| `base_fcp` / `valor_fcp` | `baseFcp` / `fcp` (FCP próprio) |
| `valor_recolhimento` | `icmsRecolhido` |
| `produtos` | `produtos.itens` convertidos (abaixo) |
| *(novo)* `total_nota` | `total.total` (fórmula do `TotalizaNF`, com ST, FCP-ST somado, retenções) |
| *(novo)* `avisos` | avisos da conversão + do cálculo |

Item (`TItemImpostosPedido.getJSONString`):

| Delphi | Node (item) |
|---|---|
| `item` | `sequencia` numérica (senão o número do item) |
| `produto_id` | `produto` |
| `cfop` | `cfop.cfop` (sem ponto, ex. `5102`; vazio sem transação, como o Delphi) |
| `regra_pis_cofins` | `pisCofins.regraId` |
| `aliquota_pis`, `base_pis`, `valor_pis`, `cst_pis` (idem COFINS) | `pis.aliquota`, `pis.base`, `pis.valor`, `pis.cst` |
| `incidencia_pis`, `incidencia_cofins` | `regra.incidenciaPis`, `regra.incidenciaCofins` (índice da regra) |
| `aliquota_difal` | `difal.aliquotaInterna` quando o DIFAL se aplica; senão `regra.aliquotaDifal` (a da regra de ICMS, como o Delphi) |
| `base_difal`, `valor_difal` | `difal.base`, `difal.valor` |
| `regra_icms`, `aliquota_icms`, `incidencia_icms`, `base_icms`, `valor_icms`, `cst_icms`, `diferimento_icms` | `icms.regraId`, `.aliquota`, `.incidencia`, `.base`, `.valor`, `.cst` (3 dígitos, origem + tratamento), `.diferimento` |
| `aliquota_icms_subtracao`, `incidencia_icms_subtracao` | `icmsSubtracao.aliquota`, `.incidencia` |
| `aliquota_icmsst`, `margem_icmsst`, `pauta_icmsst`, `base_icmsst`, `valor_icmsst` | `icmsSt.aliquota`, `.margem`, `.pauta`, `.base`, `.valor` |
| `incidencia_icmsst` | `regra.incidenciaSt` (o valor da regra; o cálculo usa 100 quando ela vem zerada) |
| `regra_ipi`, `aliquota_ipi`, `base_ipi`, `valor_ipi`, `cst_ipi` | `ipi.regraId`, `.aliquota` (% ou R$ por unidade, como `AliquotaValorIPI`), `.base`, `.valor`, `.cst` |
| `subtrair_desconto_base_ipi` (booleano) | `regra.subtrairDescontoBaseIpi` |
| `regra_fcp`, `aliquota_fcp`, `base_fcp`, `valor_fcp` | `fcp.regraId`, `.aliquota`, `.base`, `.valor` |
| `valor_recolhimento` | `icms.recolhimento.valor` |
| `valor_total_liquido` | `liquido + ipi.valor + icms.recolhimento.valor + icmsSt.valor` (mesma fórmula do Delphi, l. 1168) |
| *(novo)* `sequencia` | eco da entrada (para a etapa 6 casar por sequência, erro 12) |
| *(novo)* `tipo_tributo_ipi` | `ipi.tipoTributacao` (a web e o app já liam esse campo, que o Delphi não mandava: caíam no padrão `A`) |

Sem equivalente / diferenças em relação ao Delphi:

- O Node tem mais coisas que o formato antigo não devolve: FCP-ST, FCP do destino, desoneração, monofásico, II, IBS/CBS,
  crédito do Simples, serviços e retenções. Ficam só no `POST /fiscal/impostos`.
- Valores podem mudar onde o Delphi do pedido estava errado (levantamento 05, §4.1 e defeitos 10/11): frete e outras
  repetidos por item, `suframa = 'S'`, FCP sempre sobre bruto − desconto, PIS/COFINS com o ICMS na base, regra de ICMS
  sem o tipo de transação. Agora vale o mesmo cálculo da NF-e (etapas 1 a 4).
- Produto não encontrado: o Delphi derrubava a chamada inteira; agora o item fica fora de `produtos[]` e vai para os
  avisos (o app já marca esse item como "sem cálculo"; a web não acha o item e grava sem impostos).
- Erros: antes `500 {}`; agora `422 { erro, message, erros }` (lista dos problemas), `404` empresa não liberada,
  `503 { erro, message }` em falha inesperada. Os consumidores conferem `erro`.

### 4.3 Saída de emergência

`IMPOSTO_DELPHI=S` no `.env` (ou `EMPRESA_<PREFIXO>_IMPOSTO_DELPHI=S` para uma empresa) faz o `/pedido/imposto` voltar a
repassar ao ServiceAPI Delphi (`API_HOST:API_PORT/sax/imposto`), sem passar pelo serviço Node. Desligada por padrão; a
linha fica comentada no `.env.example` (o `dotenv-safe` não exige variável comentada). O `POST /fiscal/impostos` não tem
essa saída. Não é modo sombra: nada é comparado nem gravado.

---

## 5. Teste de ponta a ponta (engepad local, 11/11/2026, só leitura)

API de teste em `http://localhost:3010` (reiniciada para carregar a rota nova), base `engepad` local, JWT do supervisor
(código 1) assinado com o `SECRET` do `.env` e o `token-api-sax` de `parametro_api_sax` (como `demo/token.js`), sem gravar
usuário. Script: `node <scratchpad>/e2e.js` (não versionado). Para cada caso: `/pedido/imposto` com o corpo que a web/app
mandam, montado dos itens do pedido (`pro_orca`), e `/fiscal/impostos` com a transação, presença, frete e itens da nota
(`mvto_produtos`, na unidade de venda), comparados com `cad_nf` e `mvto_tributos`.

Na engepad, só um pedido faturado tem nota com imposto (pedido 339); as notas com pedido recentes são de remessa
(transação 34, sem tributos). Para ver uma conta com ICMS foram acrescentadas três notas tributadas sem pedido.

| Caso | Transação | Gravado na nota | `/fiscal/impostos` | `/pedido/imposto` | Conclusão |
|---|---|---|---|---|---|
| Pedido 2883 → nota 34578 (3 itens) | 34 remessa | produtos 56.000,40; impostos 0; total 56.000,40 | igual; 3 itens com CST 041 e CFOP 5949 iguais ao gravado (5.949) | 200, 3 itens, 46 campos por item; total_nota 56.000,40 | **confere** |
| Pedido 2873 → nota 34542 (4 itens) | 34 | 16.924,10; impostos 0 | igual; CST 041, CFOP 6949 | 200, 4 itens; 16.924,10 | **confere** |
| Pedido 339 → nota 6052 (1 item) | 31 bonificação | ICMS 0 (CST 041), PIS 1,50, COFINS 7,60, total 100 | ICMS 0; PIS/COFINS 0; aviso "sem regra de ICMS para a transação 31" | 200, PIS/COFINS 0, CFOP vazio | **regra diferente**: a nota usou a regra de PIS/COFINS 9, que não existe mais no cadastro, e a transação 31 não tem regra hoje (cadastro atual × da época, levantamento 05 §3.2) |
| Nota 11745 (sem pedido) | 34 | ICMS 320,00 (CST 000, 4 %), IPI 488,26, regra 0 | regra 8 (CST 041), ICMS 0 | — | **regra diferente**: impostos digitados no item (REGRA_ICMS 0); a regra 8 da T34 foi cadastrada na decisão 9 da etapa 2 |
| Nota 24912 (8 itens) | 64 | ICMS 38.660,22 (CST 051, 19,5 %), regra 0 | sem regra de ICMS (aviso) | — | **regra diferente**: regra digitada; a transação 64 não tem regra |
| Nota 20985 (1 item) | 60 | ICMS 129.084,04 (CST 600, 12 %), regra 0 | sem regra de ICMS (aviso) | — | idem, transação 60 |

Erros na API real: `/fiscal/impostos` com cliente, transação e item inválidos → 422 com os 5 problemas juntos;
`/pedido/imposto` sem cliente e sem produtos → 422 `{ erro, message, erros }`.

Conclusões: o endpoint e o adaptador funcionam de ponta a ponta (rota, token, banco da empresa, conversão e formato
antigo com os 44 campos do Delphi + `sequencia` e `tipo_tributo_ipi`); totais, CST e CFOP conferem quando o cadastro é
o mesmo da emissão. A engepad não tem nota tributada com regra automática nem pedido com ICMS: a conferência das contas
continua sendo a das etapas 2 a 4 (`04_servicos_ibscbs.md` §6, `06_...md`) e o teste dourado com o demo (ST, DIFAL, FCP).
O CFOP sai sem ponto (`5949`), e as notas gravam com ponto (`5.949`); o formato antigo nunca devolveu CFOP (sem
transação), então hoje isso não afeta ninguém (ver pontos para decisão).

---

## 6. O que a etapa 6 precisa (fora desta etapa)

1. Parâmetro por empresa da transação de venda web (ex.: `empresas.TRANSACAO_VENDA_WEB`, código de `transacoes`), em
   Empresas > Parâmetros da empresa (catálogo `utils/parametros_catalogo.js`), com script em `scripts_banco/` e linha no
   `versao_script_sax`.
2. Campo de transação na tela do pedido web (`budget.php`, `m_budget.php`, `sales_new.js`, `sales_mobile.js`,
   `impostos.js`), na nota de entrada (`entry_note.js`, já tem `#transacao`) e no orçamento do app
   (`orcamento_form_screen.dart`, `impostos_venda.dart`): oculto quando o parâmetro está preenchido; lista com
   `ENT_SAI='S'`, `TIPO IN ('V','O','T')`, `TRIBUT='S'`; recalcular ao trocar.
3. Mandar `codigo_transacao`, `indicador_presenca` e `frete` ao `/pedido/imposto` (ou migrar os consumidores para o
   `POST /fiscal/impostos`).
4. Gravar `cad_orca.TRANSACAO` e `CONSUMIDOR_FINAL` em `pedido_venda_gravacao.js`; IBS/CBS em `pro_orca_ibscbs` /
   `ser_orca_ibscbs`; avaliar colunas de base/valor por item em `pro_orca` na revisão do banco.
5. Corrigir os erros dos consumidores (levantamento 05 §4.4): casar por `sequencia` (2), `aliq_val_ipi` sem cair no valor
   (3), números com todos os pontos (4, 20), `TotalGeral` com ST e `total_nota` da API (5, 15), resultado descartado no
   celular (6), desconto unitário no checklist (7), presença 9 gravada (8 → gravar 6), `valor_total_liquido` no
   `total_liq` (9, 14).
6. Bloquear na gravação a devolução acima do saldo (decisão 7 da etapa 4).
7. Descontinuar ou reescrever o `POST /mvto_tributo` sobre o serviço (defeito 17).
8. Desligar e remover a saída `IMPOSTO_DELPHI` depois do período combinado.
