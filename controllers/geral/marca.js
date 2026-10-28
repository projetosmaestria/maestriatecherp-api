const Op = require('sequelize').Op;
const Sequelize = require('sequelize');
const Marca = require('../../models/geral/marca');
const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const { emUso, referenciaBloqueada, PRINCIPAL } = require('../../utils/usos');

// Parâmetros > Colaboradores > Configurar Permissões > Cadastros > Produtos > 010 - Editoras / Marcas
const PERMISSAO_NOVO = '010.02';
const PERMISSAO_ALTERAR = '010.03';
const PERMISSAO_EXCLUIR = '010.04';
const CAMINHO_PERMISSAO = 'Módulo Parâmetros e Configurações &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Venda e Faturamento &gt; Cadastros &gt; Produtos &gt; 010 - Editoras / Marcas';

const ORDENACOES = { codigo: 'codigo', descricao: 'descricao', ativo: 'ativo', qtd_produtos: Sequelize.literal('qtd_produtos') };
// Produtos da marca (sem chave estrangeira: o desktop grava 0 para "sem marca")
const EXTRAS = [[Sequelize.literal('(SELECT COUNT(*) FROM cad_prod p WHERE p.MARCA = cad_pmar.CODIGO)'), 'qtd_produtos']];

// Cadastros e regras que usam a marca: com algum deles a marca não pode ser excluída
const USOS = [
	{ nome: 'produto(s)', sql: 'SELECT COUNT(*) qtd FROM cad_prod WHERE MARCA = :codigo' },
	{ nome: 'grade(s)', sql: 'SELECT COUNT(*) qtd FROM grades WHERE MARCA = :codigo' },
	{ nome: 'regra(s) fiscal(is)', sql: `SELECT (SELECT COUNT(*) FROM regras_icms WHERE MARCA = :codigo) + (SELECT COUNT(*) FROM regras_cfop WHERE MARCA = :codigo) + (SELECT COUNT(*) FROM regras_cofins WHERE MARCA = :codigo) + (SELECT COUNT(*) FROM regras_ipi_ii WHERE MARCA = :codigo) + (SELECT COUNT(*) FROM regras_fcp WHERE MARCA = :codigo) + (SELECT COUNT(*) FROM regras_contribprev WHERE MARCA = :codigo) qtd` },
	{ nome: 'regra(s) de comissão, liberação ou FCP', sql: `SELECT (SELECT COUNT(*) FROM ${PRINCIPAL}.regras_comis WHERE MARCA = :codigo) + (SELECT COUNT(*) FROM ${PRINCIPAL}.regras_liberacao WHERE MARCA = :codigo) + (SELECT COUNT(*) FROM ${PRINCIPAL}.regras_fcp WHERE MARCA = :codigo) qtd` },
	{ nome: 'regra(s) de IBS/CBS', sql: `SELECT COUNT(*) qtd FROM ${PRINCIPAL}.regra_ibscbs WHERE MARCA_ID = :codigo` },
	{ nome: 'regra(s) de comissão de marketplace', sql: `SELECT COUNT(*) qtd FROM ${PRINCIPAL}.regra_comis_marketplace_marca WHERE MARCA_ID = :codigo` },
	{ nome: 'regra(s) de desconto', sql: 'SELECT COUNT(*) qtd FROM regras_desconto WHERE MARCA_ID = :codigo' },
	{ nome: 'padronizado(s)', sql: 'SELECT COUNT(*) qtd FROM cad_padr WHERE MARCA_ID = :codigo' },
	{ nome: 'produto(s) de cliente', sql: 'SELECT COUNT(*) qtd FROM prod_clie WHERE MARCA_ID = :codigo' },
	{ nome: 'liberação(ões) da API SAX', sql: `SELECT COUNT(*) qtd FROM ${PRINCIPAL}.parametro_api_sax_marca WHERE MARCA_ID = :codigo` },
	{ nome: 'balanço(s)', sql: `SELECT COUNT(*) qtd FROM ${PRINCIPAL}.balancos WHERE MARCA = :codigo` },
	{ nome: 'foto(s) da marca', sql: 'SELECT COUNT(*) qtd FROM fotos_marca WHERE MARCA = :codigo' },
	{ nome: 'vendedor(es) de dropshipping', sql: 'SELECT COUNT(*) qtd FROM vendedor_marca_dropship WHERE MARCA_PRODUTO_ID = :codigo' },
];

const LOG = { tabela: 'cad_pmar', entidade: 'Marca de produto', rotulos: { descricao: 'Descrição', ativo: 'Situação' }, ignorar: ['qtd_produtos', 'data_cadastro'] };

