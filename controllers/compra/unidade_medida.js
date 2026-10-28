const Op = require('sequelize').Op;
const Sequelize = require('sequelize');
const Unidade = require('../../models/compra/unidade_medida');
const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const { emUso, referenciaBloqueada, PRINCIPAL } = require('../../utils/usos');

// Parâmetros > Colaboradores > Configurar Permissões > Cadastros > Produtos > 1003 - Unidades de medida
const PERMISSAO_NOVO = '1003.02';
const PERMISSAO_ALTERAR = '1003.03';
const PERMISSAO_EXCLUIR = '1003.04';
const CAMINHO_PERMISSAO = 'Módulo Parâmetros e Configurações &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Venda e Faturamento &gt; Cadastros &gt; Produtos &gt; 1003 - Unidades de medida';

const ORDENACOES = { codigo: 'codigo', sigla: 'sigla', descricao: 'descricao', ativo: 'ativo', qtd_produtos: Sequelize.literal('qtd_produtos') };
// Produtos que usam a unidade (unidades do produto em unid_prod)
const EXTRAS = [[Sequelize.literal('(SELECT COUNT(DISTINCT u.PRODUTO) FROM unid_prod u WHERE u.CODUNID = cad_unid.CODIGO)'), 'qtd_produtos']];

// Cadastros que usam a unidade: com algum deles a unidade não pode ser excluída
// (movimentos e notas gravam a sigla em texto, não o código, por isso não entram aqui)
const USOS = [
	{ nome: 'produto(s)', sql: 'SELECT COUNT(DISTINCT PRODUTO) qtd FROM unid_prod WHERE CODUNID = :codigo' },
	{ nome: 'grade(s)', sql: 'SELECT COUNT(DISTINCT GRADE) qtd FROM unid_grade WHERE CODUNID = :codigo' },
];

const TIPOS_BALANCA = ['tpvPeso', 'tpvUnidade'];

const LOG = {
	tabela: 'cad_unid',
	entidade: 'Unidade de medida',
	rotulos: {
		sigla: 'Sigla', descricao: 'Descrição', sigla_unidade_tributaria: 'Sigla tributária', descricao_unidade_tributaria: 'Descrição tributária',
		tipo_medida: 'Tipo de medida (CT-e)', utiliza_balanca: 'Usa balança', unidade_balanca: 'Venda na balança', ativo: 'Situação',
	},
	ignorar: ['qtd_produtos', 'data_cadastro'],
};

function semPermissao(res, acao, funcao) {
	return res.status(403).json({
		message: `Você não tem permissão para ${acao} unidades de medida.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHO_PERMISSAO} &gt; Marcar ${funcao}</small>`
	});
}

const hoje = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'America/Sao_Paulo' });
const paraLog = (unidade) => {
	const m = { ...unidade.get({ plain: true }) };
	m.ativo = m.ativo === 'N' ? 'Inativa' : 'Ativa';
	m.utiliza_balanca = m.utiliza_balanca === 'S' ? 'Sim' : 'Não';
	m.unidade_balanca = m.unidade_balanca === 'tpvUnidade' ? 'Por unidade' : 'Por peso';
	return m;
};

async function montarDados(body, codigoAtual = null) {
	const texto = (campo) => String(body[campo] || '').trim();
	const dados = {
		sigla: texto('sigla').toUpperCase(),
		descricao: texto('descricao').toUpperCase(),
		sigla_unidade_tributaria: texto('sigla_unidade_tributaria').toUpperCase(),
		descricao_unidade_tributaria: texto('descricao_unidade_tributaria').toUpperCase(),
		tipo_medida: texto('tipo_medida').toUpperCase(),
		utiliza_balanca: body.utiliza_balanca === 'S' ? 'S' : 'N',
		unidade_balanca: TIPOS_BALANCA.includes(body.unidade_balanca) ? body.unidade_balanca : 'tpvPeso',
		ativo: body.ativo === 'N' ? 'N' : 'S',
	};
	const problemas = [];
	if (!dados.sigla) problemas.push('Informe a sigla');
	else if (dados.sigla.length > 10) problemas.push('A sigla deve ter até 10 caracteres');
	else {
		// As siglas repetidas que já existem ficam; não se cadastra uma nova igual
		const where = { sigla: dados.sigla };
		if (codigoAtual) where.codigo = { [Op.ne]: codigoAtual };
		if (await Unidade.count({ where })) problemas.push('Já existe uma unidade com esta sigla');
	}
	if (!dados.descricao) problemas.push('Informe a descrição');
	else if (dados.descricao.length > 100) problemas.push('A descrição deve ter até 100 caracteres');
	if (dados.sigla_unidade_tributaria.length > 10) problemas.push('A sigla tributária deve ter até 10 caracteres');
	if (dados.descricao_unidade_tributaria.length > 100) problemas.push('A descrição tributária deve ter até 100 caracteres');
	if (dados.tipo_medida.length > 50) problemas.push('O tipo de medida deve ter até 50 caracteres');
	return { dados, problemas };
}

