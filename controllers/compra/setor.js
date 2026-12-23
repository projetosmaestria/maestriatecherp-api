const Op = require('sequelize').Op;
const Sequelize = require('sequelize');
const { QueryTypes } = require('sequelize');
const SetorService = require('../../services/compras/setor');
const Empresa = require('../../models/parametro/empresa');
const Setor = require('../../models/compra/setor');
const principal = require('../../databases/sq_principal');
const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const { emUso, referenciaBloqueada, PRINCIPAL } = require('../../utils/usos');
const bancoEmpresa = require('../../utils/banco_empresa');
const filiais = require('../../utils/filiais_usuario');
const listagem = require('../../utils/listagem_cadastro');
const colunasGrid = require('../../utils/colunas_grid');
const filtrosSetor = require('./setor_filtros');

/*
 * Setores de estoque (Compras > Cadastros > Setores de Estoque no SAX Web). O GET / é usado também por outras
 * telas (notas, colaboradores, vendas, endereçamento, movimentação de estoque) e mantém o formato da resposta;
 * com com_uso=S traz os produtos com estoque de cada setor (tela de cadastro).
 */

// Cadastros > Colaboradores > Configurar Permissões > Venda e Faturamento > Cadastros > 050 - Setores
// (a consulta não é barrada: a lista de setores é usada por outras telas)
const PERMISSAO = { novo: '050.02', alterar: '050.03', excluir: '050.04', padroes: '050.06' };
const CAMINHO_PERMISSAO = 'Cadastros &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Venda e Faturamento &gt; Cadastros &gt; 050 - Setores';

const PUBLICO = bancoEmpresa.banco('publico');
const PRODUCAO = bancoEmpresa.banco('producao');

// Marcações S/N da tela; as "padrão" e o estoque atual pedem a função 06 para mudar
const MARCACOES = ['est_atual', 'estoque_real_vendas', 'considerar_necessidade_compra', 'padrao_venda', 'padrao_compra', 'padrao_producao'];
// Marcações S/N do desktop gravadas por SQL (CADSETORES.pas): colunas que algumas bases ainda não têm
// (setor_filtros.colunasOpcionais); sem a coluna, valem "Não" e não são gravadas
const OPCIONAIS = { gerar_loteproducao: 'GERAR_LOTEPRODUCAO', site: 'SITE', dropship: 'DROPSHIP', gerar_bi: 'GERAR_BI' };
const DA_FUNCAO_06 = ['est_atual', 'padrao_venda', 'padrao_compra', 'padrao_producao'];
// Valores de um setor novo quando a tela não informa (os mesmos padrões do banco)
const PADROES = {
	ativo: 'S', est_atual: 'S', estoque_real_vendas: 'S', considerar_necessidade_compra: 'S', padrao_venda: 'N', padrao_compra: 'N', padrao_producao: 'N',
	gerar_loteproducao: 'N', site: 'N', dropship: 'N', gerar_bi: 'N',
};

