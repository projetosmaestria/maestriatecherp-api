const Op = require('sequelize').Op;
const Sequelize = require('sequelize');
const TipoReceb = require('../../models/financeiro/tipo_recebimento');
const helper = require('../../utils/helper.util');
const { compilar, sqlComValores, ErroFiltro } = require('../../utils/filtro_avancado');
const colunasGrid = require('../../utils/colunas_grid');
const filtrosTipo = require('./tipo_recebimento_filtros');
const auditoria = require('../../utils/auditoria');
const { emUso, referenciaBloqueada, PRINCIPAL } = require('../../utils/usos');
const ClienteTiposRecebimento = require('../../models/geral/cliente_tipos_recebimento');
const Empresa = require('../../models/parametro/empresa');
const ContasMovimento = require('../../models/financeiro/contas_movimento');
const PlanoFinanc = require('../../models/financeiro/plano_financeiro');
const CentroCusto = require('../../models/financeiro/centro_custo');
const bancoEmpresa = require('../../utils/banco_empresa');
const projuris = require('../../utils/projuris_campo');
const nextop = require('../../utils/nextop_campo');
const linkCampo = require('../../utils/xkey_pagamentos_campo');
const bbpayCampo = require('../../utils/bbpay_campo');

// Cadastros > Colaboradores > Configurar Permissões > Aba Financeiro > Cadastros > 101 - Tipos de pagamento/recebimento
const PERMISSAO_NOVO = '101.02';
const PERMISSAO_ALTERAR = '101.03';
const PERMISSAO_EXCLUIR = '101.04';
const CAMINHO_PERMISSAO = 'Cadastros &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Financeiro &gt; Cadastros &gt; 101 - Tipos de pagamento/recebimento';

const FINANCEIRO = bancoEmpresa.banco('financeiro');

// Nomes da filial e das contas para a grid e a tela (sem chave estrangeira: o desktop grava 0 para "sem conta")
const EXTRAS = () => [
	[Sequelize.literal(`(SELECT e.NOME_REDUZ FROM ${PRINCIPAL}.empresas e WHERE e.FILIAL = tip_rece.FILIAL)`), 'nome_filial'],
	[Sequelize.literal(`(SELECT c.NOME FROM ${FINANCEIRO}.ct_mvto c WHERE c.CODIGO = tip_rece.CONTA)`), 'nome_conta'],
];
const MOMENTOS = ['juros', 'multa', 'desconto'];
const EXTRAS_DETALHE = () => [
	...EXTRAS(),
	[Sequelize.literal(`(SELECT c.NOME FROM ${FINANCEIRO}.ct_mvto c WHERE c.CODIGO = tip_rece.CONTA_DINHEIRO)`), 'nome_conta_dinheiro'],
	[Sequelize.literal(`(SELECT c.NOME FROM ${FINANCEIRO}.ct_mvto c WHERE c.CODIGO = tip_rece.CONTA_CARTAO)`), 'nome_conta_cartao'],
	...MOMENTOS.flatMap((m) => {
		const M = m.toUpperCase();
		return [
			[Sequelize.literal(`(SELECT p.NOME FROM ${PRINCIPAL}.plano_financeiro p WHERE p.CODIGO = tip_rece.PLANO_FINANCEIRO_${M}_ID)`), `nome_plano_financeiro_${m}`],
			[Sequelize.literal(`(SELECT cc.NOME FROM ${PRINCIPAL}.centro_custo cc WHERE cc.CODIGO = tip_rece.CENTRO_CUSTO_${M}_ID)`), `nome_centro_custo_${m}`],
			[Sequelize.literal(`(SELECT t.NOME FROM ${FINANCEIRO}.tip_rece t WHERE t.CODIGO = tip_rece.TIPO_PAGAMENTO_${M}_ID)`), `nome_tipo_pagamento_${m}`],
			[Sequelize.literal(`(SELECT c.NOME FROM ${FINANCEIRO}.ct_mvto c WHERE c.CODIGO = tip_rece.CONTA_CORRENTE_${M}_ID)`), `nome_conta_corrente_${m}`],
		];
	}),
];

const ORDENACOES = {
	codigo: 'codigo', nome: 'nome', filial: 'filial', conta: 'conta', ativo: 'ativo', juros: 'juros', multa: 'multa',
	tipo_juros: 'tipo_juros', data_cadastro: 'data_cadastro',
	nome_filial: Sequelize.literal('nome_filial'), nome_conta: Sequelize.literal('nome_conta'),
};
const ESPECIES = ['dinheiro', 'cheque', 'cartao', 'cobranca'];
const SIM_NAO = ['dinheiro', 'cheque', 'cartao', 'cobranca', 'movimento_conta', 'usa_pag_rec_antecipado', 'considerar_apenas_dias_uteis', 'no_site', 'integracao_forca_vendas'];
// Formas de pagamento da NF-e (tPag)
const FORMAS_XML = {
	'01': 'Dinheiro', '02': 'Cheque', '03': 'Cartão de crédito', '04': 'Cartão de débito', '05': 'Crédito loja',
	'10': 'Vale alimentação', '11': 'Vale refeição', '12': 'Vale presente', '13': 'Vale combustível', '14': 'Duplicata mercantil',
	'15': 'Boleto bancário', '16': 'Depósito bancário', '17': 'PIX', '18': 'Transferência bancária', '19': 'Programa de fidelidade',
	'90': 'Sem pagamento', '99': 'Outros',
};

