#!/usr/bin/env node
// Gera os dados fictícios do ambiente de demonstração (bancos demo_*), usados nos prints da wiki.
// Pré-requisitos: bancos recém-criados por demo/criar_bancos.sh e a API demo no ar (demo/subir.sh).
// A maior parte é gravada pelos endpoints da API demo (assim o histórico de alterações é real);
// o que não tem endpoint vai direto por SQL. O sorteio usa semente fixa: rodar de novo sobre bancos
// recém-criados gera os mesmos registros (as datas são relativas a hoje; fixe com DEMO_DATA_BASE=AAAA-MM-DD).
//
// Uso: node demo/gerar_dados.js            (ou demo/recriar.sh, que faz tudo)
const u = require('./dados/util');

const ETAPAS = [
  ['Base (empresa, colaboradores, permissões, tabelas auxiliares)', require('./dados/base')],
  // Logo depois da base: cotações, solicitações e outras etapas gravam pela API registros das filiais 2 e 3
  ['Empresas (filiais) para Parâmetros > Empresas: certificado vencendo, inativa e sem uso', require('./dados/empresas')],
  ['Produtos, grades e auxiliares', require('./dados/produtos')],
  ['Características da engenharia (valores por produto)', require('./dados/caracteristicas')],
  ['Clientes, fornecedores, regiões e redes', require('./dados/pessoas')],
  ['Veículos, motoristas e logística', require('./dados/logistica')],
  ['Vendas e parâmetros (status, tipos de pedido, transações, caixas, grupos de usuários)', require('./dados/vendas')],
  ['Financeiro (bancos, contas, plano, títulos, conciliação, DRE)', require('./dados/financeiro')],
  ['Compras (notas de entrada, requisições e orçamentos para aprovação)', require('./dados/compras')],
  ['Orçamentos, ordens de serviço e pedidos de venda', require('./dados/pedidos_venda')],
  ['Editora: tipos de periódico, periodicidades (uma alterada; Quinzenal e Boletim sem uso), periódicos pela API com planos de assinatura (um inativo, um como serviço, um alterado) e edições das duas primeiras revistas', require('./dados/editora')],
  ['Laudo técnico da OS de manutenção corretiva (pela API, com uma alteração e três fotos desenhadas)', require('./dados/laudos_os')],
  ['Faturamento de vendas (notas de saída para o painel da tela inicial de Vendas)', require('./dados/faturamento')],
  ['Pesagem (balança): finalizadas, em aberto, só saída, tara, uma ligada a nota e origem/destino nova pela API', require('./dados/pesagens')],
  ['Balanças (carga de produtos): Toledo MGV7 e Filizola ativas, Urano inativa, produtos por peso e por unidade, um inativo e um sem preço fora da carga, MGV7 já gravada por uma estação (pela API)', require('./dados/balancas_carga')],
  ['Separação pendente (separações abertas dos pedidos AI/AP)', require('./dados/separacao')],
  ['Uso dos caixas/carrinhos: histórico de vínculos, dois em uso e um aguardando conferência', require('./dados/caixas_uso')],
  ['Ocorrências de entrega (OCOREN): configurador (21 avisa o vendedor, 80 problema avisa o supervisor) e dois arquivos 3.1 fictícios importados pela API (coleta, entrega, entrega programada, fechado e entregue no dia seguinte, extravio com devolução, nota inexistente e emissor de fora pendentes, linha com data inválida)', require('./dados/ocorrencias_entrega')],
  ['Ocorrências da separação: sessões e leituras recusadas por leitor dos últimos 60 dias (SAX Separação)', require('./dados/separacao_ocorrencias')],
  ['Origem dos clientes no CRM (mídias, campanhas e eventos)', require('./dados/crm_origem')],
  ['CRM: fases e situações de lead no cadastro de Status, status de oportunidades e estratégias pela API (uma inativa, uma reordenada), oportunidades paradas nas fases da "Venda consultiva" e os parâmetros do CRM da empresa 1', require('./dados/crm_estrategias')],
  // Depois das estratégias do CRM (crm_estrategias, que gera as oportunidades da "Venda consultiva")
  ['CRM: concorrentes e os concorrentes das oportunidades', require('./dados/crm_concorrentes')],
  ['CRM: oportunidades (produtos, serviços, notas, mudança de fase e um orçamento ligado)', require('./dados/crm_oportunidades')],
  ['CRM: leads (contatos, notas, fases, atribuições, retornos, tarefas, duplicado, indicação e um convertido com oportunidade)', require('./dados/crm_leads')],
  ['Clientes: crédito, históricos, trocas de vendedor e movimentos de saldo/R.M.A.', require('./dados/clientes_acoes')],
  ['Clientes: atividades, formas de pagamento e contatos (relatório de clientes)', require('./dados/clientes_relatorio')],
  // Antes das alterações dinâmicas de clientes, que passam clientes para a Patrícia (7) pela API (o vendedor precisa existir)
  ['Colaboradores: cadastro completo, RH, bloqueado, primeiro acesso, senha MD5 e liberação de filial', require('./dados/colaboradores_cadastro')],
  ['Clientes: vendedores, redes e tabelas para as alterações dinâmicas', require('./dados/clientes_alteracao')],
  ['Fornecedores, produtos e veículos: crédito, produtos vinculados, ordens de serviço e observações', require('./dados/cadastros_acoes')],
  ['Fornecedores: contatos, movimentos de saldo/R.M.A. e cliente de mesmo CNPJ (cópia para clientes)', require('./dados/fornecedores_contatos_rma')],
  ['Contas a pagar: rateio, históricos e agrupamento', require('./dados/pagar_acoes')],
  ['Contas a pagar: títulos perdidos', require('./dados/pagar_perdidos')],
  ['Contas a receber: títulos manuais, cobrança, agrupamento, rateio e acesso restrito (Juliana)', require('./dados/receber_acoes')],
  ['Orçamentos de compra: observações, situações e status', require('./dados/compras_acoes')],
  ['Orçamentos de compra para a impressão: 36 itens com código no fornecedor, frete CIF e transportadora; um da empresa 2', require('./dados/compras_impressao')],
  ['Cotações de compra: aberta com respostas parciais, pronta para gerar, aprovada com orçamentos, cancelada, prazo vencido, empresa 3; solicitações pendentes e permissão 029 da Carla', require('./dados/cotacoes')],
  ['Solicitações de compra: aguardando (vencida, repetida, empresa 2), atendida, rejeitada, automática e duas numa cotação aberta; permissão 343 da Carla', require('./dados/solicitacoes_compra')],
  ['Solicitações de serviço: fornecedores que já prestaram (for_serv), aguardando com anexo, repetida e não cadastrada, atendida, rejeitada, cotação mista respondida e pedido com serviço', require('./dados/solicitacoes_servico')],
  ['Serviços (Mais ações): fornecedores vinculados pela API, notas de compra de quatro prestadores (e uma cancelada) e o Rafael só com 013.01', require('./dados/servicos_acoes')],
  ['Vendas: observações, históricos e status', require('./dados/vendas_acoes')],
  ['Vendas: solicitação de aprovação (um orçamento aguardando e outro com a solicitação cancelada) e os alertas da Juliana', require('./dados/solicitacao_aprovacao')],
  ['Faturamentos: NF-e autorizadas, XML e pedidos de origem', require('./dados/faturamento_acoes')],
  ['Conciliadora (integração da empresa, contas de taxa e cartões)', require('./dados/conciliadora')],
  ['Conciliadora: vendas no cartão e pagamentos do simulador (prévia da conciliação)', require('./dados/conciliadora_previa')],
  ['Conciliação de cartões: conta Iugu, vendas e planilha de movimento', require('./dados/conciliacao_iugu')],
  ['Loja de integrações: Conciliadora ativada, Correios ligado no desktop e Mercado Livre a refatorar', require('./dados/integracoes')],
  ['Cartões: 14 meses de vendas no cartão (CRM e BI > Financeiro > Cartões)', require('./dados/cartoes_analise')],
  ['Serviços: 14 meses de notas de serviço com contratos mensais (CRM e BI > Vendas > Serviços)', require('./dados/servicos_analise')],
  ['Previsão de viagem do orçamento: parâmetro ligado, tipos de veículo com valor por km (um inativo), capacidade do cimento e da argamassa e um orçamento CIF com 3 carretas e 1 truck', require('./dados/previsao_viagem')],
  ['PPCP: produtos fabricados, cadastros da produção, roteiros e ordens de produção', require('./dados/ppcp')],
  ['PPCP: horários de trabalho (comercial em uso pelas células e recursos, dois turnos sem uso e noturno 22h às 6h inativo, pela API)', require('./dados/ppcp_horarios')],
  ['PPCP: roteiro por grupo de produtos (Esquadrias metálicas: roteiros do grupo e do produto, produtos sem roteiro e OPs)', require('./dados/ppcp_roteiro_grupo')],
  ['PPCP: ordens de produção pela tela nova (pedidos fictícios, OP sem pedido, com pedidos, do grupo, duplicada, do gerador, apontada e encerrada)', require('./dados/ppcp_ordem_producao')],
  ['Ambientes e contatos nos itens do orçamento 3 (relatório por ambiente / contato do Mais ações de Vendas)', require('./dados/ambientes_orcamento')],
  ['PPCP: previsão de carregamento (pedidos de comunicação visual com projeto, dealers, OPs com a etapa CARREGAMENTO e insumos)', require('./dados/previsao_carregamento')],
  ['Grades: uniforme com 35 variações, portão com composição e serviços, sem preço na tabela padrão, sem NCM, inativa com variação ativa, sem variação e estoque fora do estoque atual', require('./dados/grades')],
  ['Características de grade: Estampa enviada ao site (valor com estrutura do item, valor sem uso, valor renomeado pelo desktop com variações fora da lista) na grade Camiseta estampada com modelo de nome, e Sabor sem uso (pela API)', require('./dados/caracteristicas_grade')],
  ['Segmentação de grade: 25 meses de notas de saída das variações das grades (Pareto, curva ABC e posição no ano anterior; uma grade só vende no último ano)', require('./dados/grades_analise')],
  ['Cadastros auxiliares de produtos: marca, grupo, categoria e unidade sem uso, marca e grupo inativos com produtos ativos, Site e Gera lote de produção, subgrupo sem grupo e a unidade CX numa grade (pela API)', require('./dados/cadastros_produto')],
  ['Redes/grupos: logos fictícias (iniciais na cor da marca) em Rede Auto Prime e Concessionárias Vale Sul, pela API', require('./dados/redes_logo')],
  ['Imobiliária: tipos de administração (Própria e Administrada da empresa 1, Própria da empresa 2) e imóveis usando os tipos', require('./dados/imobiliaria')],
  ['Imobiliária: contratos de locação vencidos (4 ativos vencidos com reajuste nos imóveis, 1 inativo vencido e 1 vigente)', require('./dados/locacoes_vencidas')],
  ['Imobiliária: faturamento de loja (3 locações com mínimo e %, meses faturados, em prévia e em aberto, 13º dobrado, abaixo do mínimo)', require('./dados/faturamento_loja')],
  ['Imobiliária: serviços e parâmetros do faturamento das ordens de aluguel (prévia e definitivo)', require('./dados/ordens_aluguel')],
  ['Imobiliária: ordem de aluguel faturada para os estornos (parcelas do mês seguinte das lojas demo, criada e faturada pela API)', require('./dados/ordens_locacao_estornos')],
  ['Imobiliária: histórico de locações (observações manuais nas lojas demo 80 a 83, uma delas alterada, gravadas pela API)', require('./dados/historico_locacoes')],
  ['Imobiliária: parâmetros gerais (plano de contas e históricos contábeis demo, empresa 1 completa com contas, históricos e extras, empresa 2 só com os serviços, empresa 4 sem parâmetros)', require('./dados/parametros_imobiliaria')],
  ['Contábil: competências (encerradas com lotes de encerramento, aberta com resultado apurado, abertas pela API, uma alterada, ano com 3 dígitos e sem empresa)', require('./dados/competencias')],
  ['Contábil: plano contábil idêntico ao plano financeiro (parâmetro em Sim, módulo Contábil liberado, sincronizado pela API; contas da Imobiliária com o código antigo e 05.01 fora do demonstrativo e do balanço)', require('./dados/plano_contabil')],
  ['Contábil: plano contábil da Receita Federal (contas do plano financeiro ligadas à conta da Receita pela API; Aluguel trocado de conta para o histórico)', require('./dados/plano_contabil_receita')],
  ['Imobiliária: ordens de repasse (salas administradas com proprietários, contratos comuns e garantidos, aluguéis pagos, extras, faturamento de loja; ordem faturada e ordem em aberto)', require('./dados/ordens_repasse')],
  ['Imobiliária: recibos do proprietário (ordens faturadas com recibos emitidos, enviados e não emitidos, proprietária sem e-mail e ordem da empresa 2)', require('./dados/recibos_proprietario')],
  ['Imobiliária: repasse personalizado (imóvel com duas locações no mês, faturamento de loja, res sperata, extras, NFS-e com tributos, ordem da empresa 2 e três relatórios apurados pela API)', require('./dados/repasse_personalizado')],
  ['Imobiliária: imposto de renda (aluguéis e repasses do ano passado em 4 imóveis: desconto, I.R. retido com um mês "empresa assume", aluguel não repassado na Dimob da empresa, aluguel pago em duas parcelas; ordens IRPF de 2 anos e da empresa 2, movimento gerado pela API)', require('./dados/imposto_renda')],
  ['Imobiliária: recebimentos por imóvel (juros e multa no aluguel pago com atraso e não repassado, título pendente em cartório; os demais casos vêm das ordens de repasse)', require('./dados/recebimentos_imovel')],
  ['Imobiliária: movimento de aluguel por período (ordem do mês em prévia com duas parcelas da mesma locação, taxa, I.R., extra de outro serviço, faturamento de loja e títulos gerados)', require('./dados/movimento_aluguel')],
  ['Imobiliária: reajuste anual de aluguel (índices demo com 12 meses, 7 contratos com aniversário no mês, reajuste em prévia, em aberto e definitivo)', require('./dados/reajuste_aluguel')],
  ['Atividades e profissões: usadas por clientes e fornecedor, CNAE da empresa, inativa e sem uso', require('./dados/atividades')],
  ['Aniversariantes: nascimento/fundação de clientes, contatos e sócios (hoje, semana, virada do ano, sem data)', require('./dados/aniversariantes')],
  ['Níveis de margem e margens adicionais: LBV por tabela, produtos com nível, margem ligada a produto e inativas', require('./dados/margens_niveis')],
  ['Tabelas de preços: base com reajuste, inativas, níveis, preços, promoções, colaboradora liberada e pedidos', require('./dados/tabelas_precos')],
  ['Cadastro de transações: regras de CFOP de exemplo e transações com faturar automático, transferência com entrada na empresa 2, permuta, custo personalizado e complemento de ICMS ST, CFOP relacional (com relação sem regra, conflito e repetido, como o desktop deixa) e venda de serviços com grupos aceitos (pela API)', require('./dados/transacoes_cadastro')],
  ['Desbloqueio de produtos: transações que bloqueiam, notas de entrada pela API, margens, indexado, caixa e composto', require('./dados/precos_desbloqueio')],
  ['Reajuste de preços: caixa com código de unidade, margem em outra tabela, promoções marcadas e nível', require('./dados/precos_reajuste')],
  ['Caixa/balcão: contas dos colaboradores, sessões abertas, fechadas e encerradas pela API (baixas no caixa, transferências, estornos)', require('./dados/caixa_balcao')],
  ['Baixa de recebimentos com todas as espécies: contas Pix, cartão parcelado, planos de juros, permissões e baixas de exemplo (dinheiro, cheque, cartão, crédito, Pix, parcial, estorno)', require('./dados/baixa_especies')],
  ['Baixa de pagamentos com cheques e crédito do fornecedor: talão do Banco do Brasil (folhas 000101 a 000120), crédito de R$ 300,00 da Energia Exemplo e dois cheques recebidos em carteira', require('./dados/baixa_pagar_formas')],
  ['Depósitos de cheques: seis cheques fictícios em carteira, depósito efetuado no Banco do Brasil com três (pela API, Salvar e efetuar) e depósito a efetuar no Bradesco com dois, alterado (pela API)', require('./dados/depositos_cheques')],
  ['Descontos de cheques: cinco cheques fictícios em carteira, desconto efetuado no Bradesco com juros, IOF, tarifas e um cheque de entrada (pela API, Salvar e efetuar), um cheque dele devolvido com o desconto cancelado (alínea 11, juros cobrados) e desconto aberto no Banco do Brasil, alterado (pela API)', require('./dados/descontos_cheques')],
  ['Lote contábil da baixa de pagamentos: módulo Contábil, estrutura integrando a baixa do contas a pagar, plano de contas fictício e competências do ano', require('./dados/baixa_pagar_contabil')],
  ['Contas a receber, alteração dinâmica: títulos da Juliana (manuais pela API, de nota com comissão e uma paga, descontado, em remessa, com rateio, agrupado, sem vencimento, empresa 2), módulo Projeto liberado; Juliana com 153.01 sem 153.02 e Marcos sem a 153', require('./dados/receber_alteracao')],
  ['Recebimentos descontados no banco: quatro duplicatas da empresa 1 (a vencer, vencida, vence hoje e uma já recebida), com data e conta do desconto', require('./dados/receber_descontados')],
  ['Tabela Camex: versão da tabela, itens manuais (um alterado) e produtos importados com NCM da lista', require('./dados/camex')],
  ['Conciliação bancária: extrato OFX do BB (sugestões, diferenças, Pix iguais, regra) e Open Finance simulado do Itaú', require('./dados/conciliacao_bancaria')],
  ['Conciliação bancária, aba Saldos: Bradesco com dois OFX e buraco, saldo à mão, data trocada, valor diferente, ignorada e cheque sem compensar; Itaú com saldo do Open Finance e transação pendente', require('./dados/conciliacao_saldos')],
  ['Conciliação marketplace (Mercado Livre): conta cadastrada à mão com parâmetros por tipo (pela API), pedidos com PEDIDO_PARCEIRO_PRECODE, notas e títulos (simples, desconto, parcelamento, 2 parcelas, devolvida, devolução parcial, diferença, Full sem título, já baixada) e o relatório fictício em português demo/reserve-release-9876543210-manual-demo.xlsx para importar', require('./dados/conciliacao_marketplace')],
  ['Comissão marketplace: pedidos do Mercado Livre e do Casa & Obra (fictícios) com nota, comissões pela regra e pela planilha do desktop e movimento da planilha importada na web (cupom já no desconto, frete a pagar, prejuízo e um sem comissões)', require('./dados/comissao_marketplace')],
  ['DRE Gerencial: modelo com variáveis digitadas e base do %, valores digitados, títulos com juros/desconto, devolução de venda e acesso da Juliana', require('./dados/dre')],
  ['Lotes e séries: controle por lote e série, tinta com lote vencido e a vencer, argamassa sem validade, rejunte com divergência e furadeira por série (notas pela API)', require('./dados/lotes_series')],
  ['Corretor de lotes/séries: lotes com saldo errado no setor, lote sem movimento e acertos do desktop sem lote (correção e lote ligado pela API)', require('./dados/corretor_lotes')],
  ['Ajuste de empenho (PPCP): OP aberta com ajuste parcial (perda apontada com baixa, tinta com lote, perda no ajuste para a sucata, componente incluído; excluir o componente com baixa → 409) e OP encerrada depois do ajuste; Rafael só consulta (1038.01) (pela API)', require('./dados/ppcp_empenho')],
  ['Retrabalhos (PPCP): custo da hora da empresa 1, classificações (uma nova e uma inativa), retrabalhos dos pedidos de comunicação visual (com dealers, situações e outros custos, fotos e alterações) e da serralheria com OPs de retrabalho (uma apontada e com material usado: exclusão bloqueada, 409) e duas linhas importadas da planilha (pela API)', require('./dados/retrabalhos')],
  ['Acertos de estoque: entrada por inventário, saída por avaria, bloco por milheiro e unidade, tinta e argamassa com lote, acerto pela grade e um estornado (pela API)', require('./dados/acertos_estoque')],
  ['Acertos MPT (mercadoria em poder de terceiros): movimentos de nota de dois clientes e um fornecedor, acertos de cliente (entrada e saída), remessa para conserto do fornecedor com o acerto de estoque junto e um estornado (pela API); Carla só consulta (324.01)', require('./dados/acertos_mpt')],
  ['Balanços: Loja/Tubos aberto e todo contado com divergência na recontagem, Loja/Fios aberto pela metade com lotes e previsão vencida, Depósito/Cimento e Depósito/Registros encerrados (pela API, base do inventário a partir de balanços); Carla consulta e conta (088.01, 089.01)', require('./dados/balancos')],
  ['Corretor de estoque: balanço encerrado no depósito e correções pelo estoque atual, pela movimentação, pelo balanço e sem diferenças (pela API)', require('./dados/corretor_estoque')],
  ['Transferências entre setores: em aberto (simples, com saldo insuficiente e com lote), efetuadas, cancelada, estornada, com OP e com pedido (pela API); Carla só consulta (053.01)', require('./dados/transferencias_setores')],
  ['Lotes de montagem: abertos (com pedido, alterado, da empresa 2), finalizado, reaberto e com produção parcial (pela API), automático do faturamento sem setor, automático de rotina (oculto na listagem); Carla só consulta (063.01)', require('./dados/lotes_montagem')],
  ['Necessidades de montagem: produtos acabados NMO-01 a NMO-03 com estrutura, pedidos no Depósito (estoque consumido pela previsão, item com composição personalizada, item já em lote aberto, faturado em parte, orçamento e pedido da Loja); Carla só consulta (335.01)', require('./dados/necessidade_montagem')],
  ['Requisições: em aberto, aguardando entrada de saldo, saldo insuficiente, com pedido, efetuadas (uma com lote), estornada, cancelada e uma pelo aplicativo do Rafael para a Juliana (pela API); Rafael só baixa da Loja', require('./dados/requisicoes')],
  ['Necessidade de compra: 15 produtos NEC-01 a NEC-15 (consumo regular, abaixo do mínimo, máximo, caixa com 12, barra inteira, fio fracionável, lote econômico, pedido a receber, pedidos de venda antigos, sobra no Depósito externo, solicitação aguardando, prazo pelo histórico e pelo cadastro); Carla só consulta (060.01)', require('./dados/necessidade_compra')],
  ['Solicitações em compra: aguardando, em compra pela cotação e por vínculo direto, pedido com previsão, faturamento parcial, atendida pela nota e pedidos cancelados pelo desktop e pela web', require('./dados/solicitacoes_em_compra')],
  ['Cartões corporativos: Visa Empresarial (titular e adicional com limite) e Mastercard Viagens (comprovante obrigatório, bloqueia acima do limite); compras à vista e parceladas, fatura anterior fechada e paga em parte com o saldo levado, juros/IOF, estorno, anuidade pela conferência do OFX e título do desktop capturado (pela API); Rafael sem 1035.10', require('./dados/cartoes_corporativos')],
  ['Pagamentos por remessa: conta Sicredi com convênio, fornecedores com PIX/TED/crédito, remessa com retorno (agendado, pago, recusado), aguardando liberação, cancelamento e pendentes', require('./dados/pagamento_remessa')],
  ['Financeiro > Cadastros: cotações de sucata, despesas de viagem (uma em solicitação), índices financeiros (IGP-M em títulos), feriados (um do Pedagógico) e redes e bandeiras (uma num cartão)', require('./dados/financeiro_cadastros')],
  ['Controle de Sucata: lançamentos diretos de 3 clientes nas empresas 1 e 2 (aceitos e não aceitos, um alterado, um com o vencimento alterado) pela API e um de faturamento ligado a uma nota', require('./dados/controle_sucata')],
  ['Etiquetas: pedidos com volumes e transportadora, um sem volumes, caixas da separação (uma faturada), NF-e com volumes e rastreio (uma sem volumes), modelo copiado dos Correios e emissões; Carla só 322.01', require('./dados/etiquetas')],
  ['Avaliação de fornecedores (IQF): avaliação ligada, grupos nas categorias, 63 pedidos com nota de 8 fornecedores (A, dois B, dois C, D, em observação e eliminatório por fraude), conferências, devolução, cotações, notas manuais, ocorrências e recálculo pela API', require('./dados/avaliacao_fornecedores')],
  ['Conferência do recebimento: pedido da Norte Paraná a conferir (caixa com 12 pelo código do fornecedor, lote e série), Ferragens Âncora em parte pelo Marcos no aplicativo com avaria e foto, Hidrotec com leitura fora do pedido e Cimentex encerrado com falta; Marcos com 028.09 sem 028.10 (pela API)', require('./dados/conferencia_recebimento')],
  ['Teste dourado dos impostos: empresas 11–13 em SP (normal, Simples, desconto implícito), clientes 9001–9008 e produtos 9001–9010 inativos, regras de ICMS/ST/DIFAL/FCP/IPI/PIS/COFINS/IBS/CBS e nota de origem 99001', require('./dados/fiscal_dourado')],
  ['Compra com impostos: transação 50 da empresa 1 e regras de ICMS 12 %, IPI 5 % e PIS/COFINS com crédito para as tintas da Tintas Aurora (nota de entrada)', require('./dados/compra_tributada')],
  ['Apuração do ICMS e do NCM: notas fictícias do mês anterior com ICMS por item (entradas, saídas, isentas, ST, frete e uma nota com o rateio do cabeçalho)', require('./dados/apuracao_fiscal')],
  ['Livro fiscal: CT-e de frete, nota complementar de ICMS e uma venda cancelada no mês anterior (registros de entrada e de saída)', require('./dados/livro_fiscal')],
  ['Atividades do projeto: duas obras com atividades concluídas, em andamento (uma com o fim estimado vencido) e não iniciadas, tipos de atividade, uma alterada e uma usada num título a receber (pela API)', require('./dados/projeto_atividades')],
  ['ProJuris (simulador): integração da empresa 1, códigos do ProJuris nos cadastros, unidades, clientes e títulos sincronizados, baixa enviada, parcial na fila, títulos com erro (transferência sem tipo ligado) e diferenças na conferência', require('./dados/projuris')],
  ['Datafrete (simulador): integração da empresa 1 ligada, "Código no Datafrete" em duas transportadoras (a terceira tabela sem fornecedor) e peso e medidas nos produtos 1 a 8, para o "Cotar frete" do orçamento/pedido', require('./dados/datafrete')],
  ['XKEYchat (simulador): integração da empresa 1, webhook, atendente/carteira no vendedor, clientes que não aceitam WhatsApp, modelos de carta (texto e aprovado), cobrança automática na web e envios (enviados, falha, bloqueados, na fila, cancelado)', require('./dados/xkeychat')],
  ['Modelos de carta de cobrança: e-mail com repetição dos títulos (alterado), WhatsApp texto sem uso, modelo de mensagem do XKEYchat, e-mail da empresa 2; cotação aberta da empresa 1 enviada ao fornecedor pelo XKEYchat', require('./dados/modelos_carta')],
  ['Contratos de venda: vigente aprovado com títulos (um pago) e assinado, vencendo, vencido e renovado com reajuste, vencido não renovado, cancelado com motivo e multa, adendo, reajustado, quinzenal, trimestral convertido em pedido, reprovado, aguardando assinatura (simulador) e em aberto (pela API)', require('./dados/contratos')],
  ['Pedagogia > Cursos: categorias, disciplinas com aulas e condições por SQL; pacotes (um inativo), sub-pacotes e 7 cursos modulares e regulares (um inativo, um alterado) pela API; duas turmas deixam um curso em uso', require('./dados/pedagogia_cursos')],
  ['Pedagogia > Disciplinas: conteúdos programáticos em aulas de Planilhas e Editor de textos (SQL); Excel avançado, Redação comercial (fora de cursos) e uma inativa, e Planilhas alterada (aula nova e hora-aula) pela API', require('./dados/pedagogia_disciplinas')],
  ['Modelos de documentos: contrato (padrão, alterado: versão 2), orçamento da empresa 1 (padrão, liberado para todos), pedido liberado a um vendedor, pedido inativo um modelo HTML do desktop (config_impressao PV) importado com marcadores a revisar, ordem de serviço (com produto do cliente e check-lists na OS do demo), devolução e um modelo HTML de OS do desktop (pela API)', require('./dados/modelos_documentos')],
  ['Colaboradores: modelos de impressão do desktop fictícios e a liberação por colaborador (Carla, Rafael e Otávio, este com uma liberação órfã)', require('./dados/colaboradores_impressao')],
  ['Setores de estoque e classificações fiscais: setores com as marcações do desktop (site, dropship, BI, lote de produção), de outra empresa, inativo e sem uso (dados/base.js); NCMs vencida, sem descrição e usada por regra de IPI', require('./dados/setores_ncm')],
  ['Seguradoras (uma alterada, uma sem CNPJ), tipos de serviços da LC 116 (um alterado, dois em serviços) e regras de desconto (geral, condicional, específicas, não aplicável, encerrada e por empresa: só a 1, só a 2 e as duas); Rafael (empresa 1) e Carla (empresa 2) só consultam (487.01) (pela API)', require('./dados/cadastros_vendas_auxiliares')],
  ['Composição de outras despesas acessórias: oito despesas de importação (aduaneiras, IOF e outras; uma alterada e uma inativada, ainda em uso) e as notas de entrada 1 a 4 com a composição gravada como o desktop grava (despesas em uso: exclusão bloqueada; "Seguro internacional" nunca usada) (pela API)', require('./dados/composicao_outras_despesas')],
  ['Departamentos: cores, um inativo, um sem cor, um alterado pela API e colaboradores vinculados', require('./dados/departamentos')],
  ['Preço de venda no orçamento: clientes com desconto (10, com desconto do produto 1), com acréscimo e fator (11) e com 3% (12), promoção da argamassa com preço mínimo, liberação do supervisor ligada e o Marcos lançando orçamentos sem 017.14/017.36/017.61', require('./dados/precos_venda')],
  ['Orçamento de venda, itens M: orçamento com dois anexos (PDF e PNG fictícios), orçamento de bonificação (anexo obrigatório) sem anexo, PDF no e-mail na empresa 1, "Perguntar" para preços e custos e custos/preço mudados para a atualização (pela API)', require('./dados/orcamento_itens_m')],
  ['Endereçamento: áreas (uma exige mínimo e máximo, uma da empresa 2, uma inativa com filhos ativos), setores, endereços com seta, inativo e sem produtos, produtos com endereço principal (o cimento no A1-2 e no G2-01), vínculo antigo sem mínimo e máximo, reposições pendentes e finalizada; Rafael só consulta (1039.01, 1040.01, 1041.01) (pela API)', require('./dados/enderecamento')],
  ['Magento 2 (simulador): integração da empresa 1 por token Bearer (gravada em duas vezes, conexão testada), de-para de pagamento (cartão Pagar.me e Mercado Pago, PIX e boleto; um método da loja sem de-para) e a empresa 2 por OAuth 1.0a, desligada (pela API); pedidos importados da loja simulada pela API (pedidos, orçamentos, cancelados, com erro e com pendência)', require('./dados/magento2')],
  ['Loja Integrada (simulador): integração da empresa 1 com as chaves cifradas (gravada em duas vezes, conexão testada), de-para das formas de pagamento (o boleto fica sem de-para), cupom → vendedor, produtos ligados aos ids da loja e pedidos importados pela API (pedidos, orçamento em análise, boleto pago na 2ª leitura, cancelado, com erro de produto não ligado e cliente PJ)', require('./dados/lojaintegrada')],
  ['SIS eCommerce (simulador): integração da empresa 1 com o token cifrado (gravada em duas vezes, conexão testada), de-para das formas de pagamento (o boleto fica sem de-para), cupom → vendedor, canais de venda → intermediador, forma de envio → transportadora, produtos ligados aos SKUs da loja e pedidos importados pela API (pedidos, orçamento em aberto, orçamento pago na 2ª leitura, pedido de marketplace, cliente PJ e um com erro de produto não ligado)', require('./dados/sisecommerce')],
  ['Demander (simulador): integração da empresa 1 com o token cifrado (gravada em duas vezes, acesso testado), tipos de pedido × status e pedidos importados pela API em duas leituras (orçamentos, um pedido, cliente novo cadastrado pelo arquivo, orçamento que virou pedido, cancelado e pendências de produto e de vendedor que não existem no SAX)', require('./dados/demander')],
  ['Mercos (simulador): parâmetros da integração da empresa 1 com os tokens cifrados (gravada em duas vezes, conexão testada), estoque calculado, tabelas de preço, status por tipo de pedido e os vínculos do Mais ações > Mercos (clientes com segmento, transportadora, produtos por unidade, formas de pagamento, tipos de recebimento, status e tipos de pedido; um código repetido em dois clientes)', require('./dados/mercos')],
  ['Xkey Marketplace (simulador): canais de venda (quatro ativos e um inativo), integração da empresa 1 ligada e processada pelo SAX Web (gravada em duas vezes: setores, vendedores por canal, canais e faturamento por canal; conexão testada) e a empresa 2 como o desktop deixa (desligada, acesso nas colunas do desktop, fotos por FTP); anúncios dos SKUs do simulador, intermediadores por canal e pedidos importados pela API (aprovados, cancelados, repetido, SKU inexistente e SKU repetido no cadastro) e a fila enviada (pela API)', require('./dados/xkey_marketplace')],
  ['Gerenciador de comissões: comissões por faturamento e por parcela da Patrícia (liberadas, liberada à mão, bloqueada, devolução e duas pagas pela API em dois títulos a pagar) e do Sérgio (indicação sem fornecedor/plano da comissão); Patrícia sem a 072.02 e Rafael sem a 072.04 (pela API)', require('./dados/comissoes')],
  ['Gerador de comissões sobre pedido: pedidos faturados da Patrícia (comissão gravada a 4%, regra de 5%; outro com a comissão da nota já paga) e da Carla (sem comissão gravada, faturado em parte e baixado sem nota), um sem vendedor gravado; liga a comissão calculada sobre o pedido', require('./dados/comissoes_pedido')],
  ['Reativação de clientes: clientes em cada faixa de dias sem comprar, nunca compraram, só nota cancelada, só entrada, só data futura, só na empresa 2, reativado, bloqueado e prospect; Rafael (carteira, com valores) e Juliana (todos, sem valores e sem 477.02)', require('./dados/reativacao')],
  ['Projetos (cadastro completo): status de projeto, um em uso com interessados, clientes vinculados, cidades, planejamento e textos (alterado), um sem movimento (excluível) e um com justificativa em RTF e interessado repetido como o desktop deixa (pela API)', require('./dados/projetos')],
  ['Tarefas de projeto (gestão de projetos): no projeto das lojas do Norte do Paraná, tarefas por fase com subtarefas (concluída, em andamento com auxiliar, esperando predecessoras), impedida, atrasada, em revisão, cancelada, sem fase e o marco da inauguração; Carla inclui e altera, Rafael altera, Juliana só consulta e Marcos sem a 1045 (pela API)', require('./dados/projeto_tarefas')],
  ['Horas de projeto (gestão de projetos, etapa 3): custo/hora da equipe com vigências (reajuste da Carla neste mês), aprovação ligada, horas do mês anterior aprovadas e o mês fechado, horas deste mês com horário, por duração e pela semana, aprovadas, aguardando e uma rejeitada com motivo; Carla aprova e fecha, Rafael e Juliana lançam as próprias, Marcos sem a 1046 (pela API)', require('./dados/projeto_horas')],
  ['Cronograma e capacidade da equipe (gestão de projetos, etapa 4): jornadas (Rafael com sexta reduzida e sábado, Juliana meio período), ausências (treinamento, atestado de meio período e folga), linha de base aprovada e uma tarefa adiada 3 dias depois dela pelo cronograma; Carla com a linha de base 1023.07 (pela API)', require('./dados/projeto_cronograma')],
  ['Carga de trabalho (gestão de projetos, etapa 5): outro projeto, sem a Carla, com o Rafael acima da capacidade (projeto executivo com horas já apontadas, demolição e pintura), a Juliana com uma tarefa atrasada e horas de auxiliar; para a Carla essas horas aparecem como "Outros projetos" (pela API)', require('./dados/projeto_carga')],
  ['Modelos de projeto (gestão de projetos, etapa 5): o projeto das lojas do Norte do Paraná salvo como "Modelo: implantação de loja" (sem a tarefa cancelada e sem valores financeiros) e a "Implantação da loja de Cianorte" criada a partir dele daqui a 30 dias, com a Juliana trocada pelo Marcos; Carla com a 1023.06 (pela API)', require('./dados/projeto_modelos')],
  ['Saúde dos projetos (gestão de projetos, etapa 6): um projeto concluído (Concluído) e a feira regional de Londrina com o fim no prazo mas o marco "Entrega do estande" vencido (Atrasado) e mais horas apontadas que as previstas na montagem (pela API)', require('./dados/projeto_saude')],
  ['Portal do cliente (gestão de projetos, etapa 7a): na feira regional de Londrina, o marco e duas tarefas visíveis ao cliente (a divulgação em revisão, aguardando a aprovação dele), o link da Paula Moreira (pessoa fictícia do cliente), uma mensagem dela e a resposta da equipe (pela API)', require('./dados/projeto_portal')],
  ['Clientes: condições comerciais, padrões, dados pessoais, referências, Serasa, produção e e-commerce', require('./dados/clientes_complementares')],
  ['Clientes: fotos, anexos (um só no computador) e produtos que o cliente possui (um usado em OS)', require('./dados/clientes_arquivos')],
  ['Clientes, listas do desktop: sócios com escritório/contador e restrições, avalistas, especialidades, descontos por produto (cliente em uso), inscrições estaduais e municipais adicionais e transação/série nas empresas 1 e 2', require('./dados/clientes_listas')],
  ['Marcas de produto: fotos (logotipo e materiais desenhados por código) da Tintas Aurora e da Hidrotec', require('./dados/marcas_fotos')],
  ['Produtos > Alterar item na engenharia: eletrodo E7018 (novo componente), E6013 3,25 mm sem custo (recusa) e kit de solda com o eletrodo trocado pela API (histórico)', require('./dados/produtos_troca_componente')],
  ['Produtos: anexos (um gravado como o desktop, dois pela API com a descrição trocada) e cimento e bloco de concreto destacados na listagem (pela API)', require('./dados/produtos_anexos_destaque')],
  ['Produtos: seções do cadastro do menu de contexto — cimento com local por setor (duas trocas no Depósito, histórico), estoque mínimo por setor, códigos extras, comissão de montagem nas duas empresas e cimento/argamassa na classificação 02.01 (pela API)', require('./dados/produtos_secoes_cadastro')],
  ['Produtos locados: transações de locação (com e sem o controle, e de venda), equipamentos por série e notas como o desktop grava (locados recentes e há mais de um ano, devolvido, retorno sem registro, locada de novo, devolução por nota cancelada, vendido, nota cancelada e empresa 2)', require('./dados/produtos_locados')],
  ['Documentos fiscais recebidos (simulador da SEFAZ): empresa 1 com certificado A1 fictício processada pela web (NF-e resumidas, completas e cancelada; CT-e e um cancelado; ciência, confirmação com XML, desconhecimento, operação não realizada e CT-e em desacordo pela API); empresa 2 no desktop com certificado vencendo em 20 dias; empresa 3 com a Qive ativa', require('./dados/documentos_recebidos')],
  ['Vendas, custos e lucros: preço de tabela nos itens de venda (no preço, 5%, 10% e 15% acima do vendido) para o lucro esperado e o que deixou de ganhar no desconto', require('./dados/vendas_custos_lucros')],
  ['Cobrança registrada (Sicoob simulado): tipo "Boleto Sicoob" com convênio ativo pela API (certificado fictício, nosso número pelo SAX Web), títulos lançados pela API registrados pela varredura, um rejeitado por CEP incompleto, prorrogação, baixa só do boleto e dois pagos (um via Pix) baixados pela conferência com tarifa', require('./dados/cobranca_bancaria')],
  ['Rateio no banco (Sicoob simulado): tipo "Boleto Sicoob com rateio" com dois fornecedores (10% e 5%), um fornecedor sem conta recusado, três títulos registrados com o rateio e um pago com juros (baixa + títulos a pagar do rateio)', require('./dados/cobranca_rateio')],
  ['Cobrança registrada (Cresol simulada): tipo "Boleto Cresol" com usuário e senha da API copiados do cadastro do desktop, nosso número pelo SAX Web, títulos registrados pela varredura, prorrogação, baixa só do boleto e um pago com juros e tarifa baixado pela conferência', require('./dados/cobranca_cresol')],
  ['Cobrança registrada (Itaú e Inter simulados): tipo "Boleto Itaú" com client_id, secret, certificado e chave Pix copiados do cadastro do desktop e tipo "Boleto Inter" com as credenciais enviadas pela tela, títulos registrados pela varredura (no Inter, em duas fases), prorrogação, baixa só do boleto e um pago em cada banco baixado pela conferência', require('./dados/cobranca_itau_inter')],
  ['Metas de vendas: ciclo anterior (finalizado), atual (vendedor atingido, no ritmo e sem venda) e próximo (futuro), com os valores tirados das vendas fictícias e uma alteração pela API; Carla com o Dashboard de metas (393.06) sem ver os outros vendedores', require('./dados/metas_vendas')],
  ['Autores dos produtos (módulo Editora ligado): três autores fictícios (fornecedores pessoa física) e três livros com % de comissão de direitos autorais pela API, um deles com alteração dos autores', require('./dados/produto_autores')],
  ['Especialidades (módulo Editora): seis especialidades fictícias pela API (uma com alteração), ligadas a três livros e a quatro clientes, e uma sem uso para a exclusão', require('./dados/especialidades')],
  ['Ranqueamento de Vendas e em Tempo Real: cinco vendedores no ranque, notas e pedidos desta semana e de hoje (Carla acima da meta, Demonstração abaixo do mínimo, Juliana sem venda) e os Parâmetros de Ranque gravados pela API com a lista de transações', require('./dados/ranqueamento_vendas')],
  ['Cenários: orçamento 2027 da empresa 1 com a previsão dos 12 meses (alterado: 13º e reajuste do aluguel), por centro de custo, teto de gastos do administrativo, empresa 2, plano de investimentos de todas as empresas, 2028 duplicado e um rascunho sem valores (pela API)', require('./dados/cenarios')],
  ['Previsto x realizado: cenários do ano corrente da empresa 1 com a previsão tirada do movimento fictício (orçamento, revisão para a comparação, teto de gastos do Administrativo e orçamento da Loja), pela API', require('./dados/previsto_realizado')],
  ['Pagamentos, alteração dinâmica: títulos PAD- (manuais pela API, de faturamento, em remessa agendada, na alçada, com rateio, agrupado, pago em parte, sem vencimento, empresa 2); Juliana com 152.01 sem as 143 e Marcos sem a 152', require('./dados/pagar_alteracao')],
  ['Controle de pedidos: três pedidos faturados com nota passam para "Em trânsito" (coletados há 2, 4 e 9 dias; previsão da transportadora daqui a 3 dias, hoje e atrasada há 3 dias), os demais com rastreamento ficam "Entregue"', require('./dados/controle_pedidos')],
  ['Dashboard da Gestão de Vendas: prazo de cliente ativo (60 dias) e de atualização do cadastro (90) pela API, carteira do Demonstração com ativos, inativos, nunca compraram (um na rede/grupo de um ativo), recadastros antigos, retornos, contatos compradores, contatos efetuados, frotas e meta do mês', require('./dados/dashboard_gestao_vendas')],
  ['Catálogos enviados dos clientes: três catálogos (um inativado depois do envio), dois lotes do cliente 1 (um enviado pela etiqueta) e dois envios individuais (um enviado, outro pendente)', require('./dados/catalogos_clientes')],
  ['Nota de saída manual e número da nota na entrada: série de terceiros com numeração digitada (NUM_AUTO 3) na Compra para revenda, série de numeração editável (NUM_AUTO 2) na Remessa de entrega futura e cliente do exterior (UF EX) para a exportação', require('./dados/nota_saida_manual')],
  ['Faturar vários pedidos numa nota: três pedidos aprovados da Pinturas Arco-Íris (dois em 30 dias e um em 30/60 dias, com vendedores diferentes), um do Diego Cardoso Pacheco (aviso de cliente diferente) e um orçamento em aberto para o "Finalizar e faturar" (finalizados pela API)', require('./dados/faturar_varios_pedidos')],
  ['Formar lote por região e sub-regiões: "Rota Maringá Zona Norte" com duas sub-regiões marcadas e "Rota Cianorte" com a região inteira, pela API (os demais pedidos ficam livres para os grupos da tela, inclusive "Sem região")', require('./dados/lotes_pedido_regiao')],
  ['Parâmetros da API: tokens de integração "Loja virtual Exemplo" (usuário de integração com consulta de clientes, produtos e pedidos e inclusão de pedido, empresa 1, usado pela troca por JWT) e "Marketplace Exemplo" (restrito a IP, vence em 10 dias, ainda usado com o token direto), e o token de aplicação "ERP antigo Exemplo" com recursos marcados, para a conversão', require('./dados/tokens_api')],
  ['Contábil: inventários (regras de CFOP do inventário; empresa 1 com abertura encerrada, um gerado pela API com negativos zerados, encerrado e com as diferenças do K280, duas correções do inventário SPED lançadas à mão (uma alterada) e uma diferença já usada no bloco K, e o do mês passado aberto, com contagem corrigida, produto incluído e itens negativos; empresa 2 com abertura e uma geração com erro)', require('./dados/inventarios')],
  // No fim: acrescenta as contas 9101 a 9110 ao plano financeiro, que as etapas anteriores sorteiam pelo código
  ['Contábil: lotes de lançamentos (folha, despesas com um valor corrigido, aluguéis com histórico padrão, tarifa e empresa 2 pela API; recebimento de aluguel, baixa múltipla, repasse e repasse exportado como a integração grava; lote aberto em competência encerrada)', require('./dados/lotes_contabeis')],
  ['Contábil: histórico contábil (históricos pela API, um corrigido depois; usados em contas movimento e nos parâmetros da integração contábil; código relacional repetido; um sem uso para a exclusão)', require('./dados/historicos_contabeis')],
  ['Contábil: relatório razão (saldos das contas patrimoniais da empresa 1 gravados na última competência encerrada, base do saldo anterior)', require('./dados/razao_contabil')],
  ['Contábil: relatório diário (abril da empresa 2 com lançamentos de todos os dias úteis, para o livro sair com várias folhas e o transporte)', require('./dados/diario_contabil')],
  ['Contábil: balancete (empresa 3 com abertura em 12 do ano passado, lotes de todos os meses do ano e competências encerradas com os saldos gravados até dois meses antes do atual)', require('./dados/balancete_contabil')],
  ['Contábil: resumo do balancete (shopping fictício: empresas 4 e 11 com abertura, lotes do ano e competências encerradas até dois meses antes do atual; os seis blocos do ALAC pela API, com uma alteração e uma troca de ordem no histórico)', require('./dados/resumo_balancete')],
  ['Contábil: demonstrativo anual (despesas do condomínio da empresa 4 mês a mês, com energia e água recuperadas dos lojistas; as 13 linhas do ALAC pela API — contas, líquidos, subtotal e a receita como informativa —, com uma alteração e uma troca de ordem no histórico)', require('./dados/demonstrativo_anual')],
  ['Contábil: taxa de inadimplência (condomínio da empresa 4 e fundo de publicidade da empresa 3 faturando 16 lojistas desde janeiro do ano passado, títulos pagos em dia, com atraso e em aberto; contas do faturamento das duas empresas pela API, com uma troca no histórico)', require('./dados/taxa_inadimplencia')],
  ['Contábil: espelho fiscal (mês passado da empresa 1 sincronizado pela API; uma saída cancelada no faturamento depois, para Diferenças; uma entrada com o IPI do cabeçalho acima dos itens, para a Auditoria; o CST do PIS de um item corrigido pela API, com histórico; o mês atual pendente)', require('./dados/espelho_fiscal')],
  ['Contábil: SPED Fiscal (mês passado da empresa 1 pronto para gerar: IBGE das empresas, contador com CPF fictício, modelo fiscal das séries, notas com chave autorizadas e CFOP do cabeçalho, códigos de receita fictícios 1015/1023/1031/1040 e dias de vencimento; regras de crédito e indicadores de benefício pela API, um de cada alterado; a original do mês gerada pela API e marcada como transmitida e um substituto concluído)', require('./dados/sped_fiscal')],
  ['Contábil: créditos de CBS/IBS (compras do mês com o XML, uma de cada situação, pela Receita simulada e pelo extrato do IBS: confere, aguardando o fornecedor, valor diferente, falta na Receita, não lançada no SAX, devolução parcial, item isento, uso pessoal, CT-e e uma marcada sem direito pela API)', require('./dados/creditos_ibscbs')],
  ['Contábil: previsão e realização (condomínio fictício na empresa 12: resultado com o mesmo código reduzido nos planos contábil e financeiro, orçamentos do ano e do seguinte pela API, lotes do ano com encerramento nos meses encerrados, uma despesa sem previsão e o fundo de reserva fora do resultado)', require('./dados/previsto_realizado_contabil')],
  ['Contábil: planejamento e realização em publicidade (fundo de promoção fictício na empresa 12: grupo 5 no plano contábil, lotes do ano com patrocínio, recuperação de despesa e um estorno, contas marcadas e saldo anterior pela API)', require('./dados/publicidade')],
];

