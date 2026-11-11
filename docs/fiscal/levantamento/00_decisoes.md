# Endpoint de impostos do SAX Web — decisões (10/11/2026)

Objetivo: substituir o `/sax/imposto` do ServiceAPI Delphi (`uDmService.pas` → `TImpostosPedido`) por um serviço de tributação na API Node: `POST /fiscal/impostos`; o `/pedido/imposto` passa a usá-lo devolvendo o formato atual.

## Escopo e referência
- Abrangência total na primeira etapa: produtos (saída, entrada, devolução, importação, permuta), serviços (ISS, retenções), IBS/CBS.
- Referência: o valor que sai na NF-e. Por item, ICMS/ST/IPI/II/PIS/COFINS/FCP como `_Shared/UTributos.pas` (`TTributos.NewRecalcular_Tributos`, chamado no btnGravar do NF.pas); DIFAL, desoneração, ICMS monofásico, ICMS recolhido, total da nota, serviços e retenções como a tela (NF.pas: RecalcTributos, TotalizaProd, TotalizaServ, TotalizaTroc, TotalizaNF); IBS/CBS como `uCalculadoraIBSCBS.pas`/`uRegraIBSCBS.pas`; regras em `uFuncoesRegrasImpostos.pas`.
- Erros de programação do desktop (variáveis não zeradas/herdadas, coluna inexistente, `if` sem bloco, `IN ()`, base dupla 4 usando a 1 etc.) são corrigidos no Node e listados para a equipe do desktop.
- Regra do item: sempre a do cadastro (sem regra forçada).
- Transação: parâmetro novo por empresa (Parâmetros da empresa). Vazio → a tela (web e app) mostra o campo; preenchido → campo oculto e vale a do parâmetro. Gravada em `cad_orca.TRANSACAO` (código de `transacoes.CODIGO`; o IBS/CBS usa `transacoes.ID`).
- Presença e modalidade de frete recebidas com os códigos da NF-e (o desktop usa o índice do combo; converter).

## Questões fiscais
1. ST por MVA: subtrair o ICMS próprio uma vez só.
2. Desconto nos tributos (`TIPO_DESC_TRIBUT`): seguir o ERP, imposto a imposto.
3. Lei 400 (IPI): seguir o XML (IPI cheio, como a gravação).
4. PIS/COFINS: excluir o ICMS da base, por item (como a gravação).
5. Base do IBS/CBS: seguir o ERP (total − desconto − ICMS).
6. DIFAL (uma conta só por item, a do XML corrigida):
   - quando: consumidor final não contribuinte, UF diferente (não EX), base de ICMS > 0, regra de ICMS com "calcular DIFAL";
   - alíquota interna do destino = da regra × incidência da regra; interestadual = do ICMS do item, 4 % para importado **decidido só pela origem** (reconfirmado em 10/11/2026: 4 % nas origens 1, 2, 3 e 8; não nas 6 e 7 nem nas nacionais; a tabela camex não é consultada). Histórico: o desktop aplica os 4 % às origens 1,2,3,6,7,8 quando o NCM **está** na tabela `principal.camex` (`Funcoes.pas` FuncaoCamex), o contrário do texto aprovado ("fora da Camex"); já era pendência fiscal da tela Tabela Camex. Proposta (Resolução do Senado 13/2012 e tabela de origem da NF-e): decidir só pela origem — 4 % nas origens 1, 2, 3 e 8; sem 4 % nas origens 6 e 7 ("sem similar nacional, lista da Camex") e nas nacionais (0, 4, 5) — sem consultar a tabela camex;
   - base dupla (LC 190/2022) quando a regra pedir: (valor − ICMS interestadual) / (1 − alíquota interna), sem FCP na divisão (como o desktop, até o fiscal confirmar); senão base única;
   - DIFAL = interno − interestadual, nunca negativo; arredondado uma vez em 2 casas no fim do item; 100 % para o destino (sem tabela de partilha por ano);
   - FCP do destino sobre a mesma base, com a alíquota da regra de FCP;
   - parâmetro `parametros.CALCULO_DIFAL_INTERESTADUAL`: ZERO = base e alíquotas informadas, valor 0; REGRA e FIXO iguais.