// Onde o tipo é usado: com algum desses vínculos ele não é excluído (o caminho é inativar).
// Primeiro os lançamentos financeiros, depois os cadastros e as integrações. Uma tabela por item: tabela ou coluna
// que não existe na base do cliente é ignorada pelo emUso e não pode levar junto a contagem das outras.
// mv_caixa.TIPO_RECEBIMENTO não entra: é a espécie (enum D, T, X...), não o código do tipo.
const contar = (tabela, colunas) => `SELECT COUNT(*) qtd FROM ${tabela} WHERE ${colunas.map((coluna) => `${coluna} = :codigo`).join(' OR ')}`;
const INTEGRACOES = [
	['integracao_anymarket', ['TIPO_RECEBIMENTO_PEDIDO_ID'], 'AnyMarket'],
	['integracao_cliente_correio_api', ['TIPO_RECEBIMENTO_ID'], 'Correios'],
	['integracao_commerceplus', ['TIPO_RECEBIMENTO_PEDIDO_ID', 'TIPO_RECEBIMEN_CARTAO_PEDIDO_ID'], 'Commerce Plus'],
	['integracao_distribuidor', ['TIPO_RECEBIMENTO_PADRAO_ID'], 'API Distribuidor'],
	['integracao_distribuidor_pagamento', ['TIPO_RECEBIMENTO_ID'], 'API Distribuidor'],
	['integracao_increazy', ['TIPO_RECEBIMENTO_CREDITO_ORCAMENTO_ID'], 'MaestriaTech Pagamentos'],
	['integracao_integracommerce', ['TIPO_RECEBIMENTO_ID'], 'Integra Commerce'],
	['tipo_recebimento_sax_integracom', ['TIPO_RECEBIMENTO_ID'], 'Integra Commerce'],
	['integracao_lojaintegrada', ['TIPO_RECEBIMENTO_PEDIDO_ID'], 'Loja Integrada'],
	['integracao_magento2', ['TIPO_RECEBIMENTO_PEDIDO_ID'], 'Magento'],
	['integracao_plug4market', ['TIPO_RECEBIMENTO_PEDIDO_ID'], 'Plug4Market'],
	['vendedores_sax_plug4market', ['TIPO_RECEBIMENTO_ID'], 'Plug4Market'],
	['integracao_poscontrole', ['TIPO_RECEBIMENTO_ID'], 'POS Controle'],
	['integracao_rtsolution', ['TIPO_RECEBIMENTO_PADRAO_ID'], 'RT Solution'],
	['integracao_sisecommerce', ['TIPO_RECEBIMENTO_PEDIDO_ID'], 'SIS E-commerce'],
	['integracao_skyhub', ['TIPO_RECEBIMENTO_ID'], 'SkyHub'],
	['integracao_tray', ['TIPO_RECEBIMENTO_ID'], 'Tray'],
	['integracao_vtex', ['TIPO_RECEBIMENTO_PEDIDO_ID'], 'VTEX'],
	['vendedores_sax_vtex', ['TIPO_RECEBIMENTO_ID'], 'VTEX'],
	['integracao_wapstore', ['TIPO_RECEBIMENTO_ID'], 'Wapstore'],
	['tipo_recebimento_sax_wapstore', ['TIPO_RECEBIMENTO_ID'], 'Wapstore'],
	['meio_pagamento_precode', ['TIPO_RECEBIMENTO_ID'], 'Precode'],
	['conciliacao_financeiro_marketplace', ['TIPO_PAGAMENTO_CANC_LOJA_ID', 'TIPO_PAGAMENTO_COMISSAO_ID', 'TIPO_PAGAMENTO_DESCONTO_ID', 'TIPO_PAGAMENTO_DEVOLUCAO_ID', 'TIPO_PAGAMENTO_FRETE_ID', 'TIPO_PAGAMENTO_RESSARCIMEN_ID', 'TIPO_PAGAMENTO_RESS_COMISSAO_ID', 'TIPO_PAGAMENTO_TARIFAS_ID'], 'conciliação de marketplace'],
	['tipo_lancamento_comis_marketplace', ['TIPO_PAGAMENTO_ID'], 'comissão de marketplace'],
];
const USOS = () => [
	{ nome: 'conta(s) a pagar', sql: contar(`${FINANCEIRO}.ct_pagar`, ['TIPO_PAGAMENTO']) },
	{ nome: 'conta(s) a receber', sql: contar(`${FINANCEIRO}.ct_receb`, ['TIPO_RECEBIMENTO']) },
	{ nome: 'cobrança(s) Pix de conta a receber', sql: contar(`${FINANCEIRO}.conta_receber_pix`, ['PIX_TIPO_RECEBIMENTO_ID']) },
	{ nome: 'antecipação(ões) de cartão', sql: contar(`${FINANCEIRO}.antec_cartao`, ['TIPO_PAG', 'TIPO_PAGAMENTO_DESMEMBRAMENTO']) },
	{ nome: 'parcela(s) de locação', sql: contar(`${PRINCIPAL}.ordens_locacao_parcelas`, ['TIPO_RECEBIMENTO_ID']) },
	{ nome: 'ordem(ns) de chamada de capital do Shopping', sql: contar(`${PRINCIPAL}.shp_ordens_chamadacap`, ['ID_TIPRECE']) },
	{ nome: 'comissão(ões) de nota', sql: contar(`${PRINCIPAL}.comis_nf`, ['TIPO_RECEBIMENTO_ID']) },
	{ nome: 'contrato(s)', sql: contar(`${PRINCIPAL}.contratos`, ['TIPO_RECEB']) },
	{ nome: 'taxa(s) de forma de pagamento', sql: contar('tiporec_fpgto', ['TIPO_REC']) },
	{ nome: 'cliente(s) com o tipo liberado', sql: contar('cliente_tipos_recebimento', ['TIPO_RECEBIMENTO_ID']) },
	{ nome: 'cliente(s) com o tipo padrão', sql: contar('cad_clie', ['TIPO_REC', 'TIPO_RECEBIMENTO_PADRAO_ID']) },
	{ nome: 'prospect(s)', sql: contar('cad_clie_prospect', ['TIPO_REC']) },
	{ nome: 'fornecedor(es)', sql: contar('cad_forn', ['TIPO_PGTO_COMPRA_AUTOMATICA_ID', 'TIPO_PAGAMENTO_SPLIT_ID', 'TIPO_PAGTO_PEDIDO_DROPSHIP_ID']) },
	{ nome: 'vendedor(es)', sql: contar('cad_vend', ['TIPO_RECEBIMENTO_SKYHUB_ID', 'TIPRECE_PRECODE_ID']) },
	{ nome: 'texto(s) de extrato bancário', sql: contar('cad_extratobanco_texto', ['TIPO_RECEBIMENTO_ID']) },
	{ nome: 'tipo(s) de recebimento do Mercos por filial', sql: contar('tipo_recebimento_mercos_filial', ['TIPO_RECEBIMENTO_ID']) },
	{ nome: 'tipo(s) de recebimento do Mercos', sql: contar('tipo_recebimento_mercos_ids', ['TIPO_RECEBIMENTO_ID']) },
	{ nome: 'condição(ões) de orçamento', sql: contar(`${PRINCIPAL}.condicoes_orcamento`, ['TIPO_RECEBIMENTO']) },
	{ nome: 'parcela(s) de condição de orçamento (produtos)', sql: contar(`${PRINCIPAL}.parcela_produto_condicoes_orca`, ['TIPO_RECEBIMENTO']) },
	{ nome: 'parcela(s) de condição de orçamento (serviços)', sql: contar(`${PRINCIPAL}.parcela_servico_condicoes_orca`, ['TIPO_RECEBIMENTO']) },
	{ nome: 'parcela(s) de serviço de orçamento', sql: contar(`${PRINCIPAL}.parcela_servico_orcamento`, ['TIPO_RECEBIMENTO_ID']) },
	{ nome: 'parcela(s) de previsão de viagem', sql: contar(`${PRINCIPAL}.parcela_previsao_viagem_orcamento`, ['TIPO_RECEBIMENTO_ID']) },
	{ nome: 'tipo(s) de condição de parcela', sql: contar(`${PRINCIPAL}.tipo_condicao_parcela_orcamento`, ['Id_TipoReceb']) },
	{ nome: 'parâmetro(s) de compra', sql: contar(`${PRINCIPAL}.par_comp`, ['TIPO_RECEB']) },
	{ nome: 'parâmetro(s) de orçamento', sql: contar(`${PRINCIPAL}.par_orca`, ['TIPO_RECEB']) },
	{ nome: 'parâmetro(s) do sistema (ticket de pesagem)', sql: contar(`${PRINCIPAL}.parametros`, ['TIPO_RECEBIMENTO_TIKET_PESAGEM']) },
	{ nome: 'cobrança(s) automática(s)', sql: contar(`${PRINCIPAL}.parametros_cobranca_automatica_tipo_recebimento`, ['TIPO_RECEBIMENTO_ID']) },
	{ nome: 'empresa(s) (integrações Magento, MKX ou Precode)', sql: contar(`${PRINCIPAL}.empresas`, ['TIPO_RECEBIMENTO_MAGENTO_ID', 'TIPO_RECEBIMENTO_MKX_ID', 'TIPO_RECEBIMENTO_PRECODE_ID']) },
	{ nome: 'conta(s) movimento (conciliadora de cartão)', sql: contar(`${FINANCEIRO}.ct_mvto`, ['TIPO_PAGAMENTO_CONCILIADORA_ID']) },
	{ nome: 'split(s) de fornecedor', sql: contar(`${FINANCEIRO}.tipo_recebimento_forneced_split`, ['TIPO_RECEBIMENTO_ID']) },
	{ nome: 'fornecedor(es) do rateio no banco', sql: contar(`${FINANCEIRO}.tipo_recebimento_rateio`, ['TIPO_RECEBIMENTO_ID']) },
	{ nome: 'outro(s) tipo(s) de pagamento (juros, multa ou desconto)', sql: `SELECT COUNT(*) qtd FROM ${FINANCEIRO}.tip_rece WHERE CODIGO <> :codigo AND (TIPO_PAGAMENTO_JUROS_ID = :codigo OR TIPO_PAGAMENTO_MULTA_ID = :codigo OR TIPO_PAGAMENTO_DESCONTO_ID = :codigo)` },
	...INTEGRACOES.map(([tabela, colunas, nome]) => ({ nome: `configuração(ões) da integração ${nome}`, sql: contar(`${PRINCIPAL}.${tabela}`, colunas) })),
];