(async () => {
  const ctx = { avisos: [], contagem: {} };
  const [vazio] = await u.sql(`SELECT COUNT(*) qtd FROM ${u.T('publico', 'cad_vend')}`);
  if (vazio.qtd > 0) {
    console.error('Os bancos demo já têm dados. Recrie-os antes (demo/criar_bancos.sh, depois demo/subir.sh) ou use demo/recriar.sh.');
    process.exit(1);
  }
  // Históricos de uma geração anterior: os bancos demo_* estavam sem ser recriados desde 28/10 (o DROP DATABASE do
  // criar_bancos.sh falhava sem parar o script; agora ele confere), e o histórico antigo aparecia nos registros novos
  // de mesmo código. Apaga o log de alterações (e o resumo do desktop e o histórico de status) antes de gerar.
  for (const tabela of ['log_alteracao', 'log', 'log_status']) {
    await u.sql(`DELETE FROM ${u.T('xlog', tabela)}`).catch(() => {});
  }
  for (const [nome, etapa] of ETAPAS) {
    process.stdout.write(`- ${nome}... `);
    if (nome.startsWith('Base')) { await etapa.gerar(ctx); await u.prepararApi(); } else await etapa.gerar(ctx);
    console.log('ok');
  }
  console.log('\nRegistros gerados por tela:');
  for (const [tela, qtd] of Object.entries(ctx.contagem)) console.log(`  ${tela.padEnd(28)} ${qtd}`);
  const [log] = await u.sql(`SELECT COUNT(*) qtd, SUM(ACAO = 'A') alteracoes FROM ${u.T('xlog', 'log_alteracao')}`).catch(() => [{}]);
  if (log && log.qtd !== undefined) console.log(`  ${'log de alterações'.padEnd(28)} ${log.qtd} (${log.alteracoes || 0} alterações)`);
  if (ctx.avisos.length || u.falhas.length) {
    console.log('\nAvisos:');
    [...ctx.avisos, ...u.falhas].forEach((a) => console.log('  ! ' + a));
  }
  await u.fechar();
})().catch(async (e) => {
  console.error('\nFALHOU: ' + (e.stack || e.message));
  await u.fechar();
  process.exit(1);
});
