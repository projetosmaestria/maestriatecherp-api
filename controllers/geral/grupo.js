const Op = require('sequelize').Op;
const Sequelize = require('sequelize');
const Grupo = require('../../models/geral/grupo');
const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const bancoEmpresa = require('../../utils/banco_empresa');
const { emUso, referenciaBloqueada, PRINCIPAL } = require('../../utils/usos');
const listagem = require('../../utils/listagem_cadastro');
const integracoes = require('../../services/geral/cadastro_integracoes');
const filtrosGrupo = require('./grupo_filtros');
const fotosGrupo = require('./grupo_fotos');
const { lerDias } = require('../../services/compras/tempo_compra');

// Cadastros > Colaboradores > Configurar Permissões > Cadastros > Produtos > 011 - Grupos
const PERMISSAO_NOVO = '011.02';
const PERMISSAO_ALTERAR = '011.03';
const PERMISSAO_EXCLUIR = '011.04';
const CAMINHO_PERMISSAO = 'Cadastros &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Venda e Faturamento &gt; Cadastros &gt; Produtos &gt; 011 - Grupos';

const ORDENACOES = {
	codigo: 'codigo', nome: 'nome', ativo: 'ativo',
	qtd_produtos: Sequelize.literal(filtrosGrupo.PRODUTOS), qtd_subgrupos: Sequelize.literal(filtrosGrupo.SUBGRUPOS), categoria_nome: Sequelize.literal(filtrosGrupo.CATEGORIA_NOME),
};
// Produtos e subgrupos do grupo
const EXTRAS = [
	[Sequelize.literal(filtrosGrupo.PRODUTOS), 'qtd_produtos'],
	[Sequelize.literal(filtrosGrupo.SUBGRUPOS), 'qtd_subgrupos'],
	[Sequelize.literal(filtrosGrupo.CATEGORIA_NOME), 'categoria_nome'],
];

// Cadastros e regras que usam o grupo: com algum deles o grupo não pode ser excluído
const USOS = () => [
	{ nome: 'produto(s)', sql: 'SELECT COUNT(*) qtd FROM cad_prod WHERE GRUPO = :codigo' },
	{ nome: 'subgrupo(s)', sql: 'SELECT COUNT(*) qtd FROM subgrupos WHERE COD_GRUPO = :codigo' },
	{ nome: 'grade(s)', sql: 'SELECT COUNT(*) qtd FROM grades WHERE GRUPO = :codigo' },
	{ nome: 'regra(s) fiscal(is)', sql: `SELECT (SELECT COUNT(*) FROM regras_icms WHERE GRUPO = :codigo) + (SELECT COUNT(*) FROM regras_cfop WHERE GRUPO = :codigo) + (SELECT COUNT(*) FROM regras_cofins WHERE GRUPO = :codigo) + (SELECT COUNT(*) FROM regras_ipi_ii WHERE GRUPO = :codigo) + (SELECT COUNT(*) FROM regras_fcp WHERE GRUPO = :codigo) + (SELECT COUNT(*) FROM regras_contribprev WHERE GRUPO = :codigo) qtd` },
	{ nome: 'regra(s) de comissão, liberação ou FCP', sql: `SELECT (SELECT COUNT(*) FROM ${PRINCIPAL}.regras_comis WHERE GRUPO = :codigo) + (SELECT COUNT(*) FROM ${PRINCIPAL}.regras_liberacao WHERE GRUPO = :codigo) + (SELECT COUNT(*) FROM ${PRINCIPAL}.regras_fcp WHERE GRUPO = :codigo) qtd` },
	{ nome: 'regra(s) de IBS/CBS', sql: `SELECT COUNT(*) qtd FROM ${PRINCIPAL}.regra_ibscbs WHERE GRUPO_ID = :codigo` },
	{ nome: 'regra(s) de comissão de marketplace', sql: `SELECT (SELECT COUNT(*) FROM ${PRINCIPAL}.regra_comis_marketplace_grupo WHERE GRUPO_ID = :codigo) + (SELECT COUNT(*) FROM ${PRINCIPAL}.regra_comis_marketplace_subgrupo WHERE GRUPO_ID = :codigo) qtd` },
	{ nome: 'regra(s) de desconto', sql: 'SELECT COUNT(*) qtd FROM regras_desconto WHERE GRUPO_ID = :codigo' },
	{ nome: 'padronizado(s)', sql: 'SELECT COUNT(*) qtd FROM cad_padr WHERE GRUPO_ID = :codigo' },
	{ nome: 'balanço(s)', sql: `SELECT COUNT(*) qtd FROM ${PRINCIPAL}.balancos WHERE GRUPO = :codigo` },
	// Roteiro de produção do grupo (PPCP, scripts_banco/script_roteiro_grupo.sql; sem a coluna, o uso é ignorado)
	{ nome: 'roteiro(s) de produção do grupo', sql: `SELECT COUNT(*) qtd FROM ${bancoEmpresa.banco('producao')}.operacoes WHERE COD_PRODUTO = 0 AND GRUPO_ID = :codigo` },
	{ nome: 'vínculo(s) de integração (VTEX/Plug4Market)', sql: 'SELECT (SELECT COUNT(*) FROM categoria_grupo_vtex_ids WHERE GRUPO_ID = :codigo) + (SELECT COUNT(*) FROM categoria_grupo_p4m_ids WHERE GRUPO_ID = :codigo) + (SELECT COUNT(*) FROM grupo_vtex_filial WHERE GRUPO_ID = :codigo) + (SELECT COUNT(*) FROM grupo_plug4market_filial WHERE GRUPO_ID = :codigo) qtd' },
];