// Auditoria: rótulos iguais aos da tela
const ROTULOS = {
	nome: 'Nome', filial: 'Filial', conta: 'Conta movimento', ativo: 'Situação',
	dinheiro: 'Dinheiro', cheque: 'Cheque', cartao: 'Cartão', cobranca: 'Cobrança (boleto)',
	conta_dinheiro: 'Conta para dinheiro', conta_cartao: 'Conta para cartão',
	tipo_juros: 'Tipo de juros', juros: '% de juros ao dia', multa: '% de multa', dias_multa: 'Dias para multa',
	acrescimo: 'Acréscimo (R$)', tarifa_bancaria: 'Tarifa bancária (R$)',
	movimento_conta: 'Movimenta a conta', usa_pag_rec_antecipado: 'Usa pagamento/recebimento antecipado',
	considerar_apenas_dias_uteis: 'Vencimento só em dias úteis', dias_para_compensacao: 'Dias para compensação',
	tipo_dias_compensacao: 'Contagem dos dias de compensação', no_site: 'Disponível no site',
	integracao_forca_vendas: 'Integração com força de vendas', codigo_externo: 'Código externo',
	tipo_recebimento_xml: 'Forma de pagamento na NF-e', projuris_id: projuris.ROTULO, especie_nextop: nextop.ROTULO, ...linkCampo.ROTULOS, ...bbpayCampo.ROTULOS,
	...Object.fromEntries(MOMENTOS.flatMap((m) => [
		[`plano_financeiro_${m}_id`, `Plano financeiro (${m})`],
		[`centro_custo_${m}_id`, `Centro de custo (${m})`],
		[`tipo_pagamento_${m}_id`, `Tipo de pagamento (${m})`],
		[`conta_corrente_${m}_id`, `Conta movimento (${m})`],
	])),
};
const LOG = { tabela: 'tip_rece', entidade: 'Tipo de pagamento/recebimento', rotulos: ROTULOS };