module.exports.index = async function (req, res) {
	try {
		const q = req.query;
		const where = [];

		const texto = String(q.texto || '').trim();
		if (texto) {
			const busca = [{ sigla: { [Op.like]: `%${texto}%` } }, { descricao: { [Op.like]: `%${texto}%` } }, { sigla_unidade_tributaria: { [Op.like]: `%${texto}%` } }];
			if (/^\d+$/.test(texto)) busca.push({ codigo: Number(helper.verificarDecodificarPk(texto)) });
			where.push({ [Op.or]: busca });
		}
		if (['S', 'N'].includes(q.ativo)) where.push({ ativo: q.ativo });
		if (q.data_inicial) where.push({ data_cadastro: { [Op.gte]: q.data_inicial } });
		if (q.data_final) where.push({ data_cadastro: { [Op.lte]: q.data_final } });

		let order = [['sigla', 'ASC']];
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

		const total = await Unidade.count({ where: condicao.where });
		res.json({ total, data: await Unidade.findAll(condicao) });
	} catch (erro) {
		console.log(erro);
		res.status(500).send({ erro: erro.message || erro });
	}
}

module.exports.read = async function (req, res) {
	try {
		const unidade = await Unidade.findOne({ where: { codigo: helper.verificarDecodificarPk(req.params.id) }, attributes: { include: EXTRAS } });
		if (!unidade) return res.status(404).json({ message: 'Unidade de medida não encontrada.' });
		res.json(unidade);
	} catch (erro) {
		console.log(erro);
		res.status(500).send({ erro: erro.message || erro });
	}
}

module.exports.create = async function (req, res) {
	if (!await helper.verificarPermissao(PERMISSAO_NOVO, req.userId)) return semPermissao(res, 'cadastrar', 'Novo (1003.02)');
	try {
		const { dados, problemas } = await montarDados(req.body || {});
		if (problemas.length) return res.status(422).json({ message: problemas.join('; ') });

		dados.data_cadastro = hoje();
		const unidade = await Unidade.create(dados);
		await auditoria.registrar(req, { ...LOG, registroId: unidade.get('codigo'), acao: 'I', depois: paraLog(unidade), descricao: `${unidade.sigla} - ${unidade.descricao}` });
		res.json(unidade);
	} catch (erro) {
		console.log(erro);
		res.status(500).send({ erro: erro.message || erro });
	}
}

module.exports.update = async function (req, res) {
	if (!await helper.verificarPermissao(PERMISSAO_ALTERAR, req.userId)) return semPermissao(res, 'alterar', 'Alterar (1003.03)');
	const id = req.params.id;
	try {
		const codigo = helper.verificarDecodificarPk(id);
		const unidade = await Unidade.findOne({ where: { codigo } });
		if (!unidade) return res.status(404).json({ message: `Unidade de medida ${id} não encontrada.` });

		const { dados, problemas } = await montarDados(req.body || {}, codigo);
		if (problemas.length) return res.status(422).json({ message: problemas.join('; ') });

		const antes = paraLog(unidade);
		await unidade.update(dados);
		await auditoria.registrar(req, { ...LOG, registroId: unidade.get('codigo'), acao: 'A', antes, depois: paraLog(unidade), descricao: `${unidade.sigla} - ${unidade.descricao}` });
		res.json(unidade);
	} catch (erro) {
		console.log(erro);
		res.status(500).send({ erro: erro.message || erro });
	}
}

module.exports.delete = async function (req, res) {
	if (!await helper.verificarPermissao(PERMISSAO_EXCLUIR, req.userId)) return semPermissao(res, 'excluir', 'Excluir (1003.04)');
	const id = req.params.id;
	const codigos = String(id).split(',').map((valor) => Number(helper.verificarDecodificarPk(valor)) || 0);
	try {
		const unidades = await Unidade.findAll({ where: { codigo: { [Op.in]: codigos } } });
		if (!unidades.length) return res.status(404).json({ message: `Unidade(s) de medida ${id} não encontrada(s).` });

		// Unidade em uso não é excluída: o caminho é inativar
		const bloqueadas = [];
		for (const unidade of unidades) {
			const usos = await emUso(USOS, { codigo: Number(helper.verificarDecodificarPk(unidade.codigo)) });
			if (usos.length) bloqueadas.push(`${unidade.sigla}: ${usos.join(', ')}`);
		}
		if (bloqueadas.length) return res.status(409).json({ message: `Unidade de medida em uso não pode ser excluída; inative o cadastro. ${bloqueadas.join('; ')}` });

		await Unidade.destroy({ where: { codigo: { [Op.in]: codigos } } });
		for (const unidade of unidades) await auditoria.registrar(req, { ...LOG, registroId: unidade.get('codigo'), acao: 'E', antes: paraLog(unidade), descricao: `${unidade.sigla} - ${unidade.descricao}` });
		res.json({ message: `${unidades.length} unidade(s) de medida removida(s).` });
	} catch (erro) {
		// Chave estrangeira do banco (ex.: balanços do desktop) ainda aponta para o registro
		const tabela = referenciaBloqueada(erro);
		if (tabela) return res.status(409).json({ message: `A unidade de medida não pode ser excluída porque ainda é usada na tabela ${tabela} do SAX desktop; inative o cadastro.` });
		console.log(erro);
		res.status(500).send({ erro: erro.message || erro });
	}
}