const LOG = {
	tabela: 'cad_pgru',
	entidade: 'Grupo de produtos',
	rotulos: {
		nome: 'Nome', nome_reduzido: 'Nome reduzido', categoria_produto_id: 'Categoria', ativo: 'Situação', no_site: 'Site (integrações)',
		gerar_loteproducao: 'Gera lote de produção', tempo_compra_dias: 'Tempo de compra (dias)', plug4market_id: 'Código no MaestriaTech Marketplace',
	},
	ignorar: ['qtd_produtos', 'qtd_subgrupos', 'data_cadastro', 'categoria_nome'],
};

function semPermissao(res, acao, funcao) {
	return res.status(403).json({
		message: `Você não tem permissão para ${acao} grupos de produtos.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHO_PERMISSAO} &gt; Marcar ${funcao}</small>`
	});
}

const hoje = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'America/Sao_Paulo' });
const paraLog = (grupo) => {
	const m = { ...grupo.get({ plain: true }) };
	m.ativo = m.ativo === 'N' ? 'Inativo' : 'Ativo';
	m.categoria_produto_id = m.categoria_produto_id ? `${m.categoria_produto_id} - ${m.categoria_nome || ''}`.trim() : '';
	m.no_site = m.no_site === 'S' ? 'Sim' : 'Não';
	m.gerar_loteproducao = m.gerar_loteproducao === 'S' ? 'Sim' : 'Não';
	return m;
};

/** Pendências de integração do grupo gravado (como o desktop; falha vai ao log e não desfaz a gravação). */
async function filaIntegracoes(codigo) {
	const [registro] = await Grupo.sequelize.query('SELECT CODIGO ID_OBJETO, NO_SITE, WAPSTORE_ID, TRAYCORP_ID, TRAY_ID, INTEGRADO_INTEGRACOMMERCE FROM cad_pgru WHERE CODIGO = :codigo',
		{ replacements: { codigo }, type: Sequelize.QueryTypes.SELECT }).catch(() => []);
	if (registro) await integracoes.pendencias('GRUPO_PRODUTO', registro);
}

async function montarDados(body, codigoAtual = null) {
	const nome = String(body.nome || '').trim();
	const nomeReduzido = String(body.nome_reduzido || '').trim();
	const problemas = [];
	if (!nome) problemas.push('Informe o nome');
	else if (nome.length > 50) problemas.push('O nome deve ter até 50 caracteres');
	else {
		// Os repetidos que já existem ficam; não se cadastra um novo igual
		const where = { nome };
		if (codigoAtual) where.codigo = { [Op.ne]: codigoAtual };
		if (await Grupo.count({ where })) problemas.push('Já existe um grupo com este nome');
	}
	if (nomeReduzido.length > 50) problemas.push('O nome reduzido deve ter até 50 caracteres');
	// Categoria do grupo (opcional): sem categoria grava nulo
	const categoria = Number(body.categoria_produto_id) || null;
	if (categoria) {
		const [existe] = await Grupo.sequelize.query('SELECT 1 FROM cad_categ WHERE CODIGO = :categoria', { replacements: { categoria }, type: Sequelize.QueryTypes.SELECT });
		if (!existe) problemas.push(`Categoria ${categoria} não encontrada`);
	}
	const dados = { nome, nome_reduzido: nomeReduzido || null, ativo: body.ativo === 'N' ? 'N' : 'S' };
	if (body.categoria_produto_id !== undefined) dados.categoria_produto_id = categoria;
	if (body.no_site !== undefined) dados.no_site = body.no_site === 'S' ? 'S' : 'N';
	if (body.gerar_loteproducao !== undefined) dados.gerar_loteproducao = body.gerar_loteproducao === 'S' ? 'S' : 'N';
	// Tempo de compra (dias): vazio grava nulo (vale o parâmetro da empresa); 0 = no mesmo dia
	if (body.tempo_compra_dias !== undefined) {
		const tempo = lerDias(body.tempo_compra_dias);
		if (tempo.erro) problemas.push(tempo.erro);
		dados.tempo_compra_dias = tempo.valor;
	}
	// Código no Xkey Marketplace: só quando a tela o mostrou (integração ligada); sem ele, fica como está
	if (body.plug4market_id !== undefined) {
		const externo = String(body.plug4market_id ?? '').trim();
		if (externo.length > 50) problemas.push('O código no MaestriaTech Marketplace deve ter até 50 caracteres');
		dados.plug4market_id = externo || null;
	}
	return { dados, problemas };
}

