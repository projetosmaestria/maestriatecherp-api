# Plano de ação: serviço único de cálculo de impostos no SAXWeb (Node)

Data do levantamento: 09/11/2026. Escopo: SAX desktop (Delphi), `ServiceAPI/api-sax` e `api-saxweb` (Node).
Objetivo: **um só ponto de cálculo** de ICMS, ICMS-ST, DIFAL, FCP, IPI/II, PIS, COFINS, CSLL, ISS, retenções (INSS/IRRF) e IBS/CBS, usado por todo o SAXWeb, na mesma linha de `services/estoque/movimento.js` e `services/precos/`.

> Resultado da Fase 0: `plano_calculo_impostos_fase0_resultado.md`. Algoritmo detalhado (Anexo D): `plano_calculo_impostos_anexo_d.md`. Revisão do banco e rotinas auxiliares (Anexo E): `plano_calculo_impostos_anexo_e.md`.
>
> Convenção dos caminhos: `sax/...` = `D:\Temp\Projetos\XKEY\sax\Forms And Units\...`; `api/...` = `D:\Temp\Projetos\XKEY\api-saxweb\...`.

---

## 1. Conclusão do levantamento

1. **O Node não calcula imposto hoje.** `api/services/vendas/pedidos.js:1401` (`imposto`) faz `POST http://API_HOST:API_PORT/sax/imposto` no serviço do SAX desktop (timeout de 20 s) e repassa o resultado. Quem consome: `api/controllers/financeiro/mvto_tributo.js` (grava `mvto_tributos`) e `api/controllers/vendas/pedido_venda_gravacao.js` (grava o que a tela mandou; o cabeçalho diz "cálculo do SAX desktop feito na tela"). Se o serviço do cliente estiver fora, não há imposto.
2. **O Node só tem cadastro de regras**, sem cálculo: `services/geral/regra_iss.js`, `regra_fcp.js`, `models/geral/regra_cfop.js`, `models/financeiro/mvto_tributo.js`.
3. **No desktop o cálculo está espalhado em mais de 25 units, com cópias divergentes.** Existe um núcleo "bom" (classes JSON usadas pelo serviço) e uma dezena de cópias antigas dentro de telas.
4. **O núcleo atual não cobre tudo**: `TImpostosPedido` calcula ICMS, ST, DIFAL, FCP, IPI, PIS e COFINS; **não** calcula ISS, retenções, IBS/CBS nem devolução. Esses ficam em telas (NF, Orçamento) ou em classes à parte.

---

## 2. Inventário: onde cada imposto é calculado

### 2.1 Núcleo reutilizável (ponto de partida da portagem)

| Peça | Arquivo | O que tem |
|---|---|---|
| `TImpostosPedido` / `TItemImpostosPedido` | `sax/_Shared/objetos/uImpostosPedido.pas` (cópia idêntica, 49.309 bytes, em `sax/ServiceAPI/api-sax/Forms And Units/_Shared/objetos/`) | `TItemImpostosPedido.calcular` (linhas 392–1196): resolve as regras e calcula **ICMS, ICMS-ST, DIFAL, FCP, IPI, PIS, COFINS** por item; `TImpostosPedido.calcular` (167) totaliza o documento; `getJSONString` (1202) define o contrato de saída |
| Regras (consultas ao banco) | `sax/_Shared/uFuncoesRegrasImpostos.pas` | `RegraIPIeII_New` (125), `RegraICMS_New` (264), `RegraISSQN` (564), `RegraCofins` (652, também PIS/CSLL), `RegraContribPrev` (902, INSS/IRRF), `RegraFCP` (1063), `RegraCFOP` (1153), `RegraICMS_Devolucao` (1352) |
| Fórmulas auxiliares | mesmo arquivo, 1512–1669 | DIFAL e ICMS-ST por "base dupla" (versões 1, 2, 3, 4 e "por fora") |
| IBS/CBS | `sax/_Shared/Classes/uCalculadoraIBSCBS.pas` | `TImpostoIBSCBS` / `TItemImpostoIBSCBS.calcular` (483): alíquota efetiva = alíquota − redução; diferimento; valor = base × alíquota efetiva − diferimento; devolução; tributação regular |
| Regras IBS/CBS (entidades) | `sax/_Shared/entidade/uRegraIBSCBS.pas`, `uItemRegraIBSCBS`, `uSituacaoTributariaIBSCBS`, `uClassificacaoTributariaIBSCBS`, `uAtividadeRegraIBSCBS`, `uItemUFRegraIBSCBS` e as de CT-e | cadastro e resolução da regra |

### 2.2 Cópias e cálculos dentro de telas/rotinas (a eliminar do ponto de vista do Node)