function semPermissao(res, acao, funcao) {
	return res.status(403).json({
		message: `Você não tem permissão para ${acao} marcas de produtos.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHO_PERMISSAO} &gt; Marcar ${funcao}</small>`
	});
}

const hoje = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'America/Sao_Paulo' });
const paraLog = (marca) => {
	const m = { ...marca.get({ plain: true }) };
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
		if (await Marca.count({ where })) problemas.push('Já existe uma marca com esta descrição');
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

		const total = await Marca.count({ where: condicao.where });
		res.json({ total, data: await Marca.findAll(condicao) });
	} catch (erro) {
		console.log(erro);
		res.status(500).send({ erro: erro.message || erro });
	}
}

module.exports.read = async function (req, res) {
	try {
		const marca = await Marca.findOne({ where: { codigo: helper.verificarDecodificarPk(req.params.id) }, attributes: { include: EXTRAS } });
		if (!marca) return res.status(404).json({ message: 'Marca não encontrada.' });
		res.json(marca);
	} catch (erro) {
		console.log(erro);
		res.status(500).send({ erro: erro.message || erro });
	}
}

module.exports.create = async function (req, res) {
	if (!await helper.verificarPermissao(PERMISSAO_NOVO, req.userId)) return semPermissao(res, 'cadastrar', 'Novo (010.02)');
	try {
		const { dados, problemas } = await montarDados(req.body || {});
		if (problemas.length) return res.status(422).json({ message: problemas.join('; ') });

		dados.data_cadastro = hoje();
		const marca = await Marca.create(dados);
		await auditoria.registrar(req, { ...LOG, registroId: marca.get('codigo'), acao: 'I', depois: paraLog(marca), descricao: marca.descricao });
		res.json(marca);
	} catch (erro) {
		console.log(erro);
		res.status(500).send({ erro: erro.message || erro });
	}
}

module.exports.update = async function (req, res) {
	if (!await helper.verificarPermissao(PERMISSAO_ALTERAR, req.userId)) return semPermissao(res, 'alterar', 'Alterar (010.03)');
	const id = req.params.id;
	try {
		const codigo = helper.verificarDecodificarPk(id);
		const marca = await Marca.findOne({ where: { codigo } });
		if (!marca) return res.status(404).json({ message: `Marca ${id} não encontrada.` });

		const { dados, problemas } = await montarDados(req.body || {}, codigo);
		if (problemas.length) return res.status(422).json({ message: problemas.join('; ') });

		const antes = paraLog(marca);
		await marca.update(dados);
		await auditoria.registrar(req, { ...LOG, registroId: marca.get('codigo'), acao: 'A', antes, depois: paraLog(marca), descricao: marca.descricao });
		res.json(marca);
	} catch (erro) {
		console.log(erro);
		res.status(500).send({ erro: erro.message || erro });
	}
}

module.exports.delete = async function (req, res) {
	if (!await helper.verificarPermissao(PERMISSAO_EXCLUIR, req.userId)) return semPermissao(res, 'excluir', 'Excluir (010.04)');
	const id = req.params.id;
	const codigos = String(id).split(',').map((valor) => Number(helper.verificarDecodificarPk(valor)) || 0);
	try {
		const marcas = await Marca.findAll({ where: { codigo: { [Op.in]: codigos } } });
		if (!marcas.length) return res.status(404).json({ message: `Marca(s) ${id} não encontrada(s).` });

		// Marca em uso não é excluída: o caminho é inativar
		const bloqueadas = [];
		for (const marca of marcas) {
			const usos = await emUso(USOS, { codigo: Number(helper.verificarDecodificarPk(marca.codigo)) });
			if (usos.length) bloqueadas.push(`${marca.descricao}: ${usos.join(', ')}`);
		}
		if (bloqueadas.length) return res.status(409).json({ message: `Marca em uso não pode ser excluída; inative o cadastro. ${bloqueadas.join('; ')}` });

		await Marca.destroy({ where: { codigo: { [Op.in]: codigos } } });
		for (const marca of marcas) await auditoria.registrar(req, { ...LOG, registroId: marca.get('codigo'), acao: 'E', antes: paraLog(marca), descricao: marca.descricao });
		res.json({ message: `${marcas.length} marca(s) removida(s).` });
	} catch (erro) {
		// Chave estrangeira do banco (ex.: balanços do desktop) ainda aponta para o registro
		const tabela = referenciaBloqueada(erro);
		if (tabela) return res.status(409).json({ message: `A marca não pode ser excluída porque ainda é usada na tabela ${tabela} do SAX desktop; inative o cadastro.` });
		console.log(erro);
		res.status(500).send({ erro: erro.message || erro });
	}
}
