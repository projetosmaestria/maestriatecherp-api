var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var faturamentos = require("../../controllers/financeiro/faturamentos");
var fotos = require("../../controllers/financeiro/faturamento_fotos");

/* GET Faturamentos */
router.get('/', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Financeiro'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Lista as notas de faturamento (tabela faturamentos), com série e cliente/fornecedor associados embutidos em cada registro (exceto no modo dashboard).<br><br>
            <b>Como funciona a busca:</b> todos os filtros abaixo são opcionais e combináveis (AND).<br><br>
            <b>Modos de resumo</b> — os parâmetros resumo_mensal, resumo_vendedor e resumo_cliente (abaixo) mudam completamente o formato da resposta: em vez da listagem normal, retornam totais agrupados (usados pelos dashboards). Só um desses modos deve ser usado por vez; se mais de um vier, resumo_mensal tem prioridade, depois resumo_vendedor, depois resumo_cliente.<br><br>
            <b>Exemplo simples</b> — faturamentos da filial 1: <code>GET /faturamentos?filial=1</code><br>
            <b>Exemplo combinando filtros</b> — faturamentos do vendedor 12, saídos em julho/2026: <code>GET /faturamentos?vendedor=12&data_inicial=2026-07-01&data_final=2026-07-31</code><br>
            <b>Exemplo de busca textual</b> — por filial, série, número da NF ou data: <code>GET /faturamentos?texto=12345</code><br>
            <b>Exemplo de resumo</b> — total faturado por mês: <code>GET /faturamentos?resumo_mensal=S&data_inicial=2026-01-01&data_final=2026-12-31</code>` */

        /* #swagger.parameters['offset'] = { in: 'query', type: 'integer', description: 'Quantos registros pular (paginação). Padrão: 0. Não se aplica aos modos de resumo.', example: 0 } */
        /* #swagger.parameters['limit'] = { in: 'query', type: 'integer', description: 'Quantidade máxima de registros retornados. Padrão: 100. Use -1 para trazer todos, sem paginar. Não se aplica aos modos de resumo.', example: 100 } */
        /* #swagger.parameters['ordem'] = { in: 'query', type: 'string', description: 'Ordenação, em JSON válido. Envie um array com um objeto contendo campo e ordem, por exemplo campo igual a data_saida_entrada e ordem igual a asc. Padrão: codigo desc. Não se aplica aos modos de resumo.', example: '[{campo:data_saida_entrada,ordem:asc}]' } */
        /* #swagger.parameters['texto'] = { in: 'query', type: 'string', description: 'Busca livre em filial, série, número da NF e data de saída/entrada. Termine o texto com vírgula, ponto, mais, menos, asterisco ou aspas e envie apenas dígitos para buscar por código exato em vez de texto.', example: '12345' } */
        /* #swagger.parameters['data_inicial'] = { in: 'query', type: 'string', format: 'date', description: 'Data inicial do intervalo (AAAA-MM-DD), aplicada à data de saída/entrada (DATA_SAIDA_ENTRADA).', example: '2026-07-01' } */
        /* #swagger.parameters['data_final'] = { in: 'query', type: 'string', format: 'date', description: 'Data final do intervalo (AAAA-MM-DD), aplicada à data de saída/entrada (DATA_SAIDA_ENTRADA).', example: '2026-07-31' } */
        /* #swagger.parameters['filial'] = { in: 'query', type: 'integer', description: 'Código da filial/empresa.', example: 1 } */
        /* #swagger.parameters['vendedor'] = { in: 'query', type: 'string', description: 'Código do vendedor (coluna VEND1). Aceita um único código ou uma lista separada por vírgula. O parâmetro vend1 é um alias equivalente.', example: '12,34' } */
        /* #swagger.parameters['painel'] = { in: 'query', type: 'string', description: 'Envie vendedores para aplicar as travas do Dashboard de vendedores (721.01 ou 393.06; só o próprio vendedor ou o departamento, conforme 017.83, 017.13 e 001.18).', example: 'vendedores' } */
        /* #swagger.parameters['cli_for'] = { in: 'query', type: 'string', description: 'Filtra pelo tipo de cliente/fornecedor da nota. Valores: C (cliente) ou F (fornecedor).', example: 'C' } */
        /* #swagger.parameters['gerar_bi'] = { in: 'query', type: 'string', description: 'Filtra pelas notas cuja transação (models/geral/transacoes) tenha gerar_bi igual ao valor informado.', example: 'S' } */
        /* #swagger.parameters['dashboard'] = { in: 'query', type: 'string', description: 'Use o valor S (maiúsculo) para retornar apenas os campos filial, vendedor_id, dt_saida_entrada e total_nf, sem os relacionamentos de série/cliente/fornecedor (consulta mais leve, usada pelos dashboards).', example: 'S' } */
        /* #swagger.parameters['resumo_mensal'] = { in: 'query', type: 'string', description: 'Use o valor S (maiúsculo) para retornar, em vez da listagem, o total faturado (total_nf) e a contagem de clientes distintos agrupados por mês (AAAA-MM) da data de saída/entrada.', example: 'S' } */
        /* #swagger.parameters['resumo_vendedor'] = { in: 'query', type: 'string', description: 'Use o valor S (maiúsculo) para retornar, em vez da listagem, o total faturado (total_nf) agrupado por vendedor (VEND1).', example: 'S' } */
        /* #swagger.parameters['resumo_filial'] = { in: 'query', type: 'string', description: 'Use o valor S (maiúsculo) para retornar, em vez da listagem, o total faturado (total_nf) agrupado por filial (FILIAL).', example: 'S' } */
        /* #swagger.parameters['resumo_cliente'] = { in: 'query', type: 'string', description: 'Use o valor S (maiúsculo) para retornar, em vez da listagem, o total faturado (total_nf) agrupado por cliente (CODIGO_CLI_FOR), com nome do cliente embutido — ordenado do maior para o menor total (usado na Curva ABC).', example: 'S' } */
    faturamentos.index(req, res);
});

/* GET Faturamento */
router.get('/filtros', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro'] */
	/* #swagger.description = 'Catálogo do filtro avançado do Gerenciador de faturamentos (campos, operadores, opções e filtros prontos).' */
	faturamentos.filtros(req, res);
});

/* Nota de entrada: conferência do XML do fornecedor, NF-e ou NFS-e (pastas xml_nota e xml_nfse de services/compra) */
router.post('/entrada/xml', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro'] */
	/* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
	/* #swagger.description = `Confere o XML da NF-e ou da NFS-e do fornecedor antes de preencher a nota de entrada (não grava nada; exige 032.01). Devolve <code>fornecedor</code> (ou <code>fornecedor_xml</code>, com os dados para o cadastro), <code>cabecalho</code>, <code>parcelas</code> e <code>itens</code> com o produto, a unidade, o CFOP, os impostos do XML, os lotes e as <code>linhas</code> ligadas aos pedidos de compra. <code>itens[].falta</code> diz o que resolver (<code>produto</code>, <code>unidade</code> ou <code>impedimento</code>) e <code>pendentes</code> conta quantos faltam; chame de novo com as escolhas em <code>itens</code> (pelo número do item no XML). <code>confirmacoes</code> traz o destinatário diferente da empresa. Chave já lançada na empresa responde 409; XML inválido, 422. Para gravar, envie a nota em POST /faturamentos com <code>importacao_xml</code> e <code>itens[].xml_item</code>.<br><br>A NFS-e (padrão nacional ou ABRASF) é reconhecida pelo próprio XML e devolve tipo: 'nfse', com nota, servico (com a origem da sugestão), servicos prontos para a nota, retencoes e falta. Nela valem servico, pedidos e pedido_item no lugar de itens; para gravar, use importacao_nfse e servicos[].tributos_xml.` */
	/* #swagger.parameters['body'] = { in: 'body', required: true, schema: { xml: '<nfeProc>...</nfeProc>', filial: 1, transacao: 2, itens: { '1': { produto_id: 10, unidade_id: 25 }, '2': { produto_id: 11, unidade_nova: { codunid: 3, fator_qtde: 12 } } }, servico: 8, pedidos: [1201], pedido_item: { codigo: 1201, item: 1 } } } */
	/* #swagger.responses[409] = { description: 'A NF-e ou a NFS-e já foi lançada nesta empresa.' } */
	/* #swagger.responses[422] = { description: 'XML inválido, cancelado, de outro modelo ou transação que não é de entrada.' } */
	faturamentos.conferirXml(req, res);
});

router.post('/entrada/xml/diferencas', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro'] */
	/* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
	/* #swagger.description = `Compara, item a item, os impostos do XML do fornecedor com os calculados pela regra fiscal da transação (só leitura; exige 032.01). O corpo é o de POST /fiscal/impostos, com <code>xml</code> e, em cada produto, <code>xml_item</code> (número do item no XML) e <code>cfop</code> (o que está na nota). Itens sem produto cadastrado ficam de fora. Devolve <code>itens</code> (com <code>linhas</code>: imposto, campo, tipo, xml, regra e diferente), <code>com_diferenca</code>, <code>total_xml</code>, <code>total_regra</code> e <code>avisos</code>.` */
	/* #swagger.parameters['body'] = { in: 'body', required: true, schema: { xml: '<nfeProc>...</nfeProc>', empresa_id: 1, fornecedor_id: 11, transacao: 2, produtos: [{ sequencia: 1, xml_item: 1, produto: 10, quantidade: 5, valor_unitario: 20.5, desconto: 0, cfop: '1.102' }] } } */
	/* #swagger.responses[422] = { description: 'XML inválido, nenhum item com produto cadastrado ou dados que não deixam calcular.' } */
	faturamentos.diferencasXml(req, res);
});

/* Nota de entrada: parâmetros do sistema que valem na tela (services/financeiro/nota_entrada_parametros.js) */
router.get('/entrada/parametros', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro'] */
	/* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
	/* #swagger.description = `Parâmetros do sistema que valem na nota de entrada (só leitura; exige 032.01): <code>agrupar_repetido</code> (somar a quantidade ao lançar de novo um produto que já está na nota), <code>setor_da_empresa</code> (a busca de setor mostra só os setores da empresa da nota) e <code>codigo_produto</code> (código mostrado nos itens: 0 código, 1 nº do fabricante, 2 nº original, 3 outro código).` */
	/* #swagger.responses[200] = { description: 'Parâmetros.', schema: { agrupar_repetido: false, setor_da_empresa: false, codigo_produto: 1 } } */
	faturamentos.parametrosEntrada(req, res);
});
router.get('/entrada/codigos', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro'] */
	/* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
	/* #swagger.description = `Código dos produtos conforme o parâmetro "Código do produto nas consultas de compras", para os itens da nota de entrada (só leitura; exige 032.01). Vêm só os produtos com o código preenchido; com o parâmetro em "Código do produto", a lista vem vazia.` */
	/* #swagger.parameters['produtos'] = { in: 'query', type: 'string', required: true, description: 'Códigos dos produtos, separados por vírgula (até 1.000).', example: '50,51' } */
	/* #swagger.responses[200] = { description: 'Código exibido de cada produto.', schema: { codigos: { 50: '7890000000017' } } } */
	faturamentos.codigosEntrada(req, res);
});

/* Nota de entrada: pedidos de compra do fornecedor (services/compra/pedido_na_nota.js) */
router.get('/entrada/pedidos', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro'] */
	/* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
	/* #swagger.description = `Pedidos de compra do fornecedor que ainda podem entrar numa nota de entrada (só leitura; exige 032.01): aprovados ou faturados em parte, da empresa da nota ou sem empresa, com produto ou serviço a receber (o que a transação aceita), dos mais recentes para os mais antigos. A transação precisa trabalhar com pedido (422 se não).` */
	/* #swagger.parameters['filial'] = { in: 'query', type: 'integer', required: true, example: 1 } */
	/* #swagger.parameters['fornecedor'] = { in: 'query', type: 'integer', required: true, example: 6 } */
	/* #swagger.parameters['transacao'] = { in: 'query', type: 'integer', required: true, example: 2 } */
	/* #swagger.parameters['texto'] = { in: 'query', type: 'string', description: 'Número do pedido, número no fornecedor ou identificação interna.' } */
	/* #swagger.parameters['offset'] = { in: 'query', type: 'integer', example: 0 } */
	/* #swagger.parameters['limit'] = { in: 'query', type: 'integer', example: 20 } */
	faturamentos.pedidosCompra(req, res);
});
router.get('/entrada/pedidos/itens', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro'] */
	/* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
	/* #swagger.description = `O que os pedidos de compra escolhidos levam para a nota de entrada (só leitura; exige 032.01): <code>cabecalho</code> (setor, centro de custo, plano, projeto, frete, observações, forma de pagamento e vencimentos) e <code>itens</code> com a quantidade <code>disponivel</code>, o preço, o desconto proporcional e os lotes conferidos. Quando a transação confere a separação, o disponível é o que foi conferido no recebimento. Com transação que aceita serviços, <code>servicos</code> traz os serviços do pedido no mesmo formato. O que não pode vir tem <code>motivo</code> e disponível zero.` */
	/* #swagger.parameters['pedidos'] = { in: 'query', type: 'string', required: true, description: 'Códigos dos pedidos, separados por vírgula (até 50).', example: '1201,1202' } */
	/* #swagger.parameters['filial'] = { in: 'query', type: 'integer', required: true, example: 1 } */
	/* #swagger.parameters['fornecedor'] = { in: 'query', type: 'integer', required: true, example: 6 } */
	/* #swagger.parameters['transacao'] = { in: 'query', type: 'integer', required: true, example: 2 } */
	faturamentos.pedidosCompraItens(req, res);
});

/* Nota de entrada de cliente: nota de saída que está sendo devolvida (services/financeiro/nota_entrada_cliente.js) */
router.get('/entrada/devolucao/:nota(\\d+)', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro'] */
	/* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
	/* #swagger.description = `O que uma nota de saída leva para a nota de entrada do cliente (devolução ou retorno; só leitura; exige 032.01): <code>nota</code> (número, série, empresa, cliente), <code>travar_valor</code> (a transação não deixa mudar o preço) e <code>itens</code> com a quantidade vendida, a já devolvida, o <code>saldo</code>, a unidade, o preço, o desconto proporcional ao saldo e os lotes ou séries da venda. Item que não pode vir tem <code>motivo</code> e saldo zero. Nota inexistente ou de empresa não liberada: 404; nota cancelada, de entrada, de outra empresa ou de outro cliente: 422.` */
	/* #swagger.parameters['transacao'] = { in: 'query', type: 'integer', required: true, description: 'Transação da nota de entrada (de cliente).', example: 8 } */
	/* #swagger.parameters['filial'] = { in: 'query', type: 'integer', example: 1 } */
	/* #swagger.parameters['cliente'] = { in: 'query', type: 'integer', description: 'Cliente da nota de entrada; sem ele, vale o da nota de origem.', example: 2 } */
	/* #swagger.parameters['serie'] = { in: 'query', type: 'integer', description: 'Série da nota de entrada: em série fiscal, a origem também precisa ser.', example: 1 } */
	faturamentos.itensNotaOrigem(req, res);
});

/* Nota de saída manual (etapa 2 do faturamento de saída; controllers/financeiro/nota_saida.js) */
const notaSaida = require("../../controllers/financeiro/nota_saida");
router.get('/saida/opcoes', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro'] */
	/* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
	/* #swagger.description = `Apoio da tela "Nota de saída" (só leitura; exige 031.01): empresas liberadas ao usuário (código, nome, UF, presença), as transações de saída que a nota manual faz na empresa (venda, outras saídas, devolução e complementar; liberadas ao vendedor; sem integração obrigatória) com destinatário, produtos/serviços, financeiro, crédito, setor, plano, centro de custo, projeto, transmissão automática e as séries de cada uma com a numeração (<code>num_auto</code>, <code>numero</code> sugerido, <code>numero_editavel</code>, <code>numero_obrigatorio</code>) e o efeito da situação do item em cada uma (<code>situacoes: { produtos: { C, G, D }, servicos: { C, G, D } }</code>, cada letra com <code>{ cobra, estoque, comissao }</code>: C cortesia, G garantia, D repasse direto), e as moedas com "Utiliza múltiplas moedas". <code>rastreabilidade</code>: true com o parâmetro "Informar rastreabilidade nas vendas" ligado (o produto aceita <code>rastreabilidade</code>). Sem <code>filial</code>, a primeira empresa liberada; empresa não liberada: 404.` */
	/* #swagger.parameters['filial'] = { in: 'query', type: 'integer', example: 1 } */
	notaSaida.opcoes(req, res);
});
router.get('/saida/devolucao/:nota(\\d+)', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro'] */
	/* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
	/* #swagger.description = `Itens da nota de origem de uma devolução (só leitura; exige 031.01): produto, unidade, CFOP, quantidade da nota, já devolvida pelas outras devoluções, saldo que ainda pode ser devolvido, valor unitário e desconto unitário. Nota inexistente ou de empresa não liberada: 404.` */
	notaSaida.devolucao(req, res);
});
router.get('/saida/composicao/:produto(\\d+)', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro'] */
	/* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
	/* #swagger.description = `Composição que a nota de saída manual grava sozinha para o item (só leitura; exige 031.01): os componentes do primeiro nível da estrutura do produto com a quantidade para o item. Resposta: <code>{ componentes: [{ seq, subproduto, descricao, quantidade, unidade }] }</code>; vazia = produto sem estrutura. Na nota gravada, GET /faturamentos/:id devolve em <code>itens[].composicao</code>. Quantidade zero ou negativa: 422.` */
	/* #swagger.parameters['quantidade'] = { in: 'query', type: 'number', description: 'Quantidade do item, na unidade dele (padrão 1).', example: 2 } */
	/* #swagger.parameters['unidade'] = { in: 'query', type: 'string', description: 'Sigla da unidade do item; sem ela, a padrão de saída.', example: 'CX' } */
	notaSaida.composicao(req, res);
});
router.post('/saida/previa', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro'] */
	/* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
	/* #swagger.description = `Prévia da nota de saída manual, sem gravar nada: número que a nota vai receber pela série, impostos e totais pelo serviço único de tributação, parcelas (as informadas ou as da forma de pagamento), bloqueio de venda do cliente, a lista completa dos problemas (os mesmos da gravação) e as permissões que faltam.<br><br>
		Exige 031.01 (Saídas &gt; Acessar; 403 com o caminho). Empresa ou nota de origem/referenciada não liberada ao usuário: 404. Corpo igual ao de POST /faturamentos/saida.<br>
		Resposta: <code>{ pode_gravar, erros: [], avisos: [], permissoes_faltando: [{ codigo, nome, acao }], numero: { numero, editavel, obrigatorio }, tipo, exportacao, transmitir_automatico, vendedores, itens: [{ numero, produto, cfop, quantidade, unitario, desconto, total, icms, st, ipi, tributos, difal, ibscbs, situacao, efeito_situacao }], servicos: [{ numero, servico, quantidade, unitario, desconto, total, situacao, efeito_situacao, cfop, iss: { aliquota, base, valor, reter, retido, percentual_base }, pis, cofins, csll, reter_pis_cofins, totaliza_em_csll, ibscbs }], totais: { produtos, desconto, servicos, frete, seguro, outras_despesas, icms, st, ipi, iss, iss_retido, retencoes, adicional_financeiro, total }, parcelas: [{ parcela, valor, vencimento, tipo, historico }], credito }</code>. Em cada item, <code>tributos</code> traz os impostos que estão valendo (origem, icms, ipi, pis_cofins), no formato de <code>tributos.grupos</code>, e <code>difal</code> a conta do DIFAL (null = o item não tem DIFAL): base do ICMS, base e tipo da base, alíquota interna e interestadual, valor e FCP do destino. <code>ibscbs</code> traz CST, classificação, base e valores, e em <code>calculo</code> as alíquotas, reduções e diferimentos que estão valendo. <code>efeito_situacao</code> é o que a situação do item faz nesta transação: <code>{ cobra, estoque, comissao }</code>.` */
	/* #swagger.parameters['body'] = { in: 'body', required: true, schema: { filial: 1, transacao: 5, serie: 2, destinatario: { tipo: 'C', codigo: 1200 }, forma_pagamento: 3, produtos: [{ produto: 50, quantidade: 2, valor_unitario: 10.5 }], transporte: { frete: 'C', volumes: { quantidade: 1, especie: 'CAIXA' } } } } */
	notaSaida.previa(req, res);
});
router.post('/saida', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro'] */
	/* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
	/* #swagger.description = `Grava a nota de saída manual (sem pedido) numa transação só: transações de venda (V), outras saídas (O), devolução (D) e complementar (L); modelos 55, 99 e não fiscal (01); destinatário cliente ou fornecedor. Itens pela rotina única de estoque com o setor do item (lotes inclusive), impostos pelo serviço único, títulos a receber (com responsável financeiro) ou contas a pagar com rateio, crédito/débito pela transação (GERA_CREDITO), notas referenciadas, exportação (local e UF de embarque, drawback nos CFOPs 7.127/7.211, moeda) e comissões. A transmissão fica fora (chame depois, se \`transmitir_automatico\`).<br><br>
		<b>Corpo</b>: <code>{ filial, transacao, serie, numero_nf?, data_emissao?, destinatario: { tipo: 'C'|'F', codigo }, responsavel_financeiro?, setor?, plano?, depart?, projeto?, atividade?, forma_pagamento?, tabela?, vendedores?: [codigos], produtos: [{ produto, quantidade, valor_unitario, desconto?, situacao?: 'A'|'C'|'G'|'D', cfop?, unidade_id?, setor?, lotes?: [{ lote_serie_id, quantidade }], custo_unitario?, tributos?, ibscbs?, rastreabilidade?: { lote, quantidade?, fabricacao, validade }, credito_presumido?: { codigo, percentual, valor }, drawback?, complemento?, origem?: { nota, item } }], servicos: [{ servico, quantidade, valor_unitario, desconto?, situacao?: 'A'|'C'|'G'|'D', complemento?, cfop?, custo_unitario?, tributos?: { iss?: { aliquota, reter: 'S'|'N', percentual_base? }, pis_cofins?: { cst_pis, aliquota_pis, cst_cofins, aliquota_cofins, aliquota_csll?, reter?: 'S'|'N', totaliza_em_csll?: 'S'|'N' }, ibscbs? } }], subtrair_iss_retido?: 'S'|'N', desconto_geral?, nota_devolvida?, referenciadas?: [notas], transporte?: { frete, transportadora, placa, uf_placa, rntc, valor_frete, valor_seguro, outras_despesas, volumes: { quantidade, especie, marca, numero, peso_bruto, peso_liquido } }, composicao_despesas?, exportacao?: { local_embarque, uf_embarque }, moeda?: { id, indice }, adicional_financeiro?, parcelas?: [{ parcela, valor, vencimento, tipo_recebimento|tipo_pagamento, rateio?: [{ plano, centro, projeto, atividade, valor|percentual }] }], historico_parcelas?: { todas?: texto, "1"?: texto }, observacoes?, dados_adicionais?, consumidor_final?, presenca?, liberar_credito? }</code><br><br>
		<b>Situação do item</b> (<code>situacao</code>, padrão A): A aprovado, C cortesia, G garantia, D repasse direto. O cadastro da transação define, para C, G e D, se o item é cobrado, se sai do estoque e se gera comissão (ver <code>situacoes</code> em GET /faturamentos/saida/opcoes). O item que não é cobrado é gravado com unitário e desconto zerados, mesmo que venham no corpo; o que não sai do estoque dispensa lotes e saldo. Outra letra: 422. Com "Faturar itens com valor zero" desligado na empresa, o item sem cobrança também é recusado.<br>
		<b>Tributos do produto</b>: <code>tributos</code> inteiro (cst com a origem, alíquotas; o item deixa de seguir a regra fiscal e precisa do CFOP) ou por grupo, <code>tributos: { grupos: { origem?: '0'-'8', icms?: { cst, aliquota, incidencia, aliquota_st, margem_st, incidencia_st }, ipi?: { cst, aliquota, tipo: 'A'|'V' }, pis_cofins?: { cst_pis, aliquota_pis, cst_cofins, aliquota_cofins } } }</code>: só o grupo informado é trocado e o resto (CFOP, DIFAL, FCP, IBS/CBS) continua pela regra. Os dois exigem 033.19.<br>
		<b>IBS/CBS</b>: <code>ibscbs</code> no produto ou em <code>tributos</code> do serviço vale no lugar da regra de IBS/CBS, só nele: <code>{ cst, classificacao (6 dígitos), ibs_estadual, ibs_municipal, cbs: { aliquota, reducao, diferimento, devolucao: 'S'|'N' }, regular?: { cst, classificacao, ibs_estadual, ibs_municipal, cbs } }</code>, percentuais de 0 a 100 com até 2 casas; as listas estão em GET /fiscal/impostos/ibscbs. Exige 033.19, dispensada quando a transação permite digitar os impostos; transação que não calcula tributos: 422.<br>
		<b>Rastreabilidade</b>: <code>rastreabilidade</code> do produto (também do que não controla lote): lote com até 20 caracteres, fabricação e validade (AAAA-MM-DD) obrigatórias e quantidade (vazia = a do item). Vai para o rastro da NF-e no lugar do que sairia dos lotes do item. Só com "Informar rastreabilidade nas vendas" ligado; senão, 422.<br>
		<b>Veículo novo</b>: <code>dados_veiculo</code> do produto (grupo veicProd da NF-e, um veículo por item; chassi repetido na nota = 422). Obrigatórios: <code>chassi</code> (17), <code>codigo_cor_montadora</code>, <code>descricao_cor_montadora</code>, <code>codigo_cor_denatran</code> (01 a 16), <code>codigo_marca_modelo</code> (até 6 números), <code>ano_modelo</code>, <code>ano_fabricacao</code>, <code>tipo_veiculo</code>, <code>especie_veiculo</code> (1 a 6) e <code>tipo_combustivel</code> (01 a 18). Opcionais: <code>tipo_operacao</code> (0 a 3), <code>condicao_vin</code> (N, R), <code>condicao_veiculo</code> (1 a 3), <code>restricao</code> (0 a 4, 9), <code>potencia_cavalos</code>, <code>cilindradas</code>, <code>peso_liquido</code>, <code>peso_bruto</code>, <code>capacidade_maxima_tracao</code>, <code>distancia_eixos</code>, <code>lotacao</code>, <code>serial</code>, <code>numero_motor</code> e <code>tipo_pintura</code>.<br>
		<b>Crédito presumido</b>: <code>credito_presumido</code> do produto: código do benefício fiscal da UF (8 ou 10 letras e números), percentual (0 a 100) e valor (maior que zero). Vai para a NF-e do item e para o SPED Fiscal; não muda os impostos nem o total. Inválido: 422.<br>
		<b>Histórico das parcelas</b>: <code>historico_parcelas</code> vai para o título de cada parcela (até 500 caracteres), também com as parcelas da forma de pagamento; sem ele, os títulos a receber levam as observações da nota.<br><br>
		<b>Serviços</b>: em <code>tributos</code>, o grupo informado (ISS ou PIS/COFINS) vale no lugar da regra fiscal e o outro continua pela regra. O ISS retido só sai do total da nota e das parcelas com <code>subtrair_iss_retido: 'S'</code>. O item da lista de serviço e a tributação do município (NFS-e) vêm da regra de ISS ou do cadastro do serviço; se faltarem, a resposta avisa.<br><br>
		<b>Permissões</b>: 031.01 sempre; quando o corpo usa o recurso: 031.02 (outra forma de pagamento), 031.03 (outro vendedor), 031.06 (preço abaixo do mínimo), 031.07 (data de emissão), 031.11 (forma personalizada), 031.13 (outra tabela), 031.14 (responsável financeiro), 031.15 (custo), 031.19 (vencimentos da forma), 031.21 (adicional financeiro), 031.22 (abaixo do custo), 033.19 (tributos digitados), 115.21 (rateio), 115.22 (teto de gastos). Sem a permissão: 403 com o caminho. A liberação do bloqueio de venda (<code>liberar_credito</code>) exige 031.08, mas sem ela a resposta continua 409 do bloqueio, com <code>pode_liberar: false</code> e a permissão com o caminho em <code>permissao</code>.<br>
		<b>Respostas</b>: 201 <code>{ message, nota, numero, serie: { codigo, nome, modelo, tipo }, total, titulos, comissoes, transmitir_automatico, credito_liberado, avisos }</code> (<code>comissoes</code>: quantas comissões com valor a nota gerou); 403 permissão; 404 empresa ou nota de origem/referenciada não liberada; 409 número repetido na série ou bloqueio de venda (<code>codigo: 'credito', motivos, pode_liberar, permissao</code>; com 031.08 ou supervisor, <code>pode_liberar: true</code> e grava de novo com <code>liberar_credito: true</code>; sem ela, 409 mesmo com <code>liberar_credito</code>); 422 lista completa dos problemas em <code>erros</code>. Nada é gravado em caso de erro.` */
	/* #swagger.parameters['body'] = { in: 'body', required: true, schema: { filial: 1, transacao: 5, serie: 2, destinatario: { tipo: 'C', codigo: 1200 }, forma_pagamento: 3, produtos: [{ produto: 50, quantidade: 2, valor_unitario: 10.5 }], transporte: { frete: 'C', volumes: { quantidade: 1, especie: 'CAIXA' } } } } */
	notaSaida.gravar(req, res);
});