// Onde o setor é usado: com algum deles ele não pode ser excluído (o caminho é inativar).
// emUso() roda no banco _publico; tabelas do _principal e do _producao levam o prefixo. Tabela que não existe no
// cliente é ignorada. As integrações têm chave com CASCADE: sem esta conferência a configuração sumiria junto.
const INTEGRACOES = [
	['integracao_anymarket_setor_est', 'Anymarket'], ['integracao_commerceplus_setor_e', 'Commerce Plus'], ['integracao_corpem_setor_estoque', 'Corpem'],
	['integracao_intelipost_setor_est', 'Intelipost'], ['integracao_lojaintegrada_set_es', 'Loja Integrada'], ['integracao_magento2_setor_est', 'Magento'],
	['integracao_plug4market_setor_est', 'Plug4Market'], ['integracao_sisecommerce_setor_est', 'SIS e-commerce'], ['integracao_skyhub_setor_estoque', 'Skyhub'],
	['integracao_tray_setor_estoq', 'Tray'], ['integracao_traycorp_setor_estoq', 'Tray Corp'], ['integracao_vtex_setor_estoque', 'VTEX'],
	['integracao_wapstore_setor_estoq', 'Wapstore'], ['integracao_webcontinental_setor', 'Webcontinental'], ['integracommerce_setor_estoque', 'Integracommerce'],
	['mercos_setor_estoque', 'Mercos'],
];
const USOS = () => [
	{ nome: 'produto(s) com estoque', sql: `SELECT COUNT(*) qtd FROM ${PRINCIPAL}.prod_setor WHERE SETOR = :codigo AND ESTOQUE <> 0` },
	{ nome: 'movimento(s) de estoque', sql: `SELECT COUNT(*) qtd FROM ${PRINCIPAL}.mvto_produtos WHERE SETOR = :codigo` },
	{ nome: 'pedido(s)/orçamento(s)', sql: `SELECT COUNT(*) qtd FROM ${PRINCIPAL}.cad_orca WHERE SETOR = :codigo` },
	{ nome: 'item(ns) de pedido', sql: `SELECT COUNT(*) qtd FROM ${PRINCIPAL}.pro_orca WHERE SETOR_ESTOQUE_ID = :codigo` },
	{ nome: 'pedido(s) de compra', sql: `SELECT COUNT(*) qtd FROM ${PRINCIPAL}.cad_comp WHERE SETOR = :codigo` },
	{ nome: 'cotação(ões)', sql: `SELECT COUNT(*) qtd FROM ${PRINCIPAL}.cad_cota WHERE SETOR = :codigo` },
	{ nome: 'movimento(s) interno(s)', sql: `SELECT COUNT(*) qtd FROM ${PRINCIPAL}.movinterno WHERE ORIGEM = :codigo OR DESTINO = :codigo` },
	{ nome: 'balanço(s)', sql: `SELECT COUNT(*) qtd FROM ${PRINCIPAL}.balancos WHERE SETOR = :codigo` },
	{ nome: 'lote(s) de montagem', sql: `SELECT COUNT(*) qtd FROM ${PRINCIPAL}.cad_lote WHERE ORIGEM = :codigo` },
	{ nome: 'transação(ões)', sql: `SELECT COUNT(*) qtd FROM ${PRINCIPAL}.transacoes WHERE SETOR = :codigo` },
	{ nome: 'colaborador(es) com acesso ao setor', sql: 'SELECT COUNT(*) qtd FROM setores_vendedor WHERE COD_SETOR = :codigo' },
	{ nome: 'colaborador(es) com o setor padrão', sql: 'SELECT COUNT(*) qtd FROM cad_vend WHERE SETOR = :codigo' },
	{ nome: 'fornecedor(es) de dropshipping', sql: 'SELECT COUNT(*) qtd FROM cad_forn WHERE SETOR_ESTOQUE_DROPSHIP_ID = :codigo' },
	{ nome: 'empresa(s) que usam o setor', sql: `SELECT COUNT(*) qtd FROM ${PRINCIPAL}.empresas_setores WHERE SETOR_ID = :codigo` },
	{ nome: 'empresa(s) com o setor padrão', sql: `SELECT COUNT(*) qtd FROM ${PRINCIPAL}.empresas WHERE :codigo IN (SETOR_PADRAO_SEPAR_PED, SETOR_PADRAO_IMPRESSAO, SETOR_PADRAO_PEDIDO_ID, SETOR_ESTOQUE_MAGENTO_ID)` },
	{ nome: 'parâmetro(s) do sistema', sql: `SELECT COUNT(*) qtd FROM ${PRINCIPAL}.parametros WHERE :codigo IN (SETOR_COMPRA_AUTOMATICA_ID, SETOR_PRODUTO_ACABADO_PCP_ID)` },
	// enderecamento.id_setor é o setor de ENDEREÇAMENTO: o setor de estoque do endereço é o da área dele
	{ nome: 'endereço(s)', sql: `SELECT COUNT(*) qtd FROM ${PRINCIPAL}.enderecamento e JOIN ${PRINCIPAL}.enderecamento_area a ON a.codigo = e.id_area WHERE a.setor_id = :codigo` },
	{ nome: 'área(s) de endereçamento', sql: `SELECT COUNT(*) qtd FROM ${PRINCIPAL}.enderecamento_area WHERE setor_id = :codigo` },
	{ nome: 'lote(s)/série(s) no setor', sql: `SELECT COUNT(*) qtd FROM ${PRINCIPAL}.lote_serie_setor WHERE SETOR = :codigo` },
	{ nome: 'empenho(s) de produção', sql: `SELECT COUNT(*) qtd FROM ${PRODUCAO}.ajuste_empenho WHERE SETOR = :codigo` },
	{ nome: 'operação(ões) de produção', sql: `SELECT COUNT(*) qtd FROM ${PRODUCAO}.operacoes WHERE SETOR = :codigo` },
	{ nome: 'configuração(ões) da MaestriaTech API', sql: `SELECT COUNT(*) qtd FROM ${PRINCIPAL}.parametro_api_sax_setor WHERE SETOR_ESTOQUE_ID = :codigo` },
	{ nome: 'configuração(ões) da integração API Distribuidor', sql: `SELECT COUNT(*) qtd FROM ${PRINCIPAL}.integracao_distribuidor WHERE SETOR_PEDIDO_ID = :codigo OR FIND_IN_SET(:codigo, SETORES_ESTOQUE)` },
	...INTEGRACOES.map(([tabela, nome]) => ({ nome: `configuração(ões) da integração ${nome}`, sql: `SELECT COUNT(*) qtd FROM ${PRINCIPAL}.${tabela} WHERE SETOR_ESTOQUE_ID = :codigo` })),
];

