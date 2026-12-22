# Cadastro de transações no SAX Web: campos e regras

Tela: Cadastros > Transações (`saxweb3.0`: `app/Views/general/transactions/form.php`, `public/dist/js/general/transactions/form/principal.js` e `regras.js`).
API: `controllers/geral/transacoes.js`, catálogo e regras em `utils/transacao_regras.js`, filtro avançado e colunas em `controllers/geral/transacoes_filtros.js`.
Fonte das regras: desktop `VENDAS/CADTRANSACOES.pas` (`btnGravarClick`, `TipoTransacao` e os `OnChange` dos combos) e `CADTRANSACOES.dfm` (rótulos e listas).

## Decisões aprovadas (23/11/2026)

1. Regras por tipo numa função única da API (`regras.montar`), que confere e força os valores (422 com a lista); o JS (`form/regras.js`) espelha só para travar e preencher a tela.
2. Nome único por empresa, sem diferenciar maiúsculas/minúsculas (422).
3. Série 1 obrigatória.
4. "Aceita produtos" exige ao menos um tipo de produto (posições de `TIPOS_PROD`); `MOV_ESTOQUE` só nos tipos aceitos.
5. Faturar automático como o desktop: só Complemento e Venda (demais tipos gravam N); exige série 1 com numeração automática (`series.NUM_AUTO = '0'`) e plano de contas; zera as séries 2 a 5; com o parâmetro do sistema `FATURAR_AUTOMATICO = 'S'`, fica S sem poder desmarcar. Texto do parâmetro corrigido em `utils/parametros_catalogo.js`.
6. Transferência e permuta: faturamento de entrada na empresa destino (sem coluna própria: deduzido de `FILIAL_DESTINO > 0`, como o desktop) só na saída de Transferência ou Venda, com empresa destino, transação de entrada (transferência de entrada ou venda da empresa destino) e fornecedor obrigatórios; `TRANS_PERMUTA` obrigatória no tipo Permuta (transação de venda da mesma empresa), senão 0/N/N.
7, 8, 9, 11. Relatórios .fr3, envio de cobrança, impressora, imprimir automaticamente, venda rápida (`TERM_CAIXA`), foco do leitor, venda ambulante e tratamento de desconto: só consulta ("Configurado no SAX desktop"), nunca gravados.
10. Editora (`FATPRODUTOS`, `REENVIO_PRODUTO_EDICOES`, `FATURAR_*_VALOR_RECEBIMENTO`, `COMISSAO_DIREITOSAUTORAIS`): só aparecem e só são gravados com o módulo Editora (`utils/modulos_cliente.js`, `empresas_liberacao.editora`, o mesmo `ModuloBool('editora')` do desktop).
12. Tipo de pessoa com FISICA, JURIDICA e INDIFERENTE.
13. Cortesia/garantia não aparecem nem são gravados (ficam como estão).
14. Colunas obsoletas fora do formulário (`MOVIMENTAR_MMN`, `INTEGRACAO_OUTRO_SISTEMA`, `COMIS_CORTESIA/GARANTIA/REPASSE` sem sufixo, `IMPORTACAO_ID`, `SINCRONIZADO`) e sem "venda com estoque negativo".
15. CFOP relacional e grupos de serviço: próxima etapa (a cópia por modelo continua levando os dois).
16. Projeto/atividade com a busca compartilhada; sem vínculo grava NULL.
17. Tabela de preços e classificação fiscal com busca.
18. Custos livres só no tipo Compra (nos demais: `CUSTO` N, `ALT_ULT_CUSTO` N, `ATUAL_CUSTO` M, `BLOQ_PROD` N, itens N). No Compra: `ATUAL_CUSTO` só nos recálculos automáticos/personalizado (senão M); `BLOQ_PROD` só no manual com bloqueio (M ou S) e no personalizado (M, S ou N), senão N; itens do custo médio livres só no personalizado (E = todos, A = outras despesas/frete/seguro, I = IPI, ICMS, ICMS recolhido, ICMS ST, outras despesas, frete, seguro; N/M/L = nenhum); (-) ICMS só no regime normal (`empresas.REGIME_TRIBUT = 'N'`) e (+) DIFAL só no Simples (`'S'`).
19. Aviso na edição quando a transação já está em notas (`cad_nf`), sem bloqueio; tudo no histórico.
20. Permissões 035.02 (novo), 035.03 (alterar), 035.04 (excluir), 035.05 (relatórios), sem código novo.
21. "Em branco" além de "a partir de um modelo": padrões do desktop ao clicar em Novo (tipo Venda), código seguinte da empresa, `ID_RELATORIO_COBRANCA = 0` (coluna NOT NULL sem padrão).
22. Catálogo de parâmetros: só o texto de `FATURAR_AUTOMATICO`.