/* Prévia e "Mais ações" da listagem (controllers/financeiro/faturamento_acoes.js) */
const acoes = require("../../controllers/financeiro/faturamento_acoes");
router.get('/:id/xml', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro'] */
	/* #swagger.description = 'Arquivo XML da NF-e, NFC-e ou NFS-e (xml_fatur) para baixar: só nota autorizada, denegada ou cancelada de série própria. ?tipo=cancelamento devolve o XML do cancelamento. Exige 033.20 (403 com o caminho); sem XML guardado, 422 com codigo xml_nao_guardado (use POST /faturamentos/:id/recuperar_xml).' */
	acoes.xml(req, res);
});
router.post('/:id/recuperar_xml', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro']
	   #swagger.description = `Recupera o XML da NF-e, NFC-e ou NFS-e que não está guardado no SAX: do SysNF ou do arquivo enviado (NF-e e NFC-e). O arquivo só é guardado
	   se for desta nota, com a assinatura íntegra e o conteúdo que a SEFAZ autorizou. Corpo { arquivo: texto do XML (opcional) }. 200 { gravado, origem
	   (guardado|arquivo|sysnf), protocolo, mensagem }; 404 ou 503 com codigo xml_nao_encontrado: só o arquivo resolve (xml_indisponivel na NFS-e); 409 nota sem autorização;
	   422 série de terceiros ou arquivo recusado (codigo arquivo_invalido). Exige 033.20.` */
	/* #swagger.parameters['body'] = { in: 'body', required: false, schema: { arquivo: '<nfeProc>...</nfeProc>' } } */
	acoes.recuperarXml(req, res);
});
router.get('/:id/resumo', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro'] */
	/* #swagger.description = 'Prévia da nota na listagem: cliente/fornecedor (nome conforme o parâmetro EXIBIR_NOME_CLI_FOR_GERENC), número, série, chave e situação da NF-e, empresa, transação, valores, principais itens, títulos gerados e pedidos de origem. Nota de empresa não liberada, de outro vendedor (sem 033.17) ou de fornecedor fora da lista do colaborador: 404.' */
	acoes.resumo(req, res);
});
router.get('/:id/email', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro']
	   #swagger.description = `Prévia do envio da nota por e-mail: { pode, impedimentos, tipo (nfe|nfce|nfse), documento, numero, serie, ambiente, participante, para (e-mails
	   sugeridos), destinatarios [{ papel, nome, emails, origem }], envio_anterior (data ou vazio), remetente, pdf (DANFE, DANFCE, DANFSE ou vazio quando vai só o XML), limites }.
	   Exige 033.20.` */
	acoes.emailPrevia(req, res);
});
router.post('/:id/email', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro'] */
	/* #swagger.description = 'Envia por e-mail a NF-e, NFC-e ou NFS-e autorizada: o XML e, se a empresa anexa o PDF e emite o documento pelo SysNF, o DANFE, DANFCE ou DANFSE. Sai pela conta de e-mail da empresa da nota e grava a data do envio com log. Corpo: { para: &quot;a@b.com; c@d.com&quot;, mensagem }. Resposta: { message, enviado_para, data_envio, pdf, aviso (quando o PDF não foi anexado) }. Exige 033.20 (403); dados inválidos, nota sem XML ou e-mail da empresa não configurado: 422; recusa do servidor de e-mail: 502.' */
	acoes.email(req, res);
});

router.post('/:id/whatsapp', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro'] */
	/* #swagger.description = 'Envia o XML da NF-e autorizada ao celular do cliente pelo XKEYchat da empresa da nota (fila de envios; o DANFE continua no SAX desktop). Corpo: { mensagem }. Exige 033.20 e 1032.03 (403); cliente com &quot;Não receber mensagens por WhatsApp&quot; ou XKEYchat inativo: 409; sem XML ou celular: 422.' */
	acoes.whatsapp(req, res);
});

router.get('/:id', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Financeiro'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Retorna uma nota de faturamento específica pelo código, com série e cliente associados embutidos no resultado. O campo observacoes (armazenado como blob) é decodificado para texto na resposta. Na nota de saída, cada item traz, quando houver, <code>rastreabilidade</code> { lote, quantidade, fabricacao, validade } (o rastro da NF-e gravado), <code>dados_veiculo</code> (o veículo novo gravado, com os campos de POST /faturamentos/saida) e <code>composicao</code> [{ seq, subproduto, descricao, quantidade, unidade }] (os componentes gravados com a nota).` */
    faturamentos.read(req, res);
});

