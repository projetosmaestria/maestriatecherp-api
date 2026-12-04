const Op = require('sequelize').Op;
const Sequelize = require('sequelize');
const CentroCusto = require('../../models/financeiro/centro_custo');
const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const { emUso, referenciaBloqueada, PRINCIPAL } = require('../../utils/usos');
const bancoEmpresa = require('../../utils/banco_empresa');
const filiais = require('../../utils/filiais_usuario');
const { compilar, sqlComValores, ErroFiltro } = require('../../utils/filtro_avancado');
const colunasGrid = require('../../utils/colunas_grid');
const filtrosCentro = require('./centro_custo_filtros');
const projuris = require('../../utils/projuris_campo');

// Cadastros > Colaboradores > Configurar Permissões > Financeiro > Cadastros > 146 - Centros de custo
const PERMISSAO_NOVO = '146.02';
const PERMISSAO_ALTERAR = '146.03';
const PERMISSAO_EXCLUIR = '146.04';
const CAMINHO_PERMISSAO = 'Cadastros &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Financeiro &gt; Cadastros &gt; 146 - Centros de custo';

const FINANCEIRO = bancoEmpresa.banco('financeiro');
const ORDENACOES = { codigo: 'codigo', nome: 'nome', ativo: 'ativo', data_cadastro: 'data_cadastro', data_alteracao: 'data_alteracao', qtd_lancamentos: Sequelize.literal('qtd_lancamentos') };
// Contas a pagar e a receber do centro de custo, para a grid e o cadastro (só das empresas liberadas para o usuário;
// filial: condição de filiais_usuario sobre o apelido "x")
const EXTRAS = (filial = '') => [[Sequelize.literal(`((SELECT COUNT(*) FROM ${FINANCEIRO}.ct_pagar x WHERE x.DEPART = centro_custo.CODIGO${filial}) + (SELECT COUNT(*) FROM ${FINANCEIRO}.ct_receb x WHERE x.DEPART = centro_custo.CODIGO${filial}))`), 'qtd_lancamentos']];

// Onde o centro de custo é usado (sem chave estrangeira: o desktop grava 0 para "sem centro de custo").
// No desktop o centro de custo fica em DEPART; a coluna CENTRO_CUSTO de ct_pagar, ct_receb, mv_conta e cad_nf
// guarda o plano financeiro, não este cadastro.
const USOS = () => [
	{ nome: 'conta(s) a pagar', sql: `SELECT COUNT(*) qtd FROM ${FINANCEIRO}.ct_pagar WHERE DEPART = :codigo` },
	{ nome: 'conta(s) a receber', sql: `SELECT COUNT(*) qtd FROM ${FINANCEIRO}.ct_receb WHERE DEPART = :codigo` },
	{ nome: 'lançamento(s) de conta', sql: `SELECT COUNT(*) qtd FROM ${FINANCEIRO}.mv_conta WHERE DEPART = :codigo` },
	{ nome: 'nota(s) fiscal(is)', sql: `SELECT (SELECT COUNT(*) FROM ${PRINCIPAL}.cad_nf WHERE DEPART = :codigo) + (SELECT COUNT(*) FROM ${PRINCIPAL}.cad_nf_espelho WHERE DEPART = :codigo) qtd` },
	{ nome: 'compra(s)', sql: `SELECT COUNT(*) qtd FROM ${PRINCIPAL}.cad_comp WHERE DEPART = :codigo` },
	{ nome: 'orçamento(s)', sql: `SELECT COUNT(*) qtd FROM ${PRINCIPAL}.cad_orca WHERE DEPART = :codigo` },
	{ nome: 'transação(ões)', sql: `SELECT COUNT(*) qtd FROM ${PRINCIPAL}.transacoes WHERE DEPART = :codigo` },
	{ nome: 'colaborador(es)', sql: 'SELECT COUNT(*) qtd FROM cad_vend WHERE DEPART = :codigo' },
	{ nome: 'movimento(s) interno(s)', sql: `SELECT COUNT(*) qtd FROM ${PRINCIPAL}.movinterno WHERE CENTRO_CUSTO = :codigo` },
	{ nome: 'cotação(ões)', sql: `SELECT COUNT(*) qtd FROM ${PRINCIPAL}.cad_cota WHERE CENTRO_CUSTO = :codigo` },
	{ nome: 'requerimento(s)', sql: `SELECT COUNT(*) qtd FROM ${PRINCIPAL}.requerimentos WHERE CENTRO_CUSTO = :codigo` },
	{ nome: 'solicitação(ões) de viagem', sql: `SELECT COUNT(*) qtd FROM ${FINANCEIRO}.cad_solicitacao_viagem WHERE CENTRO_CUSTO = :codigo` },
	{ nome: 'comissão(ões)', sql: `SELECT COUNT(*) qtd FROM ${FINANCEIRO}.contas_comis WHERE CENTRO_CUSTO_ID = :codigo` },
	{ nome: 'fornecedor(es)', sql: 'SELECT COUNT(*) qtd FROM cad_forn WHERE DEPART = :codigo' },
	{ nome: 'rede(s)/grupo(s)', sql: 'SELECT COUNT(*) qtd FROM redes_grupos WHERE CENTRO_CUSTO_ID = :codigo' },
	{ nome: 'tipo(s) de pagamento/recebimento', sql: `SELECT COUNT(*) qtd FROM ${FINANCEIRO}.tip_rece WHERE :codigo IN (CENTRO_TAR, CENTRO_CUSTO_JUROS_ID, CENTRO_CUSTO_MULTA_ID, CENTRO_CUSTO_DESCONTO_ID)` },
	{ nome: 'conta(s) movimento', sql: `SELECT COUNT(*) qtd FROM ${FINANCEIRO}.ct_mvto WHERE CENTRO_CUSTO_CONCILIADORA_ID = :codigo` },
	{ nome: 'liberação(ões) da MaestriaTech API', sql: `SELECT COUNT(*) qtd FROM ${PRINCIPAL}.parametro_api_sax_centro_custo WHERE CENTRO_CUSTO_ID = :codigo` },
];

