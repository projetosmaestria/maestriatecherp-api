const Op = require('sequelize').Op;
const Sequelize = require('sequelize');
const { QueryTypes } = require('sequelize');
const FormaPgto = require('../../models/financeiro/forma_pagamento');
const TiporecFpgto = require('../../models/financeiro/tiporec_fpgto');
const helper = require('../../utils/helper.util');
const db_publico = require('../../databases/sq_publico');
const Cliente = require('../../models/geral/cliente');
const ClienteFormaPagamento = require('../../models/geral/cliente_formas_pagamento');
const auditoria = require('../../utils/auditoria');
const bancoEmpresa = require('../../utils/banco_empresa');
const { compilar, sqlComValores, ErroFiltro } = require('../../utils/filtro_avancado');
const colunasGrid = require('../../utils/colunas_grid');
const filtrosForma = require('./forma_pagamento_filtros');

const P = () => bancoEmpresa.prefixo();
const consultar = (sql, replacements, transaction) => db_publico.query(sql, { type: QueryTypes.SELECT, replacements, transaction });

// Permissões de Cadastros > Colaboradores > Configurar Permissões > Venda e Faturamento > Cadastros > 004 - Formas de pagamento
// (a consulta não é barrada: a lista é usada pelos modais de busca de vendas, compras, nota de entrada e fornecedores)
const PERMISSAO = {
	novo: { codigo: '004.02', nome: 'Novo' },
	alterar: { codigo: '004.03', nome: 'Alterar' },
	excluir: { codigo: '004.04', nome: 'Excluir' },
	incluirSite: { codigo: '004.06', nome: 'Incluir/atualizar forma de pagamento no site' },
	removerSite: { codigo: '004.07', nome: 'Remover forma de pagamento do site' },
};
const CAMINHO_PERMISSAO = 'Cadastros &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Venda e Faturamento &gt; Cadastros &gt; 004 - Formas de pagamento';

function semPermissao(res, acao, permissao) {
	return res.status(403).json({
		message: `Você não tem permissão para ${acao}.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHO_PERMISSAO} &gt; Marcar ${permissao.nome} (${permissao.codigo})</small>`
	});
}

// Auditoria (xlog.log_alteracao): nomes dos campos como aparecem na tela
const LOG = {
	tabela: 'cad_fpgt',
	entidade: 'Forma de pagamento',
	rotulos: {
		descricao: 'Descrição', num_parcelas: 'Quantidade de parcelas', dias_entrada: 'Dias até a 1ª parcela',
		intervalo: 'Intervalo entre parcelas (dias)', prazo_medio: 'Prazo médio (dias)', acrescimo: '% de acréscimo',
		desconto: '% de desconto', desc_maximo: '% máximo de desconto adicional', ativo: 'Situação', site: 'Disponível no site',
		codigo_externo: 'Código externo', taxas: 'Taxas por tipo de recebimento',
	},
	ignorar: ['codigo', 'data_cadastro', 'no_site'],
};

const CAMPOS_ORDENACAO = ['codigo', 'descricao', 'num_parcelas', 'dias_entrada', 'intervalo', 'prazo_medio', 'acrescimo', 'desconto', 'desc_maximo', 'ativo', 'codigo_externo', 'data_cadastro'];

const numero = (v) => (v === null || v === undefined || v === '' ? NaN : Number(String(v).replace(',', '.')));
const decimal = (v) => (Math.round(numero(v) * 100) / 100).toFixed(2);

/** Prazo médio em dias: média dos vencimentos (1ª parcela + intervalos). */
function prazoMedio(numParcelas, diasEntrada, intervalo) {
	if (!(numParcelas > 0)) return 0;
	return Math.round((diasEntrada + intervalo * (numParcelas - 1) / 2) * 100) / 100;
}