const LOG = {
	tabela: 'setores',
	entidade: 'Setor de estoque',
	rotulos: {
		nome: 'Nome', filial: 'Empresa', ativo: 'Situação', est_atual: 'Compõe o estoque atual', estoque_real_vendas: 'Estoque real nas vendas',
		considerar_necessidade_compra: 'Considerar na necessidade de compra', padrao_venda: 'Setor padrão de vendas',
		padrao_compra: 'Setor padrão de compras', padrao_producao: 'Setor padrão de produção',
	},
	ignorar: ['data_cadastro', 'sincronizado', 'qtd_produtos_estoque', 'empresa', 'anymarket_id', 'lojaintegrada_id'],
};

function semPermissao(res, acao, funcao) {
	return res.status(403).json({
		message: `Você não tem permissão para ${acao}.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHO_PERMISSAO} &gt; Marcar ${funcao}</small>`
	});
}

const consultar = (sql, replacements, transaction) => principal.query(sql, { replacements, type: QueryTypes.SELECT, transaction });
const hoje = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'America/Sao_Paulo' });
const sn = (v) => (v === 'S' ? 'S' : 'N');

/** Setor no formato da tela: marcações em S/N (o banco grava X/vazio nas "padrão" e no estoque atual). */
function paraTela(setor) {
	const s = { ...setor.get({ plain: true }) };
	for (const campo of ['padrao_venda', 'padrao_compra', 'padrao_producao']) s[campo] = s[campo] === 'X' ? 'S' : 'N';
	s.codigo = Number(s.codigo);
	s.filial = Number(helper.verificarDecodificarPk(s.filial));
	return s;
}

function paraLog(s) {
	const d = { ...s, ativo: s.ativo === 'N' ? 'Inativo' : 'Ativo' };
	for (const campo of [...MARCACOES, ...Object.keys(OPCIONAIS)]) d[campo] = s[campo] === 'S' ? 'Sim' : 'Não';
	return d;
}

const rotulo = (s) => `${s.codigo} - ${String(s.nome || '').trim()}`;

/** Marcações opcionais dos setores (S/N), pelas colunas que existem na base. { codigo: { site: 'S', ... } } */
async function lerOpcionais(codigos, transaction) {
	const existentes = await filtrosSetor.colunasOpcionais();
	const campos = Object.entries(OPCIONAIS).filter(([, coluna]) => existentes.has(coluna));
	const vazio = Object.fromEntries(Object.keys(OPCIONAIS).map((c) => [c, 'N']));
	const porCodigo = {};
	if (!codigos.length) return porCodigo;
	const linhas = campos.length
		? await consultar(`SELECT CODIGO codigo, ${campos.map(([campo, coluna]) => `${coluna} ${campo}`).join(', ')} FROM ${PRINCIPAL}.setores WHERE CODIGO IN (:codigos)`, { codigos }, transaction)
		: codigos.map((codigo) => ({ codigo }));
	for (const l of linhas) {
		porCodigo[Number(l.codigo)] = { ...vazio };
		for (const [campo] of campos) porCodigo[Number(l.codigo)][campo] = l[campo] === 'S' ? 'S' : 'N';
	}
	return porCodigo;
}