7. Desoneração: zera só o item que a tem.
8. Caixas de retenção (IRRF, CSLL, ISS): corrigir para fazerem o que dizem.
9. Regra de IBS/CBS: a lista de UFs vale; regra sem UF vale para todas.
10. IBS/CBS de serviço: corrigir (buscar pelo serviço; não zerar fora da NFS-e).
11. Itens das regras (ICMS, FCP, IBS/CBS): filtrar o tipo.
12. Opção "N" nos campos de aplicação: **mantido como o desktop** (reconfirmado em 10/11/2026: "N" = a regra não vale naquela dimensão; não é "geral"). Motivo: nas telas do desktop "N" é "NÃO APLICÁVEL: desconsiderada na tributação de produtos/serviços" (diferente de "GERAL"), e 255 das 262 regras de CFOP usam "N" em serviços — tratar "N" como geral mudaria o sentido. Proposta: manter o desktop ("N" = a regra não vale naquela dimensão).
13. Aduaneiras e IOF: ficam como hoje (fora das bases) até o usuário verificar.
14. ICMS monofásico: corrigir (alíquota em R$ por unidade).

## Decisões da etapa 1 (regras), aprovadas em 11/11/2026
1. Transação sem nenhuma regra de ICMS: o endpoint devolve o aviso "sem regra de ICMS para a transação X" (ICMS zerado); a correção é cadastrar as regras.
2. Devolução/retorno com a nota de origem informada: copiar regra, CST e alíquota do item de origem em todos os impostos, como o desktop (etapa 4).
3. Devolução sem a nota de origem: mesma busca da venda com o tipo de transação exato (passam a valer empresa, CNAE, regime e DIFAL).
4. NBS e item da lista de serviço: os do cadastro do serviço; sem eles, os informados na chamada. NBS no cadastro de serviços fica como tarefa à parte.
5. `itens_regra_ibscbs.TIPO`: script `scripts_banco/script_itens_regra_ibscbs_tipo.sql` acrescenta G e N ao ENUM; os gravados com '' ficam como estão.
6. CNAE nas regras: só quando o parceiro é cliente, em qualquer sentido; com fornecedor, não.
7. Item de transação da regra de PIS/COFINS confere a empresa (FILIAL 0 ou a do pedido); avisar a equipe do desktop.
8. PIS/COFINS padronizado: aplicar também os filtros de CFOP e de transação (o fiscal confirma).
9. PIS/COFINS sem a troca de UF do consumidor presencial sem frete, como o desktop (o fiscal confirma).
10. ISS em nota de entrada de serviço: como o desktop (empresa como emitente) até haver caso real.
11. IBS/CBS na operação invertida: consumidor final como o desktop até o fiscal confirmar.
12. Regra de IBS/CBS geral vale para produto e serviço; a específica ou condicional de produto não vale para serviço.

## Decisões da etapa 2 (cálculo dos produtos), aprovadas em 11/11/2026
1. PIS/COFINS "IPI/II/outras não incidem": tirar só o que estava na base (IPI nunca; II só quando está dentro do valor do item; outras só com "frete na base"); campo vazio = incide. Aplicado.
2. Item desonerado com CST 51/90: DIFAL zero; base do ICMS mantida quando há valor (exigência da NF-e).
3. Desoneração CST 40/41/50 sem valor no cabeçalho: base calculada × alíquota da regra; com valor informado, rateio entre esses itens.
4. ST sem alíquota de subtração: deduzir o ICMS próprio (regra legal) depois de o fiscal confirmar; até lá, como o desktop.
5. Pauta sem a incidência da ST e CTM com MVA "A" sem a margem: levar ao fiscal; até lá, como o desktop.
6. FCP do destino no modo ZERO do DIFAL: zerar também depois de o fiscal confirmar; até lá, calculado.
7. PIS/COFINS por quantidade (CST 03): tarefa à parte (a regra não traz o valor por unidade).
8. Trava do preço mínimo no rateio do desconto: na gravação do pedido, não no cálculo.
9. Cadastro da engepad local: ligar a transação 19 da filial 2 às regras de PIS/COFINS 10 e IPI 7 e cadastrar regras de ICMS para as transações sem regra, a partir do que as notas gravaram. Aplicado na engepad local em 11/11/2026 (PIS/COFINS 10 ← T19 f2; IPI 7 T19 passou a FILIAL 0, valendo para todas as empresas (confirmado pelo usuário em 11/11/2026); ICMS 8 ← T34 f1 e T12 f2; ICMS 4 ← T20 f1). Fora: transações 13, 35 e 62 (CST copiado da origem ou vazio).