function semPermissao(res, acao, funcao) {
	return res.status(403).json({
		message: `Você não tem permissão para ${acao} tipos de pagamento/recebimento.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHO_PERMISSAO} &gt; Marcar ${funcao}</small>`
	});
}

const hoje = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'America/Sao_Paulo' });

// Registro legível para o log: códigos com o nome ao lado e marcações por extenso
function paraLog(tipo) {
	const t = { ...tipo.get({ plain: true }) };
	const comNome = (campo, nome) => {
		if (!Number(t[campo])) t[campo] = '';
		else if (t[nome]) t[campo] = `${t[campo]} - ${t[nome]}`;
	};
	comNome('filial', 'nome_filial');
	comNome('conta', 'nome_conta');
	comNome('conta_dinheiro', 'nome_conta_dinheiro');
	comNome('conta_cartao', 'nome_conta_cartao');
	MOMENTOS.forEach((m) => {
		comNome(`plano_financeiro_${m}_id`, `nome_plano_financeiro_${m}`);
		comNome(`centro_custo_${m}_id`, `nome_centro_custo_${m}`);
		comNome(`tipo_pagamento_${m}_id`, `nome_tipo_pagamento_${m}`);
		comNome(`conta_corrente_${m}_id`, `nome_conta_corrente_${m}`);
	});
	Object.keys(t).filter((k) => k.startsWith('nome_')).forEach((k) => delete t[k]);
	t.ativo = t.ativo === 'N' ? 'Inativo' : 'Ativo';
	t.tipo_juros = t.tipo_juros === 'C' ? 'Capitalizado' : 'Simples';
	t.tipo_dias_compensacao = t.tipo_dias_compensacao === 'C' ? 'Corridos' : 'Úteis';
	if (FORMAS_XML[t.tipo_recebimento_xml]) t.tipo_recebimento_xml = `${t.tipo_recebimento_xml} - ${FORMAS_XML[t.tipo_recebimento_xml]}`;
	['juros', 'multa'].forEach((c) => (t[c] = Number(t[c] || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 4 })));
	['acrescimo', 'tarifa_bancaria'].forEach((c) => (t[c] = Number(t[c] || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2 })));
	return t;
}