| Local | Arquivo (linhas) | Impostos | Observação |
|---|---|---|---|
| **Nota fiscal** (58 mil linhas) | `sax/VENDAS/NF.pas`: `RecalcTributos` 6738; `calcularIBSCBS` 6383; `calcularIBSCBSServico` 6510; `totalizaIBSCBS` 40557; `getValorDIFAL` 37914; `getBaseCalculoICMSST` 37716; `getValorICMSST` 37959; ISS de serviços ~19078–19235; `RegraISSQN` em 7169, 15468, 17329; `ZeraImpostoServico` 3186; `MantenImposto` 43534 | ICMS, ST, DIFAL, IPI, PIS/COFINS/CSLL, ISS, retenções, IBS/CBS | maior concentração; o ISS é calculado **inline**, com redução de base por cidade (`cidades_cliente.PERC_SERVICO`) |
| **Orçamento / pedido** (40 mil linhas) | `sax/VENDAS/CadOrcamentos.pas`: `RecalcTributos` 3328; `Recalcular_` 10622; `RecalcularNEW` 11122; `calcularIBSCBSServicos` 2895; `getValorDIFAL`/`getBaseCalculoICMSST`/`getValorICMSST` declarados em 2079–2081; ISS 26014–26060 | todos | duas versões de recálculo coexistem (`Recalcular_` e `RecalcularNEW`) |
| Funções de vendas | `sax/VENDAS/FuncoesVendas.pas`: `getValorDIFAL` 19831 | DIFAL | terceira cópia do DIFAL |
| **Faturamento de pedido** | `sax/_Shared/uFaturamentoUtils.pas` (IPI 2888, ICMS 2988, COFINS 3004, FCP 3012, CFOP/COFINS 3460–3470) | ICMS, IPI, PIS/COFINS, FCP | usa `_New`, mas com a própria montagem de parâmetros |
| Alteração de tributos em lote | `sax/VENDAS/AltTributos.pas` (IPI 740/931/936, CFOP 1064, COFINS 1076, `TImpostoIBSCBS` 363–365); `uAltTributosEspelho.pas` (quase todo comentado) | IPI, PIS/COFINS, IBS/CBS | |
| Recálculo de notas (contábil) | `sax/CONTABIL/RecalcularNotas.pas` (IPI 3133/3284/3289, ICMS 3283/3288, CFOP 2810/3644) | ICMS, IPI, COFINS | **usa as versões antigas** `Cad.RegraICMS`/`Cad.RegraIPIeII` (sem os parâmetros novos de DIFAL, desoneração etc.): risco de resultado diferente |
| PDV | `sax/PDV/UTributos.pas` (IPI 1009, ICMS 1146, COFINS 1452, FCP 1471, CFOP 1443); `sax/PDV/UDM.pas` (`TDM.RegraICMS_New` 986, `TDM.RegraIPIeII_New` 1152); `sax/PDV/UFuncao.pas` (`CalculaImpostoAproximado` 2023) | ICMS, IPI, COFINS, FCP, aproximado | as funções de regra foram **duplicadas dentro do DataModule do PDV** |
| Venda rápida | `sax/VENDAS/VendaRapida.pas` (5767–5818), `VendaRapidaV2.pas` (5981–6033), `VENDAS/PDV/uVendaRapidaTributacao.pas` (128–180) | IPI, ICMS, COFINS, CFOP | três implementações do mesmo fluxo |
| Compras | `sax/VENDAS/CadOrdemCompras.pas` (IPI 3508/3611/3755/7630) | IPI | |
| Lotes de montagem | `sax/VENDAS/Lotes.pas` (445, 731–761, 1001–1006); `sax/VENDAS/forms_consulta/u_consultaLoteMontagem.pas` (919–1482) | IPI, COFINS, CFOP | `u_consultaLoteMontagem` é cópia de `Lotes` |
| Consulta de produto | `sax/_Shared/uConsultaProduto.pas` (IPI 150, ICMS 182, COFINS 228, ISS 264) | ICMS, IPI, COFINS, ISS | mostra a tributação do produto |
| Outra implementação de COFINS | `sax/VENDAS/URegras.pas` (`TRegraCofins.RegraCofins` 166) | PIS/COFINS | paralela à de `uFuncoesRegrasImpostos` |
| Shopping | `sax/SHOPPING/FuncoesShopping.pas` (CFOP 1202/1229/1593/2410; COFINS comentado) | CFOP | |
| Imobiliária | `sax/IMOBILIARIA/data_module/u_dm_ordensRepasse.pas` (CFOP 1431, COFINS 1437, **ISSQN 1446**, `TImpostoIBSCBS` 1181); `IMOBILIARIA/entidade/uPreNotaServicoIBSCBS*.pas` | PIS/COFINS, ISS, IBS/CBS | |
| NFS-e | `sax/VENDAS/entidades/uNotaFiscalServico.pas`; `sax/VENDAS/NFSe.pas`, `uNFSeX.pas`, `u_NFSeX.pas`, `usysnfAPI.pas`; regras em `VENDAS/RegrasISSQN.pas` / `CadRegraISSQN.pas` | ISS, aproximado | emissão lê o que foi gravado; a regra de ISS tem 60 pontos de uso em `RegrasISSQN.pas` |
| NF-e (XML) | `sax/VENDAS/NFe.pas` (`vTotTrib`), `sax/_Shared/CadEmpresa.pas`, `DADOS.pas`, `uImportacaoPlanilhaIBPT.pas` | imposto aproximado (IBPT) | |
| CT-e | `sax/VENDAS/form_cadastro/u_cadastroCTE.pas` (3196–3203); `sax/_Shared/entidade/uRegraICMSCTe*.pas`, `uCTeIBSCBS.pas` | ICMS do CT-e, IBS/CBS | |
| Importação XML de entrada | `sax/VENDAS/form_cadastro/u_produtosImportacaoXML.pas` | lê tributos do XML (não calcula) | |
| Integrações e-commerce | `sax/_Shared/integracoes/mercos/uIntegracaoMercos.pas` (IPI 4977, ICMS 5056, `TImpostosPedido.CreateItem` 5146); `anymarket`, `VTEX`, `Plug4Market`, `SISeCommerce`, `Wapstore` | ICMS, IPI | a Mercos usa o núcleo; as outras chamam as regras direto |
| SPED/Sintegra/Apuração | `sax/CONTABIL/Sintegra.pas`, `SpedPisCofins.pas`, `ApuracaoICMS.pas`, `ApuracaoPisPasep.pas` | somam/leem valores gravados | **fora do escopo do cálculo**; só consomem o que o motor gravar |

### 2.3 Matriz: imposto × quem calcula

| Imposto | Núcleo (`uImpostosPedido`) | Telas com cópia própria | Node hoje |
|---|---|---|---|
| ICMS / CST / CFOP | sim | NF, Orçamento, Faturamento, RecalcularNotas (versão antiga), PDV, Venda Rápida ×3, Lotes ×2, Consulta | só repassa |
| ICMS-ST | sim | NF, Orçamento | não grava |
| DIFAL (base simples e dupla) | sim | NF, Orçamento, FuncoesVendas (3 cópias) | grava `valor_difer` |
| FCP | sim | Faturamento, PDV | não grava |
| IPI / II | sim | NF, Orçamento, Faturamento, AltTributos, Compras, Lotes ×2, PDV, Venda Rápida ×3, RecalcularNotas | grava base/valor |
| PIS / COFINS | sim | NF, Orçamento, Faturamento, PDV, Venda Rápida ×3, Lotes ×2, Imobiliária, `URegras` | grava base/valor |
| CSLL, INSS, IRRF (retenções) | **não** | NF, Orçamento (`RegraContribPrev`) | não |
| ISS | **não** | NF (inline), Orçamento, Imobiliária, Consulta | fixo em 0 (`mvto_tributo.js`) |
| IBS / CBS | classe separada | NF, Orçamento, AltTributos, Imobiliária, CT-e | não |
| Imposto aproximado (IBPT) | não | NF-e, NFS-e, PDV | não |
| ICMS devolução | não | NF (`RegraICMS_Devolucao`) | não |

---

## 3. Riscos e pontos suspeitos encontrados

Esses itens precisam de decisão **antes** de portar (manter igual ao desktop ou corrigir):

1. `sax/_Shared/objetos/uImpostosPedido.pas:651`: `FPedidoProduto.SomarFreteBaseICMS := FPedidoProduto.somarFreteBaseICMS;` atribui a propriedade a ela mesma; a variável local `somarFreteBaseICMS` (devolvida por `RegraICMS_New`) não é aproveitada.
2. `uImpostosPedido.pas:802`: no IPI por valor (`TipoTributacaoIPI <> 'A'`) com Lei 400, a base usa `(Quantidade + FatorQuantidade)`; a mesma conta sem Lei 400 (804) usa `Quantidade * FatorQuantidade`. Parece erro de digitação; confirmar com o fiscal.
3. `RecalcularNotas.pas` ainda chama `RegraICMS`/`RegraIPIeII` (versões antigas): o mesmo documento pode ter imposto diferente conforme a tela.
4. As regras foram duplicadas em `PDV/UDM.pas` (`TDM.RegraICMS_New`, `TDM.RegraIPIeII_New`); o PDV pode divergir do resto.
5. `getValorDIFAL` existe em `NF.pas`, `CadOrcamentos.pas` (declarado) e `FuncoesVendas.pas`, e há quatro variantes de "base dupla" do ST; cada tela escolhe a sua.
6. O ISS é calculado inline na NF (redução de base por cidade, alíquota por serviço, retido por serviço) e em `CadOrcamentos`; o núcleo não o conhece.
7. Aritmética: o Delphi usa `Currency` (4 casas) e `RoundDec(x, 2)`; em JavaScript, `number` binário gera diferenças de centavo. Exige biblioteca decimal ou centavos inteiros e um `RoundDec` equivalente.
8. O contrato atual do serviço (`getJSONString`, `uImpostosPedido.pas:1202`) é a única documentação do formato de saída; o Node só usa 9 campos dele.
9. Itens `Aprovado` = 'R' ou 'T' e permuta **não** são calculados (`uImpostosPedido.pas:573–579`); a regra precisa ser reproduzida.