/* Fotos do faturamento (aplicativo). Contrato em docs/faturamento_app_whatsapp.md */
router.get('/:id/fotos', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Financeiro'] */
    /* #swagger.description = 'Lista as fotos do faturamento: { fotos: [{ id, nome, data, usuario, tamanho, mime, url }] }.' */
    fotos.index(req, res);
});
router.post('/:id/fotos', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Financeiro'] */
    /* #swagger.description = 'Envia fotos do faturamento (multipart/form-data, um ou vários arquivos JPG/PNG de até 10 MB, até 20 por vez). Nota de entrada exige 032.01. Se algum arquivo for inválido, nenhum é gravado (422).' */
    fotos.enviar(req, res);
});
router.get('/:id/fotos/:foto/arquivo', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Financeiro'] */
    /* #swagger.description = 'Arquivo da foto (inline; ?download=1 para baixar).' */
    fotos.arquivo(req, res);
});
router.delete('/:id/fotos/:foto', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Financeiro'] */
    /* #swagger.description = 'Exclui a foto (registro e arquivo). Nota de entrada exige 032.01.' */
    fotos.remover(req, res);
});

/* Alterações do menu de contexto do desktop (controllers/financeiro/faturamento_alteracoes.js). A antiga alteração
   genérica PUT /faturamentos/:id (gravava qualquer campo sem permissão nem auditoria) foi retirada em 29/11/2026. */
