const Op = require('sequelize').Op;
const Sequelize = require('sequelize');
const Categoria = require('../../models/geral/categoria');
const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const { emUso, referenciaBloqueada, PRINCIPAL } = require('../../utils/usos');

// Parâmetros > Colaboradores > Configurar Permissões > Cadastros > Produtos > 1002 - Categorias
const PERMISSAO_NOVO = '1002.02';
const PERMISSAO_ALTERAR = '1002.03';
const PERMISSAO_EXCLUIR = '1002.04';
const CAMINHO_PERMISSAO = 'Módulo Parâmetros e Configurações &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Venda e Faturamento &gt; Cadastros &gt; Produtos &gt; 1002 - Categorias';

const ORDENACOES = { codigo: 'codigo', descricao: 'descricao', ativo: 'ativo', qtd_produtos: Sequelize.literal('qtd_produtos') };
// Produtos da categoria (sem chave estrangeira: o desktop grava 0 para "sem categoria")
const EXTRAS = [[Sequelize.literal('(SELECT COUNT(*) FROM cad_prod p WHERE p.CATEGORIA = cad_categ.CODIGO)'), 'qtd_produtos']];

// Cadastros que usam a categoria: com algum deles a categoria não pode ser excluída
const USOS = [
	{ nome: 'produto(s)', sql: 'SELECT COUNT(*) qtd FROM cad_prod WHERE CATEGORIA = :codigo' },
	{ nome: 'grade(s)', sql: 'SELECT COUNT(*) qtd FROM grades WHERE CATEGORIA = :codigo' },
	{ nome: 'grupo(s) de produtos', sql: 'SELECT COUNT(*) qtd FROM cad_pgru WHERE CATEGORIA_PRODUTO_ID = :codigo' },
];

const LOG = { tabela: 'cad_categ', entidade: 'Categoria de produto', rotulos: { descricao: 'Descrição', ativo: 'Situação' }, ignorar: ['qtd_produtos', 'data_cadastro'] };

function semPermissao(res, acao, funcao) {
	return res.status(403).json({
		message: `Você não tem permissão para ${acao} categorias de produtos.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHO_PERMISSAO} &gt; Marcar ${funcao}</small>`
	});
}

const hoje = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'America/Sao_Paulo' });
const paraLog = (categoria) => {
	const m = { ...categoria.get({ plain: true }) };
	m.ativo = m.ativo === 'N' ? 'Inativa' : 'Ativa';
	return m;
};

async function montarDados(body, codigoAtual = null) {
	const descricao = String(body.descricao || '').trim().toUpperCase();
	const problemas = [];
	if (!descricao) problemas.push('Informe a descrição');
	else if (descricao.length > 50) problemas.push('A descrição deve ter até 50 caracteres');
	else {
		// Os repetidos que já existem ficam; não se cadastra um novo igual
		const where = { descricao };
		if (codigoAtual) where.codigo = { [Op.ne]: codigoAtual };
		if (await Categoria.count({ where })) problemas.push('Já existe uma categoria com esta descrição');
	}
	return { dados: { descricao, ativo: body.ativo === 'N' ? 'N' : 'S' }, problemas };
}

module.exports.index = async function (req, res) {
	try {
		const q = req.query;
		const where = [];

		const texto = String(q.texto || '').trim();
		if (texto) {
			const busca = [{ descricao: { [Op.like]: `%${texto}%` } }];
			if (/^\d+$/.test(texto)) busca.push({ codigo: Number(helper.verificarDecodificarPk(texto)) });
			where.push({ [Op.or]: busca });
		}
		if (['S', 'N'].includes(q.ativo)) where.push({ ativo: q.ativo });
		if (q.data_inicial) where.push({ data_cadastro: { [Op.gte]: q.data_inicial } });
		if (q.data_final) where.push({ data_cadastro: { [Op.lte]: q.data_final } });

		let order = [['descricao', 'ASC']];
		try {
			const pedida = JSON.parse(q.ordem || '[]')[0];
			if (pedida && ORDENACOES[pedida.campo]) {
				const direcao = String(pedida.ordem).toLowerCase() === 'desc' ? 'DESC' : 'ASC';
				order = [[ORDENACOES[pedida.campo], direcao], ['codigo', 'ASC']];
			}
		} catch (e) { /* ordem inválida: usa a padrão */ }

		const condicao = { where: { [Op.and]: where }, order, attributes: { include: EXTRAS } };
		const limit = q.limit === undefined ? 100 : parseInt(q.limit, 10);
		if (limit > 0) {
			condicao.limit = limit;
			condicao.offset = Math.max(parseInt(q.offset, 10) || 0, 0);
		}

		const total = await Categoria.count({ where: condicao.where });
		res.json({ total, data: await Categoria.findAll(condicao) });
	} catch (erro) {
		console.log(erro);
		res.status(500).send({ erro: erro.message || erro });
	}
}