**Não verifiquei** (marcar para a Fase 0): a rota `/sax/imposto` no projeto do serviço (não localizei o registro da rota por nome de arquivo); se existe Imposto Seletivo (IS) no desktop (a pasta `sax/NT IBSCBS` tem as notas técnicas); `services/vendas/caixa_carrinho.js` e `services/financeiro/faturamento_entrada.js` (têm referências a imposto no Node); o ICMS do CT-e em detalhe. O levantamento partiu das chamadas às funções de regra; cálculo feito só com valores digitados na tela pode não aparecer aqui.

---

## 4. Arquitetura-alvo

Padrão idêntico ao de `services/estoque` e `services/precos`: **uma fachada, funções puras por imposto, regras lidas do banco com cache por empresa, trava no CI**.

```
api/services/impostos/
  index.js            # exporta { CalculadoraImpostos, calcular }
  calculadora.js      # classe CalculadoraImpostos (fachada, a "classe única")
  contexto.js         # empresa/filial, destinatário (cliente|fornecedor), transação, UF, regime, SUFRAMA, IBGE
  dinheiro.js         # decimal/centavos + roundDec() equivalente ao Delphi
  regras/             # equivalentes de uFuncoesRegrasImpostos (leem o banco, cache bancoEmpresa.porEmpresa)
    icms.js  ipi_ii.js  pis_cofins.js  iss.js  fcp.js  cfop.js  contrib_prev.js  ibs_cbs.js
  calculo/            # funções puras (sem banco), com a fonte Delphi no JSDoc
    icms.js  icms_st.js  difal.js  fcp.js  ipi.js  pis_cofins.js  iss.js  retencoes.js  ibs_cbs.js  aproximado.js
  README.md           # contrato de entrada/saída e tabela de fórmulas
api/scripts/verificar_impostos.js   # trava (rodada no npm test)
api/test/impostos/                  # golden files + testes por imposto
```

### Interface da classe

```js
const { CalculadoraImpostos } = require('../../services/impostos');

const calc = new CalculadoraImpostos();                 // sem estado; regras vêm do cache da empresa
const doc  = await calc.calcularDocumento(entrada);     // itens + totais do documento
const item = await calc.calcularItem(contexto, itemIn); // um item (consulta de produto, PDV)
```

- **Entrada compatível com o serviço atual** (mesmo JSON enviado a `/sax/imposto`: `filial_id`, `cliente_id`/`fornecedor_id`, `codigo_transacao`, `indicador_presenca`, `frete`, `produtos[]` com `produto_id`, `quantidade`, `valor_unitario`, `desconto`, `valor_frete`, `outras_despesas`, `seguro`...). Isso permite trocar o motor sem mexer nos chamadores.
- **Saída** = os campos atuais (`base_*`, `valor_*`, `cst_*`, `cfop`...) mais os que faltam (ST, FCP, ISS, retenções, IBS/CBS), sempre com a **regra aplicada** (`regra_icms`, `regra_ipi`...) para gravar no item.
- Cada imposto é uma função pura `(regraResolvida, baseDoItem, opções) → { base, aliquota, valor, cst }`. O motor decide a **ordem** (a base de PIS/COFINS depende do ICMS, a do ICMS depende de IPI/frete/PIS/COFINS conforme flags da regra) em um só lugar.
- Gravação em `mvto_tributos`/`pro_orca` **não** fica na classe: ela só calcula. Quem grava usa o resultado (mantém a regra "uma rotina por tabela").

### Regra de governança (a incluir no `api/CLAUDE.md`)

> **Impostos: cálculo só pelo serviço único (obrigatório).** É proibido calcular base, alíquota ou valor de ICMS, ST, DIFAL, FCP, IPI, PIS, COFINS, CSLL, ISS, INSS, IRRF, IBS ou CBS fora de `services/impostos/`. Controllers e services chamam `CalculadoraImpostos`; se faltar algo, amplie o serviço.

`scripts/verificar_impostos.js` falha o `npm test` se achar, fora de `services/impostos/`, multiplicação por alíquota de imposto, chamadas a `/sax/imposto` ou escrita em colunas `BASE_ICMS`, `VALOR_ICMS`, `VALOR_PIS` etc. sem passar pelo serviço (mesmo modelo de `verificar_precos.js`).

---

## 5. Plano por fases

### Fase 0: critério de aceite (corpus de casos reais) e decisões
1. **Sem usar o serviço de API do SAX desktop** (decisão de 09/11/2026): montar o corpus a partir de **documentos reais já gravados pelo desktop** (itens com CST, alíquotas, bases e valores; `mvto_tributos`; transação e regras), de pelo menos 3 clientes de regimes diferentes (Simples, Presumido, Real), e gravar entrada e saída esperada em `api/test/impostos/golden/*.json`. Esse corpus é o critério de aceite de cada fase. Cobrir: venda interna e interestadual, consumidor final contribuinte/não contribuinte (DIFAL), ST (MVA e pauta), FCP, IPI por alíquota e por valor, Lei 400, SUFRAMA, desoneração, frete/seguro/outras despesas na base, desconto antes/depois.
2. Fechar as decisões da seção 7 (itens suspeitos 1 e 2 em especial).
3. Terminar o que ficou "não verificado": rota `/sax/imposto` no serviço, `caixa_carrinho.js`, `faturamento_entrada.js`, IS, ICMS do CT-e.
4. **Revisão do banco (obrigatória pelo `api/CLAUDE.md`)** das tabelas de regra: `regras_icms`, `regras_ipi_ii`, `regras_cofins`, `regras_issqn`, `regras_fcp`, `regras_cfop`, `regras_contribprev`, `regras_ativ`, tabelas de IBS/CBS, `cidades_cliente`, `unid_prod` (fator). Os nomes e a resolução vêm de `uFuncoesRegrasImpostos.pas` (consultas nas linhas 158, 324, 388, 580, 718, 952, 1096, 1237, 1389).

### Fase 1: fundamentos
- `dinheiro.js` com arredondamento idêntico ao `RoundDec` do Delphi (testado contra o corpus) e política de casas decimais por empresa.
- `contexto.js` (empresa, destinatário, flags: consumidor final, contribuinte, SUFRAMA, IBGE, regime).
- `regras/*.js`: portar as 8 funções `Regra*`, com cache `bancoEmpresa.porEmpresa`. Teste: para cada caso do corpus, a regra escolhida (código) é a mesma do Delphi.