Pendências com o fiscal: pontos 4, 5 e 6 desta etapa; 8 e 9 da etapa 1; questão 13 (aduaneiras e IOF). Decididas em 11/11/2026 (seção "Pontos do fiscal aprovados em 11/11/2026").

## Decisões da etapa 3 (serviços, retenções, IBS/CBS), aprovadas em 11/11/2026
1. Município de incidência: hoje zera o percentual de serviço (como o desktop); depois de o fiscal confirmar, usar o percentual do cliente no município de incidência (opção `manterPercentualComMunicipioIncidencia`).
2. Transação sem tributos: zerar ISS e retenções e calcular o IBS/CBS pela regra (o grupo vai no XML de toda NF-e) — ligar depois de o fiscal confirmar; até lá tudo zerado.
3. Caixa da CSLL: o CSLL retido pela regra sempre sai do total; a caixa, sem linha retida, subtrai o CSLL total.
4. Caixas de retenção sem informação: só o ISS retido sai do total; a tela/pedido manda as caixas (como `cad_orca.SUBTR_*`); `TRAN_SERVICOS` não é usado.
5. Base do IBS/CBS de serviço: líquido − ISS da linha já arredondado (o fiscal confirma).
6. INSS retido pelo parâmetro do sistema; a regra de contribuição previdenciária só informativa até o fiscal dizer se substitui o parâmetro.
7. Valor mínimo de retenção: soma retida × maior mínimo das regras das linhas retidas; abaixo dele só a retenção vai a zero.
8. IBS/CBS com diferimento: valor cheio − diferido (diferido sobre o cheio arredondado), para fechar com o XML.
9. IBS/CBS de produto sem regra: base calculada e valores zerados, como o desktop.

Pendências com o fiscal acrescidas: pontos 1, 2, 5 e 6 desta etapa.

## Decisões da etapa 4 (devolução, importação, permuta), aprovadas em 11/11/2026
1. Frete, seguro e outras na devolução: proporcionais à quantidade devolvida, ligados por `SOMAR_FRETE_DEVOLUCAO` (etapa 5).
2. Regime diferente sem regra de devolução: ICMS copiado com aviso; cadastrar regras com `TIPO_TRANS = 'D'`.
3. Regra de IPI na devolução sem origem: sentido da operação original, CST convertido.
4. IBS/CBS na devolução com origem: copiado do item de origem.
5. CST de PIS/COFINS copiado sem converter: como o desktop até o fiscal decidir.
6. Devolução parcial: recálculo com as alíquotas copiadas; proporcionais da origem só informativos.
7. Quantidade acima do saldo: o cálculo avisa; a gravação bloqueia (etapa 5/6).
8. Questão 13: o fiscal confirma aduaneiras, Siscomex e AFRMM na base do ICMS da importação (LC 87/96, art. 13, V) e decide o IOF; depois a opção `despesasImportacaoNaBaseIcms` é ligada por empresa.
9. "Total da nota = base do ICMS": por item e só com base > 0.
10. Permuta: total completo da entrada; crédito só do que não couber no desconto.
11. PIS/COFINS com CST 04 a 09: base e valor zerados. Aplicado.