const detalhar = (codigo) => TipoReceb.findOne({ where: { codigo }, attributes: { include: EXTRAS_DETALHE() } });
// Tipo de pagamento do ProJuris (BOLETO, PIX...; aba ProJuris do desktop): fora do model, ver utils/projuris_campo.js
const lerProjuris = (codigo) => projuris.ler(TipoReceb.sequelize, `${FINANCEIRO}.tip_rece`, 'CODIGO', codigo);
const gravarProjuris = (codigo, valor) => projuris.gravar(TipoReceb.sequelize, `${FINANCEIRO}.tip_rece`, 'CODIGO', codigo, valor);
// Espécie na Nextop (monitoramento do caixa): fora do model, ver utils/nextop_campo.js
const lerNextop = (codigo) => nextop.ler(TipoReceb.sequelize, `${FINANCEIRO}.tip_rece`, 'CODIGO', codigo);
const gravarNextop = (codigo, valor) => nextop.gravar(TipoReceb.sequelize, `${FINANCEIRO}.tip_rece`, 'CODIGO', codigo, valor);

function numero(valor) {
	if (valor === null || valor === undefined || valor === '') return 0;
	const n = Number(String(valor).replace(',', '.'));
	return Number.isFinite(n) ? n : NaN;
}

async function existe(model, codigo) {
	return !!(await model.count({ where: { codigo } }));
}

async function montarDados(body, codigoAtual = null) {
	const problemas = [];
	const dados = {};

	// Gravado como o usuário digitou (sem maiúsculas forçadas)
	dados.nome = String(body.nome || '').trim();
	if (!dados.nome) problemas.push('Informe o nome');
	else if (dados.nome.length > 50) problemas.push('O nome deve ter até 50 caracteres');

	dados.filial = parseInt(helper.verificarDecodificarPk(body.filial), 10) || 0;
	if (!dados.filial) problemas.push('Informe a filial');
	else if (!(await Empresa.count({ where: { codigo: dados.filial } }))) problemas.push(`Filial ${dados.filial} não encontrada`);

	if (dados.nome && dados.filial) {
		// Os repetidos que já existem ficam; não se cadastra outro igual na mesma filial (sem diferenciar maiúsculas)
		const where = { [Op.and]: [Sequelize.where(Sequelize.fn('UPPER', Sequelize.fn('TRIM', Sequelize.col('NOME'))), dados.nome.toUpperCase())], filial: dados.filial };
		if (codigoAtual) where.codigo = { [Op.ne]: codigoAtual };
		if (await TipoReceb.count({ where })) problemas.push('Já existe um tipo de pagamento/recebimento com este nome nesta filial');
	}

	// Contas movimento: a principal é obrigatória; as de dinheiro/cartão usam 0 para "sem conta", como o desktop
	dados.conta = parseInt(body.conta, 10) || 0;
	if (!dados.conta) problemas.push('Informe a conta movimento');
	else if (!(await existe(ContasMovimento, dados.conta))) problemas.push(`Conta movimento ${dados.conta} não encontrada`);
	for (const [campo, rotulo] of [['conta_dinheiro', 'Conta para dinheiro'], ['conta_cartao', 'Conta para cartão']]) {
		dados[campo] = parseInt(body[campo], 10) || 0;
		if (dados[campo] && !(await existe(ContasMovimento, dados[campo]))) problemas.push(`${rotulo}: conta ${dados[campo]} não encontrada`);
	}

	SIM_NAO.forEach((campo) => (dados[campo] = body[campo] === 'S' ? 'S' : 'N'));
	dados.ativo = body.ativo === 'N' ? 'N' : 'S';
	dados.tipo_juros = body.tipo_juros === 'C' ? 'C' : 'S';
	dados.tipo_dias_compensacao = body.tipo_dias_compensacao === 'C' ? 'C' : 'U';

	for (const [campo, rotulo, maximo] of [['juros', '% de juros ao dia', 9.9999], ['multa', '% de multa', 9.9999], ['acrescimo', 'Acréscimo', 99999999.99], ['tarifa_bancaria', 'Tarifa bancária', 99999999.99]]) {
		const valor = numero(body[campo]);
		if (Number.isNaN(valor) || valor < 0 || valor > maximo) problemas.push(`${rotulo} deve ser um número entre 0 e ${maximo.toLocaleString('pt-BR', { maximumFractionDigits: 4 })}`);
		dados[campo] = Number.isNaN(valor) ? 0 : valor;
	}
	for (const [campo, rotulo, maximo] of [['dias_multa', 'Dias para multa', 999], ['dias_para_compensacao', 'Dias para compensação', 9999]]) {
		const valor = numero(body[campo]);
		if (!Number.isInteger(valor) || valor < 0 || valor > maximo) problemas.push(`${rotulo} deve ser um número inteiro entre 0 e ${maximo}`);
		dados[campo] = Number.isInteger(valor) ? valor : 0;
	}

	dados.codigo_externo = String(body.codigo_externo || '').trim();
	if (dados.codigo_externo.length > 10) problemas.push('O código externo deve ter até 10 caracteres');

	dados.tipo_recebimento_xml = String(body.tipo_recebimento_xml || '').trim();
	if (!FORMAS_XML[dados.tipo_recebimento_xml]) problemas.push('Informe a forma de pagamento na NF-e');

	// Lançamentos de juros, multa e desconto na baixa (vazio = não informado)
	for (const m of MOMENTOS) {
		const vinculos = [
			[`plano_financeiro_${m}_id`, PlanoFinanc, `Plano financeiro (${m})`],
			[`centro_custo_${m}_id`, CentroCusto, `Centro de custo (${m})`],
			[`tipo_pagamento_${m}_id`, TipoReceb, `Tipo de pagamento (${m})`],
			[`conta_corrente_${m}_id`, ContasMovimento, `Conta movimento (${m})`],
		];
		for (const [campo, model, rotulo] of vinculos) {
			const codigo = parseInt(helper.verificarDecodificarPk(body[campo]), 10) || null;
			dados[campo] = codigo;
			if (codigo && !(await existe(model, codigo))) problemas.push(`${rotulo}: código ${codigo} não encontrado`);
		}
	}

	const pj = projuris.doCorpo(body, 'tipo_pagamento');
	if (pj.problema) problemas.push(pj.problema);
	const nx = nextop.doCorpo(body);
	if (nx.problema) problemas.push(nx.problema);

	const lk = await linkCampo.doCorpo(body);
	problemas.push(...lk.problemas);
	const bb = await bbpayCampo.doCorpo(body);
	problemas.push(...bb.problemas);

	return { dados, problemas, projuris: pj, nextop: nx, link: lk, bbpay: bb };
}