## Regras por tipo (resumo de `regras.montar`)

| Regra | Valor |
|---|---|
| Compra, Conhecimento, Permuta | Entrada |
| Venda | Saída |
| Cliente/fornecedor (todos menos Outras e Complemento) | Entrada: Permuta/Devolução = cliente, demais = fornecedor; Saída: Devolução = fornecedor, demais = cliente |
| Referenciar faturamento | N em Compra, Conhecimento, Transferência e Venda |
| Aceita produtos | N em Conhecimento; S em Devolução |
| Aceita serviços | N em Complemento, Conhecimento, Devolução e Permuta |
| Movimentar o financeiro | N em Devolução e Permuta (e com Reenvio de edições, editora) |
| Integração de contrato/pedido | "Sem integração" em Complemento, Conhecimento e Permuta |
| Transferência de impostos | só em Complemento, Outras e Transferência |
| Referenciar devolução | só em Venda |
| Exigir nota de produtor rural, Importar XML | só em Compra (o primeiro fica como está nos demais; o segundo vai a N) |
| Gerar CT-e | só em Venda (nos demais fica como está) |
| CST do ICMS ST (nota complementar) | só em Complemento (nos demais fica como está) |
| Gerar lote de montagem | N na entrada |
| Referenciar = S | Tributos S, Comissão N |
| Referenciar = N | Considerar origem, Referenciar NFC-e e Alterar valor na devolução N; Comissão só de cliente em Venda, Permuta, Outras ou Devolução de entrada; Complemento com Tributos S |
| Tributos = N | Exigibilidade do ISS "Não incidência", Creditar tributos N |
| Comissão = N | Exigir indicação N |
| Produtos = S e entrada | Tabela de preços 0, Verificação de estoque "conforme a série" |
| Produtos = N | tipos de produto, tabela, saldo/R.M.A., repasse dos produtos, formato decimal e inserir inativos zerados |
| Serviços = N | repasse dos serviços N |
| Financeiro = N | parcelas "Produtos e serviços" |
| Crédito/débito diferente de Crédito | Característica do crédito fica como está |
| Integração "Sem integração" | Excluir pedido N; com ela ou com Excluir pedido S, situação do pedido "Não atualizar" |
| Movimentar produto origem = N | Movimentar estoque origem N |

Diferenças de propósito em relação ao desktop:
- vínculos inválidos são recusados (422) em vez de zerados em silêncio; só os vínculos que mudaram são conferidos (plano de contas analítico e ativo, setor e tabela de preços ativos, séries da mesma empresa, regra de CFOP da mesma entrada/saída, atividade do projeto escolhido...);
- a gravação só altera as colunas do catálogo que mudaram (o desktop regrava a linha inteira); como no desktop, gravar uma transação antiga aplica as regras do tipo (ex.: `CUSTO` vazio vira N, tipos de produto sem marcação viram todos marcados);
- o INSERT do desktop grava só 11 posições de `TIPOS_PROD` e 10 de `MOV_ESTOQUE`; o SAX Web grava as 12;
- Outras entradas/saídas grava "Faturar automático" N (no desktop o combo fica livre nesse tipo; nenhuma transação O usa S na base de testes).

## Campos (catálogo `utils/transacao_regras.js`)