Pendências com o fiscal acrescidas: pontos 5 e 8 desta etapa.

## Decisões da etapa 5 (endpoint), aprovadas em 11/11/2026
1. `IMPOSTO_DELPHI=S` (saída de emergência para o Delphi) só durante a transição; remover quando a etapa 6 estiver em uso.
2. `/pedido/imposto` sem transação: venda com código 0 (CFOP vazio), como o Delphi, até o parâmetro da etapa 6.
3. Frete, seguro e outras: total do pedido rateado (corrige a repetição por item do Delphi).
4. Produto não encontrado: aviso, sem derrubar a chamada.
5. CFOP: devolver `cfop` e `cfop_formatado` quando a etapa 6 gravar o CFOP.
6. Endpoint sem permissão própria; só a conferência de empresa liberada.
7. Saída do endpoint novo em camelCase, entrada em snake_case.
8. Campos a mais no formato antigo (avisos, total_nota, sequencia, tipo_tributo_ipi) mantidos.
9. Teste dourado com notas fictícias de ST, DIFAL e FCP no demo antes de ligar em cliente.

## Pontos do fiscal aprovados em 11/11/2026

O usuário aprovou "como recomendado" a lista de 17 pontos que estavam pendentes com o fiscal (pendências das etapas 1 a 4,
questão 13 e os pontos da seção 4 de `docs/fiscal/09_teste_dourado.md`). Nove mudaram o cálculo (implementados em
11/11/2026, com "Diferença do desktop" no JSDoc quando divergem do desktop); os demais ficam como estão.