const alt = require("../../controllers/financeiro/faturamento_alteracoes");
router.get('/:id/vendedores', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro'] */
	/* #swagger.description = 'Vendedores/compradores da nota (vend_nf) com a ordem, o principal e a comissão gerada, a pagar e já paga.' */
	alt.vendedores(req, res);
});
router.put('/:id/vendedores/:vendedor', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro'] */
	/* #swagger.description = 'Troca o vendedor/comprador da nota (vend_nf, comis_ger, comis_pgto e, se for o principal, cad_nf.VEND1 e as parcelas). Corpo: { novo }. Exige 033.06; 409 se a comissão dele já foi paga; 422 se o novo já está na nota.' */
	alt.alterarVendedor(req, res);
});
router.delete('/:id/vendedores/:vendedor', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro'] */
	/* #swagger.description = 'Exclui o vendedor/comprador da nota e redistribui a comissão dele entre os demais, proporcionalmente (a base também, com BASE_COMPART/BASE_PEDIDO_COMPART = D). O próximo vira o principal. Exige 033.13; 422 se for o único; 409 se alguma comissão da nota já foi paga.' */
	alt.excluirVendedor(req, res);
});
router.put('/:id/itens/:item/cfop', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro'] */
	/* #swagger.description = 'Altera o CFOP do item (e dos semelhantes: produtos do mesmo grupo de ST, ou todos os serviços) e remonta o CFOP da nota. Corpo: { tipo: P|S, cfop: &quot;5.102&quot;, similares }. Exige 033.15 (produto) ou 033.16 (serviço). 422 com a NF-e autorizada, denegada ou cancelada, ou CFOP incoerente com entrada/saída.' */
	alt.alterarCfop(req, res);
});
router.put('/:id/itens/:item/custo', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro'] */
	/* #swagger.description = 'Altera o custo médio e o último custo do item (produto: valor na unidade do item, gravado na unidade base; serviço). Corpo: { tipo: P|S, custo }. Exige 033.16; 422 com a NF-e autorizada, denegada ou cancelada.' */
	alt.alterarCusto(req, res);
});
router.get('/:id/dados', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro'] */
	/* #swagger.description = 'Campos de &quot;Alterar outros dados&quot; (observações, datas, dados adicionais, plano financeiro, centro de custo, volumes, pesos, endereço de entrega, projeto) com as travas e as permissões de cada um.' */
	alt.dados(req, res);
});
router.put('/:id/dados', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro'] */
	/* #swagger.description = 'Grava os campos alterados de &quot;Alterar outros dados&quot;. Observações exigem 033.10; data de saída/entrada 033.12 (move as datas dos movimentos e da comissão); data de emissão 033.42 e NF-e não autorizada; os demais 033.07 (endereço só sem NF-e transmitida). Nota cancelada ou com NF-e denegada/cancelada: 422. Empresa, transação, série e número continuam no SAX desktop.' */
	alt.alterarDados(req, res);
});
router.get('/:id/rastreamento', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro'] */
	/* #swagger.description = 'Código de rastreamento da nota (codigo_rastreamento) com as datas de coleta, previsão e entrega.' */
	alt.rastreamento(req, res);
});
router.put('/:id/rastreamento', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro'] */
	/* #swagger.description = 'Inclui ou altera o código de rastreamento. Corpo: { cod_rastreio, data_coleta, data_previsao, data_entrega, observacoes }. Exige 033.07.' */
	alt.alterarRastreamento(req, res);
});
router.get('/:id/avaliacao', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro'] */
	/* #swagger.description = 'Avaliação da nota (cad_nf.AVALIACAO, percentual, e OBS_AVALIACAO).' */
	alt.avaliacao(req, res);
});
router.put('/:id/avaliacao', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro'] */
	/* #swagger.description = 'Grava a avaliação da nota (&quot;Condição de recebimento&quot; no desktop). Corpo: { avaliacao: 0-100, obs_avaliacao }. Exige 033.07.' */
	alt.alterarAvaliacao(req, res);
});
router.put('/:id/chave', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro'] */
	/* #swagger.description = 'Grava a chave da NF-e (44 dígitos com o dígito verificador) de nota sem NF-e transmitida pelo SAX. Corpo: { chave_nfe }. Exige 033.07; 409 se a chave já está em outra nota.' */
	alt.alterarChave(req, res);
});