module.exports.index = async function (req, res) {
	try {
		const q = req.query;
		const where = [];

		const texto = String(q.texto || '').trim();
		if (texto) {
			const busca = [{ nome: { [Op.like]: `%${texto}%` } }, { nome_reduzido: { [Op.like]: `%${texto}%` } }];
			if (/^\d+$/.test(texto)) busca.push({ codigo: Number(helper.verificarDecodificarPk(texto)) });
			where.push({ [Op.or]: busca });
		}
		if (['S', 'N'].includes(q.ativo)) where.push(q.ativo === 'S' ? { ativo: { [Op.or]: ['S', null] } } : { ativo: 'N' });
		if (q.data_inicial) where.push({ data_cadastro: { [Op.gte]: q.data_inicial } });
		if (q.data_final) where.push({ data_cadastro: { [Op.lte]: q.data_final } });
		// Filtro avançado (JSON, catálogo em controllers/geral/grupo_filtros.js)
		try {
			const avancado = await listagem.condicaoAvancada(q, filtrosGrupo, req, (v) => Grupo.sequelize.escape(v));
			if (avancado) where.push(avancado);
		} catch (erro) {
			if (listagem.respondeuFiltroInvalido(erro, res)) return;
			throw erro;
		}
		if (q.somente_total === '1') return res.json({ total: await Grupo.count({ where: { [Op.and]: where } }) });

		// Colunas escolhidas na grid que não são atributos do cadastro (devolvidas como col_<chave>)
		const catalogo = filtrosGrupo.colunas();
		const extras = listagem.colunasExtras(catalogo, q.colunas);
		const order = listagem.ordem(q, ORDENACOES, extras, [['nome', 'ASC']], ['codigo', 'ASC']);

		const condicao = { where: { [Op.and]: where }, order, attributes: { include: [...EXTRAS, ...listagem.atributosExtras(catalogo, extras)] } };
		const limit = q.limit === undefined ? 100 : parseInt(q.limit, 10);
		if (limit > 0) {
			condicao.limit = limit;
			condicao.offset = Math.max(parseInt(q.offset, 10) || 0, 0);
		}

		const total = await Grupo.count({ where: condicao.where });
		res.json({ total, data: await Grupo.findAll(condicao) });
	} catch (erro) {
		console.log(erro);
		res.status(500).send({ erro: erro.message || erro });
	}
}

/** GET /grupo/filtros — catálogo do filtro avançado da listagem. */
module.exports.filtros = (req, res) => filtrosGrupo.catalogo(req, res);

/** GET /grupo/contexto — integrações ligadas (código no Xkey Marketplace na tela). */
module.exports.contexto = async function (req, res) {
	res.json({ integracoes: await integracoes.ativas() });
}

module.exports.read = async function (req, res) {
	try {
		const grupo = await Grupo.findOne({ where: { codigo: helper.verificarDecodificarPk(req.params.id) }, attributes: { include: EXTRAS } });
		if (!grupo) return res.status(404).json({ message: 'Grupo não encontrado.' });
		res.json(grupo);
	} catch (erro) {
		console.log(erro);
		res.status(500).send({ erro: erro.message || erro });
	}
}