| # | Ponto | Decisão | Cálculo |
|---|---|---|---|
| 1 | ST sem alíquota de subtração na regra (`ALIQ_SUBTR` 0/vazio) — pendência 4 da etapa 2 | Deduz o ICMS próprio do item (regra legal), em vez de a ST sair cheia | **Mudou** (`calculo/st.js`; dourado S22) |
| 2 | CTM: base da ST = (ICMS próprio + CTM) ÷ alíquota da ST; pauta sem a incidência da ST; CTM com MVA "A" sem a margem — pendência 5 da etapa 2 | Conferir com um caso real de CTM; até lá, como o desktop | Como está |
| 3 | FCP do destino no modo ZERO do `CALCULO_DIFAL_INTERESTADUAL` — pendência 6 da etapa 2 | Zera também (base e alíquota informadas, valor 0), como o DIFAL | **Mudou** (`calculo/difal.js`; S09) |
| 4 | FCP no divisor da base dupla do DIFAL — decisão 6 | Depende da UF de destino: parâmetro do sistema do SAX Web "UFs que somam o FCP na alíquota do divisor da base dupla do DIFAL" (`parametros_web.difal_ufs_fcp_divisor`, Parâmetros > Parâmetros do sistema, assunto "Fiscal: cálculo de impostos"; vazio = como antes). UF de destino na lista: divisor = 1 − (alíquota interna + FCP) | **Mudou** (`calculo/difal.js`, `produtos.js`; S23a/S23b) |
| 5 | FCP próprio em operação interestadual (a regra de FCP não tem a UF do emitente) | FCP próprio só quando a UF de origem = UF de destino efetiva; o FCP-ST e o FCP do destino não mudam | **Mudou** (`calculo/fcp.js`; S10) |
| 6 | PIS/COFINS padronizado também com os filtros de CFOP e de transação — decisão 8 da etapa 1 | Confirmado como está | Como está |
| 7 | PIS/COFINS sem a troca de UF do consumidor presencial sem frete — decisão 9 da etapa 1 | Confirmado como está (como o desktop) | Como está |
| 8 | CST de PIS/COFINS copiado sem converter na devolução com a origem — decisão 5 da etapa 4 | Continua como o desktop até o fiscal decidir | Como está |
| 9 | PIS/COFINS com CST 49 e alíquota 0 (Simples) saía com base | Base zerada, como já é para os CST 04 a 09 | **Mudou** (`calculo/pis_cofins.js`; S11) |
| 10 | Município de incidência do ISS zerava o percentual de serviço — decisão 1 da etapa 3 (D7) | Usa o percentual do cliente no município de incidência (`manterPercentualComMunicipioIncidencia` passa a ser o padrão; `false` volta ao desktop) | **Mudou** (`calculo/servico.js`, `servicos.js`) |
| 11 | Base do IBS/CBS de serviço = líquido − ISS da linha — decisão 5 da etapa 3 (D27) | Confirmado como está | Como está |
| 12 | INSS retido pelo parâmetro do sistema; regra de contribuição previdenciária só informativa — decisão 6 da etapa 3 | Continua como o desktop até o fiscal decidir | Como está |
| 13 | IBS/CBS na operação invertida: consumidor final como o desktop — decisão 11 da etapa 1 | Confirmado como está | Como está |
| 14 | Transação que não calcula tributos (ou caixa "Tributos" desmarcada) — decisão 2 da etapa 3 (D30) | Zera ICMS, IPI, PIS/COFINS, ISS e retenções, mas calcula o IBS/CBS pela regra (o grupo vai no XML de toda NF-e), em produtos e serviços | **Mudou** (`produtos.js`, `servicos.js`, `calculo/servico.js`; S24) |
| 15 | IBS/CBS no Simples sem regra: base calculada e valores 0 (decisão 9 da etapa 3) | Confirmado como está; cadastrar a regra do Simples quando a empresa precisar emitir o grupo | Como está |
| 16 | Aduaneiras, IOF, Siscomex e AFRMM na importação — questão 13 e decisão 8 da etapa 4 | Aduaneiras, Siscomex e AFRMM entram na base do ICMS por padrão (LC 87/96, art. 13, V); o IOF continua fora. Opção `despesasImportacaoNaBaseIcms` / `opcoes.despesas_importacao_na_base_icms`: omitida ou S = as três; N = nenhuma; lista = só as escolhidas | **Mudou** (`calculo/importacao.js`, `calcular.js`) |
| 17 | IPI na devolução de venda com a nota de origem (seção 4 do teste dourado, ponto 3) | Sai como IPI devolvido (vIPIDevol) por padrão, em vez de copiar `IPI_DEVOLVIDO` da origem; o `ipi_devolvido` do item prevalece; o IPI devolvido continua nas bases do ICMS/ST como o IPI da venda; retorno e devolução de compra seguem copiando | **Mudou** (`calculo/devolucao.js`, `produtos.js`, `calculo/item.js`; S15/S15b) |

Formato antigo e gravação do pedido: o `/pedido/imposto` não recebe nota de origem nem despesas de importação, então os
pontos 16 e 17 não o alcançam; os demais saem nos mesmos campos (`valor_fcp`, `base_pis` etc.). Na gravação do pedido
(`services/vendas/pedido_impostos.js`) o pedido não é devolução; com a transação sem tributos, o pedido passa a gravar o
IBS/CBS dos itens (`pro_orca_ibscbs`/`ser_orca_ibscbs`). A caixa `TRIBUTOS = 'N'` do pedido também segue o ponto 14 (ajuste
aprovado em 11/11/2026): a gravação chama o cálculo com `tributos: 'N'` (campo do topo do `POST /fiscal/impostos`) e
grava o resultado, com o IBS/CBS dos itens; a tela do pedido manda a caixa ao cálculo para mostrar o mesmo que grava.

Para a equipe do desktop (lista também no relatório da entrega): pontos 1, 3, 4, 5, 9, 10, 14, 16 e 17 divergem do desktop.

Pendências com o fiscal que continuam: 2 (CTM, com caso real), 8 e 12 (como o desktop até o fiscal decidir); da etapa 1,
decisão 10 (ISS em nota de entrada de serviço, até haver caso real).

## Testes
- Teste com notas emitidas da engepad (só leitura) para o que ela tem; ST, DIFAL e FCP com notas fictícias geradas no ambiente demo (decisão de 10/11/2026).