/** Grava as marcações opcionais (só as colunas que existem na base). */
async function gravarOpcionais(codigo, dados, transaction) {
	const existentes = await filtrosSetor.colunasOpcionais();
	const campos = Object.entries(OPCIONAIS).filter(([campo, coluna]) => existentes.has(coluna) && dados[campo] !== undefined);
	if (!campos.length) return;
	await principal.query(`UPDATE ${PRINCIPAL}.setores SET ${campos.map(([campo, coluna]) => `${coluna} = :${campo}`).join(', ')} WHERE CODIGO = :codigo`,
		{ replacements: { ...Object.fromEntries(campos.map(([campo]) => [campo, dados[campo]])), codigo }, transaction });
}

async function lerSetor(codigo, transaction) {
	const setor = await Setor.findOne({ where: { codigo }, transaction });
	if (!setor) return null;
	const s = paraTela(setor);
	return { ...s, ...((await lerOpcionais([s.codigo], transaction))[s.codigo] || {}) };
}

/** Valida e monta o que vai para o banco. atual = setor gravado (alteração) ou null (inclusão). */
async function montarDados(body, atual, req) {
	const dados = { nome: String(body.nome ?? '').trim(), filial: parseInt(body.filial, 10) || 0, ativo: sn(body.ativo ?? PADROES.ativo) };
	for (const campo of [...MARCACOES, ...Object.keys(OPCIONAIS)]) dados[campo] = sn(body[campo] ?? (atual ? atual[campo] : PADROES[campo]));

	const problemas = [];
	if (!dados.nome) problemas.push('Informe o nome do setor');
	else if (dados.nome.length > 20) problemas.push('O nome do setor deve ter até 20 caracteres');
	else {
		// Sem diferenciar maiúsculas de minúsculas; os repetidos que já existem ficam
		const where = [Sequelize.where(Sequelize.fn('UPPER', Sequelize.fn('TRIM', Sequelize.col('NOME'))), dados.nome.toUpperCase())];
		if (atual) where.push({ codigo: { [Op.ne]: atual.codigo } });
		if (await Setor.count({ where: { [Op.and]: where } })) problemas.push('Já existe um setor com este nome');
	}
	if (!dados.filial) problemas.push('Informe a empresa do setor');
	else if (!(await Empresa.count({ where: { codigo: dados.filial } }))) problemas.push(`A empresa ${dados.filial} não existe`);
	else if ((!atual || atual.filial !== dados.filial) && !(await filiais.liberada(req, dados.filial))) {
		problemas.push(`A empresa ${dados.filial} não está liberada para você (Colaboradores > Liberação de filial)`);
	}
	else if (atual && atual.filial !== dados.filial) {
		// Os movimentos e o estoque são do setor: trocar a empresa de um setor já usado mudaria o histórico de outra empresa
		const [{ qtd }] = await consultar(`SELECT COUNT(*) qtd FROM ${PRINCIPAL}.mvto_produtos WHERE SETOR = :codigo`, { codigo: atual.codigo });
		if (Number(qtd)) problemas.push('A empresa não pode ser trocada porque o setor já tem movimentos de estoque');
	}
	return { dados, problemas };
}

/** Campos que pedem a função 06 e mudaram (na inclusão, comparados com os padrões). */
function alteraMarcacoesDa06(dados, atual) {
	const base = atual || PADROES;
	return DA_FUNCAO_06.filter((campo) => dados[campo] !== base[campo]);
}

/** Converte para o model: o setter de est_atual faz S/N -> X/vazio; as "padrão" vão direto em X/vazio. */
function paraBanco(dados) {
	const d = { ...dados };
	for (const campo of Object.keys(OPCIONAIS)) delete d[campo];
	for (const campo of ['padrao_venda', 'padrao_compra', 'padrao_producao']) d[campo] = dados[campo] === 'S' ? 'X' : '';
	return d;
}

