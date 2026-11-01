const Op = require('sequelize').Op;
const Sequelize = require('sequelize');
const { QueryTypes } = require('sequelize');
const Subregiao = require('../../models/geral/subregiao');
const SubregiaoCidade = require('../../models/geral/subregiao_cidades');
const publico = require('../../databases/sq_publico');
const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const { compilar, sqlComValores, ErroFiltro } = require('../../utils/filtro_avancado');
const colunasGrid = require('../../utils/colunas_grid');
const filtrosSubregiao = require('./subregiao_filtros');

// Parâmetros > Colaboradores > Configurar Permissões > Cadastros > Clientes > 348 - Subregiões
const PERMISSAO_NOVO = '348.02';
const PERMISSAO_ALTERAR = '348.03';
const PERMISSAO_EXCLUIR = '348.04';
const CAMINHO_PERMISSAO = 'Módulo Parâmetros e Configurações &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Venda e Faturamento &gt; Cadastros &gt; Clientes &gt; 348 - Subregiões';

// Código IBGE da UF (2 primeiros dígitos do município) -> sigla
const UFS = { 11: 'RO', 12: 'AC', 13: 'AM', 14: 'RR', 15: 'PA', 16: 'AP', 17: 'TO', 21: 'MA', 22: 'PI', 23: 'CE', 24: 'RN', 25: 'PB', 26: 'PE', 27: 'AL', 28: 'SE', 29: 'BA', 31: 'MG', 32: 'ES', 33: 'RJ', 35: 'SP', 41: 'PR', 42: 'SC', 43: 'RS', 50: 'MS', 51: 'MT', 52: 'GO', 53: 'DF', 99: 'EX' };
const CODIGO_UF = Object.fromEntries(Object.entries(UFS).map(([codigo, sigla]) => [sigla, codigo]));

const ORDENACOES = {
	codigo: 'codigo', nome: 'nome',
	regiao_nome: Sequelize.literal('regiao_nome'), vendedor_nome: Sequelize.literal('vendedor_nome'),
	qtd_cidades: Sequelize.literal('qtd_cidades'), qtd_clientes: Sequelize.literal('qtd_clientes'),
};
const EXTRAS = [
	[Sequelize.literal('(SELECT r.NOME FROM regioes r WHERE r.CODIGO = subregioes.REGIAO)'), 'regiao_nome'],
	[Sequelize.literal('(SELECT COALESCE(NULLIF(v.APELIDO, \'\'), v.NOME) FROM cad_vend v WHERE v.CODIGO = subregioes.VENDEDOR_ID)'), 'vendedor_nome'],
	[Sequelize.literal('(SELECT COUNT(*) FROM subregiao_cidades c WHERE c.SUBREGIAO_ID = subregioes.CODIGO)'), 'qtd_cidades'],
	[Sequelize.literal('(SELECT COUNT(*) FROM clientes_subregiao cs WHERE cs.SUBREGIAO = subregioes.CODIGO)'), 'qtd_clientes'],
];

const LOG = {
	tabela: 'subregioes',
	entidade: 'Sub-região',
	rotulos: { nome: 'Nome', regiao_id: 'Região', vendedor_id: 'Vendedor', cidades: 'Cidades' },
	ignorar: ['regiao_nome', 'vendedor_nome', 'qtd_cidades', 'qtd_clientes'],
};

function semPermissao(res, acao, funcao) {
	return res.status(403).json({
		message: `Você não tem permissão para ${acao} sub-regiões.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHO_PERMISSAO} &gt; Marcar ${funcao}</small>`
	});
}

async function cidadesDa(codigo) {
	return SubregiaoCidade.findAll({ where: { subregiao_id: codigo }, order: [['uf', 'ASC'], ['cidade', 'ASC']], raw: true });
}

async function paraLog(codigo) {
	const [s] = await publico.query(
		`SELECT s.NOME nome, s.REGIAO regiao, r.NOME regiao_nome, s.VENDEDOR_ID vendedor, COALESCE(NULLIF(v.APELIDO, ''), v.NOME) vendedor_nome
		   FROM subregioes s LEFT JOIN regioes r ON r.CODIGO = s.REGIAO LEFT JOIN cad_vend v ON v.CODIGO = s.VENDEDOR_ID
		  WHERE s.CODIGO = :codigo`,
		{ replacements: { codigo }, type: QueryTypes.SELECT }
	);
	if (!s) return null;
	return {
		nome: s.nome,
		regiao_id: s.regiao ? `${s.regiao}${s.regiao_nome ? ` - ${s.regiao_nome}` : ''}` : '',
		vendedor_id: s.vendedor ? `${s.vendedor}${s.vendedor_nome ? ` - ${s.vendedor_nome}` : ''}` : '',
		cidades: (await cidadesDa(codigo)).map((c) => `${c.cidade}/${c.uf}`).join(', '),
	};
}

