const Op = require('sequelize').Op;
const Sequelize = require('sequelize');
const { QueryTypes } = require('sequelize');
const Regiao = require('../../models/geral/regiao');
const publico = require('../../databases/sq_publico');
const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const bancoEmpresa = require('../../utils/banco_empresa');
const { compilar, sqlComValores, ErroFiltro } = require('../../utils/filtro_avancado');
const colunasGrid = require('../../utils/colunas_grid');
const filtrosRegiao = require('./regiao_filtros');

// Parâmetros > Colaboradores > Configurar Permissões > Cadastros > Clientes > 347 - Regiões
const PERMISSAO_NOVO = '347.02';
const PERMISSAO_ALTERAR = '347.03';
const PERMISSAO_EXCLUIR = '347.04';
const CAMINHO_PERMISSAO = 'Módulo Parâmetros e Configurações &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Venda e Faturamento &gt; Cadastros &gt; Clientes &gt; 347 - Regiões';

const ORDENACOES = { codigo: 'codigo', nome: 'nome', qtd_subregioes: Sequelize.literal('qtd_subregioes') };
// Sub-regiões da região (sem chave estrangeira: o desktop grava 0 para "sem região")
const QTD_SUBREGIOES = Sequelize.literal('(SELECT COUNT(*) FROM subregioes s WHERE s.REGIAO = regioes.CODIGO)');

const LOG = { tabela: 'regioes', entidade: 'Região', rotulos: { nome: 'Nome' }, ignorar: ['qtd_subregioes'] };

function semPermissao(res, acao, funcao) {
	return res.status(403).json({
		message: `Você não tem permissão para ${acao} regiões.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHO_PERMISSAO} &gt; Marcar ${funcao}</small>`
	});
}

const simples = (regiao) => ({ ...regiao.get({ plain: true }) });

async function montarDados(body, codigoAtual = null) {
	const nome = String(body.nome || '').trim();
	const problemas = [];
	if (!nome) problemas.push('Informe o nome');
	else if (nome.length > 100) problemas.push('O nome deve ter até 100 caracteres');
	else {
		const where = { nome };
		if (codigoAtual) where.codigo = { [Op.ne]: codigoAtual };
		if (await Regiao.count({ where })) problemas.push('Já existe uma região com este nome');
	}
	return { dados: { nome }, problemas };
}

/** GET /regiao/filtros — catálogo do filtro avançado da listagem. */
module.exports.filtros = (req, res) => filtrosRegiao.catalogo(req, res);

module.exports.index = async function (req, res) {
	try {
		const q = req.query;
		const where = [];

		const texto = String(q.texto || '').trim();
		if (texto) {
			const busca = [{ nome: { [Op.like]: `%${texto}%` } }];
			if (/^\d+$/.test(texto)) busca.push({ codigo: Number(helper.verificarDecodificarPk(texto)) });
			where.push({ [Op.or]: busca });
		}

		// Filtro avançado (JSON, catálogo em ./regiao_filtros.js)
		if (q.avancado) {
			try {
				const compilado = compilar(q.avancado, filtrosRegiao.campos(), { permitido: await filtrosRegiao.permitido(req) });
				if (compilado.sql) where.push({ [Op.and]: Sequelize.literal(sqlComValores(compilado, (v) => Regiao.sequelize.escape(v))) });
			} catch (erro) {
				if (erro instanceof ErroFiltro) return res.status(422).json({ message: erro.message, erros: [erro.message] });
				throw erro;
			}
		}
		if (q.somente_total === '1') return res.json({ total: await Regiao.count({ where: { [Op.and]: where } }) });
		// Colunas escolhidas na grid que não são atributos do cadastro (devolvidas como col_<chave>)
		const catalogo = filtrosRegiao.colunas();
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

		const condicao = {
			where: { [Op.and]: where }, order,
			attributes: { include: [[QTD_SUBREGIOES, 'qtd_subregioes'], ...extras.map((c) => [Sequelize.literal(catalogo[c].sql), `col_${c}`])] },
		};
		const limit = q.limit === undefined ? 100 : parseInt(q.limit, 10);
		if (limit > 0) {
			condicao.limit = limit;
			condicao.offset = Math.max(parseInt(q.offset, 10) || 0, 0);
		}

		const total = await Regiao.count({ where: condicao.where });
		res.json({ total, data: await Regiao.findAll(condicao) });
	} catch (erro) {
		console.log(erro);
		res.status(500).send({ erro: erro.message || erro });
	}
}

