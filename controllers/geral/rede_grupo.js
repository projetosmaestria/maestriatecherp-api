const Op = require('sequelize').Op;
const Sequelize = require('sequelize');
const { QueryTypes } = require('sequelize');
const RedeGrupo = require('../../models/geral/rede_grupo');
const publico = require('../../databases/sq_publico');
const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const bancoEmpresa = require('../../utils/banco_empresa');
const { compilar, sqlComValores, ErroFiltro } = require('../../utils/filtro_avancado');
const colunasGrid = require('../../utils/colunas_grid');
const filtrosRede = require('./rede_grupo_filtros');

// Parâmetros > Colaboradores > Configurar Permissões > Cadastros > Clientes > 351 - Redes/Grupos
const PERMISSAO_NOVO = '351.02';
const PERMISSAO_ALTERAR = '351.03';
const PERMISSAO_EXCLUIR = '351.04';
const CAMINHO_PERMISSAO = 'Módulo Parâmetros e Configurações &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Venda e Faturamento &gt; Cadastros &gt; Clientes &gt; 351 - Redes/Grupos';

const PRINCIPAL = bancoEmpresa.banco('principal');
const ORDENACOES = { codigo: 'codigo', nome: 'nome', email: 'email', ativo: 'ativo', data_cadastro: 'data_cadastro', qtd_clientes: Sequelize.literal('qtd_clientes') };
// Cadastros que usam a rede (sem chave estrangeira: o desktop grava 0 para "sem rede")
const QTD_CLIENTES = Sequelize.literal('(SELECT COUNT(*) FROM cad_clie c WHERE c.REDE_GRUPO = redes_grupos.CODIGO)');
const CENTRO_CUSTO_NOME = () => Sequelize.literal(`(SELECT cc.NOME FROM ${PRINCIPAL}.centro_custo cc WHERE cc.CODIGO = redes_grupos.CENTRO_CUSTO_ID)`);
const EXTRAS = () => [[QTD_CLIENTES, 'qtd_clientes'], [CENTRO_CUSTO_NOME(), 'centro_custo_nome']];

const LOG = {
	tabela: 'redes_grupos',
	entidade: 'Rede/grupo',
	rotulos: { nome: 'Nome', email: 'E-mail', ativo: 'Situação', centro_custo_id: 'Centro de custo' },
	ignorar: ['qtd_clientes', 'centro_custo_nome', 'data_cadastro'],
};

function semPermissao(res, acao, funcao) {
	return res.status(403).json({
		message: `Você não tem permissão para ${acao} redes/grupos.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHO_PERMISSAO} &gt; Marcar ${funcao}</small>`
	});
}

const hoje = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'America/Sao_Paulo' });

async function paraLog(rede) {
	const r = { ...rede.get({ plain: true }) };
	r.ativo = r.ativo === 'N' ? 'Inativa' : 'Ativa';
	if (r.centro_custo_id) {
		const [cc] = await publico.query(`SELECT NOME nome FROM ${PRINCIPAL}.centro_custo WHERE CODIGO = :c`, { replacements: { c: r.centro_custo_id }, type: QueryTypes.SELECT });
		r.centro_custo_id = `${r.centro_custo_id}${cc ? ` - ${cc.nome}` : ''}`;
	} else {
		r.centro_custo_id = '';
	}
	return r;
}