/** GET /tipo_recebimento/filtros — catálogo do filtro avançado da listagem. */
module.exports.filtros = (req, res) => filtrosTipo.catalogo(req, res);

module.exports.index = async function (req, res) {
	try {
		const q = req.query;
		let where = helper.tratarBuscaTextoOuCodigo(q.texto, ['nome'], []);

		if (['S', 'N'].includes(q.ativo)) where.push({ ativo: q.ativo });
		// filial_id: filtro da tela de cadastro (o parâmetro "filial" enviado pelas telas de venda continua sem filtrar)
		if (q.filial_id) where.push({ filial: helper.verificarDecodificarPk(q.filial_id) });
		if (ESPECIES.includes(q.especie)) where.push({ [q.especie]: 'S' });
		if (q.cliente) {
			// Cliente com tipos vinculados só enxerga esses tipos
			const vinculados = await ClienteTiposRecebimento.findAll({ where: { cliente_id: q.cliente } });
			if (vinculados.length) where.push({ codigo: { [Op.in]: vinculados.map((r) => r.dataValues.tipo_recebimento_id) } });
		}

		// Filtro avançado (JSON, catálogo em ./tipo_recebimento_filtros.js)
		if (q.avancado) {
			try {
				const compilado = compilar(q.avancado, filtrosTipo.campos(), { permitido: await filtrosTipo.permitido(req) });
				if (compilado.sql) where.push({ [Op.and]: Sequelize.literal(sqlComValores(compilado, (v) => TipoReceb.sequelize.escape(v))) });
			} catch (erro) {
				if (erro instanceof ErroFiltro) return res.status(422).json({ message: erro.message, erros: [erro.message] });
				throw erro;
			}
		}
		if (q.somente_total === '1') return res.json({ total: await TipoReceb.count({ where: { [Op.and]: where } }) });
		// Colunas escolhidas na grid que não são atributos do cadastro (devolvidas como col_<chave>)
		const catalogo = filtrosTipo.colunas();
		const extras = q.colunas ? colunasGrid.colunasValidas(catalogo, q.colunas, await filtrosTipo.permitido(req)).filter((c) => catalogo[c].sql) : [];

		let order = [['codigo', 'DESC']];
		try {
			const pedida = JSON.parse(q.ordem || '[]')[0];
			const direcao = pedida && String(pedida.ordem).toLowerCase() === 'desc' ? 'DESC' : 'ASC';
			if (pedida && ORDENACOES[pedida.campo]) {
				order = [[ORDENACOES[pedida.campo], direcao], ['codigo', 'ASC']];
			} else if (pedida && extras.includes(pedida.campo)) {
				order = [[Sequelize.literal(`\`col_${pedida.campo}\``), direcao], ['codigo', 'ASC']];
			}
		} catch (e) { /* ordem inválida: usa a padrão */ }

		const condicao = { where: { [Op.and]: where }, order, attributes: { include: [...EXTRAS(), ...extras.map((c) => [Sequelize.literal(catalogo[c].sql), `col_${c}`])] } };
		const limit = q.limit === undefined ? 100 : parseInt(q.limit, 10);
		if (limit > 0) {
			condicao.limit = limit;
			condicao.offset = Math.max(parseInt(q.offset, 10) || 0, 0);
		}

		const total = await TipoReceb.count({ where: condicao.where });
		res.json({ total, data: await TipoReceb.findAll(condicao) });
	} catch (erro) {
		console.log(erro);
		res.status(500).send({ erro: erro.message || erro });
	}
}

