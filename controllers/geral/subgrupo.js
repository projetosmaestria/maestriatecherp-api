const Op = require('sequelize').Op;
const Sequelize = require('sequelize');
const Grupo = require('../../models/geral/grupo');
const Subgrupo = require('../../models/geral/subgrupo');
const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const { emUso, referenciaBloqueada, PRINCIPAL } = require('../../utils/usos');
const listagem = require('../../utils/listagem_cadastro');
const integracoes = require('../../services/geral/cadastro_integracoes');
const filtrosSubgrupo = require('./subgrupo_filtros');

// Cadastros > Colaboradores > Configurar Permissões > Cadastros > Produtos > 012 - Subgrupos
const PERMISSAO_NOVO = '012.02';
const PERMISSAO_ALTERAR = '012.03';
const PERMISSAO_EXCLUIR = '012.04';
const CAMINHO_PERMISSAO = 'Cadastros &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Venda e Faturamento &gt; Cadastros &gt; Produtos &gt; 012 - Subgrupos';

// O subgrupo é identificado pelo par (grupo, código): o código recomeça em cada grupo e é ele que os produtos gravam.
// O grupo é fixo depois de criado (como no desktop); o subgrupo sem grupo (COD_GRUPO = 0) precisa ganhar um ao ser alterado.
const ORDENACOES = {
	id: 'id', codigo: 'codigo', descricao: 'descricao', ativo: 'ativo',
	grupo_nome: Sequelize.literal('grupo_nome'), 'grupo.nome': Sequelize.literal('grupo_nome'), qtd_produtos: Sequelize.literal('qtd_produtos'),
};
const EXTRAS = [
	[Sequelize.literal(filtrosSubgrupo.GRUPO_NOME), 'grupo_nome'],
	[Sequelize.literal(filtrosSubgrupo.PRODUTOS), 'qtd_produtos'],
];
const TENTATIVAS_CODIGO = 5;

const USOS = () => [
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
	rotulos: {
		descricao: 'Descrição', descricao_reduzida: 'Descrição reduzida', cod_grupo: 'Grupo', codigo: 'Código no grupo', ativo: 'Situação',
		no_site: 'Site (integrações)', plug4market_id: 'Código no MaestriaTech Marketplace',
	},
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
	s.cod_grupo = numero(s.cod_grupo) ? `${numero(s.cod_grupo)}${grupo ? ` - ${grupo.nome}` : ''}` : 'Sem grupo';
	s.ativo = s.ativo === 'N' ? 'Inativo' : 'Ativo';
	s.no_site = s.no_site === 'S' ? 'Sim' : 'Não';
	delete s.grupo;
	return s;
}

async function montarDados(body, atual = null) {
	const descricao = String(body.descricao || '').trim();
	const descricaoReduzida = String(body.descricao_reduzida || '').trim();
	const grupoAtual = atual ? numero(atual.cod_grupo) : 0;
	// Grupo fixo depois de criado: só o subgrupo novo ou o que está sem grupo escolhe o grupo
	const escolheGrupo = !atual || !grupoAtual;
	const grupo = escolheGrupo ? numero(body.cod_grupo) : grupoAtual;
	const problemas = [];

	if (atual && grupoAtual && body.cod_grupo !== undefined && numero(body.cod_grupo) && numero(body.cod_grupo) !== grupoAtual) {
		problemas.push('O grupo do subgrupo não pode ser trocado depois de criado (o código do subgrupo recomeça em cada grupo e é ele que os produtos gravam); cadastre um subgrupo novo no outro grupo');
	}
	if (!grupo) problemas.push(atual ? 'Este subgrupo está sem grupo: escolha o grupo para gravar' : 'Informe o grupo');
	else if (escolheGrupo && !await Grupo.count({ where: { codigo: grupo } })) problemas.push('Grupo não encontrado');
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
	if (body.no_site !== undefined) dados.no_site = body.no_site === 'S' ? 'S' : 'N';
	// Código no Xkey Marketplace: só quando a tela o mostrou (integração ligada); sem ele, fica como está
	if (body.plug4market_id !== undefined) {
		const externo = String(body.plug4market_id ?? '').trim();
		if (externo.length > 50) problemas.push('O código no MaestriaTech Marketplace deve ter até 50 caracteres');
		dados.plug4market_id = externo || null;
	}
	// Precisa de código novo: subgrupo novo ou o sem grupo que ganhou um
	return { dados, problemas, novoCodigo: escolheGrupo };
}