async function montarDados(body, codigoAtual = null) {
	const nome = String(body.nome || '').trim();
	const regiao = Number(helper.verificarDecodificarPk(body.regiao_id)) || 0;
	const vendedor = Number(helper.verificarDecodificarPk(body.vendedor_id)) || 0;
	const problemas = [];

	if (!nome) problemas.push('Informe o nome');
	else if (nome.length > 100) problemas.push('O nome deve ter até 100 caracteres');
	else {
		const where = { nome };
		if (codigoAtual) where.codigo = { [Op.ne]: codigoAtual };
		if (await Subregiao.count({ where })) problemas.push('Já existe uma sub-região com este nome');
	}
	if (regiao && !(await publico.query('SELECT COUNT(*) qtd FROM regioes WHERE CODIGO = :c', { replacements: { c: regiao }, type: QueryTypes.SELECT }))[0].qtd) problemas.push('Região não encontrada');
	if (vendedor && !(await publico.query('SELECT COUNT(*) qtd FROM cad_vend WHERE CODIGO = :c', { replacements: { c: vendedor }, type: QueryTypes.SELECT }))[0].qtd) problemas.push('Vendedor não encontrado');

	// Cidades: o nome e a UF vêm da tabela de municípios pelo código IBGE (não confia no texto enviado)
	let cidades;
	if (Array.isArray(body.cidades)) {
		const ibges = [...new Set(body.cidades.map((c) => String(typeof c === 'object' ? c.ibge : c).replace(/\D/g, '')).filter(Boolean))];
		const municipios = ibges.length
			? await publico.query('SELECT CODIGO_IBGE ibge, NOME cidade, UF uf FROM municipios WHERE CODIGO_IBGE IN (:ibges)', { replacements: { ibges }, type: QueryTypes.SELECT })
			: [];
		const encontrados = Object.fromEntries(municipios.map((m) => [String(m.ibge), m]));
		const faltando = ibges.filter((i) => !encontrados[i]);
		if (faltando.length) problemas.push(`Código IBGE não encontrado: ${faltando.join(', ')}`);
		cidades = ibges.filter((i) => encontrados[i]).map((i) => ({ ibge: Number(i), cidade: encontrados[i].cidade, uf: UFS[Number(encontrados[i].uf)] || String(i).slice(0, 2) }));
	}

	return { dados: { nome, regiao_id: regiao, vendedor_id: vendedor || null }, cidades, problemas };
}

async function gravarCidades(codigo, cidades, transaction) {
	if (!cidades) return;
	await SubregiaoCidade.destroy({ where: { subregiao_id: codigo, ibge: { [Op.notIn]: cidades.length ? cidades.map((c) => c.ibge) : [0] } }, transaction });
	const atuais = (await SubregiaoCidade.findAll({ where: { subregiao_id: codigo }, attributes: ['ibge'], raw: true, transaction })).map((c) => Number(c.ibge));
	const novas = cidades.filter((c) => !atuais.includes(c.ibge)).map((c) => ({ ...c, subregiao_id: codigo }));
	if (novas.length) await SubregiaoCidade.bulkCreate(novas, { transaction });
}

/** GET /subregiao/filtros — catálogo do filtro avançado da listagem. */
module.exports.filtros = (req, res) => filtrosSubregiao.catalogo(req, res);