module.exports.read = async function (req, res) {
	try {
		const tipo = await detalhar(helper.verificarDecodificarPk(req.params.id));
		if (!tipo) return res.status(404).json({ message: 'Tipo de pagamento/recebimento não encontrado.' });
		res.json({ ...tipo.toJSON(), projuris_id: await lerProjuris(tipo.get('codigo')), especie_nextop: await lerNextop(tipo.get('codigo')), link_pagamento: await linkCampo.ler(tipo.get('codigo')), bbpay: await bbpayCampo.ler(tipo.get('codigo')) });
	} catch (erro) {
		console.log(erro);
		res.status(500).send({ erro: erro.message || erro });
	}
}

module.exports.create = async function (req, res) {
	if (!await helper.verificarPermissao(PERMISSAO_NOVO, req.userId)) return semPermissao(res, 'cadastrar', 'Novo (101.02)');
	try {
		const { dados, problemas, projuris: pj, nextop: nx, link: lk, bbpay: bb } = await montarDados(req.body || {});
		if (problemas.length) return res.status(422).json({ message: problemas.join('; ') });

		dados.data_cadastro = hoje();
		dados.instrucoes_juros = '';
		dados.configuracao = '';
		// Cobrança nasce como boleto; sem isso ficaria matricial (padrão do banco) e o desktop não imprimiria o boleto
		if (dados.cobranca === 'S') dados.tipo_impr = 'A';
		const criado = await TipoReceb.create(dados);
		if (pj.veio && pj.valor !== null) await gravarProjuris(criado.get('codigo'), pj.valor);
		if (nx.veio) await gravarNextop(criado.get('codigo'), nx.valor);
		if (lk.veio) await linkCampo.gravar(criado.get('codigo'), lk.valor);
		if (bb.veio) await bbpayCampo.gravar(criado.get('codigo'), bb.valor);
		const tipo = await detalhar(criado.get('codigo'));
		await auditoria.registrar(req, { ...LOG, registroId: tipo.get('codigo'), acao: 'I', depois: { ...paraLog(tipo), projuris_id: pj.valor, especie_nextop: nx.veio ? nextop.texto(nx.valor) : '', ...(lk.veio && lk.valor.ativo === 'S' ? linkCampo.paraLog(await linkCampo.ler(tipo.get('codigo'))) : {}), ...(bb.veio && bb.valor.ativo === 'S' ? bbpayCampo.paraLog(await bbpayCampo.ler(tipo.get('codigo'))) : {}) }, descricao: tipo.nome });
		await require('../../services/integracao/mercos/enfileirar').aoGravar('TIPO_RECEBIMENTO', Number(helper.verificarDecodificarPk(tipo.get('codigo'))));
		res.json(tipo);
	} catch (erro) {
		console.log(erro);
		res.status(500).send({ erro: erro.message || erro });
	}
}