### Fase 2: motores puros, em ordem de risco
1. **ICMS + ST + DIFAL + FCP** (o maior: `uImpostosPedido.pas` 588–1196 e fórmulas 1512–1669).
2. **IPI / II**.
3. **PIS / COFINS / CSLL** (base depende de ICMS-ST, IPI, frete e flags da regra).
4. **ISS + retenções** (`NF.pas` ~19078–19235, `RegraISSQN`, `RegraContribPrev`): hoje só existe nas telas, então a referência é o código da NF e do Orçamento.
5. **IBS/CBS** (`uCalculadoraIBSCBS.pas`, já estruturado; alíquotas do período de transição vindas da regra).
6. Imposto aproximado (IBPT).
Cada item só fecha com o corpus 100% igual (tolerância zero em centavos, salvo decisão registrada).

### Fase 3: fachada e modo paralelo
- Montar `CalculadoraImpostos` e trocar `pedidos.imposto` por ela atrás de uma chave `IMPOSTOS_MOTOR` = `delphi` (padrão) | `node` | `comparar`.
- Em `comparar`, o Node calcula e **compara com os valores que o desktop gravou no documento**, sem chamar o serviço de API do SAX desktop, e registra a diferença (log próprio). Rodar por algumas semanas em produção antes de virar a chave. (Ajuste de 09/11/2026: o serviço não será usado como gabarito.)

### Fase 4: migração dos consumidores Node
`services/vendas/pedidos.js` (`imposto`), `controllers/financeiro/mvto_tributo.js` (passa a gravar ST, FCP, ISS e IBS/CBS também), `controllers/vendas/pedido_venda_gravacao.js` (para de confiar em impostos vindos da tela e recalcula no servidor), `services/vendas/caixa_carrinho.js` e `services/financeiro/faturamento_entrada.js` (a confirmar na Fase 0). Remover o `fetch` ao `/sax/imposto` e as variáveis `API_HOST/API_PORT/API_TOKEN` só desse uso.

### Fase 5: lacunas que o desktop ainda não resolve num lugar só
Notas de **entrada** (hoje o Node nem calcula), **devolução** (`RegraICMS_Devolucao`), totais do documento (rateio de frete/desconto) e o recálculo em lote (equivalente ao `RecalcularNotas`).

### Fase 6: trava e documentação
`scripts/verificar_impostos.js`, bloco no `api/CLAUDE.md`, `services/impostos/README.md` com a tabela de fórmulas (cada função com a fonte Delphi no JSDoc) e testes no `npm test`.

### Fase 7 (decisão separada): o desktop
Recomendação: **não reescrever o Delphi agora**. Congelar (nenhum cálculo novo fora do núcleo) e, depois que o Node estiver validado, avaliar o SAX chamar o serviço Node. Se quiserem reduzir o risco já, a ordem de maior retorno é: `RecalcularNotas` (migrar para `_New`), `PDV/UDM` (remover as duplicatas das regras), `FuncoesVendas.getValorDIFAL` e `Lotes`/`u_consultaLoteMontagem` (apontar para uma única rotina).

---

## 6. Critérios de aceite

- Corpus de casos reais com diferença **zero** de centavos entre o Node e o Delphi em ICMS, ST, DIFAL, FCP, IPI, PIS, COFINS (e ISS/IBS/CBS contra os valores gravados nas telas de NF/Orçamento).
- Nenhum `fetch` a `/sax/imposto` no Node; `verificar_impostos.js` verde.
- Modo `comparar` com taxa de divergência abaixo do limite combinado durante o período de observação, e todas as divergências explicadas (erro do Delphi corrigido, ou do Node).
- Cálculo funciona com o serviço do desktop desligado.

## 7. Decisões tomadas (09/11/2026)

1. **Paridade primeiro, correção depois.** O Node reproduz o comportamento atual do Delphi, inclusive os pontos suspeitos 1 e 2 da seção 3. Cada correção vira uma mudança separada, registrada e com caso de teste próprio, só depois da validação.
2. **Biblioteca decimal: `decimal.js`** (dependência nova em `api/package.json`). Todo valor monetário e toda alíquota passam por ela; o `roundDec` do Delphi é reproduzido em cima dela e testado contra o corpus.
3. **Escopo: quem manda é a regra da transação.** Se a transação está marcada para calcular tributos, o motor aplica a regra de imposto, seja **saída, entrada ou devolução**; o que é calculado e como depende da configuração dessa transação. Não há "só venda na primeira versão": o motor lê a transação desde o início (ver 7.1).
4. **Fonte da verdade: o Delphi, até validar 100% o processo.** O Node roda em `comparar` (devolve o valor do Delphi e registra a diferença). A chave só vira para `node` depois que o corpus e o período de observação fecharem sem divergência não explicada.

### 7.1 O que a transação define (a confirmar na Fase 0)

Campos da tabela `transacoes` (model `api/models/geral/transacoes.js`) que influenciam o cálculo e que o motor precisa receber no contexto:

| Campo | Para que serve (leitura pelo nome; **confirmar no desktop**) |
|---|---|
| `TRIBUT` (S/N) | transação calcula tributos; é o interruptor principal (no desktop a NF tem o `cbxTributos`, marcado conforme a transação) |
| `ENT_SAI` | entrada ou saída; define o sentido das regras (`RegraICMS_New` recebe entrada/saída e transação) |
| `TIPO` | tipo da transação (venda `V`, devolução etc.); `TTransacao.isDevolucao` (`sax/_Shared/entidade/uTransacao.pas:322`) decide a devolução |
| `CREDITAR_TRIBUTO`, `TRANSF_IMPOSTOS` | crédito e transferência de impostos |
| `RECALCULA_TRIBUTOS_REFERENCIADO`, `REFERENCIAR_DEVOLUCAO`, `SOMAR_FRETE_DEVOLUCAO`, `ALTERAR_VALOR_PRODUTO_DEVOLUCAO` | comportamento na devolução e em notas referenciadas |
| `VALIDAR_REGRAS_{IPI,ICMS,CFOP}_XML_ENTRADA`, `VALIDA_REGRA_PIS_COFINS_XML_ENT` | na entrada por XML, confere as regras em vez de simplesmente aceitar os valores do XML |
| `EXIG_ISS` | exigibilidade do ISS |
| `CUSTO_SUBTRAIR_{ICMS,PIS,COFINS}`, `CUSTO_SOMAR_{ICMS_RECOLHIDO,ICMS_ST,IPI}` | efeito dos tributos no custo (consumidos pelo serviço de custos, não pelo motor; o motor só precisa entregar os valores) |
| `CST_ICMS_ST_NOTA_COMPLEMENTO`, `MANIPULAR_OUTRAS_DESPESAS_ICMS` | exceções de ICMS |