router.get('/:id/destino/:agrupamento', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro'] */
	/* #swagger.description = 'Destino das parcelas agrupadas da nota: os títulos gerados pelo agrupamento (AGRUP_ORIGEM) e as parcelas que entraram nele. Exige 102.07 (Recebimentos > Destino).' */
	alt.destino(req, res);
});

/* POST Faturamento */
router.post('/', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Financeiro'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Cria uma nova nota de faturamento (tabela faturamentos). Data de cadastro, hora de saída/entrada e situacao_nfe ('N') são preenchidas automaticamente.<br><br>
            Se cli_for = 'F' e codigo_cli_for for informado, os dados de endereço são copiados automaticamente do cadastro do fornecedor.<br><br>
            Se serie for informado, o próximo número de nota (ult_nf + 1) é calculado e gravado automaticamente em numero_nf, e o campo ult_nf da série é incrementado; se o corpo trouxer contas_pagar (array de parcelas), essas parcelas são criadas/atualizadas em contas a pagar vinculadas a esta nota, e parcelas antigas além da maior parcela enviada são removidas; se vendedor_id for informado, é gravado um vínculo em vend_nf.<br><br>
            Transação de compra de entrada atualiza, na mesma gravação, o custo médio, o último custo, a última compra, o fornecedor do produto e os preços por tabela, pelas regras da transação; os produtos recalculados voltam em <code>custos_atualizados</code> e o que pede conferência em <code>avisos</code>.<br><br>
            Item com <code>pedido</code> (<code>{ codigo, item }</code>) recebe um item de pedido de compra do fornecedor, em parte ou inteiro: o pedido recebe a baixa na mesma gravação e volta em <code>pedidos_compra</code>. Quantidade acima do saldo, ou do conferido no recebimento quando a transação confere a separação: 422. Preço diferente do pedido só avisa.<br><br>
            Transação de cliente (devolução de venda e retornos): envie <code>cli_for: 'C'</code> e, em <code>nota_devolvida</code>, a nota de saída que está voltando (obrigatória quando a transação exige a nota de origem). A quantidade não pode passar do saldo a devolver, os impostos são os da nota de origem e, conforme a transação, a nota gera crédito ou débito (<code>credito_cliente</code>) ou contas a receber (<code>contas_receber</code>).<br><br>
            Transação de entrada que aceita serviços: envie <code>servicos</code>, com produtos ou sozinhos. O serviço também pode receber um serviço de pedido de compra (<code>pedido</code>), com as mesmas regras do item. Os impostos saem da regra ou do que for digitado em <code>tributos</code> (exige 033.19). O imposto retido só sai do total e das parcelas quando marcado em <code>retencoes</code>. A resposta traz <code>servicos_gravados</code>.<br><br>
            NFS-e importada: envie <code>importacao_nfse</code> com o XML e marque com <code>tributos_xml</code> o serviço que leva os impostos dele (dispensa 033.19). NFS-e já lançada na mesma empresa: 409.<br><br>
            Chave da NF-e já lançada na mesma empresa: 409 com <code>campo: chave_nfe</code>.` */
        /* #swagger.parameters['servicos'] = { in: 'body', type: 'array', description: 'Serviços da nota de entrada de fornecedor (opcional). quantidade, valor_unitario e desconto com até 2 casas; cfop com 4 dígitos começando com 1, 2 ou 3; complemento com até 255 caracteres; natureza_credito (03, 05, 06, 07, 13, 14 ou 15) só vale quando a transação pede a natureza da base de crédito. tributos (opcional): iss (aliquota, reter, percentual_base) e pis_cofins (cst_pis, aliquota_pis, cst_cofins, aliquota_cofins, aliquota_csll, reter) e ibscbs (o mesmo formato do ibscbs dos itens). tributos_xml (opcional): true usa os impostos da NFS-e enviada em importacao_nfse.', example: [{ servico: 8, quantidade: 1, valor_unitario: 2400.0, desconto: 0, complemento: 'Competência 12/2026', cfop: '1933', natureza_credito: '03', pedido: { codigo: 1201, item: 1 } }] } */
        /* #swagger.parameters['importacao_nfse'] = { in: 'body', type: 'object', description: 'NFS-e do prestador importada na nota (opcional). xml é o arquivo conferido em POST /faturamentos/entrada/xml; confirmar_destinatario = true aceita a nota emitida para outro tomador.', example: { xml: '<NFSe>...</NFSe>', confirmar_destinatario: false } } */
        /* #swagger.parameters['retencoes'] = { in: 'body', type: 'object', description: 'Retenções dos serviços (opcional). subtrair = S desconta o valor do total e das parcelas (csll vale para PIS, COFINS e CSLL). valor, em inss e irrf, é o retido na nota; sem ele, vale a alíquota dos parâmetros.', example: { iss: { subtrair: 'S' }, inss: { valor: 264.0, subtrair: 'S' }, irrf: { valor: 36.0, subtrair: 'N' }, csll: { subtrair: 'S' } } } */
        /* #swagger.parameters['contas_pagar'] = { in: 'body', type: 'array', description: 'Lista opcional de parcelas de contas a pagar a gerar vinculadas à nota (campo chave_mvto preenchido automaticamente com o código da nota). Cada item aceita os campos do model de contas a pagar, com juros, desconto e parcial assumindo 0/0/N quando omitidos. historico é o texto do título; na nota de cliente, sem ele, valem as observações da nota. Na nota de cliente viram contas a receber, com tipo_recebimento (padrão: o do cliente). rateio (opcional) divide a parcela por plano financeiro, centro de custo, projeto e atividade: a soma tem de ser o valor da parcela; exige 115.21 (pagar) ou 102.33 (receber).', example: [{ parcela: 1, valor: 500.0, vencimento: '2026-08-15', documento: 'NF-', rateio: [{ plano: 13, centro: 2, valor: 500.0 }] }] } */
        /* #swagger.parameters['vendedor_id'] = { in: 'body', type: 'integer', description: 'Código do vendedor. Se informado, gera automaticamente um registro em vend_nf vinculando o vendedor a esta nota.', example: 12 } */
        /* #swagger.parameters['data_emissao'] = { in: 'body', type: 'string', description: 'Data de emissão da nota do fornecedor (opcional; padrão: hoje), até hoje e até a data de entrada. Diferente de hoje, exige 032.02 na nota de entrada.', example: '2026-12-19' } */
        /* #swagger.parameters['dt_saida_entrada'] = { in: 'body', type: 'string', description: 'Data de entrada (opcional; padrão: hoje), da data de emissão até hoje. Diferente de hoje, exige 032.03 na nota de entrada.', example: '2026-12-22' } */
        /* #swagger.parameters['chave_nfe'] = { in: 'body', type: 'string', description: 'Chave da NF-e do fornecedor (opcional), 44 dígitos, só em série de terceiros. O modelo e o número precisam ser os da nota.', example: '35261211222333000181550010000015321123456780' } */
        /* #swagger.parameters['atualizar_custo_medio'] = { in: 'body', type: 'string', description: 'S ou N: resposta da pergunta de atualizar o custo médio, quando a transação pergunta. Sem o campo, atualiza.', example: 'S' } */
        /* #swagger.parameters['itens'] = { in: 'body', type: 'array', description: 'Itens da nota. pedido (opcional) liga o item ao pedido de compra: codigo do pedido e sequência do item nele. item_origem (opcional): número do item na nota de nota_devolvida. ordem_compra e item_ordem_compra (opcionais): ordem de compra informada no XML da NF-e. complemento (até 255 caracteres) e observacoes (até 2000) do item. ibscbs (opcional; exige 033.19 ou transação de impostos digitados): cst, classificacao (código de 6 dígitos), ibs_estadual, ibs_municipal e cbs (cada um com aliquota, reducao, diferimento e devolucao S ou N) e regular (cst, classificacao e as três alíquotas); vale no lugar da regra de IBS/CBS, e as listas estão em GET /fiscal/impostos/ibscbs.', example: [{ produto_id: 1, quantidade: 10, valor_unitario: 36.9, valor_desconto: 0, unidade: 'SC', pedido: { codigo: 1201, item: 1 }, ordem_compra: 'OC-778', item_ordem_compra: 3 }] } */
        /* #swagger.parameters['nota_devolvida'] = { in: 'body', type: 'integer', description: 'Código da nota de saída devolvida ou que retorna (só com cli_for = C). Itens e saldo em GET /faturamentos/entrada/devolucao/:nota.', example: 99389 } */
        /* #swagger.parameters['atualizar_situacao_pedido'] = { in: 'body', type: 'string', description: 'S ou N: resposta da pergunta de atualizar a situação do pedido, quando a transação pergunta. Sem o campo, atualiza.', example: 'S' } */
        /* #swagger.parameters['valor_outras_despesas'] = { in: 'body', type: 'number', description: 'Outras despesas acessórias da nota (opcional): somam no total da nota e são repartidas entre os itens pelo líquido de cada um.', example: 50.0 } */
        /* #swagger.parameters['composicao_despesas'] = { in: 'body', type: 'array', description: 'Composição das outras despesas (opcional): despesas ativas de GET /composicao_despesa com o valor de cada uma; a soma tem de bater com valor_outras_despesas. As aduaneiras somam na despesa aduaneira e as de IOF no IOF da nota.', example: [{ despesa: 1, valor: 30.0 }, { despesa: 3, valor: 20.0 }] } */
    faturamentos.create(req, res);
});

/* DELETE Faturamento */
router.delete('/:id', verificarjwt, async (req, res) => {
        /* #swagger.tags = ['Financeiro'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Exclui uma ou mais notas de faturamento (códigos separados por vírgula em :id), tudo ou nada: junto com a nota saem os itens (com o estoque devolvido), tributos, vendedores, rejeições da NF-e, fotos, envios do WhatsApp e os títulos em aberto que ela gerou. A nota de compra que atualizou o custo dos produtos volta o custo e os preços de antes.<br><br>
            O pedido (de venda ou de compra) ligado à nota volta a ter o saldo, a separação ou conferência, os lotes e a situação de antes.<br><br>
            Permissões: 033.09 (Excluir - Entrada) ou 033.04 (Excluir - Saída) e, para nota lançada antes de um balanço encerrado, 033.43 (403 com o caminho).<br>
            Nota com NF-e transmitida/autorizada/cancelada, título pago ou com baixa, serviços, lotes, comissões, custo médio alterado depois da nota, SPED, guia GNRE transmitida ou integrações bloqueia a exclusão: 409 com <code>bloqueados</code> (uma linha por nota com os motivos) e nenhuma nota é excluída.<br>
            Com o armazém (WMS) ligado, o endereçamento das notas volta aos endereços na mesma transação; <code>avisos</code> (quando houver) traz o que foi desfeito e o que não pôde ser baixado do endereço.<br><br>
            <b>Exemplo</b>: <code>DELETE /faturamentos/12,13,14</code>` */
    faturamentos.delete(req, res);
});