function hoje() {
	const d = new Date();
	return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/** Taxas da forma com o nome do tipo de recebimento e da empresa. */
async function taxasDaForma(codigo) {
	return consultar(`
		SELECT t.TIPO_REC AS tipo_rec, r.NOME AS nome, r.FILIAL AS filial, e.NOME_REDUZ AS nome_filial, r.ATIVO AS ativo, MAX(t.TAXA) AS taxa
		  FROM ${P()}_publico.tiporec_fpgto t
		  JOIN ${P()}_financeiro.tip_rece r ON r.CODIGO = t.TIPO_REC
		  LEFT JOIN ${P()}_principal.empresas e ON e.FILIAL = r.FILIAL
		 WHERE t.FORMA_PGTO = :codigo
		 GROUP BY t.TIPO_REC, r.NOME, r.FILIAL, e.NOME_REDUZ, r.ATIVO
		 ORDER BY r.FILIAL, r.NOME`, { codigo });
}

// Registro como fica no log: situação e site por extenso, taxas resumidas
function paraLog(forma, taxas) {
	if (!forma) return forma;
	const dados = { ...(typeof forma.get === 'function' ? forma.get({ plain: true }) : forma) };
	dados.ativo = dados.ativo === 'N' ? 'Inativa' : 'Ativa';
	dados.site = dados.site === 'S' ? 'Sim' : 'Não';
	for (const campo of ['acrescimo', 'desconto', 'desc_maximo', 'prazo_medio']) {
		if (dados[campo] !== undefined && dados[campo] !== null) dados[campo] = Number(dados[campo]).toFixed(2).replace('.', ',');
	}
	if (taxas) {
		dados.taxas = taxas.map((t) => `${t.nome || 'Tipo ' + t.tipo_rec} (empresa ${t.filial}): ${Number(t.taxa).toFixed(2).replace('.', ',')}%`).join('; ');
	}
	return dados;
}

module.exports.index = async function (req, res) {
	try {
		const offset = Math.max(parseInt(req.query.offset, 10) || 0, 0);
		const limit = req.query.limit === undefined ? 100 : parseInt(req.query.limit, 10);

		let where = [];
		const include = [];
		where = helper.tratarBuscaTextoOuCodigo(req.query.texto, ['descricao'], where);
		if (req.query.data_inicial) where.push({ data_cadastro: { [Op.gte]: req.query.data_inicial } });
		if (req.query.data_final) where.push({ data_cadastro: { [Op.lte]: req.query.data_final } });
		if (req.query.ativo === 'S' || req.query.ativo === 'N') where.push({ ativo: req.query.ativo });
		if (req.query.site === 'S') where.push({ site: 'S' });
		if (req.query.site === 'N') where.push({ [Op.or]: [{ site: 'N' }, { site: null }] });
		// parcelamento=V: à vista (até 1 parcela no dia); P: parcelada
		if (req.query.parcelamento === 'V') where.push({ [Op.or]: [{ num_parcelas: { [Op.lte]: 0 } }, { num_parcelas: 1, dias_entrada: 0 }] });
		if (req.query.parcelamento === 'P') where.push({ [Op.or]: [{ num_parcelas: { [Op.gt]: 1 } }, { num_parcelas: 1, dias_entrada: { [Op.gt]: 0 } }] });
		if (req.query.cliente) {
			const liberadas = await ClienteFormaPagamento.count({ where: { cliente_id: req.query.cliente } });
			if (liberadas > 0) include.push({ model: Cliente, as: 'cliente', where: { codigo: req.query.cliente } });
		}

		// Filtro avançado (JSON, catálogo em ./forma_pagamento_filtros.js)
		if (req.query.avancado) {
			try {
				const compilado = compilar(req.query.avancado, filtrosForma.campos(), { permitido: await filtrosForma.permitido(req) });
				if (compilado.sql) where.push({ [Op.and]: Sequelize.literal(sqlComValores(compilado, (v) => FormaPgto.sequelize.escape(v))) });
			} catch (erro) {
				if (erro instanceof ErroFiltro) return res.status(422).json({ message: erro.message, erros: [erro.message] });
				throw erro;
			}
		}
		const contarTotal = () => FormaPgto.count({ where: { [Op.and]: where }, include, distinct: true, col: 'codigo' });
		if (req.query.somente_total === '1') return res.json({ total: await contarTotal() });

		// Colunas escolhidas na grid que não são atributos do cadastro (devolvidas como col_<chave>)
		const catalogo = filtrosForma.colunas();
		const extras = req.query.colunas ? colunasGrid.colunasValidas(catalogo, req.query.colunas).filter((c) => catalogo[c].sql) : [];

		let order = [['codigo', 'DESC']];
		try {
			const pedida = JSON.parse(req.query.ordem || '[]')[0];
			const direcao = pedida && String(pedida.ordem).toLowerCase() === 'asc' ? 'ASC' : 'DESC';
			if (pedida && CAMPOS_ORDENACAO.includes(pedida.campo)) {
				order = [[pedida.campo, direcao], ['codigo', 'DESC']];
			} else if (pedida && extras.includes(pedida.campo)) {
				order = [[Sequelize.literal(`\`col_${pedida.campo}\``), direcao], ['codigo', 'DESC']];
			}
		} catch (e) { /* ordem inválida: usa a padrão */ }

		const condicao = { where: { [Op.and]: where }, include, subQuery: false, order };
		if (extras.length) condicao.attributes = { include: extras.map((c) => [Sequelize.literal(catalogo[c].sql), `col_${c}`]) };
		if (limit !== -1) {
			condicao.offset = offset;
			condicao.limit = limit > 0 ? limit : 100;
		}
		const formas = await FormaPgto.findAll(condicao);
		const total = await contarTotal();
		res.json({ total, data: formas });
	} catch (erro) {
		console.error('Erro ao listar formas de pagamento:', erro);
		res.status(500).json({ message: 'Erro ao listar as formas de pagamento.' });
	}
};

/** GET /forma_pagamento/filtros — catálogo do filtro avançado da listagem. */
module.exports.filtros = (req, res) => filtrosForma.catalogo(req, res);

// Devolve null (200) quando não encontra: as telas de vendas tratam assim
module.exports.read = async function (req, res) {
	try {
		const codigo = Number(helper.verificarDecodificarPk(req.params.id)) || 0;
		const forma = codigo ? await FormaPgto.findOne({ where: { codigo } }) : null;
		if (!forma) return res.json(null);
		const taxas = await taxasDaForma(codigo);
		res.json({
			...forma.get({ plain: true }),
			taxas: taxas.map((t) => ({ ...t, taxa: Number(t.taxa), tipo_rec: helper.verificarCodificarPk(t.tipo_rec) })),
		});
	} catch (erro) {
		console.error('Erro ao consultar forma de pagamento:', erro);
		res.status(500).json({ message: 'Erro ao consultar a forma de pagamento.' });
	}
};

/**
 * Lê e valida o corpo. Devolve { dados, taxas, problemas }; taxas = undefined quando não vieram
 * (a gravação não mexe nas taxas existentes).
 */
async function montarDados(body, atual) {
	const problemas = [];
	const dados = {};
	const valor = (campo, padrao) => (body[campo] !== undefined ? body[campo] : atual ? atual[campo] : padrao);

	dados.descricao = String(valor('descricao', '') ?? '').trim();
	if (!dados.descricao) problemas.push('Informe a descrição.');
	else if (dados.descricao.length > 500) problemas.push('A descrição deve ter até 500 caracteres.');

	const inteiro = (campo, rotulo, min, max) => {
		const n = numero(valor(campo, 0));
		if (!Number.isInteger(n) || n < min || n > max) problemas.push(`${rotulo}: informe um número inteiro de ${min} a ${max}.`);
		return n;
	};
	dados.num_parcelas = inteiro('num_parcelas', 'Quantidade de parcelas', 0, 360);
	dados.dias_entrada = inteiro('dias_entrada', 'Dias até a 1ª parcela', 0, 3650);
	dados.intervalo = inteiro('intervalo', 'Intervalo entre parcelas', 0, 3650);
	if (dados.num_parcelas > 1 && dados.intervalo === 0) problemas.push('Intervalo entre parcelas: informe os dias entre uma parcela e outra (mais de uma parcela).');

	const percentual = (campo, rotulo, padrao) => {
		const bruto = valor(campo, padrao);
		const n = bruto === '' || bruto === null ? 0 : numero(bruto);
		if (isNaN(n) || n < 0 || n > 100) problemas.push(`${rotulo}: informe um percentual de 0 a 100.`);
		return decimal(isNaN(n) ? 0 : n);
	};
	dados.acrescimo = percentual('acrescimo', '% de acréscimo', 0);
	dados.desconto = percentual('desconto', '% de desconto', 0);
	dados.desc_maximo = percentual('desc_maximo', '% máximo de desconto adicional', 100);
	dados.prazo_medio = prazoMedio(dados.num_parcelas, dados.dias_entrada, dados.intervalo).toFixed(2);

	dados.ativo = valor('ativo', 'S') === 'N' ? 'N' : 'S';
	dados.site = valor('site', 'N') === 'S' ? 'S' : 'N';
	dados.codigo_externo = String(valor('codigo_externo', '') ?? '').trim() || null;
	if (dados.codigo_externo && dados.codigo_externo.length > 10) problemas.push('Código externo: até 10 caracteres.');

	// Descrição repetida (sem diferenciar maiúsculas de minúsculas)
	if (dados.descricao) {
		const [repetida] = await consultar(
			`SELECT CODIGO AS codigo FROM ${P()}_publico.cad_fpgt WHERE UPPER(TRIM(DESCRICAO)) = UPPER(:descricao) AND CODIGO <> :codigo LIMIT 1`,
			{ descricao: dados.descricao, codigo: atual ? Number(atual.codigo) : 0 });
		if (repetida) problemas.push(`Já existe a forma de pagamento ${repetida.codigo} com a descrição "${dados.descricao}".`);
	}

	let taxas;
	if (Array.isArray(body.taxas)) {
		const porTipo = new Map();
		for (const t of body.taxas) {
			const tipo = Number(helper.verificarDecodificarPk(t && t.tipo_rec)) || 0;
			const taxa = numero(t && t.taxa === '' ? 0 : t && t.taxa);
			if (!tipo) { problemas.push('Taxas: tipo de recebimento inválido.'); continue; }
			if (isNaN(taxa) || taxa < 0 || taxa > 100) { problemas.push(`Taxas: o tipo de recebimento ${tipo} precisa de uma taxa de 0 a 100%.`); continue; }
			porTipo.set(tipo, decimal(taxa));
		}
		if (porTipo.size) {
			const existentes = await consultar(`SELECT CODIGO AS codigo FROM ${P()}_financeiro.tip_rece WHERE CODIGO IN (:tipos)`, { tipos: [...porTipo.keys()] });
			const achados = new Set(existentes.map((e) => Number(e.codigo)));
			const faltando = [...porTipo.keys()].filter((t) => !achados.has(t));
			if (faltando.length) problemas.push(`Taxas: tipo(s) de recebimento não encontrado(s): ${faltando.join(', ')}.`);
		}
		taxas = [...porTipo.entries()].map(([tipo_rec, taxa]) => ({ tipo_rec, taxa }));
	}
	return { dados, taxas, problemas };
}

/** Acerta as taxas da forma com a lista enviada, sem duplicar (linhas repetidas antigas são mantidas). */
async function gravarTaxas(codigo, taxas, transaction) {
	const tipos = taxas.map((t) => t.tipo_rec);
	await db_publico.query(
		`DELETE FROM ${P()}_publico.tiporec_fpgto WHERE FORMA_PGTO = :codigo ${tipos.length ? 'AND TIPO_REC NOT IN (:tipos)' : ''}`,
		{ replacements: { codigo, tipos }, transaction });
	for (const t of taxas) {
		await db_publico.query(
			`UPDATE ${P()}_publico.tiporec_fpgto SET TAXA = :taxa WHERE FORMA_PGTO = :codigo AND TIPO_REC = :tipo`,
			{ replacements: { codigo, tipo: t.tipo_rec, taxa: t.taxa }, transaction });
		const [existe] = await consultar(
			`SELECT 1 AS achou FROM ${P()}_publico.tiporec_fpgto WHERE FORMA_PGTO = :codigo AND TIPO_REC = :tipo LIMIT 1`,
			{ codigo, tipo: t.tipo_rec }, transaction);
		if (!existe) {
			await db_publico.query(
				`INSERT INTO ${P()}_publico.tiporec_fpgto (FORMA_PGTO, TIPO_REC, TAXA) VALUES (:codigo, :tipo, :taxa)`,
				{ replacements: { codigo, tipo: t.tipo_rec, taxa: t.taxa }, transaction });
		}
	}
}

/** Marcar "disponível no site" exige 004.06; desmarcar, 004.07. */
async function permissaoDoSite(req, res, antes, depois) {
	if (antes === depois) return true;
	const permissao = depois === 'S' ? PERMISSAO.incluirSite : PERMISSAO.removerSite;
	if (await helper.verificarPermissao(permissao.codigo, req.userId)) return true;
	semPermissao(res, depois === 'S' ? 'disponibilizar a forma de pagamento no site' : 'retirar a forma de pagamento do site', permissao);
	return false;
}

module.exports.create = async function (req, res) {
	try {
		if (!(await helper.verificarPermissao(PERMISSAO.novo.codigo, req.userId))) return semPermissao(res, 'cadastrar formas de pagamento', PERMISSAO.novo);
		const { dados, taxas, problemas } = await montarDados(req.body || {}, null);
		if (problemas.length) return res.status(422).json({ message: `Corrija os campos:<br>- ${problemas.join('<br>- ')}`, erros: problemas });
		if (!(await permissaoDoSite(req, res, 'N', dados.site))) return;

		dados.data_cadastro = hoje();
		const forma = await db_publico.transaction(async (transaction) => {
			const nova = await FormaPgto.create(dados, { transaction });
			if (taxas) await gravarTaxas(Number(helper.verificarDecodificarPk(nova.codigo)), taxas, transaction);
			return nova;
		});
		const codigo = Number(helper.verificarDecodificarPk(forma.codigo));
		await auditoria.registrar(req, { ...LOG, registroId: codigo, acao: 'I', depois: paraLog(forma, taxas ? await taxasDaForma(codigo) : null), descricao: forma.descricao });
		await require('../../services/integracao/mercos/enfileirar').aoGravar('CONDICAO_PAGAMENTO', codigo);
		res.json(forma);
	} catch (erro) {
		console.error('Erro ao cadastrar forma de pagamento:', erro);
		res.status(500).json({ message: 'Erro ao cadastrar a forma de pagamento. Nada foi gravado.' });
	}
};

module.exports.update = async function (req, res) {
	try {
		if (!(await helper.verificarPermissao(PERMISSAO.alterar.codigo, req.userId))) return semPermissao(res, 'alterar formas de pagamento', PERMISSAO.alterar);
		const codigo = Number(helper.verificarDecodificarPk(req.params.id)) || 0;
		const forma = codigo ? await FormaPgto.findOne({ where: { codigo } }) : null;
		if (!forma) return res.status(404).json({ message: `Forma de pagamento ${req.params.id} não encontrada.` });

		const atual = { ...forma.get({ plain: true }), codigo };
		const { dados, taxas, problemas } = await montarDados(req.body || {}, atual);
		if (problemas.length) return res.status(422).json({ message: `Corrija os campos:<br>- ${problemas.join('<br>- ')}`, erros: problemas });
		if (!(await permissaoDoSite(req, res, atual.site === 'S' ? 'S' : 'N', dados.site))) return;

		// Lê antes de gravar para o log ter o "antes"
		const antes = paraLog(forma, taxas ? await taxasDaForma(codigo) : null);
		await db_publico.transaction(async (transaction) => {
			await forma.update(dados, { transaction });
			if (taxas) await gravarTaxas(codigo, taxas, transaction);
		});
		await forma.reload();
		await auditoria.registrar(req, { ...LOG, registroId: codigo, acao: 'A', antes, depois: paraLog(forma, taxas ? await taxasDaForma(codigo) : null), descricao: forma.descricao });
		await require('../../services/integracao/mercos/enfileirar').aoGravar('CONDICAO_PAGAMENTO', codigo);
		res.json(forma);
	} catch (erro) {
		console.error('Erro ao alterar forma de pagamento:', erro);
		res.status(500).json({ message: 'Erro ao alterar a forma de pagamento. Nada foi gravado.' });
	}
};

/* Onde a forma de pagamento é usada: [banco, tabela, colunas, descrição]. Tabela ausente no cliente é ignorada. */
const USOS = [
	['principal', 'cad_nf', ['FORMA_PAGAMENTO'], 'faturamentos'],
	['principal', 'cad_orca', ['FORMA_PAGAMENTO', 'FORMA_PAGAMENTO_SERVICO_ID'], 'orçamentos e pedidos'],
	['principal', 'cad_comp', ['FORMA_PAGAMENTO'], 'compras'],
	['principal', 'venda_aberta', ['FORMA_PAGAMENTO_ID'], 'vendas em aberto'],
	['principal', 'locacoes', ['LIG_ID_FORMA_PAGAMENTO'], 'locações'],
	['principal', 'descont_conta_corrente_vendedor', ['FORMA_PAGAMENTO_ID'], 'conta corrente do vendedor'],
	['principal', 'dados_previsao_viagem_orcamento', ['FORMA_PAGAMENTO_ID'], 'previsão de viagem'],
	['principal', 'regra_comis_marketplace_formapgto', ['FORMAPGTO_ID'], 'comissão de marketplace'],
	['principal', 'empresas', ['FORMA_PAGAMENTO_PRECODE_ID', 'FORMA_PAGAMENTO_MKX_ID', 'FORMA_PAGAMENTO_MAGENTO_ID'], 'integrações da empresa'],
	['principal', 'integracao_anymarket', ['FORMA_PAGAMENTO_PEDIDO_ID'], 'integração AnyMarket'],
	['principal', 'integracao_commerceplus', ['FORMA_PAGAMENTO_PEDIDO_ID'], 'integração Commerce Plus'],
	['principal', 'integracao_distribuidor', ['FORMA_PAGAMENTO_PADRAO_ID'], 'integração API Distribuidor'],
	['principal', 'integracao_distribuidor_pagamento', ['FORMA_PAGAMENTO_ID'], 'integração API Distribuidor'],
	['principal', 'integracao_integracommerce', ['FORMA_PAGAMENTO_ID'], 'integração Integra Commerce'],
	['principal', 'integracao_lojaintegrada', ['FORMA_PAGAMENTO_PEDIDO_ID'], 'integração Loja Integrada'],
	['principal', 'integracao_magento2', ['FORMA_PAGAMENTO_PEDIDO_ID'], 'integração Magento'],
	['principal', 'integracao_plug4market', ['FORMA_PAGAMENTO_PEDIDO_ID'], 'integração Plug4Market'],
	['principal', 'integracao_sisecommerce', ['FORMA_PAGAMENTO_PEDIDO_ID'], 'integração SIS Commerce'],
	['principal', 'integracao_skyhub', ['FORMA_PAGAMENTO_ID'], 'integração SkyHub'],
	['principal', 'integracao_tray', ['FORMA_PAGAMENTO_ID'], 'integração Tray'],
	['principal', 'integracao_vtex', ['FORMA_PAGAMENTO_PEDIDO_ID'], 'integração VTEX'],
	['principal', 'integracao_wapstore', ['FORMA_PAGAMENTO_ID'], 'integração Wapstore'],
	['principal', 'integracao_webcontinental', ['FORMA_PAGAMENTO_ID'], 'integração WebContinental'],
	['principal', 'vendedores_sax_plug4market', ['FORMA_PAGAMENTO_ID'], 'vendedores Plug4Market'],
	['publico', 'cad_clie', ['FORMA_PAGAMENTO_PADRAO_ID'], 'forma padrão de clientes'],
	['publico', 'cliente_formas_pagamento', ['FORMA_PAGAMENTO_ID'], 'formas liberadas para clientes'],
	['publico', 'cad_forn', ['FORMA_PGTO_COMPRA_AUTOMATICA_ID', 'FORMA_PAGTO_PEDIDO_DROPSHIP_ID'], 'fornecedores (compra automática/dropship)'],
	['publico', 'webservice_pedido', ['FORMA_PAGAMENTO', 'CONDICAO_PAGAMENTO'], 'pedidos do webservice'],
	['publico', 'forma_pagamento_mercos_filial', ['FORMA_PAGAMENTO_ID'], 'integração Mercos'],
	['publico', 'forma_pagamento_mercos_ids', ['FORMA_PAGAMENTO_ID'], 'integração Mercos'],
	['sped_efd', 'spdfc100', ['FORMA_PAGAMENTO'], 'escrituração fiscal (SPED)'],
];

let colunasExistentes = null;
async function colunasDoBanco() {
	if (colunasExistentes) return colunasExistentes;
	const linhas = await consultar(
		`SELECT TABLE_SCHEMA AS s, TABLE_NAME AS t, COLUMN_NAME AS c FROM information_schema.COLUMNS WHERE TABLE_SCHEMA IN (:bancos)`,
		{ bancos: ['principal', 'publico', 'sped_efd'].map((b) => `${P()}_${b}`) });
	colunasExistentes = new Set(linhas.map((l) => `${l.s}.${l.t}.${l.c}`.toLowerCase()));
	return colunasExistentes;
}

async function usosDaForma(codigo) {
	const colunas = await colunasDoBanco();
	const usos = [];
	for (const [banco, tabela, campos, descricao] of USOS) {
		const validos = campos.filter((c) => colunas.has(`${P()}_${banco}.${tabela}.${c}`.toLowerCase()));
		if (!validos.length) continue;
		const [linha] = await consultar(
			`SELECT COUNT(*) AS qtd FROM ${P()}_${banco}.${tabela} WHERE ${validos.map((c) => `${c} = :codigo`).join(' OR ')}`, { codigo });
		const qtd = Number(linha && linha.qtd) || 0;
		if (qtd) {
			const existente = usos.find((u) => u.descricao === descricao);
			if (existente) existente.qtd += qtd; else usos.push({ descricao, qtd });
		}
	}
	return usos.map((u) => `${u.descricao} (${u.qtd.toLocaleString('pt-BR')})`);
}

module.exports.delete = async function (req, res) {
	try {
		if (!(await helper.verificarPermissao(PERMISSAO.excluir.codigo, req.userId))) return semPermissao(res, 'excluir formas de pagamento', PERMISSAO.excluir);
		const ids = [...new Set(String(req.params.id || '').split(',').map((v) => Number(helper.verificarDecodificarPk(v)) || 0).filter(Boolean))];
		const formas = ids.length ? await FormaPgto.findAll({ where: { codigo: { [Op.in]: ids } } }) : [];
		if (!formas.length) return res.status(404).json({ message: 'Forma de pagamento não encontrada.' });

		// Forma em uso não é excluída (o caminho é inativar); com alguma em uso, nenhuma das selecionadas é excluída
		const bloqueados = [];
		for (const forma of formas) {
			const codigo = Number(helper.verificarDecodificarPk(forma.codigo));
			const usos = await usosDaForma(codigo);
			if (usos.length) bloqueados.push(`${codigo} - ${forma.descricao}: ${usos.join(', ')}`);
		}
		if (bloqueados.length) {
			const nenhum = formas.length > 1 ? ' Nenhuma das selecionadas foi excluída.' : '';
			return res.status(409).json({ message: `Forma de pagamento em uso não pode ser excluída; inative o cadastro.${nenhum} ${bloqueados.join('; ')}`, bloqueados });
		}

		const antes = [];
		for (const forma of formas) {
			const codigo = Number(helper.verificarDecodificarPk(forma.codigo));
			antes.push({ codigo, dados: paraLog(forma, await taxasDaForma(codigo)), descricao: forma.descricao });
		}
		const codigos = antes.map((a) => a.codigo);
		const codigosMercos = await require('../../services/integracao/mercos/enfileirar').codigosNaMercos('CONDICAO_PAGAMENTO', codigos);
		await db_publico.transaction(async (transaction) => {
			await db_publico.query(`DELETE FROM ${P()}_publico.tiporec_fpgto WHERE FORMA_PGTO IN (:codigos)`, { replacements: { codigos }, transaction });
			await db_publico.query(`DELETE FROM ${P()}_publico.cad_fpgt WHERE CODIGO IN (:codigos)`, { replacements: { codigos }, transaction });
		});
		for (const a of antes) {
			await auditoria.registrar(req, { ...LOG, registroId: a.codigo, acao: 'E', antes: a.dados, descricao: a.descricao });
		}
		await require('../../services/integracao/mercos/enfileirar').aoExcluir('CONDICAO_PAGAMENTO', codigosMercos);
		res.json({ message: `${codigos.length} forma(s) de pagamento excluída(s).` });
	} catch (erro) {
		const msg = String((erro && erro.parent && erro.parent.sqlMessage) || (erro && erro.message) || '');
		if (/foreign key constraint fails/i.test(msg)) {
			return res.status(409).json({ message: 'A forma de pagamento ainda é usada em outro cadastro do MaestriaTech; inative-a em vez de excluir. Nada foi excluído.' });
		}
		console.error('Erro ao excluir forma de pagamento:', erro);
		res.status(500).json({ message: 'Erro ao excluir a forma de pagamento. Nada foi excluído.' });
	}
};