Observação: no núcleo atual (`uImpostosPedido.pas`) a transação é fixa em venda (`'V'`) e o `codigo_transacao` do JSON não chega até as funções de regra (`RegraICMS_New` recebe `0`, linha 617; `RegraCofins`, `'V'`, linha 673; `RegraIPIeII_New`, `'V'`, linha 730). Ou seja, **o núcleo do serviço não faz entrada nem devolução**; esse comportamento hoje está nas telas (NF). Para cumprir a decisão 3, a referência de entrada e devolução é o código da `NF.pas` (`RecalcTributos`, `RegraICMS_Devolucao`), não o serviço, e isso entra no corpus da Fase 0.

### 7.2 Ajustes no plano por causa das decisões

- **Fase 0:** o corpus precisa incluir transações de entrada e de devolução (capturadas da NF do desktop, já que o serviço `/sax/imposto` só cobre venda), e transações com `TRIBUT = 'N'` (resultado esperado: nada calculado).
- **Fase 1:** `dinheiro.js` usa `decimal.js`; `contexto.js` passa a carregar a **transação** (campos da tabela acima).
- **Fase 3:** o modo `comparar` só compara a venda diretamente com o serviço; entrada e devolução são comparadas contra os valores que a NF do desktop gravou nos documentos já emitidos (`mvto_tributos` e itens), por amostragem.
- **Fase 5:** deixa de ser "lacunas" e passa a ser parte da primeira versão: entrada e devolução entram junto com a Fase 2, na ordem ICMS → IPI → PIS/COFINS.
- **Critério de virada para `node`:** corpus sem divergência, período em `comparar` sem divergência não explicada e aprovação do responsável fiscal. Até lá o Delphi continua sendo a fonte.

5. **Desktop intocado neste escopo.** Nenhum arquivo do SAX desktop (nem `ServiceAPI/api-sax`) é alterado por este projeto, nem para corrigir as divergências da seção 3. O desktop só é lido, como referência. A Fase 7 fica fora do escopo.
6. **Responsável fiscal: o próprio Edmilson.** Ele aprova a virada de `comparar` para `node` e a correção dos pontos suspeitos.

### 7.3 Convivência entre SAX e Node (decisão de 09/11/2026)

SAX e Node funcionam em conjunto enquanto os dois sistemas estiverem em uso; **qualquer alteração fiscal no SAX é replicada no Node**. Consequências adotadas:

1. **O SAX é a origem das regras.** O Node não muda comportamento fiscal por conta própria: uma correção de fórmula é feita no SAX (por quem mantém o desktop) e então replicada no Node. Correção só no Node faria o mesmo documento ter impostos diferentes conforme o sistema em que for aberto. *(Implicação a confirmar: ver decisão D2 abaixo.)*
2. **Vigia de sincronia:** `scripts/impostos_sync_sax.js` guarda a impressão digital (SHA-256 do texto normalizado) de 12 arquivos e 28 rotinas do SAX que calculam imposto (núcleo do serviço, DIFAL/ST, IBS/CBS, `RoundDec`, `RecalcTributos` da NF e do orçamento, `TotalizaServ`, `Faturar`). Linha de base: `docs/impostos_sax_baseline.json`, gravada em 09/11/2026. Fluxo: SAX muda → o vigia acusa (código de saída 1 e módulo do Node a ajustar) → replicar no Node e atualizar o corpus → `--gravar` para renovar a linha de base. Só lê o SAX.
3. **Comparação contínua:** o modo `comparar` deixa de ser uma etapa temporária e fica ligado enquanto os dois sistemas coexistirem.
4. **Cada mudança replicada** leva um caso novo no corpus (`test/impostos/golden`) e passa pela mesma prova do Anexo D.
5. Limites do vigia: detecta mudança no texto das rotinas listadas, não entende o conteúdo; cálculo fora dessa lista (por exemplo `AltTributos.pas`, `RecalcularNotas.pas`, PDV) ainda não é vigiado e deve entrar conforme essas telas passarem a ser reproduzidas.

## 8. IBS/CBS: o que existe no desktop (verificado em 09/11/2026)

As alíquotas **não estão fixas no código nem têm data de corte**: vêm todas da regra cadastrada na tabela `regra_ibscbs` (banco `principal`). A transição (alíquotas-teste, reduções, diferimento, tributação regular) é feita cadastrando e alterando regras, não programando datas.

**Como a regra é escolhida** (`sax/_Shared/entidade/uRegraIBSCBS.pas`)
- `CreateBuscaRegra` (346) para **produto**; `CreateBuscaRegraServico` (541) para **serviço**; `CreateBuscaRegraCTe` (508) para **CT-e**. Cada uma devolve a regra de maior prioridade (`ORDER BY ... LIMIT 1`).
- Filtros: `DOCUMENTO_FISCAL` ('NFE' em produto e serviço; 'CTE' no CT-e), `EMPRESA_ID` (0 = todas), tipo de transação, origem do CST do produto, UF/regime/SUFRAMA/atividade do emitente, UF/contribuinte/consumidor final/regime/SUFRAMA/atividade do destinatário, e `INVERTER_DESTINATARIO_EMITENTE` (a regra vale com os papéis trocados).
- Aplicação por local (`APLICACAO_LOCAL` G/E, tabela `itens_regra_ibscbs` tipo 'L'), por transação (`APLICACAO_TRANSACAO`, tipo 'T'), por produto (`APLICACAO_PRODUTO` G/C/E: por grupo/subgrupo/marca/classificação fiscal/tipo, ou específica por produto, classificação fiscal, CEST ou grupo) e por atividade/CNAE do cliente (`atividades_regra_ibscbs`, ligada a `cli_ativ`). UFs de destino em `itens_regra_ibscbs_uf`.
- Desempate: prioridade da transação, do produto, da subaplicação, do local, da atividade, e depois o valor mais específico (não "*") de cada campo.
- Exceção: consumidor final, presencial (`indicador_presenca = 1`) e sem frete (`modalidade_frete = 5`) usa a **UF do emitente** como destino (`uRegraIBSCBS.pas`, trecho antes do `SELECT`).

**O que a regra entrega:** situação e classificação tributária (CST/cClassTrib), alíquotas de IBS estadual, IBS municipal e CBS, reduções, diferimentos, flags de devolução, e o bloco da **tributação regular** (situação, classificação e alíquotas próprias).

**Cálculo** (`sax/_Shared/Classes/uCalculadoraIBSCBS.pas`, `TItemImpostoIBSCBS.calcular`, linha 483): base zerada se a situação tributária tem regime "nenhum"; alíquota efetiva = alíquota − alíquota × redução ÷ 100; diferimento = base × alíquota efetiva × diferimento ÷ 100; valor = base × alíquota efetiva − diferimento; menos o tributo devolvido quando a regra marca devolução; regular = base × alíquota regular. `TImpostoIBSCBS.calcular` (220) resolve a regra item a item (produto ou serviço) e totaliza.