/** Nome das empresas pelo parâmetro EXIBIR_NOME_FILIAL (como a consulta do desktop). { filial: nome } */
async function nomesEmpresas(codigos) {
	if (!codigos.length) return {};
	const coluna = await filtrosSetor.colunaNomeEmpresa();
	const linhas = await consultar(`SELECT FILIAL codigo, TRIM(COALESCE(NULLIF(TRIM(${coluna}), ''), NULLIF(TRIM(NOME_FANTASIA), ''), RAZAO_SOCIAL)) nome
		FROM ${PRINCIPAL}.empresas WHERE FILIAL IN (:codigos)`, { codigos });
	return Object.fromEntries(linhas.map((l) => [Number(l.codigo), l.nome]));
}

/*
 * GET /setor. Outras telas (notas, colaboradores, vendas, endereçamento, movimentação de estoque) usam o formato de
 * sempre. A tela de cadastro (com_uso=S) também manda `avancado` (filtro avançado, catálogo em setor_filtros.js),
 * `colunas` (colunas escolhidas, devolvidas como col_<chave>) e `somente_total=1` (contagem do filtro avançado).
 */
module.exports.index = async function(req, res) {
	try{
		let params = { ...req.query }
		params.token_api = req.token_api
		params.userId = req.userId
		params.supervisor = req.supervisor
		params.restrito = req.restrito
		params.filiais_permitidas = await filiais.permitidas(req)
		params.somente_total = false

		const tela = params.com_uso === 'S';
		if (tela) {
			await filtrosSetor.colunasOpcionais();
			try {
				const avancado = await listagem.condicaoAvancada(params, filtrosSetor, req, (v) => principal.escape(v));
				if (avancado) params.condicoes = [avancado];
			} catch (erro) {
				if (listagem.respondeuFiltroInvalido(erro, res)) return;
				throw erro;
			}
			params.somente_total = req.query.somente_total === '1';
			const catalogo = filtrosSetor.colunas();
			const permitido = await filtrosSetor.permitido(req);
			const extras = req.query.colunas ? colunasGrid.colunasValidas(catalogo, req.query.colunas, permitido).filter((c) => catalogo[c].sql) : [];
			// Marcações opcionais sempre vêm (resumo "Marcações" da grid), mais as colunas escolhidas
			const opcionais = Object.keys(OPCIONAIS).map((c) => [Sequelize.literal(catalogo[c].sql), c]);
			params.atributos = [...opcionais, ...extras.map((c) => [Sequelize.literal(catalogo[c].sql), `col_${c}`])];
			params.ordens = Object.fromEntries(extras.map((c) => [c, Sequelize.literal(`\`col_${c}\``)]));
		}

		const setores = await SetorService.list(params)
		if (params.somente_total) return res.json({ total: setores.total });

		const empresas = {};
		for (const filial of [...new Set(setores.map((s) => Number(helper.verificarDecodificarPk(s.filial))).filter(Boolean))]) {
			empresas[filial] = await Empresa.findOne({ where: { codigo: filial } });
		}
		const nomes = tela ? await nomesEmpresas(Object.keys(empresas).map(Number)) : {};
		for(let i = 0; i < setores.length; i++){
			const filial = Number(helper.verificarDecodificarPk(setores[i].filial));
			if (empresas[filial]) setores[i].dataValues.filial = empresas[filial].dataValues;
			if (tela) setores[i].dataValues.empresa_nome = nomes[filial] || (filial ? `Empresa ${filial}` : '');
			setores[i].codigo = helper.verificarCodificarPk(setores[i].codigo);
		}
		res.json({ "total": typeof setores.total !== 'undefined' ? setores.total : setores.length, "data": setores })
	}catch(erro){
		console.log(erro)
		res.status(500).send(erro)
	}
}

/** GET /setor/filtros — catálogo do filtro avançado da listagem. */
module.exports.filtros = (req, res) => filtrosSetor.catalogo(req, res);

/** GET /setor/empresas — empresas liberadas ao usuário, com o nome pelo parâmetro EXIBIR_NOME_FILIAL. */
module.exports.empresas = async function(req, res) {
	try {
		res.json({ data: await filtrosSetor.empresas(req) });
	} catch (erro) {
		console.error('Erro ao listar as empresas dos setores:', erro);
		res.status(500).json({ message: 'Erro ao carregar as empresas.' });
	}
}

