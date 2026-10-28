const Op = require('sequelize').Op;
const Sequelize = require('sequelize');
const Grupo = require('../../models/geral/grupo');
const Subgrupo = require('../../models/geral/subgrupo');
const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const { emUso, referenciaBloqueada, PRINCIPAL } = require('../../utils/usos');

// Parâmetros > Colaboradores > Configurar Permissões > Cadastros > Produtos > 012 - Subgrupos
const PERMISSAO_NOVO = '012.02';
const PERMISSAO_ALTERAR = '012.03';
const PERMISSAO_EXCLUIR = '012.04';
const CAMINHO_PERMISSAO = 'Módulo Parâmetros e Configurações &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Venda e Faturamento &gt; Cadastros &gt; Produtos &gt; 012 - Subgrupos';

// O subgrupo é identificado pelo par (grupo, código): o código recomeça em cada grupo e é ele que os produtos gravam
const ORDENACOES = {
	id: 'id', codigo: 'codigo', descricao: 'descricao', ativo: 'ativo',
	grupo_nome: Sequelize.literal('grupo_nome'), 'grupo.nome': Sequelize.literal('grupo_nome'), qtd_produtos: Sequelize.literal('qtd_produtos'),
};
const EXTRAS = [
	[Sequelize.literal('(SELECT g.NOME FROM cad_pgru g WHERE g.CODIGO = subgrupos.COD_GRUPO)'), 'grupo_nome'],
	[Sequelize.literal('(SELECT COUNT(*) FROM cad_prod p WHERE p.GRUPO = subgrupos.COD_GRUPO AND p.SUBGRUPO = subgrupos.CODIGO)'), 'qtd_produtos'],
];

const USOS = [
	{ nome: 'produto(s)', sql: 'SELECT COUNT(*) qtd FROM cad_prod WHERE GRUPO = :grupo AND SUBGRUPO = :codigo' },
	{ nome: 'grade(s)', sql: 'SELECT COUNT(*) qtd FROM grades WHERE GRUPO = :grupo AND SUBGRUPO = :codigo' },
	{ nome: 'regra(s) fiscal(is)', sql: `SELECT (SELECT COUNT(*) FROM regras_icms WHERE GRUPO = :grupo AND SUBGRUPO = :codigo) + (SELECT COUNT(*) FROM regras_cfop WHERE GRUPO = :grupo AND SUBGRUPO = :codigo) + (SELECT COUNT(*) FROM regras_cofins WHERE GRUPO = :grupo AND SUBGRUPO = :codigo) + (SELECT COUNT(*) FROM regras_ipi_ii WHERE GRUPO = :grupo AND SUBGRUPO = :codigo) + (SELECT COUNT(*) FROM regras_fcp WHERE GRUPO = :grupo AND SUBGRUPO = :codigo) + (SELECT COUNT(*) FROM regras_contribprev WHERE GRUPO = :grupo AND SUBGRUPO = :codigo) qtd` },
	{ nome: 'regra(s) de comissão, liberação ou FCP', sql: `SELECT (SELECT COUNT(*) FROM ${PRINCIPAL}.regras_comis WHERE GRUPO = :grupo AND SUBGRUPO = :codigo) + (SELECT COUNT(*) FROM ${PRINCIPAL}.regras_liberacao WHERE GRUPO = :grupo AND SUBGRUPO = :codigo) + (SELECT COUNT(*) FROM ${PRINCIPAL}.regras_fcp WHERE GRUPO = :grupo AND SUBGRUPO = :codigo) qtd` },
	{ nome: 'regra(s) de IBS/CBS', sql: `SELECT COUNT(*) qtd FROM ${PRINCIPAL}.regra_ibscbs WHERE GRUPO_ID = :grupo AND SUBGRUPO_ID = :codigo` },
	{ nome: 'regra(s) de comissão de marketplace', sql: `SELECT COUNT(*) qtd FROM ${PRINCIPAL}.regra_comis_marketplace_subgrupo WHERE GRUPO_ID = :grupo AND SUBGRUPO_ID = :codigo` },
	{ nome: 'regra(s) de desconto', sql: 'SELECT COUNT(*) qtd FROM regras_desconto WHERE GRUPO_ID = :grupo AND SUBGRUPO_ID = :codigo' },
	{ nome: 'padronizado(s)', sql: 'SELECT COUNT(*) qtd FROM cad_padr WHERE GRUPO_ID = :grupo AND SUBGRUPO_ID = :codigo' },
	{ nome: 'balanço(s)', sql: `SELECT COUNT(*) qtd FROM ${PRINCIPAL}.balancos WHERE GRUPO = :grupo AND SUBGRUPO = :codigo` },
	{ nome: 'vínculo(s) de integração (VTEX/Plug4Market)', sql: 'SELECT (SELECT COUNT(*) FROM categoria_subgrupo_vtex_ids WHERE SUBGRUPO_ID = :id) + (SELECT COUNT(*) FROM categoria_subgrupo_p4m_ids WHERE SUBGRUPO_ID = :id) + (SELECT COUNT(*) FROM subgrupo_vtex_filial WHERE SUBGRUPO_ID = :id) + (SELECT COUNT(*) FROM subgrupo_plug4market_filial WHERE SUBGRUPO_ID = :id) qtd' },
];