const LOG = { tabela: 'centro_custo', entidade: 'Centro de custo', rotulos: { nome: 'Descrição', ativo: 'Situação', projuris_id: projuris.ROTULO }, ignorar: ['data_cadastro', 'data_alteracao', 'qtd_lancamentos'] };

function semPermissao(res, acao, funcao) {
	return res.status(403).json({
		message: `Você não tem permissão para ${acao} centros de custo.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHO_PERMISSAO} &gt; Marcar ${funcao}</small>`
	});
}

const hoje = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'America/Sao_Paulo' });
const paraLog = (centro) => {
	const c = { ...centro.get({ plain: true }) };
	c.ativo = c.ativo === 'N' ? 'Inativo' : 'Ativo';
	return c;
};

// Código no ProJuris (unidade de nível 1; a sincronização também grava): fora do model, ver utils/projuris_campo.js
const TABELA = () => `${PRINCIPAL}.centro_custo`;
const lerProjuris = (codigo) => projuris.ler(CentroCusto.sequelize, TABELA(), 'CODIGO', codigo);

const rotulo = (centro) => `${centro.codigo} - ${String(centro.nome || '').trim()}`;

async function montarDados(body, codigoAtual = null) {
	// Gravada como foi digitada (maiúsculas e minúsculas)
	const nome = String(body.nome || '').trim();
	const problemas = [];
	if (!nome) problemas.push('Informe a descrição');
	else if (nome.length > 50) problemas.push('A descrição deve ter até 50 caracteres');
	else {
		// Sem diferenciar maiúsculas de minúsculas; os repetidos que já existem ficam
		const where = [Sequelize.where(Sequelize.fn('UPPER', Sequelize.fn('TRIM', Sequelize.col('NOME'))), nome.toUpperCase())];
		if (codigoAtual) where.push({ codigo: { [Op.ne]: codigoAtual } });
		if (await CentroCusto.count({ where: { [Op.and]: where } })) problemas.push('Já existe um centro de custo com esta descrição');
	}
	const pj = projuris.doCorpo(body, 'numero');
	if (pj.problema) problemas.push(pj.problema);
	return { dados: { nome, ativo: body.ativo === 'N' ? 'N' : 'S' }, problemas, projuris: pj };
}