module.exports.index = async function (req, res) {
	try {
		const q = req.query;
		const where = [];

		const texto = String(q.texto || '').trim();
		if (texto) {
			const busca = [{ nome: { [Op.like]: `%${texto}%` } }];
			if (/^\d+$/.test(texto)) busca.push({ codigo: Number(helper.verificarDecodificarPk(texto)) });
			// Busca também pelo nome da cidade
			busca.push(Sequelize.literal(`EXISTS (SELECT 1 FROM subregiao_cidades c WHERE c.SUBREGIAO_ID = subregioes.CODIGO AND c.CIDADE LIKE ${publico.escape(`%${texto}%`)})`));
			where.push({ [Op.or]: busca });
		}
		if (q.regiao_id !== undefined && q.regiao_id !== '') where.push({ regiao_id: Number(helper.verificarDecodificarPk(q.regiao_id)) || 0 });
		if (q.vendedor_id) where.push({ vendedor_id: Number(helper.verificarDecodificarPk(q.vendedor_id)) || 0 });
		if (/^[A-Z]{2}$/.test(q.uf || '')) {
			where.push(Sequelize.literal(`EXISTS (SELECT 1 FROM subregiao_cidades c WHERE c.SUBREGIAO_ID = subregioes.CODIGO AND c.UF = ${publico.escape(q.uf)})`));
		}

		// Filtro avançado (JSON, catálogo em ./subregiao_filtros.js)
		if (q.avancado) {
			try {
				const compilado = compilar(q.avancado, filtrosSubregiao.campos(), { permitido: await filtrosSubregiao.permitido(req) });
				if (compilado.sql) where.push({ [Op.and]: Sequelize.literal(sqlComValores(compilado, (v) => Subregiao.sequelize.escape(v))) });
			} catch (erro) {
				if (erro instanceof ErroFiltro) return res.status(422).json({ message: erro.message, erros: [erro.message] });
				throw erro;
			}
		}
		if (q.somente_total === '1') return res.json({ total: await Subregiao.count({ where: { [Op.and]: where } }) });
		// Colunas escolhidas na grid que não são atributos do cadastro (devolvidas como col_<chave>)
		const catalogo = filtrosSubregiao.colunas();
		const extras = q.colunas ? colunasGrid.colunasValidas(catalogo, q.colunas).filter((c) => catalogo[c].sql) : [];

		let order = [['nome', 'ASC']];
		try {
			const pedida = JSON.parse(q.ordem || '[]')[0];
			const direcao = pedida && String(pedida.ordem).toLowerCase() === 'desc' ? 'DESC' : 'ASC';
			if (pedida && ORDENACOES[pedida.campo]) {
				order = [[ORDENACOES[pedida.campo], direcao], ['codigo', 'ASC']];
			} else if (pedida && extras.includes(pedida.campo)) {
				order = [[Sequelize.literal(`\`col_${pedida.campo}\``), direcao], ['codigo', 'ASC']];
			}
		} catch (e) { /* ordem inválida: usa a padrão */ }

		const condicao = { where: { [Op.and]: where }, order, attributes: { include: [...EXTRAS, ...extras.map((c) => [Sequelize.literal(catalogo[c].sql), `col_${c}`])] } };
		const limit = q.limit === undefined ? 100 : parseInt(q.limit, 10);
		if (limit > 0) {
			condicao.limit = limit;
			condicao.offset = Math.max(parseInt(q.offset, 10) || 0, 0);
		}

		const total = await Subregiao.count({ where: condicao.where });
		res.json({ total, data: await Subregiao.findAll(condicao) });
	} catch (erro) {
		console.log(erro);
		res.status(500).send({ erro: erro.message || erro });
	}
}

module.exports.read = async function (req, res) {
	try {
		const subregiao = await Subregiao.findOne({ where: { codigo: helper.verificarDecodificarPk(req.params.id) }, attributes: { include: EXTRAS } });
		if (!subregiao) return res.status(404).json({ message: 'Sub-região não encontrada.' });
		const dados = { ...subregiao.get({ plain: true }), cidades: await cidadesDa(subregiao.codigo) };
		res.json(dados);
	} catch (erro) {
		console.log(erro);
		res.status(500).send({ erro: erro.message || erro });
	}
}

// Municípios (tabela do desktop) para escolher as cidades da sub-região
module.exports.municipios = async function (req, res) {
	try {
		const texto = String(req.query.texto || '').trim();
		const uf = String(req.query.uf || '').toUpperCase();
		const condicoes = [];
		const replacements = {};
		if (/^\d{7}$/.test(texto)) {
			condicoes.push('CODIGO_IBGE = :ibge');
			replacements.ibge = texto;
		} else if (texto) {
			condicoes.push('NOME LIKE :nome');
			replacements.nome = `%${texto}%`;
		}
		if (CODIGO_UF[uf]) {
			condicoes.push('UF = :uf');
			replacements.uf = CODIGO_UF[uf];
		}
		const where = condicoes.length ? `WHERE ${condicoes.join(' AND ')}` : '';
		const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 20, 1), 100);
		const offset = Math.max(parseInt(req.query.offset, 10) || 0, 0);

		const [{ total }] = await publico.query(`SELECT COUNT(*) total FROM municipios ${where}`, { replacements, type: QueryTypes.SELECT });
		const linhas = await publico.query(
			`SELECT CODIGO_IBGE ibge, NOME cidade, UF uf, CAPITAL_INTERIOR capital FROM municipios ${where} ORDER BY NOME, UF LIMIT ${limit} OFFSET ${offset}`,
			{ replacements, type: QueryTypes.SELECT }
		);
		res.json({ total, data: linhas.map((m) => ({ ibge: Number(m.ibge), cidade: m.cidade, uf: UFS[Number(m.uf)] || '', capital: m.capital === 'CAPITAL' })) });
	} catch (erro) {
		console.log(erro);
		res.status(500).send({ erro: erro.message || erro });
	}
}