| Seção | Coluna | Rótulo na tela | Valores | Padrão (em branco) | Obs. |
|---|---|---|---|---|---|
| Identificação | NOME | Nome | texto |  |  |
| Identificação | NATUREZA | Natureza da operação | texto |  |  |
| Identificação | TIPO | Tipo | L = Complemento; C = Compra/Aquisição; H = Conhecimento de transporte/MDF-e; D = Devolução; O = Outras entradas/saídas; T = Transferência; V = Venda/Prestação de serviços; P = Permuta | V |  |
| Identificação | ENT_SAI | Entrada/Saída | E = Entrada; S = Saída | S |  |
| Identificação | CLI_FOR | Cliente/Fornecedor | C = Cliente; F = Fornecedor | C |  |
| Identificação | ATIVA | Ativa | S/N | S |  |
| Configuração | PRODUTOS | Aceita produtos | S/N | S |  |
| Configuração | SERVICOS | Aceita serviços | S/N | S |  |
| Configuração | REFERENCIAR | Referenciar faturamento | S/N | N |  |
| Configuração | CONSIDERAR_ORIGEM | Considerar os dados da nota de origem | S/N | N |  |
| Configuração | TRANSF_IMPOSTOS | Transferência de impostos | S/N | N |  |
| Configuração | REFERENCIAR_DEVOLUCAO | Referenciar devolução | S/N | N |  |
| Configuração | REFERENCIAR_NFCE | Referenciar NFC-e | S/N | N |  |
| Configuração | CONTROLA_LOCACAO_SERIE | Controla locação por número de série | S/N | N |  |
| Configuração | INSERIR_PRODUTOS_INATIVOS | Permitir inserir produtos inativos | S/N | N |  |
| Configuração | ALTERAR_VALOR_PRODUTO_DEVOLUCAO | Alterar o valor do produto na devolução | S/N | N |  |
| Configuração | DIGITAR_CHAVE_NF | Permitir digitar a chave de acesso | S/N | N |  |
| Configuração | PERMITI_TROCA_CPF | Permitir trocar o CPF | S/N | N |  |
| Configuração | TIPO_NOTA_DEBITO | Nota de débito | vazio = não é; 9 tipos (tpNFDebito 01 a 09), em `utils/notas_debito_credito.js` | vazio | Só saída, nunca nota de ajuste; só aparece se a base tiver a coluna, com os tipos que ela aceita. PAGAMENTO_ANTECIPADO desliga estoque, financeiro, crédito e comissão |
| Configuração | TIPO_NOTA_CREDITO | Nota de crédito | vazio = não é; 6 tipos (tpNFCredito 01 a 06), em `utils/notas_debito_credito.js` | vazio | Só entrada, nunca nota de ajuste nem de débito; só aparece se a base tiver a coluna |
| Configuração | UNIDADE_MEDIDA_IMPORTACAO | Unidade de medida na importação do XML | 0 = Unidade comercial; 1 = Unidade tributária | 0 |  |
| Configuração | PERMITIR_DESCONTO_DEVOLUCAO | Permitir desconto da devolução no faturamento | S/N | N |  |
| Configuração | LEVAR_OBS_XML | Levar a observação do faturamento para o XML | S/N | N |  |
| Configuração | TIPO_PESSOA | Tipo de pessoa | INDIFERENTE = Indiferente; FISICA = Pessoa física; JURIDICA = Pessoa jurídica | INDIFERENTE |  |
| Configuração | NOTA_DE_AJUSTE | Nota de ajuste | S/N | N |  |
| Configuração | NOTA_DE_AJUSTE_ZERADA | Zerar os valores da nota de ajuste | S/N | N |  |
| Configuração | TRANSMITE_SEFAZ_AUTOMATICAMENTE | Transmitir ao SEFAZ automaticamente | S/N | N |  |
| Configuração | NOTA_PRODUTOR_RURAL | Exigir nota de produtor rural | S/N | N |  |
| Configuração | AUTORIZACAO_POSTAGEM_AO_FATURAR | Gerar autorização de postagem ao faturar | S/N | N |  |
| Configuração | GERAR_CTE | Gerar CT-e | S/N | N |  |
| Configuração | REFERENCIAR_FATURA_REFERENCIADO | Referenciar os faturamentos referenciados | S/N | S |  |
| Configuração | RECALCULA_TRIBUTOS_REFERENCIADO | Recalcular os tributos dos faturamentos referenciados | S/N | N |  |
| Configuração | GERAR_BI | Gerar dados para o B.I. | S/N | N |  |
| Configuração | SOMAR_FRETE_DEVOLUCAO | Somar fretes na devolução | S/N | N |  |
| Configuração | FATURAR_ENGENHARIA_PRODUTO | Faturar a engenharia dos produtos | S/N | N |  |
| Configuração | IMPORTAR_XML_NFE | Importar XML da NF-e | S/N | N |  |
| Configuração | FULFILLMENT | Fulfillment | S/N | N |  |
| Configuração | FATURAR_AUTOMATICO | Faturar automático | S/N | N |  |
| Configuração | FATPRODUTOS | Faturamento de produtos | TODOS = Todos; CONVENCIONAL = Convencional; ASSINATURA = Assinatura; CORTESIA = Cortesia; GARANTIA = Garantia | TODOS | só com o módulo Editora |
| Configuração | REENVIO_PRODUTO_EDICOES | Reenvio de produtos/edições | S/N | N | só com o módulo Editora |
| Configuração | FATURAR_SERVICO_VALOR_RECEBIMENTO | Faturar serviços pelo valor do recebimento | S/N | S | só com o módulo Editora |
| Configuração | FATURAR_PRODUTO_VALOR_RECEBIMENTO | Faturar produtos pelo valor do recebimento | S/N | S | só com o módulo Editora |
| Financeiro | GERA_FINANCEIRO | Movimentar o financeiro | S/N | S |  |
| Financeiro | TOTAL_NF | No valor das parcelas, considerar | A = Produtos e serviços; P = Apenas produtos; S = Apenas serviços | A |  |
| Financeiro | GERA_CREDITO | Crédito/débito | NAO_GERAR = Não gerar; CREDITO = Crédito; DEBITO = Débito; CONTA_RECEBER = Conta a receber; CONTA_PAGAR = Conta a pagar | NAO_GERAR |  |
| Financeiro | CARAC_CREDITO | Característica do crédito | N = Normal; E = Especial | N |  |
| Financeiro | PERGUNTAR_BAIXA_RECEBER_FATURAR | Ao faturar, perguntar se deseja baixar os recebimentos | S/N | S |  |
| Financeiro | BRINDE_CONTA_CORRENTE_VENDEDOR | Brinde para a conta corrente do vendedor | S/N | N |  |
| Financeiro | IMPRIMIR_SERVICO_MENSAL_BOLETO | Imprimir o serviço mensal no boleto | S/N | N |  |
| Financeiro | ATUALIZAR_VENCIMENTO_PARCELAS | Atualizar o vencimento das parcelas (faturamento rápido) | S/N | N |  |
| Financeiro | CENTRO_CUSTO | Plano de contas | código (busca: plano), sem vínculo = 0 | 0 |  |
| Financeiro | DEPART | Centro de custo | código (busca: centro_custo), sem vínculo = 0 | 0 |  |
| Financeiro | PROJETO_ID | Projeto | código (busca: projeto), sem vínculo = NULL | NULL |  |
| Financeiro | ATIVIDADE_ID | Atividade do projeto | código (busca: atividade), sem vínculo = NULL | NULL |  |
| Comissão | COMISSAO | Gerar comissão | S/N | S |  |
| Comissão | EXIGIR_INDIC | Exigir indicação | S/N | N |  |
| Comissão | COMIS_REPASSE_PROD | Comissão dos produtos de repasse direto | S/N | N |  |
| Comissão | COMIS_REPASSE_SERV | Comissão dos serviços de repasse direto | S/N | N |  |
| Comissão | COMISSAO_DIREITOSAUTORAIS | Gerar comissão sobre direitos autorais | S/N | N | só com o módulo Editora |
| Formato decimal (produtos) | DECIMAL_PROD_UNIT | Valor unitário | 1 = Parâmetro da empresa; 2 = 9.999.999,00; 3 = 9.999.999,000; 4 = 9.999.999,0000; 5 = 9.999.999,00000; 6 = 9.999.999,000000; 7 = 9.999.999,0000000 | 1 |  |
| Formato decimal (produtos) | DECIMAL_PROD_QTDE | Quantidade | 0 = 9.999.999; 1 = 9.999.999,0; 2 = 9.999.999,00; 3 = 9.999.999,000; 4 = 9.999.999,0000; 5 = 9.999.999,00000; 6 = 9.999.999,000000; 7 = 9.999.999,0000000; -1 = Parâmetro da empresa | -1 |  |
| Integração | INTEGRACAO | Integração de contrato/pedido | O = Obrigatória; P = Opcional; S = Sem integração | O |  |
| Integração | EXCLUIR_PEDIDO | Excluir o pedido após a integração | S/N | N |  |
| Integração | SITUACAO_PEDIDO | Ao integrar um contrato/pedido | A = Atualizar automaticamente a situação; N = Não atualizar a situação; P = Perguntar o que fazer | P |  |
| Integração | DISTRIBUICAO | Distribuição de quantidade/valor | S/N | N |  |
| Integração | INTEGRA_FATURAMENTO_MERCOS | Integrar o faturamento com o Mercos | S/N | S |  |
| Integração | INTEGRA_FATURAMENTO_BONIFIQ | Integrar o faturamento com o BonifiQ | S/N | N |  |
| Custos | ALT_ULT_CUSTO | Atualizar o último custo do produto | S/N | N |  |
| Custos | CUSTO | Recálculo do custo médio | N = (Não influenciar recálculos); E = Automático (com encargos); A = Automático (sem encargos); I = Automático (apenas com adições); M = Manual (com bloqueio do produto); L = Manual (sem bloqueio do produto); P = Personalizado | N |  |
| Custos | ATUAL_CUSTO | Atualizar o custo médio do produto com | A = Custo de aquisição; M = Média: aquisição e saldo atual | M |  |
| Custos | BLOQ_PROD | Bloquear o produto para recálculo quando | M = Novo custo maior que o atual; S = Sempre; N = Nunca | N |  |
| Custos | PERGUNTAR_ATUALIZAR_CUSTO_MEDIO | Perguntar ao atualizar o custo médio | S/N | S |  |
| Custos | CUSTO_SUBTRAIR_COFINS | (-) COFINS | S/N | S |  |
| Custos | CUSTO_SUBTRAIR_PIS | (-) PIS | S/N | S |  |
| Custos | CUSTO_SUBTRAIR_ICMS | (-) ICMS | S/N | S | só regime N |
| Custos | CUSTO_SOMAR_ICMS_RECOLHIDO | (+) ICMS recolhido | S/N | S |  |
| Custos | CUSTO_SOMAR_ICMS_ST | (+) ICMS ST | S/N | S |  |
| Custos | CUSTO_SOMAR_IPI | (+) IPI | S/N | S |  |
| Custos | CUSTO_SOMAR_OUTRAS_DESPESAS | (+) Outras despesas | S/N | S |  |
| Custos | CUSTO_SOMAR_FRETE | (+) Frete | S/N | S |  |
| Custos | CUSTO_SOMAR_SEGURO | (+) Seguro | S/N | S |  |
| Custos | CUSTO_SOMAR_DIFAL | (+) DIFAL | S/N | S | só regime S |
| CFOPs e séries | CFOP01 | Regra de CFOP 1 | código (busca: cfop), sem vínculo = 0 | 0 |  |
| CFOPs e séries | CFOP02 | Regra de CFOP 2 | código (busca: cfop), sem vínculo = 0 | 0 |  |
| CFOPs e séries | CFOP03 | Regra de CFOP 3 | código (busca: cfop), sem vínculo = 0 | 0 |  |
| CFOPs e séries | CFOP04 | Regra de CFOP 4 | código (busca: cfop), sem vínculo = 0 | 0 |  |
| CFOPs e séries | CFOP05 | Regra de CFOP 5 | código (busca: cfop), sem vínculo = 0 | 0 |  |
| CFOPs e séries | CFOP06 | Regra de CFOP 6 | código (busca: cfop), sem vínculo = 0 | 0 |  |
| CFOPs e séries | CFOP07 | Regra de CFOP 7 | código (busca: cfop), sem vínculo = 0 | 0 |  |
| CFOPs e séries | CFOP08 | Regra de CFOP 8 | código (busca: cfop), sem vínculo = 0 | 0 |  |
| CFOPs e séries | SERIE1 | Série 1 | código (busca: serie), sem vínculo = 0 | 0 |  |
| CFOPs e séries | SERIE2 | Série 2 | código (busca: serie), sem vínculo = 0 | 0 |  |
| CFOPs e séries | SERIE3 | Série 3 | código (busca: serie), sem vínculo = 0 | 0 |  |
| CFOPs e séries | SERIE4 | Série 4 | código (busca: serie), sem vínculo = 0 | 0 |  |
| CFOPs e séries | SERIE5 | Série 5 | código (busca: serie), sem vínculo = 0 | 0 |  |
| Tributos | TRIBUT | Calcular tributos | S/N | S |  |
| Tributos | CREDITAR_TRIBUTO | Creditar tributos | S/N | S |  |
| Tributos | CLASS_FISCAL | Classificação fiscal | código (busca: class_fiscal), sem vínculo = 0 | 0 |  |
| Tributos | MANIPULAR_OUTRAS_DESPESAS_ICMS | Manipular outras despesas/ICMS | S/N | N |  |
| Tributos | VALIDAR_REGRAS_IPI_XML_ENTRADA | Validar as regras de IPI na importação do XML (entrada) | S/N | N |  |
| Tributos | VALIDAR_REGRAS_ICMS_XML_ENTRADA | Validar as regras de ICMS na importação do XML (entrada) | S/N | N |  |
| Tributos | VALIDA_REGRA_PIS_COFINS_XML_ENT | Validar as regras de PIS e COFINS na importação do XML (entrada) | S/N | N |  |
| Tributos | VALIDAR_REGRAS_CFOP_XML_ENTRADA | Validar as regras de CFOP na importação do XML (entrada) | S/N | N |  |
| Tributos | SOMAR_IPI_BASE_ICMS_DEVOLUCAO | Somar o IPI na base do ICMS (devolução) | S/N | S |  |
| Tributos | EXIG_ISS | Exigibilidade do ISS | EX = Exigível; NI = Não incidência; IS = Isenção; EP = Exportação; IM = Imunidade; SJ = Exigibilidade suspensa por decisão judicial; SA = Exigibilidade suspensa por processo administrativo | EX |  |
| Tributos | INFORMAR_NATU_BASE_CREDITO_SPED | Informar a natureza da base de cálculo do crédito (SPED) | S/N | N |  |
| Tributos | NATUREZA_BASE_CREDITO_SPED | Natureza da base de cálculo do crédito (SPED) | 13 = 13 - Outras operações com direito a crédito; 14 = 14 - Atividade de transporte de cargas (subcontratação); 15 = 15 - Atividade imobiliária (custo incorrido de unidade imobiliária); 03 = 03 - Aquisição de serviços utilizados como insumo; 05 = 05 - Aluguéis de prédios; 06 = 06 - Aluguéis de máquinas e equipamentos; 07 = 07 - Armazenagem de mercadoria e frete na operação de venda | 13 |  |
| Tributos | CST_ICMS_ST_NOTA_COMPLEMENTO | CST do ICMS ST (nota complementar) | 10 = 10 - Tributada e com cobrança do ICMS por substituição tributária; 20 = 20 - Com redução de base de cálculo; 30 = 30 - Isenta ou não tributada e com ICMS por substituição tributária; 40 = 40 - Isenta; 41 = 41 - Não tributada; 50 = 50 - Suspensão; 51 = 51 - Diferimento; 60 = 60 - ICMS cobrado anteriormente por substituição tributária; 70 = 70 - Com redução de base de cálculo e ICMS por substituição tributária; 90 = 90 - Outros; 101 = 101 - Tributada com permissão de crédito; 102 = 102 - Tributada sem permissão de crédito; 103 = 103 - Isenção do ICMS para faixa de receita bruta; 201 = 201 - Tributada com permissão de crédito e com ICMS ST; 202 = 202 - Tributada sem permissão de crédito e com ICMS ST; 203 = 203 - Isenção para faixa de receita bruta e com ICMS ST; 300 = 300 - Imune; 400 = 400 - Não tributada; 500 = 500 - ICMS cobrado anteriormente por ST ou por antecipação; 900 = 900 - Outros; 00 = 00 - Tributada integralmente | 101 |  |
| Tributos | CALCULO_GUIA_GNRE | Calcular a guia GNRE | NENHUM = Nenhum; ICMS = ICMS; DIFAL = DIFAL; ICMS_FCP = ICMS + FCP | ICMS |  |
| Estoque | ESTOQUE | Verificação de estoque | S = (Conforme a série); I = Estoque inventariado; R = Estoque real | S |  |
| Estoque | TIPOS_PROD | Tipos de produto aceitos | 12 posições S/N | SSSSSSSSSSSS |  |
| Estoque | MOV_ESTOQUE | Tipos de produto que movimentam o estoque | 12 posições S/N | SSSSSSSSSSSS |  |
| Estoque | MOV_SALDO | Saldo/R.M.A. do cliente/fornecedor (produtos) | N = (Sem movimentação); E = Entrar; S = Sair | N |  |
| Estoque | VERIF_SEPAR_PROD | Verificar a separação do produto | S/N | S |  |
| Estoque | SETOR | Setor | código (busca: setor), sem vínculo = 0 | 0 |  |
| Estoque | EXPEDICAO | Aceita em expedições | S/N | N |  |
| Estoque | CUSTO_REPASSE_PROD | Produtos de repasse direto influenciam no custo | S/N | N |  |
| Estoque | MOV_ESTOQUE_REPASSE_PROD | Produtos de repasse direto movimentam o estoque | S/N | N |  |
| Estoque | CUSTO_REPASSE_SERV | Serviços de repasse direto influenciam no custo | S/N | N |  |
| Estoque | CONTROLE_SUCATA | Controle de sucata | NAO_GERAR = Não gerar; CREDITO = Gerar crédito; DEBITO = Gerar débito | NAO_GERAR |  |
| Estoque | MOVIMENTAR_PRODUTO_ORIGEM | Movimentar o produto de origem/derivado | S/N | N |  |
| Estoque | MOVIMENT_ESTOQUE_PRODUTO_ORIGEM | Movimentar o estoque de origem/derivado | S/N | N |  |
| Estoque | GERAR_LOTE_MONTAGEM | Gerar lote de montagem | S/N | N |  |
| Adicionais | TAB_PRECOS | Tabela de preços | código (busca: tab_precos), sem vínculo = 0 | 0 |  |
| Adicionais | CUSTO_MEDIO_PRODUTO_REFERENCIAR | Usar o custo médio do produto nos faturamentos referenciados (retorno simbólico) | S/N | N |  |
| Transferência e permuta | FILIAL_DESTINO | Empresa destino | código (busca: empresa), sem vínculo = 0 | 0 |  |
| Transferência e permuta | TRANS_DESTINO | Transação de entrada | código (busca: transacao_destino), sem vínculo = 0 | 0 |  |
| Transferência e permuta | FORNEC_ORIGEM | Fornecedor (empresa origem) | código (busca: fornecedor), sem vínculo = 0 | 0 |  |
| Transferência e permuta | TRANS_PERMUTA | Transação de venda (permuta) | código (busca: transacao_venda), sem vínculo = 0 | 0 |  |
| Transferência e permuta | ENTRADA_PERMUTA_OBRIGATORIO | Lançamento obrigatório de produtos na entrada da permuta | S/N | N |  |
| Transferência e permuta | TOTAL_ENTRADA_DESCONTO_PERMUTA | Totalizar as entradas como desconto nas saídas | S/N | N |  |