**Consequências para o Node**
- Não precisa de tabela de alíquotas nem de data de corte: o motor lê `regra_ibscbs` (e as tabelas de itens, UFs e atividades) como lê as demais regras, com cache por empresa.
- A regra de busca é um `SELECT` único com ordenação por prioridade: portar como está e validar contra o desktop com o corpus.
- Entram na revisão de banco da Fase 0: `regra_ibscbs`, `itens_regra_ibscbs`, `itens_regra_ibscbs_uf`, `atividades_regra_ibscbs`, `regra_ibscbs_cte_uf_origem`, `regra_ibscbs_cte_uf_destino`, e as tabelas de situação e classificação tributária.
- A base de cálculo do IBS/CBS (`ValorBaseCalculo`) é preenchida por quem chama a classe; **a composição dessa base (valor líquido do produto etc.) está nas telas** (`NF.pas` `calcularIBSCBS`, `CadOrcamentos.pas`) e na NT 2026.008 (`sax/NT IBSCBS/NT_2026_008_v1_00_RTC_ValorLiquidoProduto.pdf`). A Fase 0 precisa extrair essa composição da NF, porque o motor Node é quem vai montá-la.

## 9. Ainda em aberto

1. Limite de divergência aceito durante o `comparar` (sugestão: zero centavo em ICMS, ST, DIFAL, FCP, IPI, PIS, COFINS; a definir para ISS e IBS/CBS).
2. Composição da base do IBS/CBS (item acima): ler a `NF.pas` e a NT antes da Fase 2.

---

## Anexo A: contrato do serviço a ser implementado em Node (referência da conversão)

Escopo reafirmado em 09/11/2026: o Node passa a **ter o próprio serviço** de cálculo (substitui o `POST /sax/imposto`), convertendo as classes do Delphi. **Nada do Delphi é alterado**; o código dele é só leitura, a fonte das fórmulas. O contrato abaixo foi lido de `sax/_Shared/objetos/uImpostosPedido.pas` (`CreateJSON` 266, `toJSONString` 298, `getJSONString` 1202) e `sax/VENDAS/entidades/uPedidoProduto.pas` (`CreateJSON` 549).

### A.1 Entrada (documento)

| Campo JSON | Tipo / padrão | Uso |
|---|---|---|
| `filial_id` | int (obrigatório) | empresa emitente (`TEmpresa`) |
| `cliente_id` ou `cliente_cpfcnpj` | int / texto | destinatário cliente |
| `fornecedor_id` ou `fornecedor_cpfcnpj` | int / texto | destinatário fornecedor (se não houver cliente) |
| `indicador_presenca` | int, -1 | regra de ICMS/IBS-CBS (consumidor final presencial) |
| `frete` | texto, '' | modalidade de frete (`AModalidadeFrete`) |
| `codigo_transacao` | int, 0 | transação (hoje ignorada pelas regras; ver seção 7.1) |
| `produtos[]` | lista | itens |

Erros do Delphi a reproduzir (mensagens): empresa/filial não encontrada; cliente não encontrado; fornecedor não encontrado; produto não encontrado (por `produto_id` ou, na falta, por `numero_fabricante`).

### A.2 Entrada (item de `produtos[]`)

Obrigatórios: `quantidade`, `valor_unitario`, `valor_total_liquido`, e `produto_id` (ou `numero_fabricante`).
Opcionais (padrão 0 salvo indicação): `sequencia` (posição+1), `referencia_produto_id`, `valor_unitario_origem`, `fator_quantidade` (1), `valor_preco_tabela`, `desconto`, `outras_despesas`, `seguro`, `quantidade_separada`, `valor_frete`, `peso`, `tabela_preco_id`, `tabela_id`, `lei_400_ipi` (false), `incidencia_lei_400_ipi`, `unidade`.
Valores que o cliente pode mandar pré-preenchidos (o motor os sobrescreve ao resolver a regra): `valor_base_icms`, `valor_icms`, `aliquota_difal`, `aliquota_valor_ipi`, `aliquota_icms`, `aliquota_icmsst`, `aliquota_icms_subtracao`, `incidencia_icms_subtracao`, `cst_icms`, `cst_ipi`, `cst_cofins`, `aliquota_cofins`, `aliquota_pis`, `aliquota_fcp`, `regra_icms`, `regra_ipi`, `regra_pis_cofins`, `regra_fcp`, `incidencia_icmsst`, `incidencia_icms`, `incidencia_pis`, `incidencia_cofins`, `margem_icmsst`, `pauta_icmsst`.

Derivações no próprio construtor do item (a converter): `ValorBruto = quantidade × valor_unitario`; unidade de medida pela `unidade` informada, senão a **unidade padrão de saída** do produto (`TProdutoUtils.getUnidadeMedidaPadraoSaida`), e dela vêm `FatorQuantidade` e `FatorValor`. O produto é carregado de `cad_prod` (grupo, subgrupo, marca, classificação fiscal, CEST, tipo, origem, PPB), usado nas regras.

### A.3 Saída (documento)

`base_pis`, `valor_pis`, `base_cofins`, `valor_cofins`, `base_difal`, `valor_difal`, `base_icms`, `valor_icms`, `base_icmsst`, `valor_icmsst`, `base_ipi`, `valor_ipi`, `base_fcp`, `valor_fcp`, `valor_recolhimento`, `produtos[]`. Cada total é a soma dos itens.

### A.4 Saída (item)

`item`, `produto_id`, `cfop`; PIS: `regra_pis_cofins`, `aliquota_pis`, `incidencia_pis`, `base_pis`, `valor_pis`, `cst_pis`; COFINS: `aliquota_cofins`, `incidencia_cofins`, `base_cofins`, `valor_cofins`, `cst_cofins`; DIFAL: `aliquota_difal`, `base_difal`, `valor_difal`; ICMS: `regra_icms`, `aliquota_icms`, `incidencia_icms`, `base_icms`, `valor_icms`, `cst_icms`, `diferimento_icms`, `aliquota_icms_subtracao`, `incidencia_icms_subtracao`; ST: `aliquota_icmsst`, `incidencia_icmsst`, `margem_icmsst`, `pauta_icmsst`, `base_icmsst`, `valor_icmsst`; IPI: `regra_ipi`, `aliquota_ipi`, `base_ipi`, `valor_ipi`, `cst_ipi`, `subtrair_desconto_base_ipi`; FCP: `regra_fcp`, `aliquota_fcp`, `base_fcp`, `valor_fcp`; `valor_recolhimento`, `valor_total_liquido`.

### A.5 Particularidades do Delphi que o Node reproduz (paridade) e ficam para a fase de correção

1. `cst_pis` de entrada é lido da chave **`cst_cofins`** (`uPedidoProduto.pas`: `Self.CST_PIS := AJSON.optString('cst_cofins', ...)`); a chave `cst_pis` de entrada é ignorada.
2. Itens com `Aprovado` = 'R' ou 'T' não são calculados; permuta não calcula (`uImpostosPedido.pas:573-579`).
3. Os pontos suspeitos da seção 3 (linhas 651 e 802).
4. Os totais do documento somam `FValorICMSST`/`FBaseICMSST` direto dos campos do item (mesmo resultado, só registrar).
5. O que o serviço **não** devolve hoje: ISS, retenções, IBS/CBS, imposto aproximado. O serviço Node mantém esses campos como estão e **acrescenta** os novos em chaves novas (sem renomear as existentes), para a tela não quebrar.