/**
 * Grava com o próximo código do grupo numa transação com trava (SELECT ... FOR UPDATE): dois cadastros ao mesmo
 * tempo no mesmo grupo não pegam o mesmo código. Se ainda assim a chave única (CODIGO, COD_GRUPO) recusar (outro
 * programa gravou no meio), tenta de novo com o código seguinte.
 */
async function gravarComCodigo(dados, gravar) {
	for (let tentativa = 1; ; tentativa++) {
		const transaction = await Subgrupo.sequelize.transaction();
		try {
			const [linha] = await Subgrupo.sequelize.query('SELECT COALESCE(MAX(CODIGO), 0) + 1 proximo FROM subgrupos WHERE COD_GRUPO = :grupo FOR UPDATE',
				{ replacements: { grupo: dados.cod_grupo }, type: Sequelize.QueryTypes.SELECT, transaction });
			const registro = await gravar({ ...dados, codigo: Number(linha.proximo) || 1 }, transaction);
			await transaction.commit();
			return registro;
		} catch (erro) {
			await transaction.rollback().catch(() => {});
			if (erro instanceof Sequelize.UniqueConstraintError && tentativa < TENTATIVAS_CODIGO) continue;
			throw erro;
		}
	}
}

const duplicado = (res, erro) => {
	if (!(erro instanceof Sequelize.UniqueConstraintError)) return false;
	res.status(409).json({ message: 'Não foi possível reservar o código do subgrupo agora: outro cadastro está gravando no mesmo grupo. Tente salvar de novo.' });
	return true;
};

/** Pendências de integração do subgrupo gravado, pelo ID (como o desktop; falha vai ao log e não desfaz a gravação). */
async function filaIntegracoes(id) {
	const [registro] = await Subgrupo.sequelize.query('SELECT ID ID_OBJETO, NO_SITE, WAPSTORE_ID, TRAYCORP_ID, TRAY_ID, INTEGRADO_INTEGRACOMMERCE FROM subgrupos WHERE ID = :id',
		{ replacements: { id }, type: Sequelize.QueryTypes.SELECT }).catch(() => []);
	if (registro) await integracoes.pendencias('SUBGRUPO_PRODUTO', registro);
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
		if (['S', 'N'].includes(q.ativo)) where.push(q.ativo === 'S' ? { ativo: { [Op.or]: ['S', null] } } : { ativo: 'N' });
		if (q.cod_grupo) where.push({ cod_grupo: numero(q.cod_grupo) });
		if (q.data_inicial) where.push({ data_cadastro: { [Op.gte]: q.data_inicial } });
		if (q.data_final) where.push({ data_cadastro: { [Op.lte]: q.data_final } });
		// Filtro avançado (JSON, catálogo em controllers/geral/subgrupo_filtros.js)
		try {
			const avancado = await listagem.condicaoAvancada(q, filtrosSubgrupo, req, (v) => Subgrupo.sequelize.escape(v));
			if (avancado) where.push(avancado);
		} catch (erro) {
			if (listagem.respondeuFiltroInvalido(erro, res)) return;
			throw erro;
		}
		if (q.somente_total === '1') return res.json({ total: await Subgrupo.count({ where: { [Op.and]: where } }) });

		// Colunas escolhidas na grid que não são atributos do cadastro (devolvidas como col_<chave>)
		const catalogo = filtrosSubgrupo.colunas();
		const extras = listagem.colunasExtras(catalogo, q.colunas);
		const order = listagem.ordem(q, ORDENACOES, extras, [[Sequelize.literal('grupo_nome'), 'ASC'], ['descricao', 'ASC']], ['descricao', 'ASC']);

		// O grupo segue no objeto "grupo" como antes (telas antigas e buscas de outras telas usam)
		const condicao = {
			where: { [Op.and]: where }, order,
			attributes: { include: [...EXTRAS, ...listagem.atributosExtras(catalogo, extras)] },
			include: [{ model: Grupo, as: 'grupo' }],
		};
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

/** GET /subgrupo/filtros — catálogo do filtro avançado da listagem. */
module.exports.filtros = (req, res) => filtrosSubgrupo.catalogo(req, res);

/** GET /subgrupo/contexto — integrações ligadas (código no Xkey Marketplace na tela). */
module.exports.contexto = async function (req, res) {
	res.json({ integracoes: await integracoes.ativas() });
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
		if (problemas.length) return res.status(422).json({ message: problemas.join('; '), erros: problemas });

		dados.data_cadastro = hoje();
		const subgrupo = await gravarComCodigo(dados, (comCodigo, transaction) => Subgrupo.create(comCodigo, { transaction }));
		await auditoria.registrar(req, { ...LOG, registroId: subgrupo.get('id'), acao: 'I', depois: await paraLog(subgrupo), descricao: subgrupo.descricao });
		await filaIntegracoes(numero(subgrupo.id));
		res.json(subgrupo);
	} catch (erro) {
		if (duplicado(res, erro)) return;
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

		const { dados, problemas, novoCodigo } = await montarDados(req.body || {}, subgrupo.get({ plain: true }));
		if (problemas.length) return res.status(422).json({ message: problemas.join('; '), erros: problemas });

		const antes = await paraLog(subgrupo);
		if (novoCodigo) await gravarComCodigo(dados, (comCodigo, transaction) => subgrupo.update(comCodigo, { transaction }));
		else await subgrupo.update(dados);
		await auditoria.registrar(req, { ...LOG, registroId: subgrupo.get('id'), acao: 'A', antes, depois: await paraLog(subgrupo), descricao: subgrupo.descricao });
		await filaIntegracoes(numero(subgrupo.id));
		res.json(subgrupo);
	} catch (erro) {
		if (duplicado(res, erro)) return;
		// Chave estrangeira do banco (ex.: balanços do desktop) ainda aponta para o registro
		const tabela = referenciaBloqueada(erro);
		if (tabela) return res.status(409).json({ message: `O subgrupo não pode ser alterado porque ainda é usado na tabela ${tabela} do MaestriaTech desktop; inative o cadastro.` });
		console.log(erro);
		res.status(500).send({ erro: erro.message || erro });
	}
}