module.exports.create = async function (req, res) {
	if (!await helper.verificarPermissao(PERMISSAO_NOVO, req.userId)) return semPermissao(res, 'cadastrar', 'Novo (348.02)');
	try {
		const { dados, cidades, problemas } = await montarDados(req.body || {});
		if (problemas.length) return res.status(422).json({ message: problemas.join('; ') });

		const codigo = await publico.transaction(async (transaction) => {
			const subregiao = await Subregiao.create(dados, { transaction });
			await gravarCidades(subregiao.codigo, cidades || [], transaction);
			return subregiao.codigo;
		});
		await auditoria.registrar(req, { ...LOG, registroId: codigo, acao: 'I', depois: await paraLog(codigo), descricao: dados.nome });
		res.json({ codigo, ...dados });
	} catch (erro) {
		console.log(erro);
		res.status(500).send({ erro: erro.message || erro });
	}
}

module.exports.update = async function (req, res) {
	if (!await helper.verificarPermissao(PERMISSAO_ALTERAR, req.userId)) return semPermissao(res, 'alterar', 'Alterar (348.03)');
	const id = req.params.id;
	try {
		const codigo = Number(helper.verificarDecodificarPk(id)) || 0;
		const subregiao = await Subregiao.findOne({ where: { codigo } });
		if (!subregiao) return res.status(404).json({ message: `Sub-região ${id} não encontrada.` });

		const { dados, cidades, problemas } = await montarDados(req.body || {}, codigo);
		if (problemas.length) return res.status(422).json({ message: problemas.join('; ') });

		const antes = await paraLog(codigo);
		await publico.transaction(async (transaction) => {
			await subregiao.update(dados, { transaction });
			await gravarCidades(codigo, cidades, transaction);
		});
		await auditoria.registrar(req, { ...LOG, registroId: codigo, acao: 'A', antes, depois: await paraLog(codigo), descricao: dados.nome });
		res.json({ codigo, ...dados });
	} catch (erro) {
		console.log(erro);
		res.status(500).send({ erro: erro.message || erro });
	}
}

module.exports.delete = async function (req, res) {
	if (!await helper.verificarPermissao(PERMISSAO_EXCLUIR, req.userId)) return semPermissao(res, 'excluir', 'Excluir (348.04)');
	const id = req.params.id;
	const codigos = String(id).split(',').map((valor) => Number(helper.verificarDecodificarPk(valor)) || 0);
	try {
		// Sub-região com clientes vinculados não pode ser excluída
		const emUso = await publico.query(
			`SELECT s.CODIGO codigo, s.NOME nome, (SELECT COUNT(*) FROM clientes_subregiao cs WHERE cs.SUBREGIAO = s.CODIGO) clientes
			   FROM subregioes s WHERE s.CODIGO IN (:codigos) HAVING clientes > 0`,
			{ replacements: { codigos }, type: QueryTypes.SELECT }
		);
		if (emUso.length) {
			return res.status(409).json({
				message: `Sub-região com clientes vinculados não pode ser excluída; retire-a dos clientes antes. ${emUso.map((s) => `Sub-região ${s.codigo} (${s.nome}): ${s.clientes} cliente(s)`).join('; ')}`
			});
		}

		const excluidas = await Subregiao.findAll({ where: { codigo: { [Op.in]: codigos } }, raw: true });
		if (!excluidas.length) return res.status(404).json({ message: `Sub-região(ões) ${id} não encontrada(s).` });
		const logs = [];
		for (const s of excluidas) logs.push({ codigo: s.codigo, antes: await paraLog(s.codigo), nome: s.nome });
		await publico.transaction(async (transaction) => {
			await SubregiaoCidade.destroy({ where: { subregiao_id: { [Op.in]: codigos } }, transaction });
			await Subregiao.destroy({ where: { codigo: { [Op.in]: codigos } }, transaction });
		});
		for (const l of logs) await auditoria.registrar(req, { ...LOG, registroId: l.codigo, acao: 'E', antes: l.antes, descricao: l.nome });
		res.json({ message: `${excluidas.length} sub-região(ões) removida(s).` });
	} catch (erro) {
		console.log(erro);
		res.status(500).send({ erro: erro.message || erro });
	}
}