### Só consulta (mostrados, nunca gravados pelo SAX Web)

| Seção | Coluna | Rótulo |
|---|---|---|
| Configuração | TERM_CAIXA | Venda rápida |
| Adicionais | UTILIZA_VENDA_AMBULANTE | Utiliza venda ambulante |
| Adicionais | FOCO | Foco do leitor de código de barras |
| Configuração | IMPRIMIR_NF_AUTOMATICAMENTE | Imprimir o faturamento automaticamente |
| Configuração | IMPRESSORA_PADRAO_AUTOMATICO | Impressora padrão |
| Configuração | IMPRESSORA_EXTERNA | Impressora externa |
| Financeiro | ENVIAR_COBRANCA_EMAIL_FATURAR | Ao faturar, enviar cobranças por e-mail |
| Financeiro | ID_RELATORIO_COBRANCA | Relatório de cobrança (e-mail) |
| Financeiro | ENVIAR_COBRANCA_WHATSAPP_FATURA | Ao faturar, enviar cobranças por WhatsApp |
| Financeiro | RELATORIO_COBRANCA_WHATSAPP_ID | Relatório de cobrança (WhatsApp) |
| Financeiro | RELATORIO_ID_PENDENCIAS_CLIENTE | Relatório de pendências do cliente após o faturamento |
| Financeiro | ID_RELATORIO_COMPROVANTE | Relatório comprovante após o faturamento |
| Integração | TRAT_DESCONTO_PRODUTOS | Tratamento de desconto dos produtos |