module.exports.delete = async function (req, res) {
	if (!await helper.verificarPermissao(PERMISSAO_EXCLUIR, req.userId)) return semPermissao(res, 'excluir', 'Excluir (012.04)');
	const id = req.params.id;
	const ids = listagem.codigosDaUrl(id, helper.verificarDecodificarPk);
	try {
		const subgrupos = ids.length ? await Subgrupo.findAll({ where: { id: { [Op.in]: ids } } }) : [];
		if (!subgrupos.length) return res.status(404).json({ message: `Subgrupo(s) ${id} não encontrado(s).` });

		// Subgrupo em uso não é excluído: o caminho é inativar
		const bloqueados = [];
		for (const subgrupo of subgrupos) {
			const usos = await emUso(USOS(), chave(subgrupo));
			if (usos.length) bloqueados.push(`${subgrupo.descricao}: ${usos.join(', ')}`);
		}
		if (bloqueados.length) return res.status(409).json({ message: `Subgrupo em uso não pode ser excluído; inative o cadastro. ${bloqueados.join('; ')}`, bloqueados });

		const logs = [];
		for (const subgrupo of subgrupos) logs.push({ id: subgrupo.get('id'), antes: await paraLog(subgrupo), nome: subgrupo.descricao });
		// Código de cada subgrupo na Mercos (lido antes de excluir): a exclusão também vai para a integração
		const mercos = await Subgrupo.sequelize.query('SELECT ID ID_OBJETO, MERCOS_ID FROM subgrupos WHERE ID IN (:ids) AND MERCOS_ID > 0',
			{ replacements: { ids }, type: Sequelize.QueryTypes.SELECT }).catch(() => []);
		await Subgrupo.destroy({ where: { id: { [Op.in]: ids } } });
		for (const l of logs) await auditoria.registrar(req, { ...LOG, registroId: l.id, acao: 'E', antes: l.antes, descricao: l.nome });
		for (const registro of mercos) await integracoes.pendenciasExclusao('SUBGRUPO_PRODUTO', registro);
		res.json({ message: `${subgrupos.length} subgrupo(s) removido(s).` });
	} catch (erro) {
		// Chave estrangeira do banco (ex.: balanços do desktop) ainda aponta para o registro
		const tabela = referenciaBloqueada(erro);
		if (tabela) return res.status(409).json({ message: `O subgrupo não pode ser excluído porque ainda é usado na tabela ${tabela} do MaestriaTech desktop; inative o cadastro.` });
		console.log(erro);
		res.status(500).send({ erro: erro.message || erro });
	}
}