module.exports.create = async function (req, res) {
	if (!await helper.verificarPermissao(PERMISSAO_NOVO, req.userId)) return semPermissao(res, 'cadastrar', 'Novo (011.02)');
	try {
		const { dados, problemas } = await montarDados(req.body || {});
		if (problemas.length) return res.status(422).json({ message: problemas.join('; '), erros: problemas });

		dados.data_cadastro = hoje();
		const grupo = await Grupo.create(dados);
		await grupo.reload({ attributes: { include: EXTRAS } });
		await auditoria.registrar(req, { ...LOG, registroId: grupo.get('codigo'), acao: 'I', depois: paraLog(grupo), descricao: grupo.nome });
		await filaIntegracoes(Number(helper.verificarDecodificarPk(grupo.codigo)));
		res.json(grupo);
	} catch (erro) {
		console.log(erro);
		res.status(500).send({ erro: erro.message || erro });
	}
}

module.exports.update = async function (req, res) {
	if (!await helper.verificarPermissao(PERMISSAO_ALTERAR, req.userId)) return semPermissao(res, 'alterar', 'Alterar (011.03)');
	const id = req.params.id;
	try {
		const codigo = helper.verificarDecodificarPk(id);
		const grupo = await Grupo.findOne({ where: { codigo }, attributes: { include: EXTRAS } });
		if (!grupo) return res.status(404).json({ message: `Grupo ${id} não encontrado.` });

		const { dados, problemas } = await montarDados(req.body || {}, codigo);
		if (problemas.length) return res.status(422).json({ message: problemas.join('; '), erros: problemas });

		const antes = paraLog(grupo);
		await grupo.update(dados);
		await grupo.reload({ attributes: { include: EXTRAS } });
		await auditoria.registrar(req, { ...LOG, registroId: grupo.get('codigo'), acao: 'A', antes, depois: paraLog(grupo), descricao: grupo.nome });
		await filaIntegracoes(Number(codigo));
		res.json(grupo);
	} catch (erro) {
		console.log(erro);
		res.status(500).send({ erro: erro.message || erro });
	}
}

module.exports.delete = async function (req, res) {
	if (!await helper.verificarPermissao(PERMISSAO_EXCLUIR, req.userId)) return semPermissao(res, 'excluir', 'Excluir (011.04)');
	const id = req.params.id;
	const codigos = listagem.codigosDaUrl(id, helper.verificarDecodificarPk);
	try {
		const grupos = codigos.length ? await Grupo.findAll({ where: { codigo: { [Op.in]: codigos } } }) : [];
		if (!grupos.length) return res.status(404).json({ message: `Grupo(s) ${id} não encontrado(s).` });

		// Grupo em uso não é excluído: o caminho é inativar
		const bloqueadas = [];
		for (const grupo of grupos) {
			const usos = await emUso(USOS(), { codigo: Number(helper.verificarDecodificarPk(grupo.codigo)) });
			if (usos.length) bloqueadas.push(`${grupo.nome}: ${usos.join(', ')}`);
		}
		if (bloqueadas.length) return res.status(409).json({ message: `Grupo em uso não pode ser excluído; inative o cadastro. ${bloqueadas.join('; ')}`, bloqueados: bloqueadas });

		// Código de cada grupo na Mercos (lido antes de excluir): a exclusão também vai para a integração
		// (código de cada empresa ativa: services/integracao/mercos/codigos.js)
		const mercos = await require('../../services/integracao/mercos/enfileirar').codigosNaMercos('GRUPO_PRODUTO', codigos);
		// Fotos do grupo saem junto, antes do cad_pgru (fotos_grupo tem chave estrangeira sem cascata)
		const limpezas = [];
		await Grupo.sequelize.transaction(async (transaction) => {
			for (const codigo of codigos) limpezas.push(await fotosGrupo.removerDoGrupo(Number(codigo), transaction));
			await Grupo.destroy({ where: { codigo: { [Op.in]: codigos } }, transaction });
		});
		limpezas.forEach((limpar) => limpar());
		for (const grupo of grupos) await auditoria.registrar(req, { ...LOG, registroId: grupo.get('codigo'), acao: 'E', antes: paraLog(grupo), descricao: grupo.nome });
		await require('../../services/integracao/mercos/enfileirar').aoExcluir('GRUPO_PRODUTO', mercos);
		res.json({ message: `${grupos.length} grupo(s) removido(s).` });
	} catch (erro) {
		// Chave estrangeira do banco (ex.: balanços do desktop) ainda aponta para o registro
		const tabela = referenciaBloqueada(erro);
		if (tabela) return res.status(409).json({ message: `O grupo não pode ser excluído porque ainda é usado na tabela ${tabela} do MaestriaTech desktop; inative o cadastro.` });
		console.log(erro);
		res.status(500).send({ erro: erro.message || erro });
	}
}