/* GET prévia do cancelamento do faturamento */
router.get('/:id/cancelar', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Financeiro'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Prévia do cancelamento de um faturamento de saída, sem gravar: documento eletrônico (<code>eletronico</code>: tipo, situação e se a empresa o emite pelo SysNF), <code>orgao</code> (<code>sysnf</code> cancela no órgão pelo SysNF, <code>nenhuma</code> nota sem documento eletrônico, <code>ja_cancelada</code> já cancelada no órgão), <code>ignorada</code> (a nota já está cancelada) e, com <code>cancela</code> = false, os <code>motivos</code> (nota de entrada, não transmitida, autorizada fora do SysNF, título pago, comissão paga, balanço encerrado...). Exige 033.03 (Cancelar - Saída).` */
        /* #swagger.responses[200] = { description: 'Prévia.', schema: { codigo: 501, numero: 15, serie: 'NF', filial: 1, documento: 'NF-000000015', total: 150.5, emissao: '2026-12-20', eletronico: { tipo: 'nfe', nome: 'NF-e', situacao: 'A', sysnf: true }, ignorada: false, cancela: true, orgao: 'sysnf', motivos: [], justificativa: { minimo: 15, maximo: 255 } } } */
        /* #swagger.responses[403] = { description: 'Sem a permissão 033.03 (mensagem com o caminho).' } */
        /* #swagger.responses[404] = { description: 'Faturamento não encontrado ou não visível ao usuário.' } */
    faturamentos.previaCancelar(req, res);
});