## CFOP relacional e grupos de serviço aceitos (etapa de 23/11/2026)

Duas listas da transação, gravadas no mesmo POST/PUT e na mesma transação do banco (`services/geral/transacao_relacoes.js`;
desktop `VENDAS/CADTRANSACOES.pas`: `getCFOPSRelacionados`, `salvarCFOPSRelacionados`, grupos em `cmbSERVICOSChange` e na
gravação; `VENDAS/CFOPRelacionado.pas`; uso na importação de XML em `FuncoesVendas.pas`, `ConsultaCFOPReferenciado`).

### Tabelas

| Tabela (principal) | Colunas usadas | Observação |
|---|---|---|
| `relacao_cfop_transacao` | FILIAL, CODIGO_TRANSACAO, CFOP_ORIGEM (código da regra, `publico.regras_cfop.CODIGO`, uma das CFOP01–08), CFOP_DESTINO (os 3 últimos dígitos do CFOP do documento: 5102 → 102) | Índice (FILIAL, CODIGO_TRANSACAO). Sem chave única: o desktop grava repetidos e relações sem regra (CFOP_ORIGEM 0); a leitura do SAX Web usa DISTINCT |
| `transacoes_grupos_servico` | FILIAL, TRANSACAO, ITEM (1..n), GRUPO_SERVICO (`publico.cad_sgru.CODIGO`) | Lista vazia = aceita todos os grupos; só com SERVICOS = S |