const LOG = {
	tabela: 'subgrupos',
	entidade: 'Subgrupo de produtos',
	rotulos: { descricao: 'Descrição', descricao_reduzida: 'Descrição reduzida', cod_grupo: 'Grupo', codigo: 'Código no grupo', ativo: 'Situação' },
	ignorar: ['id', 'grupo', 'grupo_nome', 'qtd_produtos', 'data_cadastro'],
};

function semPermissao(res, acao, funcao) {
	return res.status(403).json({
		message: `Você não tem permissão para ${acao} subgrupos de produtos.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHO_PERMISSAO} &gt; Marcar ${funcao}</small>`
	});
}

const hoje = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'America/Sao_Paulo' });
const numero = (valor) => Number(helper.verificarDecodificarPk(valor)) || 0;
const chave = (s) => ({ grupo: numero(s.cod_grupo), codigo: Number(s.codigo) || 0, id: numero(s.id) });

async function paraLog(subgrupo) {
	const s = { ...subgrupo.get({ plain: true }) };
	const grupo = await Grupo.findOne({ where: { codigo: numero(s.cod_grupo) }, attributes: ['nome'] });
	s.cod_grupo = `${numero(s.cod_grupo)}${grupo ? ` - ${grupo.nome}` : ''}`;
	s.ativo = s.ativo === 'N' ? 'Inativo' : 'Ativo';
	delete s.grupo;
	return s;
}

async function montarDados(body, atual = null) {
	const descricao = String(body.descricao || '').trim().toUpperCase();
	const descricaoReduzida = String(body.descricao_reduzida || '').trim().toUpperCase();
	const grupo = numero(body.cod_grupo);
	const problemas = [];

	if (!grupo) problemas.push('Informe o grupo');
	else if (!await Grupo.count({ where: { codigo: grupo } })) problemas.push('Grupo não encontrado');
	if (!descricao) problemas.push('Informe a descrição');
	else if (descricao.length > 50) problemas.push('A descrição deve ter até 50 caracteres');
	else if (grupo) {
		// Os repetidos que já existem ficam; não se cadastra um novo igual no mesmo grupo
		const where = { descricao, cod_grupo: grupo };
		if (atual) where.id = { [Op.ne]: numero(atual.id) };
		if (await Subgrupo.count({ where })) problemas.push('Já existe um subgrupo com esta descrição no grupo');
	}
	if (descricaoReduzida.length > 50) problemas.push('A descrição reduzida deve ter até 50 caracteres');

	const dados = { descricao, descricao_reduzida: descricaoReduzida || null, cod_grupo: grupo, ativo: body.ativo === 'N' ? 'N' : 'S' };

	// Trocar de grupo muda o código (que recomeça em cada grupo): só sem produtos ou regras vinculados
	if (atual && grupo && grupo !== numero(atual.cod_grupo) && !problemas.length) {
		const usos = await emUso(USOS, chave(atual));
		if (usos.length) problemas.push(`O subgrupo não pode mudar de grupo porque está em uso (${usos.join(', ')})`);
	}
	if (!problemas.length && (!atual || grupo !== numero(atual.cod_grupo))) {
		dados.codigo = ((await Subgrupo.max('codigo', { where: { cod_grupo: grupo } })) || 0) + 1;
	}
	return { dados, problemas };
}