async function montarDados(body, codigoAtual = null) {
	const nome = String(body.nome || '').trim();
	const email = String(body.email || '').trim().toLowerCase();
	const centro = Number(body.centro_custo_id) || null;
	const problemas = [];

	if (!nome) problemas.push('Informe o nome');
	else if (nome.length > 100) problemas.push('O nome deve ter até 100 caracteres');
	else {
		const where = { nome };
		if (codigoAtual) where.codigo = { [Op.ne]: codigoAtual };
		if (await RedeGrupo.count({ where })) problemas.push('Já existe uma rede/grupo com este nome');
	}
	if (email.length > 100) problemas.push('O e-mail deve ter até 100 caracteres');
	else if (email && !/^\S+@\S+\.\S+$/.test(email.split(/[;,]/)[0].trim())) problemas.push('E-mail inválido');

	// Centro de custo: precisa existir e só pode estar em uma rede (índice único no banco)
	if (centro) {
		const [cc] = await publico.query(`SELECT CODIGO codigo FROM ${PRINCIPAL}.centro_custo WHERE CODIGO = :c`, { replacements: { c: centro }, type: QueryTypes.SELECT });
		if (!cc) problemas.push('Centro de custo não encontrado');
		else {
			const where = { centro_custo_id: centro };
			if (codigoAtual) where.codigo = { [Op.ne]: codigoAtual };
			const outra = await RedeGrupo.findOne({ where, attributes: ['codigo', 'nome'] });
			if (outra) problemas.push(`O centro de custo já está vinculado à rede ${outra.codigo} (${outra.nome})`);
		}
	}

	return { dados: { nome, email, centro_custo_id: centro, ativo: body.ativo === 'N' ? 'N' : 'S' }, problemas };
}

/** GET /rede_grupo/filtros — catálogo do filtro avançado da listagem. */
module.exports.filtros = (req, res) => filtrosRede.catalogo(req, res);

module.exports.index = async function (req, res) {
	try {
		const q = req.query;
		const where = [];

		const texto = String(q.texto || '').trim();
		if (texto) {
			const busca = [{ nome: { [Op.like]: `%${texto}%` } }, { email: { [Op.like]: `%${texto}%` } }];
			if (/^\d+$/.test(texto)) busca.push({ codigo: Number(helper.verificarDecodificarPk(texto)) });
			where.push({ [Op.or]: busca });
		}
		if (['S', 'N'].includes(q.ativo)) where.push({ ativo: q.ativo });
		if (q.data_inicial) where.push({ data_cadastro: { [Op.gte]: q.data_inicial } });
		if (q.data_final) where.push({ data_cadastro: { [Op.lte]: q.data_final } });

		// Filtro avançado (JSON, catálogo em ./rede_grupo_filtros.js)
		if (q.avancado) {
			try {
				const compilado = compilar(q.avancado, filtrosRede.campos(), { permitido: await filtrosRede.permitido(req) });
				if (compilado.sql) where.push({ [Op.and]: Sequelize.literal(sqlComValores(compilado, (v) => RedeGrupo.sequelize.escape(v))) });
			} catch (erro) {
				if (erro instanceof ErroFiltro) return res.status(422).json({ message: erro.message, erros: [erro.message] });
				throw erro;
			}
		}
		if (q.somente_total === '1') return res.json({ total: await RedeGrupo.count({ where: { [Op.and]: where } }) });
		// Colunas escolhidas na grid que não são atributos do cadastro (devolvidas como col_<chave>)
		const catalogo = filtrosRede.colunas();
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

		const condicao = { where: { [Op.and]: where }, order, attributes: { include: [...EXTRAS(), ...extras.map((c) => [Sequelize.literal(catalogo[c].sql), `col_${c}`])] } };
		const limit = q.limit === undefined ? 100 : parseInt(q.limit, 10);
		if (limit > 0) {
			condicao.limit = limit;
			condicao.offset = Math.max(parseInt(q.offset, 10) || 0, 0);
		}

		const total = await RedeGrupo.count({ where: condicao.where });
		res.json({ total, data: await RedeGrupo.findAll(condicao) });
	} catch (erro) {
		console.log(erro);
		res.status(500).send({ erro: erro.message || erro });
	}
}

module.exports.read = async function (req, res) {
	try {
		const rede = await RedeGrupo.findOne({ where: { codigo: helper.verificarDecodificarPk(req.params.id) }, attributes: { include: EXTRAS() } });
		if (!rede) return res.status(404).json({ message: 'Rede/grupo não encontrado.' });
		res.json(rede);
	} catch (erro) {
		console.log(erro);
		res.status(500).send({ erro: erro.message || erro });
	}
}