### A.6 Mapa de conversão (classe Delphi → módulo Node)

| Delphi | Node (`api/services/impostos/`) |
|---|---|
| `TImpostosPedido` (documento) | `calculadora.js` → `calcularDocumento` (totaliza) |
| `TItemImpostosPedido.calcular` | `calculadora.js` → `calcularItem`, que orquestra `calculo/*.js` |
| `TPedidoProduto.CreateJSON` + `TProduto` + `TUnidadeMedidaProduto` | `contexto.js` / `entrada.js` (valida e deriva fator e valor bruto) |
| `TEmpresa`, `TCliente`, `TFornecedor` (só os campos usados) | `contexto.js` (consultas enxutas) |
| `RegraICMS_New`, `RegraIPIeII_New`, `RegraCofins`, `RegraFCP`, `RegraCFOP`, `RegraISSQN`, `RegraContribPrev` | `regras/*.js` |
| `getValorDIFALBaseDupla`, `getValorICMSSTBaseDupla*` (linhas 1512-1669) | `calculo/difal.js`, `calculo/icms_st.js` |
| `TImpostoIBSCBS` / `TRegraIBSCBS.CreateBuscaRegra*` | `calculo/ibs_cbs.js`, `regras/ibs_cbs.js` |
| `RoundDec` (Funcoes) | `dinheiro.js` (com `decimal.js`) |

---

## Anexo B: regras de IPI/II e de ICMS (leitura de `uFuncoesRegrasImpostos.pas`, 09/11/2026)

As duas funções são um **resolvedor por prioridade**: um único `SELECT ... ORDER BY ... LIMIT 1` no banco `publico` que escolhe a regra mais específica. A conversão para `regras/ipi_ii.js` e `regras/icms.js` mantém a consulta (parametrizada, com o prefixo da empresa via `bancoEmpresa`) e o mapeamento das colunas.

### B.1 `RegraIPIeII_New` (linha 125) → `regras/ipi_ii.js`

- **Tabelas:** `regras_ipi_ii`, `itens_regra_ipi_ii` (local `L`, transação `T`, produto `P`, origem `O`) e `itens_regra_ipi_ii_uf` (`UF`).
- **Filtros fixos:** `ENT_SAI`; `DOMINIO` em ('*', 'I' quando origem ou destino é 'EX', senão 'N'); `FILIAL` em (0, filial); `TIPO_TRANS`; regime, SUFRAMA e atividade do emitente; regime, consumidor final, SUFRAMA e atividade do destinatário; UF de destino em `itens_regra_ipi_ii_uf`.
- **Aplicação** por local (`APLIC_LOCAL` G/E), por transação (`APLIC_TRANS`: G, **N** = "sem transação", quando o código é 0, ou E por item) e por produto (`APLIC_PROD`: G; C = grupo/subgrupo/marca/classificação fiscal/origem do CST/tipo; E = produto, classificação, origem ou grupo).
- **Desempate:** `PRIOR_TRANS, PRIOR_PROD, SUBPRIOR_PROD, PRIOR_LOCAL`, depois `DOMINIO, TIPO_TRANS, regime/SUFRAMA/atividade do emitente, regime/consumidor/SUFRAMA/atividade do destinatário, GRUPO, SUBGRUPO, MARCA, CLASS_FISCAL, FILIAL` em ordem decrescente (o mais específico vence).
- **Produto lido de `cad_prod`:** GRUPO, SUBGRUPO, ORIGEM, MARCA, CLASS_FISCAL, TIPO.
- **Saída com regra:** `CREDITAR_IPI` (vazio = 'S'), `CST_IPI`, `TIPO_TRIBUT_IPI` (A = alíquota, V = valor), `ALIQ_VAL_IPI`, `FRETE_BASE`, `SUBTRAI_DESCONTO_BASE_IPI`, `JUST_IPI`, `TEC`, `CLASSE_ENQ`, `ENQ_LEGAL`, `II_INCIDE_TOTAL_PRODUTOS`, e o código da regra.
- **Sem regra:** crédito 'S', CST '', tipo 'A', alíquota 0, frete 'N', desconto não subtrai, TEC 0, `II_INCIDE_TOTAL_PRODUTOS` = verdadeiro, regra 0.

### B.2 `RegraICMS_New` (linha 264) → `regras/icms.js`

- **Tabelas:** `regras_icms`, `itens_regra_icms` (local `L`, transação `T`, e itens por produto, classificação, CEST ou grupo), `itens_regra_icms_uf` (`UF_DEST`), `regras_ativ` + `cli_ativ` (atividade/CNAE do cliente).
- **UF de destino:** se consumidor final, `indicador_presenca = 1` e `frete = 5`, usa a **UF do emitente** como destino.
- **Filtros:** `ORIGEM_CST` ('*' ou `LIKE '%origem;%'`), `TIPO_TRANS`, `FILIAL` em (0, filial); dois ramos pelo `INVERTER_DESTINATARIO_EMITENTE` (N: UF/regime/SUFRAMA/atividade do emitente e contribuinte/consumidor/regime/SUFRAMA/atividade do destinatário; S: os papéis trocados, **sem** o filtro de consumidor final); local, transação, produto e atividade como no IPI (aqui sem o valor "N" de transação).
- **Desempate:** `PRIOR_TRANS, PRIOR_PROD, SUBPRIOR_PROD, PRIOR_LOCAL, PRIOR_ATIVIDADE, TIPO_TRANS`, depois UF/regime/SUFRAMA/atividade do emitente, UF/regime/origem do CST/consumidor/contribuinte/SUFRAMA/atividade do destinatário, GRUPO, SUBGRUPO, MARCA, CLASS_FISCAL, FILIAL (decrescente).
- **Saída com regra:** `CREDITAR_ICMS`/`CREDITAR_ICMSST` (vazio = 'S'); CST = origem do produto + `TRAT_TRIBUT`; `IND_ALIQ_ECF`, `REC_ICMS`, `INCID_ICMS`, `DIFER`, `JUST_ICMS`; ST: `ALIQ_SUBST`, `INCID_SUBST`, `MARG_SUBST`, `APLIC_MVA`, `ALIQ_SUBTR`, `INCID_SUBTR`, `JUST_SUBST`; DIFAL: `ALIQUOTA_DIFAL`, `CALCULAR_ALIQUOTA_DIFAL`, `BASE_CALCULO_ALIQUOTA_DIFAL`, `INCIDENCIA_DIFAL`; flags de base: `SOMA_PIS_BASE_ICMS`, `SOMA_COFINS_BASE_ICMS`, `SOMA_II_BASE_ICMS`, `CALCULO_IMPORTACAO_BASE_ICMS`, `CALCULO_IMPORTACAO_TOTAL_NF`, `SOMA_FRETE_BASE_ICMS`, `USAR_DESONERACAO`, `BASE_CALCULO_ALIQUOTA_ICMSST`, `SOMAR_FCP_BASE_CALCULO_ICMSST`.
- **Regras especiais dentro da função:**
  1. **Simples Nacional mensal:** se `REGIME_EMIT = 'S'` e `USAR_REGRA_MESAL = 1`, a alíquota vem da última linha de `aliquota_simples_nacional` da filial (ordem `ANO DESC, MES DESC`), da filial da regra se ela não for 0.
  2. **Pauta do ST:** se há alíquota de ST e a regra é específica por produto (`APLIC_PROD = 'E'`, `SUBAPLIC_PROD = 'P'`), a pauta vem de `itens_regra_icms.PAUTA_SUBST` do produto; senão 0.
  3. **Justificativas:** `JUST_ICMS` e `JUST_SUBST` passam por `CAD.EncSubst` (troca um marcador pelo PPB do produto). Procurar a rotina para converter.
  4. **DIFAL fixo:** se o parâmetro da empresa `PARACALCULO_DIFAL_INTERESTADUAL = 'FIXO'`, consumidor final e UF diferente, e não for (presencial e sem frete): alíquota = `BuscarAliquotaInterEstadual(UFDest, UFDest)`, calcular = sim, incidência 100, base `DUPLA` se a UF consta na tabela de UF com DIFAL de base dupla, senão `UNICA`.