module.exports.read = async function (req, res) {
	try {
		const regiao = await Regiao.findOne({
			where: { codigo: helper.verificarDecodificarPk(req.params.id) },
			attributes: { include: [[QTD_SUBREGIOES, 'qtd_subregioes']] },
		});
		if (!regiao) return res.status(404).json({ message: 'Região não encontrada.' });
		res.json(regiao);
	} catch (erro) {
		console.log(erro);
		res.status(500).send({ erro: erro.message || erro });
	}
}

module.exports.create = async function (req, res) {
	if (!await helper.verificarPermissao(PERMISSAO_NOVO, req.userId)) return semPermissao(res, 'cadastrar', 'Novo (347.02)');
	try {
		const { dados, problemas } = await montarDados(req.body || {});
		if (problemas.length) return res.status(422).json({ message: problemas.join('; ') });

		const regiao = await Regiao.create(dados);
		await auditoria.registrar(req, { ...LOG, registroId: regiao.get('codigo'), acao: 'I', depois: simples(regiao), descricao: regiao.nome });
		res.json(regiao);
	} catch (erro) {
		console.log(erro);
		res.status(500).send({ erro: erro.message || erro });
	}
}

module.exports.update = async function (req, res) {
	if (!await helper.verificarPermissao(PERMISSAO_ALTERAR, req.userId)) return semPermissao(res, 'alterar', 'Alterar (347.03)');
	const id = req.params.id;
	try {
		const codigo = helper.verificarDecodificarPk(id);
		const regiao = await Regiao.findOne({ where: { codigo } });
		if (!regiao) return res.status(404).json({ message: `Região ${id} não encontrada.` });

		const { dados, problemas } = await montarDados(req.body || {}, codigo);
		if (problemas.length) return res.status(422).json({ message: problemas.join('; ') });

		const antes = simples(regiao);
		await regiao.update(dados);
		await auditoria.registrar(req, { ...LOG, registroId: regiao.get('codigo'), acao: 'A', antes, depois: simples(regiao), descricao: regiao.nome });
		res.json(regiao);
	} catch (erro) {
		console.log(erro);
		res.status(500).send({ erro: erro.message || erro });
	}
}

module.exports.delete = async function (req, res) {
	if (!await helper.verificarPermissao(PERMISSAO_EXCLUIR, req.userId)) return semPermissao(res, 'excluir', 'Excluir (347.04)');
	const id = req.params.id;
	const codigos = String(id).split(',').map((valor) => Number(helper.verificarDecodificarPk(valor)) || 0);
	try {
		// Região com sub-regiões ou usada em regras de comissão de marketplace não pode ser excluída
		const emUso = await publico.query(
			`SELECT r.CODIGO codigo,
			        (SELECT COUNT(*) FROM subregioes s WHERE s.REGIAO = r.CODIGO) subregioes,
			        (SELECT COUNT(*) FROM \`${bancoEmpresa.prefixo()}_principal\`.regra_comis_marketplace_regiao m WHERE m.REGIAO_ID = r.CODIGO) regras
			   FROM regioes r WHERE r.CODIGO IN (:codigos)
			 HAVING subregioes > 0 OR regras > 0`,
			{ replacements: { codigos }, type: QueryTypes.SELECT }
		);
		if (emUso.length) {
			return res.status(409).json({
				message: `Região em uso não pode ser excluída. ${emUso.map((r) => `Região ${r.codigo}: ${r.subregioes} sub-região(ões), ${r.regras} regra(s) de comissão`).join('; ')}`
			});
		}

		const excluidas = await Regiao.findAll({ where: { codigo: { [Op.in]: codigos } } });
		if (!excluidas.length) return res.status(404).json({ message: `Região(ões) ${id} não encontrada(s).` });
		await Regiao.destroy({ where: { codigo: { [Op.in]: codigos } } });
		for (const regiao of excluidas) {
			await auditoria.registrar(req, { ...LOG, registroId: regiao.get('codigo'), acao: 'E', antes: simples(regiao), descricao: regiao.nome });
		}
		res.json({ message: `${excluidas.length} região(ões) removida(s).` });
	} catch (erro) {
		console.log(erro);
		res.status(500).send({ erro: erro.message || erro });
	}
}