/** Setor que o usuário pode ver: empresa liberada (Liberação de filial) e setor do token de API. */
async function visivel(req, setor) {
	if (!(await filiais.liberada(req, setor.filial))) return false;
	const doToken = await SetorService.setoresDoToken(req.token_api);
	return !doToken || doToken.includes(Number(setor.codigo));
}

module.exports.read = async function(req, res) {
	try{
		const codigo = Number(helper.verificarDecodificarPk(req.params.id));
		const s = await lerSetor(codigo);
		// Setor de empresa não liberada ao usuário: como se não existisse
		if (!s || !(await visivel(req, s))) return res.status(404).json({ message: "Setor não encontrado." });

		const filial = s.filial ? await Empresa.findOne({ where: { codigo: s.filial } }) : null;
		const nome = (await nomesEmpresas(s.filial ? [s.filial] : []))[s.filial];
		// Mesmo formato de antes (filial como objeto da empresa), com os usos para a tela de cadastro
		res.json({ ...s, filial: filial ? filial.dataValues : null, filial_codigo: s.filial, empresa_nome: nome || '', usos: await emUso(USOS(), { codigo }) });
	}catch(erro){
		console.log(erro)
		res.status(500).send({ erro: erro.message || erro })
	}
}

module.exports.create = async function(req, res) {
	if (!await helper.verificarPermissao(PERMISSAO.novo, req.userId)) return semPermissao(res, 'cadastrar setores', 'Novo (050.02)');
	try{
		const { dados, problemas } = await montarDados(req.body || {}, null, req);
		if (problemas.length) return res.status(422).json({ message: problemas.join('; ') });
		if (alteraMarcacoesDa06(dados, null).length && !await helper.verificarPermissao(PERMISSAO.padroes, req.userId)) {
			return semPermissao(res, 'alterar os setores padrões e de estoque atual', 'Alterar setores padrões e de est. atual (050.06)');
		}

		const codigo = await principal.transaction(async (transaction) => {
			const criado = await Setor.create({ ...paraBanco(dados), data_cadastro: hoje() }, { transaction });
			await gravarOpcionais(Number(criado.get('codigo')), dados, transaction);
			// Grade de produtos do setor (como o SAX desktop): só os produtos ATIVOS, com estoque zero e a unidade de entrada
			await principal.query(`
				INSERT INTO ${PRINCIPAL}.prod_setor (SETOR, PRODUTO, ESTOQUE, LOCAL_PRODUTO, LIG_COD_REFERENCIA, ID_UNID_PROD, FATOR_QTDE, ESTOQUE_MINIMO)
				SELECT :setor, p.CODIGO, 0, '', 0, u.CODIGO, IF(u.FATOR_QTDE > 0, u.FATOR_QTDE, 1), 0
				FROM ${PUBLICO}.cad_prod p
				LEFT JOIN ${PUBLICO}.unid_prod u ON u.CODIGO = (SELECT u2.CODIGO FROM ${PUBLICO}.unid_prod u2 WHERE u2.PRODUTO = p.CODIGO ORDER BY u2.PADR_ENT = 'S' DESC, u2.ITEM LIMIT 1)
				WHERE p.ATIVO = 'S'
				  AND NOT EXISTS (SELECT 1 FROM ${PRINCIPAL}.prod_setor x WHERE x.SETOR = :setor AND x.PRODUTO = p.CODIGO AND x.LIG_COD_REFERENCIA = 0)`,
				{ replacements: { setor: Number(criado.get('codigo')) }, transaction });
			return Number(criado.get('codigo'));
		});

		const setor = await lerSetor(codigo);
		await auditoria.registrar(req, { ...LOG, registroId: codigo, acao: 'I', depois: paraLog(setor), descricao: rotulo(setor) });
		await require('../../services/integracao/anymarket/enfileirar').setor(codigo);
		res.json(setor);
	}catch(erro){
		console.log(erro)
		res.status(500).send({ erro: erro.message || erro })
	}
}