- **Sem regra:** crédito 'S'/'S', CST '', alíquotas e incidências 0, `APLIC_MVA` 'A', `INCIDENCIA_DIFAL` 100, `SOMA_FRETE_BASE_ICMS` verdadeiro, demais flags falsas, base ST "única", regra 0.

### B.3 Consequências para a paridade

- No serviço atual, o código da transação chega às regras de ICMS e IPI como **0** (`uImpostosPedido.pas:617`); só o CFOP recebe a transação real (ver `plano_calculo_impostos_anexo_d.md`, D.8 item 8; o algoritmo completo do cálculo está no Anexo D, arquivo à parte). Logo, regras de ICMS com aplicação específica por transação (`APLIC_TRANS = 'E'`) **nunca casam** no cálculo do serviço, e as de IPI com `APLIC_TRANS = 'N'` casam. O Node reproduz isso na primeira versão; ao passar a usar a transação de verdade (decisão 3), é uma **mudança de comportamento** e deve entrar como correção separada e registrada.
- O resolvedor é determinístico por SQL: dá para testar `regras/*.js` isoladamente comparando a regra escolhida (código) com a gravada no documento (`pro_orca.REGRA_ICMS`, `REGRA_IPI`, `REGRA_COFINS`, `REGRA_FCP`).
- Pendências a converter: `CAD.EncSubst`, `CAD.BuscarAliquotaInterEstadual`, `TUFDestinoDIFALBaseDupla`, o parâmetro `PARACALCULO_DIFAL_INTERESTADUAL` (tabela e coluna), `aliquota_simples_nacional`.

---

## Anexo C: clientes do servidor de teste (241) com regras e documentos para o corpus

Contagem em 09/11/2026 (somente leitura; `icms/ipi_ii/cofins/issqn/fcp/ibscbs` = regras cadastradas; `trans` = transações, das quais `trans_trib_S` com `TRIBUT = 'S'`; `mvto_trib` = linhas de `mvto_tributos`). `zangraf_xkey` (o `DB_PREFIX` do `.env`) tem regras quase vazias e **não serve** de base.

| Cliente | ICMS | IPI/II | COFINS | ISS | FCP | IBS/CBS | trans (TRIBUT=S) | mvto_tributos |
|---|---|---|---|---|---|---|---|---|
| **dp** | 140 | 19 | 4 | 1 | 7 | 1 | 259 (232) | 1.121.326 |
| **belka2018** | 106 | 12 | 11 | 0 | 2 | 4 | 74 (71) | 152.083 |
| **atinos** | 92 | 26 | 12 | 0 | 1 | 1 | 165 (162) | 30.013 |
| **dke** | 79 | 22 | 8 | 0 | 8 | 0 | 305 (303) | 52.550 |
| **chavencomga** | 40 | 2 | 6 | 2 | 0 | 4 | 126 (124) | 386.984 |
| **eletran2015** | 28 | 4 | 6 | 1 | 0 | 3 | 428 (399) | 1.330.784 |
| **nortefer** | 27 | 4 | 2 | 2 | 0 | 5 | 112 (112) | 169.072 |
| **engepad** (e a cópia **homologacao**) | 11 | 10 | 13 | 1 | 0 | 3 | 88 (81) | 50.839 |
| **moctelecom** | 10 | 0 | 7 | 5 | 0 | 3 | 121 (115) | 38.508 |
| **kine2016** | 10 | 1 | 1 | 7 | 0 | 2 | 246 (239) | 39.533 |
| line2015 | 43 | 22 | 4 | 0 | 2 | 1 | 119 (111) | 84.337 |
| md2b | 33 | 0 | 2 | 2 | 1 | 1 | 25 (24) | 26.354 |

(A lista foi lida até o cliente `novo`; os demais, por ordem alfabética depois dele, não foram contados.) Para cobrir os três regimes, falta consultar o regime tributário da filial de cada candidato (`cad_filial.REGIME_TRIBUT`); é o próximo passo da seleção. Observação: `jdmga2015` tem 18.098 regras de IPI/II e `novo` tem 292, que servem de teste de volume do resolvedor.

### C.1 Regime e perfil das filiais dos candidatos (tabela `principal.empresas`, 09/11/2026)

Colunas: filial / UF / SUFRAMA / `REGIME_TRIBUT` (N = normal, S = Simples) / `ATIV_EMPR` / `TIPO_DESC_TRIBUT` (I ou E) / regime de serviço.

- **Simples e normal no mesmo cliente** (ideal para o corpus): `dp` (filiais 1, 5, 6 normal; 2 e 3 Simples; filial 4 em SC), `dke` (Simples nas filiais 1, 4, 5, 9; normal nas demais; filiais em PR, SC, PI e SP), `chavencomga`, `kine2016`, `moctelecom` (inclui filiais no ES), `line2015`, `nortefer` (filial 7 Simples).
- **Só normal:** `belka2018` (atividade 'I' e 'P'), `atinos` (SC, SP, RO), `eletran2015` (12 filiais), `engepad`, `md2b`.
- **`TIPO_DESC_TRIBUT = 'I'` (ramo do desconto incluído):** `eletran2015` (filiais 5 e 8), `nortefer` (filial 1), `line2015` (filial 1). Os demais usam 'E'.
- **Atividade da empresa:** aparecem 'U', 'I', 'D' e 'P'; confirmar o significado de cada letra no desktop (`AtividadeEmpresa`).
- **Sem SUFRAMA** em nenhuma filial candidata: o ramo SUFRAMA não será coberto pelo corpus e precisa de casos sintéticos.
- O banco só distingue normal e Simples em `REGIME_TRIBUT`; lucro presumido e lucro real não aparecem nesse campo (confirmar onde o desktop diferencia, se diferencia).