module.exports.index = async function (req, res) {
	try {
		const q = req.query;
		const where = [];

		const texto = String(q.texto || '').trim();
		if (texto) {
			const busca = [
				{ descricao: { [Op.like]: `%${texto}%` } },
				{ descricao_reduzida: { [Op.like]: `%${texto}%` } },
				Sequelize.literal(`EXISTS (SELECT 1 FROM cad_pgru g WHERE g.CODIGO = subgrupos.COD_GRUPO AND g.NOME LIKE ${Subgrupo.sequelize.escape(`%${texto}%`)})`),
			];
			if (/^\d+$/.test(texto)) busca.push({ codigo: Number(texto) });
			where.push({ [Op.or]: busca });
		}
		if (['S', 'N'].includes(q.ativo)) where.push({ ativo: q.ativo });
		if (q.cod_grupo) where.push({ cod_grupo: numero(q.cod_grupo) });
		if (q.data_inicial) where.push({ data_cadastro: { [Op.gte]: q.data_inicial } });
		if (q.data_final) where.push({ data_cadastro: { [Op.lte]: q.data_final } });

		let order = [[Sequelize.literal('grupo_nome'), 'ASC'], ['descricao', 'ASC']];
		try {
			const pedida = JSON.parse(q.ordem || '[]')[0];
			if (pedida && ORDENACOES[pedida.campo]) {
				const direcao = String(pedida.ordem).toLowerCase() === 'desc' ? 'DESC' : 'ASC';
				order = [[ORDENACOES[pedida.campo], direcao], ['descricao', 'ASC']];
			}
		} catch (e) { /* ordem inválida: usa a padrão */ }

		// O grupo segue no objeto "grupo" como antes (telas antigas e buscas de outras telas usam)
		const condicao = { where: { [Op.and]: where }, order, attributes: { include: EXTRAS }, include: [{ model: Grupo, as: 'grupo' }] };
		const limit = q.limit === undefined ? 100 : parseInt(q.limit, 10);
		if (limit > 0) {
			condicao.limit = limit;
			condicao.offset = Math.max(parseInt(q.offset, 10) || 0, 0);
		}

		const total = await Subgrupo.count({ where: condicao.where });
		res.json({ total, data: await Subgrupo.findAll(condicao) });
	} catch (erro) {
		console.log(erro);
		res.status(500).send({ erro: erro.message || erro });
	}
}

module.exports.read = async function (req, res) {
	try {
		const subgrupo = await Subgrupo.findOne({ where: { id: numero(req.params.id) }, attributes: { include: EXTRAS }, include: [{ model: Grupo, as: 'grupo' }] });
		if (!subgrupo) return res.status(404).json({ message: 'Subgrupo não encontrado.' });
		res.json(subgrupo);
	} catch (erro) {
		console.log(erro);
		res.status(500).send({ erro: erro.message || erro });
	}
}