/* POST cancelar o faturamento */
router.post('/:id/cancelar', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Financeiro'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Cancela um faturamento de saída, como o desktop: a nota eletrônica autorizada é cancelada no órgão pelo SysNF (sem o SysNF, cancele no SAX desktop) e, no SAX, numa transação, o estoque volta (os itens ficam na nota, cancelados), o pedido recebe de volta o que a nota levou, os títulos em aberto saem (o da parcela do contrato e o título recebido da ordem de recebimentos só são desligados), comissões não pagas, notas referenciadas e o crédito do cliente da nota saem, a nota sai da ordem de faturamento e fica cancelada com a data, a justificativa e quem cancelou. Com o armazém (WMS) ligado, o endereçamento da nota volta aos endereços na mesma transação (aviso em <code>avisos</code>). Nota já cancelada: nada muda. Exige 033.03 (Cancelar - Saída).` */
        /* #swagger.parameters['body'] = { in: 'body', schema: { justificativa: 'Nota emitida com o valor errado' }, description: '<code>justificativa</code> de 15 a 255 caracteres (obrigatória).' } */
        /* #swagger.responses[200] = { description: 'Cancelado.', schema: { codigo: 501, documento: 'NF-000000015', situacao: 'cancelada', orgao: { documento: 'NF-e', situacao: 'C' }, avisos: [], message: 'Faturamento NF-000000015 cancelado.' } } */
        /* #swagger.responses[403] = { description: 'Sem a permissão 033.03.' } */
        /* #swagger.responses[404] = { description: 'Faturamento não encontrado.' } */
        /* #swagger.responses[409] = { description: 'A nota não pode ser cancelada pelo SAX Web (motivos).' } */
        /* #swagger.responses[422] = { description: 'Justificativa ausente ou fora do tamanho, ou o órgão recusou o cancelamento.' } */
        /* #swagger.responses[502] = { description: 'O SysNF não respondeu.' } */
    faturamentos.cancelar(req, res);
});

/* POST Transmitir */
router.post('/transmitir', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Financeiro'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Solicita a transmissão da nota fiscal eletrônica para o sistema legado SAX. Encaminha todo o corpo da requisição (mais um token de autenticação interno, adicionado automaticamente a partir de API_TOKEN) via POST para o endpoint legado <code>/sax/transmitirNotaFiscal</code> (host/porta definidos em API_HOST/API_PORT) e retorna a resposta recebida dele. Exige a permissão 033.20 (Nota Fiscal Eletrônica (NF-e)); sem ela responde 403 com o caminho.<br><br>
            <b>Importante:</b> os campos aceitos no corpo dependem inteiramente do contrato do endpoint legado — este controller apenas repassa o payload recebido, sem validar ou transformar campos específicos.` */
    faturamentos.transmitir(req, res);
});

module.exports = router;