### API

| Rota | O que mudou |
|---|---|
| `GET /transacoes/:id` | `relacoes_cfop` ([{ regra, cfop, descricao, sem_regra }], sem repetidos; `sem_regra` quando a regra não é uma das oito da transação), `conflitos_cfop` ([{ cfop, regras }]: o mesmo final em mais de uma regra) e `grupos_servico` ([{ codigo, nome }]) |
| `POST /transacoes`, `PUT /transacoes/:id` | aceitam `relacoes_cfop: [{ regra, cfop }]` (cfop com 4 dígitos, com ou sem ponto, ou os 3 finais) e `grupos_servico: [código]`; campo ausente = a lista não muda; apaga e insere por FILIAL + código. Com "Aceita serviços" = N a lista de grupos é limpa; no tipo Complemento o CFOP relacional não muda (o desktop desabilita os botões) |
| `GET /transacoes/cfop_documento?cfop=5102` | final de 3 dígitos e descrição da regra de CFOP de menor código com o mesmo final (422 se não for CFOP, 404 se nenhuma regra termina assim) |
| `GET /transacoes/:id/resumo` | `grupos_servico` (nomes); `relacoes_cfop` passa a contar sem repetidos |
| `DELETE /transacoes/:id` | apaga também `transacoes_grupos_servico` (o CFOP relacional já saía) |
| `POST /transacoes/:id/duplicar` e criar a partir de modelo | cópia sem repetidos e sem relações sem regra; grupos sem repetir, com o ITEM renumerado |
| `GET /transacoes/:id/cfops` | **sem mudança** (as oito regras; usado pela nota de entrada) |