module.exports.create = async function (req, res) {
	if (!await helper.verificarPermissao(PERMISSAO_NOVO, req.userId)) return semPermissao(res, 'cadastrar', 'Novo (351.02)');
	try {
		const { dados, problemas } = await montarDados(req.body || {});
		if (problemas.length) return res.status(422).json({ message: problemas.join('; ') });

		dados.data_cadastro = hoje();
		const rede = await RedeGrupo.create(dados);
		await auditoria.registrar(req, { ...LOG, registroId: rede.get('codigo'), acao: 'I', depois: await paraLog(rede), descricao: rede.nome });
		res.json(rede);
	} catch (erro) {
		console.log(erro);
		res.status(500).send({ erro: erro.message || erro });
	}
}

module.exports.update = async function (req, res) {
	if (!await helper.verificarPermissao(PERMISSAO_ALTERAR, req.userId)) return semPermissao(res, 'alterar', 'Alterar (351.03)');
	const id = req.params.id;
	try {
		const codigo = helper.verificarDecodificarPk(id);
		const rede = await RedeGrupo.findOne({ where: { codigo } });
		if (!rede) return res.status(404).json({ message: `Rede/grupo ${id} não encontrado.` });

		const { dados, problemas } = await montarDados(req.body || {}, codigo);
		if (problemas.length) return res.status(422).json({ message: problemas.join('; ') });

		const antes = await paraLog(rede);
		await rede.update(dados);
		await auditoria.registrar(req, { ...LOG, registroId: rede.get('codigo'), acao: 'A', antes, depois: await paraLog(rede), descricao: rede.nome });
		res.json(rede);
	} catch (erro) {
		console.log(erro);
		res.status(500).send({ erro: erro.message || erro });
	}
}

module.exports.delete = async function (req, res) {
	if (!await helper.verificarPermissao(PERMISSAO_EXCLUIR, req.userId)) return semPermissao(res, 'excluir', 'Excluir (351.04)');
	const id = req.params.id;
	const codigos = String(id).split(',').map((valor) => Number(helper.verificarDecodificarPk(valor)) || 0);
	try {
		// Rede usada em clientes, prospects ou fornecedores não pode ser excluída: o caminho é inativar
		const emUso = await publico.query(
			`SELECT r.CODIGO codigo,
			        (SELECT COUNT(*) FROM cad_clie c WHERE c.REDE_GRUPO = r.CODIGO) clientes,
			        (SELECT COUNT(*) FROM cad_clie_prospect p WHERE p.REDE_GRUPO = r.CODIGO) prospects,
			        (SELECT COUNT(*) FROM cad_forn f WHERE f.REDE_GRUPO = r.CODIGO) fornecedores
			   FROM redes_grupos r WHERE r.CODIGO IN (:codigos)
			 HAVING clientes > 0 OR prospects > 0 OR fornecedores > 0`,
			{ replacements: { codigos }, type: QueryTypes.SELECT }
		);
		if (emUso.length) {
			return res.status(409).json({
				message: `Rede/grupo em uso não pode ser excluído; inative o cadastro. ${emUso.map((r) => `Rede ${r.codigo}: ${r.clientes} cliente(s), ${r.prospects} prospect(s), ${r.fornecedores} fornecedor(es)`).join('; ')}`
			});
		}

		const excluidas = await RedeGrupo.findAll({ where: { codigo: { [Op.in]: codigos } } });
		if (!excluidas.length) return res.status(404).json({ message: `Rede(s)/grupo(s) ${id} não encontrado(s).` });
		const logs = [];
		for (const rede of excluidas) logs.push({ codigo: rede.get('codigo'), antes: await paraLog(rede), nome: rede.nome });
		await RedeGrupo.destroy({ where: { codigo: { [Op.in]: codigos } } });
		for (const l of logs) await auditoria.registrar(req, { ...LOG, registroId: l.codigo, acao: 'E', antes: l.antes, descricao: l.nome });
		res.json({ message: `${excluidas.length} rede(s)/grupo(s) removido(s).` });
	} catch (erro) {
		console.log(erro);
		res.status(500).send({ erro: erro.message || erro });
	}
}