module.exports.create = async function (req, res) {
	if (!await helper.verificarPermissao(PERMISSAO_NOVO, req.userId)) return semPermissao(res, 'cadastrar', 'Novo (012.02)');
	try {
		const { dados, problemas } = await montarDados(req.body || {});
		if (problemas.length) return res.status(422).json({ message: problemas.join('; ') });

		dados.data_cadastro = hoje();
		const subgrupo = await Subgrupo.create(dados);
		await auditoria.registrar(req, { ...LOG, registroId: subgrupo.get('id'), acao: 'I', depois: await paraLog(subgrupo), descricao: subgrupo.descricao });
		res.json(subgrupo);
	} catch (erro) {
		console.log(erro);
		res.status(500).send({ erro: erro.message || erro });
	}
}

module.exports.update = async function (req, res) {
	if (!await helper.verificarPermissao(PERMISSAO_ALTERAR, req.userId)) return semPermissao(res, 'alterar', 'Alterar (012.03)');
	const id = req.params.id;
	try {
		const subgrupo = await Subgrupo.findOne({ where: { id: numero(id) } });
		if (!subgrupo) return res.status(404).json({ message: `Subgrupo ${id} não encontrado.` });

		const { dados, problemas } = await montarDados(req.body || {}, subgrupo.get({ plain: true }));
		if (problemas.length) return res.status(422).json({ message: problemas.join('; ') });

		const antes = await paraLog(subgrupo);
		await subgrupo.update(dados);
		await auditoria.registrar(req, { ...LOG, registroId: subgrupo.get('id'), acao: 'A', antes, depois: await paraLog(subgrupo), descricao: subgrupo.descricao });
		res.json(subgrupo);
	} catch (erro) {
		// Chave estrangeira do banco (ex.: balanços do desktop) ainda aponta para o registro
		const tabela = referenciaBloqueada(erro);
		if (tabela) return res.status(409).json({ message: `O subgrupo não pode ser alterado porque ainda é usado na tabela ${tabela} do SAX desktop; inative o cadastro.` });
		console.log(erro);
		res.status(500).send({ erro: erro.message || erro });
	}
}

module.exports.delete = async function (req, res) {
	if (!await helper.verificarPermissao(PERMISSAO_EXCLUIR, req.userId)) return semPermissao(res, 'excluir', 'Excluir (012.04)');
	const id = req.params.id;
	const ids = String(id).split(',').map(numero);
	try {
		const subgrupos = await Subgrupo.findAll({ where: { id: { [Op.in]: ids } } });
		if (!subgrupos.length) return res.status(404).json({ message: `Subgrupo(s) ${id} não encontrado(s).` });

		// Subgrupo em uso não é excluído: o caminho é inativar
		const bloqueados = [];
		for (const subgrupo of subgrupos) {
			const usos = await emUso(USOS, chave(subgrupo));
			if (usos.length) bloqueados.push(`${subgrupo.descricao}: ${usos.join(', ')}`);
		}
		if (bloqueados.length) return res.status(409).json({ message: `Subgrupo em uso não pode ser excluído; inative o cadastro. ${bloqueados.join('; ')}` });

		const logs = [];
		for (const subgrupo of subgrupos) logs.push({ id: subgrupo.get('id'), antes: await paraLog(subgrupo), nome: subgrupo.descricao });
		await Subgrupo.destroy({ where: { id: { [Op.in]: ids } } });
		for (const l of logs) await auditoria.registrar(req, { ...LOG, registroId: l.id, acao: 'E', antes: l.antes, descricao: l.nome });
		res.json({ message: `${subgrupos.length} subgrupo(s) removido(s).` });
	} catch (erro) {
		// Chave estrangeira do banco (ex.: balanços do desktop) ainda aponta para o registro
		const tabela = referenciaBloqueada(erro);
		if (tabela) return res.status(409).json({ message: `O subgrupo não pode ser excluído porque ainda é usado na tabela ${tabela} do SAX desktop; inative o cadastro.` });
		console.log(erro);
		res.status(500).send({ erro: erro.message || erro });
	}
}