module.exports.update = async function(req, res) {
	if (!await helper.verificarPermissao(PERMISSAO.alterar, req.userId)) return semPermissao(res, 'alterar setores', 'Alterar (050.03)');
	try{
		// Código pela URL (tela nova) ou pelo corpo (chamadas antigas)
		const codigo = Number(helper.verificarDecodificarPk(req.params.id || (req.body || {}).codigo));
		const atual = await lerSetor(codigo);
		if (!atual) return res.status(404).json({ message: `Setor ${codigo} não encontrado.` });

		const { dados, problemas } = await montarDados(req.body || {}, atual);
		if (problemas.length) return res.status(422).json({ message: problemas.join('; ') });
		const mudou06 = alteraMarcacoesDa06(dados, atual);
		if (mudou06.length && !await helper.verificarPermissao(PERMISSAO.padroes, req.userId)) {
			return semPermissao(res, 'alterar os setores padrões e de estoque atual', 'Alterar setores padrões e de est. atual (050.06)');
		}

		// Pelo registro (e não Setor.update), para o setter do model converter o estoque atual (S/N -> X/vazio)
		const registro = await Setor.findOne({ where: { codigo } });
		const base = paraBanco(dados);
		await principal.transaction(async (transaction) => {
			await registro.update(base, { fields: Object.keys(base), transaction });
			await gravarOpcionais(codigo, dados, transaction);
		});
		const depois = await lerSetor(codigo);
		await auditoria.registrar(req, { ...LOG, registroId: codigo, acao: 'A', antes: paraLog(atual), depois: paraLog(depois), descricao: rotulo(depois) });
		await require('../../services/integracao/anymarket/enfileirar').setor(codigo);
		res.json(depois);
	}catch(erro){
		console.log(erro)
		res.status(500).send({ erro: erro.message || erro })
	}
}

module.exports.delete = async function(req, res) {
	if (!await helper.verificarPermissao(PERMISSAO.excluir, req.userId)) return semPermissao(res, 'excluir setores', 'Excluir (050.04)');
	const id = req.params.id;
	const codigos = String(id).split(',').map((valor) => Number(helper.verificarDecodificarPk(valor)) || 0);
	try{
		const setores = [];
		for (const setor of (await Setor.findAll({ where: { codigo: { [Op.in]: codigos } } })).map(paraTela)) {
			if (await visivel(req, setor)) setores.push(setor);
		}
		if (!setores.length) return res.status(404).json({ message: `Setor(es) ${id} não encontrado(s).` });

		// Tudo ou nada: se algum estiver em uso, nenhum é excluído (o caminho é inativar). Como no desktop (SETORES.pas),
		// setor que compõe o estoque atual também não é excluído
		const bloqueados = [];
		for (const setor of setores) {
			const usos = [...await emUso(USOS(), { codigo: setor.codigo })];
			if (setor.est_atual === 'S') usos.unshift('compõe o estoque atual (desmarque "Compõe o estoque atual" antes de excluir)');
			if (usos.length) bloqueados.push(`${rotulo(setor)}: ${usos.join(', ')}`);
		}
		if (bloqueados.length) {
			return res.status(409).json({ message: `Nenhum setor foi excluído: setor em uso ou que compõe o estoque atual não pode ser excluído; desmarque-o ou inative o cadastro. ${bloqueados.join('; ')}`, bloqueados });
		}

		const opcionais = await lerOpcionais(setores.map((s) => s.codigo));
		// Sem estoque nem movimento: sai a grade de produtos (toda zerada) e o setor, juntos
		await principal.transaction(async (transaction) => {
			await principal.query(`DELETE FROM ${PRINCIPAL}.prod_setor WHERE SETOR IN (:codigos) AND ESTOQUE = 0`, { replacements: { codigos: setores.map((s) => s.codigo) }, transaction });
			await Setor.destroy({ where: { codigo: { [Op.in]: setores.map((s) => s.codigo) } }, transaction });
		});
		for (const setor of setores) await auditoria.registrar(req, { ...LOG, registroId: setor.codigo, acao: 'E', antes: paraLog({ ...setor, ...(opcionais[setor.codigo] || {}) }), descricao: rotulo(setor) });
		res.json({ message: `${setores.length} setor(es) removido(s).` });
	}catch(erro){
		// Chave estrangeira do banco ainda aponta para o setor (tabela de outro módulo)
		const tabela = referenciaBloqueada(erro);
		if (tabela) return res.status(409).json({ message: `O setor não pode ser excluído porque ainda é usado na tabela ${tabela}; inative o cadastro.` });
		console.log(erro)
		res.status(500).send({ erro: erro.message || erro })
	}
}