module.exports.read = async function (req, res) {
	try {
		const categoria = await Categoria.findOne({ where: { codigo: helper.verificarDecodificarPk(req.params.id) }, attributes: { include: EXTRAS } });
		if (!categoria) return res.status(404).json({ message: 'Categoria não encontrada.' });
		res.json(categoria);
	} catch (erro) {
		console.log(erro);
		res.status(500).send({ erro: erro.message || erro });
	}
}

module.exports.create = async function (req, res) {
	if (!await helper.verificarPermissao(PERMISSAO_NOVO, req.userId)) return semPermissao(res, 'cadastrar', 'Novo (1002.02)');
	try {
		const { dados, problemas } = await montarDados(req.body || {});
		if (problemas.length) return res.status(422).json({ message: problemas.join('; ') });

		dados.data_cadastro = hoje();
		const categoria = await Categoria.create(dados);
		await auditoria.registrar(req, { ...LOG, registroId: categoria.get('codigo'), acao: 'I', depois: paraLog(categoria), descricao: categoria.descricao });
		res.json(categoria);
	} catch (erro) {
		console.log(erro);
		res.status(500).send({ erro: erro.message || erro });
	}
}

module.exports.update = async function (req, res) {
	if (!await helper.verificarPermissao(PERMISSAO_ALTERAR, req.userId)) return semPermissao(res, 'alterar', 'Alterar (1002.03)');
	const id = req.params.id;
	try {
		const codigo = helper.verificarDecodificarPk(id);
		const categoria = await Categoria.findOne({ where: { codigo } });
		if (!categoria) return res.status(404).json({ message: `Categoria ${id} não encontrada.` });

		const { dados, problemas } = await montarDados(req.body || {}, codigo);
		if (problemas.length) return res.status(422).json({ message: problemas.join('; ') });

		const antes = paraLog(categoria);
		await categoria.update(dados);
		await auditoria.registrar(req, { ...LOG, registroId: categoria.get('codigo'), acao: 'A', antes, depois: paraLog(categoria), descricao: categoria.descricao });
		res.json(categoria);
	} catch (erro) {
		console.log(erro);
		res.status(500).send({ erro: erro.message || erro });
	}
}

module.exports.delete = async function (req, res) {
	if (!await helper.verificarPermissao(PERMISSAO_EXCLUIR, req.userId)) return semPermissao(res, 'excluir', 'Excluir (1002.04)');
	const id = req.params.id;
	const codigos = String(id).split(',').map((valor) => Number(helper.verificarDecodificarPk(valor)) || 0);
	try {
		const categorias = await Categoria.findAll({ where: { codigo: { [Op.in]: codigos } } });
		if (!categorias.length) return res.status(404).json({ message: `Categoria(s) ${id} não encontrada(s).` });

		// Categoria em uso não é excluída: o caminho é inativar
		const bloqueadas = [];
		for (const categoria of categorias) {
			const usos = await emUso(USOS, { codigo: Number(helper.verificarDecodificarPk(categoria.codigo)) });
			if (usos.length) bloqueadas.push(`${categoria.descricao}: ${usos.join(', ')}`);
		}
		if (bloqueadas.length) return res.status(409).json({ message: `Categoria em uso não pode ser excluída; inative o cadastro. ${bloqueadas.join('; ')}` });

		await Categoria.destroy({ where: { codigo: { [Op.in]: codigos } } });
		for (const categoria of categorias) await auditoria.registrar(req, { ...LOG, registroId: categoria.get('codigo'), acao: 'E', antes: paraLog(categoria), descricao: categoria.descricao });
		res.json({ message: `${categorias.length} categoria(s) removida(s).` });
	} catch (erro) {
		// Chave estrangeira do banco (ex.: balanços do desktop) ainda aponta para o registro
		const tabela = referenciaBloqueada(erro);
		if (tabela) return res.status(409).json({ message: `A categoria não pode ser excluída porque ainda é usada na tabela ${tabela} do SAX desktop; inative o cadastro.` });
		console.log(erro);
		res.status(500).send({ erro: erro.message || erro });
	}
}