module.exports.update = async function (req, res) {
	if (!await helper.verificarPermissao(PERMISSAO_ALTERAR, req.userId)) return semPermissao(res, 'alterar', 'Alterar (101.03)');
	const id = req.params.id;
	try {
		const codigo = helper.verificarDecodificarPk(id);
		const tipo = await detalhar(codigo);
		if (!tipo) return res.status(404).json({ message: `Tipo de pagamento/recebimento ${id} não encontrado.` });

		const { dados, problemas, projuris: pj, nextop: nx, link: lk, bbpay: bb } = await montarDados(req.body || {}, codigo);
		if (dados.tipo_pagamento_juros_id == codigo || dados.tipo_pagamento_multa_id == codigo || dados.tipo_pagamento_desconto_id == codigo) {
			problemas.push('O tipo de pagamento dos lançamentos de juros, multa e desconto deve ser outro tipo');
		}
		// Parâmetro da empresa REC_PADRAO: o tipo padrão da empresa não pode ser inativado (CadTipoRecebimento.pas)
		if (dados.ativo === 'N') {
			const [padrao] = await TipoReceb.sequelize.query(`SELECT FILIAL FROM ${require('../../utils/banco_empresa').prefixo()}_principal.empresas WHERE REC_PADRAO = :codigo AND FILIAL = :filial`,
				{ replacements: { codigo: Number(codigo), filial: Number(dados.filial || tipo.filial) || 0 }, type: require('sequelize').QueryTypes.SELECT });
			if (padrao) problemas.push('Não é possível inativar o tipo de pagamento/recebimento padrão da empresa (Empresas > Parâmetros da empresa > Regras das telas)');
		}
		if (problemas.length) return res.status(422).json({ message: problemas.join('; ') });

		const projurisAntes = await lerProjuris(codigo);
		const nextopAntes = nextop.texto(await lerNextop(codigo));
		const linkAntes = linkCampo.paraLog(await linkCampo.ler(codigo));
		const bbpayAntes = bbpayCampo.paraLog(await bbpayCampo.ler(codigo));
		const antes = { ...paraLog(tipo), projuris_id: projurisAntes, especie_nextop: nextopAntes, ...linkAntes };
		// Só os campos da tela; a configuração de cobrança bancária do desktop fica como está
		await TipoReceb.update(dados, { where: { codigo } });
		if (pj.veio) await gravarProjuris(codigo, pj.valor);
		if (nx.veio) await gravarNextop(codigo, nx.valor);
		if (lk.veio) await linkCampo.gravar(codigo, lk.valor);
		if (bb.veio) await bbpayCampo.gravar(codigo, bb.valor);
		const depois = await detalhar(codigo);
		await auditoria.registrar(req, { ...LOG, registroId: depois.get('codigo'), acao: 'A', antes, depois: { ...paraLog(depois), projuris_id: pj.veio ? pj.valor : projurisAntes, especie_nextop: nx.veio ? nextop.texto(nx.valor) : nextopAntes, ...(lk.veio ? linkCampo.paraLog(await linkCampo.ler(codigo)) : linkAntes), ...(bb.veio ? bbpayCampo.paraLog(await bbpayCampo.ler(codigo)) : bbpayAntes) }, descricao: depois.nome });
		await require('../../services/integracao/mercos/enfileirar').aoGravar('TIPO_RECEBIMENTO', Number(helper.verificarDecodificarPk(depois.get('codigo'))));
		res.json(depois);
	} catch (erro) {
		console.log(erro);
		res.status(500).send({ erro: erro.message || erro });
	}
}

module.exports.delete = async function (req, res) {
	if (!await helper.verificarPermissao(PERMISSAO_EXCLUIR, req.userId)) return semPermissao(res, 'excluir', 'Excluir (101.04)');
	const id = req.params.id;
	const codigos = String(id).split(',').map((valor) => Number(helper.verificarDecodificarPk(valor)) || 0);
	try {
		const tipos = await TipoReceb.findAll({ where: { codigo: { [Op.in]: codigos } }, attributes: { include: EXTRAS_DETALHE() } });
		if (!tipos.length) return res.status(404).json({ message: `Tipo(s) de pagamento/recebimento ${id} não encontrado(s).` });

		// Tipo com lançamentos ou vínculos não é excluído: o caminho é inativar
		const bloqueados = [];
		for (const tipo of tipos) {
			const usos = await emUso(USOS(), { codigo: Number(tipo.codigo) });
			if (usos.length) bloqueados.push(`${tipo.codigo} - ${tipo.nome}: ${usos.join(', ')}`);
		}
		// Tudo ou nada: com um selecionado em uso, nenhum é excluído
		if (bloqueados.length) return res.status(409).json({ message: `Nenhum tipo de pagamento/recebimento foi excluído: tipo com lançamentos financeiros ou vínculos não pode ser excluído; desmarque-o ou inative o cadastro. ${bloqueados.join('; ')}` });

		const codigosMercos = await require('../../services/integracao/mercos/enfileirar').codigosNaMercos('TIPO_RECEBIMENTO', codigos);
		await TipoReceb.destroy({ where: { codigo: { [Op.in]: codigos } } });
		for (const tipo of tipos) await auditoria.registrar(req, { ...LOG, registroId: tipo.get('codigo'), acao: 'E', antes: paraLog(tipo), descricao: tipo.nome });
		await require('../../services/integracao/mercos/enfileirar').aoExcluir('TIPO_RECEBIMENTO', codigosMercos);
		res.json({ message: `${tipos.length} tipo(s) de pagamento/recebimento removido(s).` });
	} catch (erro) {
		// Chave estrangeira do banco ainda aponta para o registro
		const tabela = referenciaBloqueada(erro);
		if (tabela) return res.status(409).json({ message: `Nenhum tipo de pagamento/recebimento foi excluído: um deles ainda é usado na tabela ${tabela} do MaestriaTech desktop; desmarque-o ou inative o cadastro.` });
		console.log(erro);
		res.status(500).send({ erro: erro.message || erro });
	}
}