module.exports.index = async function (req, res) {
	try {
		const q = req.query;
		// Mesma busca de antes (texto ou "12," para código exato): usada pelos modais de busca de outras telas
		const where = helper.tratarBuscaTextoOuCodigo(q.texto, ['codigo', 'nome'], []);
		if (['S', 'N'].includes(q.ativo)) where.push({ ativo: q.ativo });
		if (q.data_inicial) where.push({ data_cadastro: { [Op.gte]: q.data_inicial } });
		if (q.data_final) where.push({ data_cadastro: { [Op.lte]: q.data_final } });

		// Movimento só das empresas liberadas para o usuário (Colaboradores > Liberação de filial)
		const filial = await filiais.condicao(req, 'x.FILIAL');

		// Filtro avançado (JSON, catálogo em ./centro_custo_filtros.js)
		if (q.avancado) {
			try {
				const compilado = compilar(q.avancado, filtrosCentro.campos(filial), { permitido: await filtrosCentro.permitido(req) });
				if (compilado.sql) where.push({ [Op.and]: Sequelize.literal(sqlComValores(compilado, (v) => CentroCusto.sequelize.escape(v))) });
			} catch (erro) {
				if (erro instanceof ErroFiltro) return res.status(422).json({ message: erro.message, erros: [erro.message] });
				throw erro;
			}
		}
		const total = await CentroCusto.count({ where: { [Op.and]: where } });
		if (q.somente_total === '1') return res.json({ total });

		// Colunas escolhidas na grid que não são atributos do cadastro (devolvidas como col_<chave>)
		const catalogo = filtrosCentro.colunas(filial);
		const extras = q.colunas ? colunasGrid.colunasValidas(catalogo, q.colunas, await filtrosCentro.permitido(req)).filter((c) => catalogo[c].sql) : [];

		let order = [['codigo', 'DESC']];
		try {
			const pedida = JSON.parse(q.ordem || '[]')[0];
			const direcao = pedida && String(pedida.ordem).toLowerCase() === 'desc' ? 'DESC' : 'ASC';
			if (pedida && ORDENACOES[pedida.campo]) {
				order = [[ORDENACOES[pedida.campo], direcao], ['codigo', 'ASC']];
			} else if (pedida && extras.includes(pedida.campo)) {
				order = [[Sequelize.literal(`\`col_${pedida.campo}\``), direcao], ['codigo', 'ASC']];
			}
		} catch (e) { /* ordem inválida: usa a padrão */ }

		const atributos = [...EXTRAS(filial), ...extras.map((c) => [Sequelize.literal(catalogo[c].sql), `col_${c}`])];
		const condicao = { where: { [Op.and]: where }, order, attributes: { include: atributos } };
		const limit = q.limit === undefined ? 100 : parseInt(q.limit, 10);
		if (limit > 0) {
			condicao.limit = limit;
			condicao.offset = Math.max(parseInt(q.offset, 10) || 0, 0);
		}

		res.json({ total, data: await CentroCusto.findAll(condicao) });
	} catch (erro) {
		console.log(erro);
		res.status(500).send({ erro: erro.message || erro });
	}
}

/** GET /centro_custo/filtros — catálogo do filtro avançado da listagem. */
module.exports.filtros = (req, res) => filtrosCentro.catalogo(req, res);

module.exports.read = async function (req, res) {
	try {
		const codigo = Number(helper.verificarDecodificarPk(req.params.id));
		const centro = await CentroCusto.findOne({ where: { codigo }, attributes: { include: EXTRAS(await filiais.condicao(req, 'x.FILIAL')) } });
		if (!centro) return res.status(404).json({ message: 'Centro de custo não encontrado.' });
		// Onde é usado, para o "Em uso" da tela de cadastro
		res.json({ ...centro.toJSON(), projuris_id: await lerProjuris(codigo), usos: await emUso(USOS(), { codigo }) });
	} catch (erro) {
		console.log(erro);
		res.status(500).send({ erro: erro.message || erro });
	}
}