Validações (422 com a lista): a regra precisa ser uma das oito regras atuais da transação (inclusive quando a regra muda no
mesmo PUT); o final precisa existir em `regras_cfop`; um final aponta para uma regra só (conflito); sem repetidos; grupo
precisa existir em `cad_sgru` e não se repete. Permissões: as da transação (035.02 criar, 035.03 alterar).

Auditoria: no mesmo registro da transação, rótulos "CFOP relacional" (ex.: `Regra 539 (1.102): 101, 102, 403`) e
"Grupos de serviço" (nomes); alteração só das listas também é registrada.

Filtro avançado e colunas (`controllers/geral/transacoes_filtros.js`): "CFOP do documento relacionado" (lista dos finais de
3 dígitos das regras de CFOP), "Grupo de serviço aceito" (lista de `cad_sgru`; "sem valor" = aceita todos), "Tem CFOP
relacional" (S/N); coluna "Grupos de serviço" (nomes) além de "Relações de CFOP" (contagem sem repetidos).

### Tela

Dois cards recolhíveis no formulário (`public/dist/js/general/transactions/form/relacoes.js`), em todas as transações:

- **CFOP relacional (importação de XML)**: uma linha por regra preenchida com as etiquetas dos CFOPs do documento ligados a
  ela (x.102 – descrição); o usuário digita o CFOP completo (5102) ou escolhe pela busca compartilhada de regras
  (`public/dist/js/helpers/buscas/regra_cfop.js`, também usada nas oito regras). Conflito existente: aviso ao abrir e
  correção exigida ao salvar (a tela recusa na hora incluir um final que já está em outra regra). Relações sem regra:
  grupo "Sem regra (não usadas na importação)" para passar para uma regra ou remover; ao salvar, as que sobrarem saem.
  Regra retirada ou trocada (e entrada/saída trocada, que zera as regras): as relações dela saem, com aviso.
  Desabilitado no tipo Complemento.
- **Grupos de serviço aceitos**: etiquetas com remover e "Adicionar grupo" pela busca compartilhada
  (`helpers/buscas/grupo.js`); desabilitado sem "Aceita serviços", e desmarcar limpa a lista com aviso.

A prévia da listagem mostra os grupos de serviço (ou "Todos") quando a transação aceita serviços.

### Banco

`scripts_banco/script_transacoes_relacoes_cfop.sql` (desktop: `versao_sax/script_transacoes_relacoes_cfop.sql`, versão
4.3.4.7 reservada): remove só os repetidos exatos **com regra** (fica o menor ID); não mexe nas relações sem regra (nem nas
repetidas delas) nem nos conflitos. Na engepad local os 23 repetidos são todos sem regra, então nada foi removido; no demo a
tabela estava vazia.

Fica para depois (decisão 16): filtrar os serviços pelos grupos da transação em vendas, faturamento e aplicativo.