module.exports.create = async function (req, res) {
	if (!await helper.verificarPermissao(PERMISSAO_NOVO, req.userId)) return semPermissao(res, 'cadastrar', 'Novo (146.02)');
	try {
		const { dados, problemas, projuris: pj } = await montarDados(req.body || {});
		if (problemas.length) return res.status(422).json({ message: problemas.join('; ') });

		dados.data_cadastro = hoje();
		dados.data_alteracao = dados.data_cadastro;
		const centro = await CentroCusto.create(dados);
		if (pj.veio && pj.valor !== null) await projuris.gravar(CentroCusto.sequelize, TABELA(), 'CODIGO', centro.get('codigo'), pj.valor);
		await auditoria.registrar(req, { ...LOG, registroId: centro.get('codigo'), acao: 'I', depois: { ...paraLog(centro), projuris_id: pj.valor }, descricao: rotulo(centro) });
		res.json(centro);
	} catch (erro) {
		console.log(erro);
		res.status(500).send({ erro: erro.message || erro });
	}
}

module.exports.update = async function (req, res) {
	if (!await helper.verificarPermissao(PERMISSAO_ALTERAR, req.userId)) return semPermissao(res, 'alterar', 'Alterar (146.03)');
	const id = req.params.id;
	try {
		const codigo = helper.verificarDecodificarPk(id);
		const centro = await CentroCusto.findOne({ where: { codigo } });
		if (!centro) return res.status(404).json({ message: `Centro de custo ${id} não encontrado.` });

		const { dados, problemas, projuris: pj } = await montarDados(req.body || {}, codigo);
		if (problemas.length) return res.status(422).json({ message: problemas.join('; ') });

		const projurisAntes = await lerProjuris(codigo);
		const antes = { ...paraLog(centro), projuris_id: projurisAntes };
		dados.data_alteracao = hoje();
		await centro.update(dados);
		if (pj.veio) await projuris.gravar(CentroCusto.sequelize, TABELA(), 'CODIGO', codigo, pj.valor);
		await auditoria.registrar(req, { ...LOG, registroId: centro.get('codigo'), acao: 'A', antes, depois: { ...paraLog(centro), projuris_id: pj.veio ? pj.valor : projurisAntes }, descricao: rotulo(centro) });
		res.json(centro);
	} catch (erro) {
		console.log(erro);
		res.status(500).send({ erro: erro.message || erro });
	}
}

module.exports.delete = async function (req, res) {
	if (!await helper.verificarPermissao(PERMISSAO_EXCLUIR, req.userId)) return semPermissao(res, 'excluir', 'Excluir (146.04)');
	const id = req.params.id;
	const codigos = String(id).split(',').map((valor) => Number(helper.verificarDecodificarPk(valor)) || 0);
	try {
		const centros = await CentroCusto.findAll({ where: { codigo: { [Op.in]: codigos } } });
		if (!centros.length) return res.status(404).json({ message: `Centro(s) de custo ${id} não encontrado(s).` });

		// Tudo ou nada: se algum estiver em uso, nenhum é excluído (o caminho é inativar)
		const bloqueados = [];
		for (const centro of centros) {
			const usos = await emUso(USOS(), { codigo: Number(centro.codigo) });
			if (usos.length) bloqueados.push(`${rotulo(centro)}: ${usos.join(', ')}`);
		}
		if (bloqueados.length) {
			return res.status(409).json({ message: `Nenhum centro de custo foi excluído: centro de custo em uso não pode ser excluído; desmarque-o ou inative o cadastro. ${bloqueados.join('; ')}` });
		}

		await CentroCusto.destroy({ where: { codigo: { [Op.in]: codigos } } });
		for (const centro of centros) await auditoria.registrar(req, { ...LOG, registroId: centro.get('codigo'), acao: 'E', antes: paraLog(centro), descricao: rotulo(centro) });
		res.json({ message: `${centros.length} centro(s) de custo removido(s).` });
	} catch (erro) {
		const tabela = referenciaBloqueada(erro);
		if (tabela) return res.status(409).json({ message: `O centro de custo não pode ser excluído porque ainda é usado na tabela ${tabela} do MaestriaTech desktop; inative o cadastro.` });
		console.log(erro);
		res.status(500).send({ erro: erro.message || erro });
	}
}
