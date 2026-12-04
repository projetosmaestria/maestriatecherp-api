const Op = require('sequelize').Op;
const Sequelize = require('sequelize');
const Unidade = require('../../models/compra/unidade_medida');
const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const bancoEmpresa = require('../../utils/banco_empresa');
const { emUso, referenciaBloqueada } = require('../../utils/usos');
const listagem = require('../../utils/listagem_cadastro');
const integracoes = require('../../services/geral/cadastro_integracoes');
const filtrosUnidade = require('./unidade_medida_filtros');

// Cadastros > Colaboradores > Configurar Permissões > Cadastros > Produtos > 1003 - Unidades de medida
const PERMISSAO_NOVO = '1003.02';
const PERMISSAO_ALTERAR = '1003.03';
const PERMISSAO_EXCLUIR = '1003.04';
const CAMINHO_PERMISSAO = 'Cadastros &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Venda e Faturamento &gt; Cadastros &gt; Produtos &gt; 1003 - Unidades de medida';

const QTD_PRODUTOS = Sequelize.literal(filtrosUnidade.PRODUTOS);
const QTD_GRADES = Sequelize.literal(filtrosUnidade.GRADES);
const ORDENACOES = { codigo: 'codigo', sigla: 'sigla', descricao: 'descricao', ativo: 'ativo', qtd_produtos: QTD_PRODUTOS, qtd_grades: QTD_GRADES };
// Produtos e grades que usam a unidade (unidades do produto em unid_prod e da grade em unid_grade)
const EXTRAS = [[QTD_PRODUTOS, 'qtd_produtos'], [QTD_GRADES, 'qtd_grades']];

// Cadastros que usam a unidade: com algum deles a unidade não pode ser excluída
// (movimentos e notas gravam a sigla em texto, não o código, por isso não entram aqui)
const USOS = [
	{ nome: 'produto(s)', sql: 'SELECT COUNT(DISTINCT PRODUTO) qtd FROM unid_prod WHERE CODUNID = :codigo' },
	{ nome: 'grade(s)', sql: 'SELECT COUNT(DISTINCT GRADE) qtd FROM unid_grade WHERE CODUNID = :codigo' },
];

const TIPOS_BALANCA = ['tpvPeso', 'tpvUnidade'];
// Tamanho da cópia da descrição nas unidades do produto e da grade (unid_prod/unid_grade.DESCRICAO varchar(50))
const DESCRICAO_COPIA = 50;

const LOG = {
	tabela: 'cad_unid',
	entidade: 'Unidade de medida',
	rotulos: {
		sigla: 'Sigla', descricao: 'Descrição', sigla_unidade_tributaria: 'Sigla tributária', descricao_unidade_tributaria: 'Descrição tributária',
		tipo_medida: 'Tipo de medida (CT-e)', utiliza_balanca: 'Usa balança', unidade_balanca: 'Venda na balança', ativo: 'Situação',
		poscontrole_id: 'Unidade no MaestriaTech PDV (código)', poscontrole_name: 'Unidade no MaestriaTech PDV (nome)',
	},
	ignorar: ['qtd_produtos', 'qtd_grades', 'data_cadastro'],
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
	m.sigla = String(m.sigla || '').trim();
	return m;
};
const igualSemCaixa = (a, b) => String(a || '').trim().toUpperCase() === String(b || '').trim().toUpperCase();

/**
 * Regras do cadastro (CadUnidadeMedida.pas 195-260): sigla e descrição obrigatórias e diferentes entre si (na
 * unidade nova e quando a sigla ou a descrição mudam; as que já são iguais podem ser alteradas em outros campos),
 * sigla em maiúsculas (código padronizado, até 10 caracteres) e sem repetir, unidade tributária com sigla e
 * descrição juntas. O tipo de medida (CT-e) é opcional no SAX Web.
 */
async function montarDados(body, atual = null) {
	const texto = (campo) => String(body[campo] ?? '').trim();
	const dados = {
		sigla: texto('sigla').toUpperCase(),
		descricao: texto('descricao'),
		sigla_unidade_tributaria: texto('sigla_unidade_tributaria').toUpperCase(),
		descricao_unidade_tributaria: texto('descricao_unidade_tributaria'),
		tipo_medida: texto('tipo_medida'),
		utiliza_balanca: body.utiliza_balanca === 'S' ? 'S' : 'N',
		unidade_balanca: TIPOS_BALANCA.includes(body.unidade_balanca) ? body.unidade_balanca : 'tpvPeso',
		ativo: body.ativo === 'N' ? 'N' : 'S',
	};
	// Unidade no XKEY PDV: só quando a tela a mostrou (integração ligada); sem ela, fica como está
	if (body.poscontrole_id !== undefined) dados.poscontrole_id = texto('poscontrole_id') || null;
	if (body.poscontrole_name !== undefined) dados.poscontrole_name = texto('poscontrole_name') || null;

	const codigoAtual = atual ? atual.codigo : null;
	const problemas = [];
	if (!dados.sigla) problemas.push('Informe a sigla');
	else if (dados.sigla.length > 10) problemas.push('A sigla deve ter até 10 caracteres');
	else {
		// As siglas repetidas que já existem ficam; não se cadastra uma nova igual (sem diferenciar maiúsculas)
		const where = { sigla: dados.sigla };
		if (codigoAtual) where.codigo = { [Op.ne]: codigoAtual };
		if (await Unidade.count({ where })) problemas.push('Já existe uma unidade com esta sigla');
	}
	if (!dados.descricao) problemas.push('Informe a descrição');
	else if (dados.descricao.length > 100) problemas.push('A descrição deve ter até 100 caracteres');
	const mudouTexto = !atual || !igualSemCaixa(atual.sigla, dados.sigla) || String(atual.descricao || '').trim() !== dados.descricao;
	if (dados.sigla && dados.descricao && mudouTexto && igualSemCaixa(dados.sigla, dados.descricao)) {
		problemas.push('A descrição deve ser diferente da sigla (ex.: sigla KG, descrição Quilograma)');
	}
	if (dados.sigla_unidade_tributaria.length > 10) problemas.push('A sigla tributária deve ter até 10 caracteres');
	if (dados.descricao_unidade_tributaria.length > 100) problemas.push('A descrição tributária deve ter até 100 caracteres');
	if (!!dados.sigla_unidade_tributaria !== !!dados.descricao_unidade_tributaria) problemas.push('Informe a sigla e a descrição da unidade tributária juntas (ou deixe as duas em branco)');
	if (dados.tipo_medida.length > 50) problemas.push('O tipo de medida deve ter até 50 caracteres');
	if ((dados.poscontrole_id || '').length > 50) problemas.push('O código da unidade no MaestriaTech PDV deve ter até 50 caracteres');
	if ((dados.poscontrole_name || '').length > 10) problemas.push('O nome da unidade no MaestriaTech PDV deve ter até 10 caracteres');
	return { dados, problemas };
}

/** Quantos produtos e grades usam a unidade (pelo código da unidade). */
async function usoDaUnidade(codigo, transaction) {
	const [l] = await Unidade.sequelize.query(`SELECT (SELECT COUNT(DISTINCT PRODUTO) FROM unid_prod WHERE CODUNID = :codigo) produtos,
		(SELECT COUNT(DISTINCT GRADE) FROM unid_grade WHERE CODUNID = :codigo) grades`, { replacements: { codigo }, type: Sequelize.QueryTypes.SELECT, transaction });
	return { produtos: Number(l.produtos) || 0, grades: Number(l.grades) || 0 };
}

// Tamanho da sigla na unidade da grade (char(3) antes do script_cadastros_auxiliares_produto.sql, char(10) depois)
let cacheSiglaGrade = null;
async function tamanhoSiglaGrade() {
	if (!cacheSiglaGrade) cacheSiglaGrade = bancoEmpresa.porEmpresa(() => ({ em: 0, tamanho: 0 }));
	const c = cacheSiglaGrade();
	if (c.tamanho && Date.now() - c.em < 10 * 60 * 1000) return c.tamanho;
	const [l] = await Unidade.sequelize.query(`SELECT CHARACTER_MAXIMUM_LENGTH tamanho FROM information_schema.COLUMNS
		WHERE TABLE_SCHEMA = :banco AND TABLE_NAME = 'unid_grade' AND COLUMN_NAME = 'SIGLA'`, { replacements: { banco: `${bancoEmpresa.prefixo()}_publico` }, type: Sequelize.QueryTypes.SELECT }).catch(() => []);
	Object.assign(c, { em: Date.now(), tamanho: Number(l && l.tamanho) || 10 });
	return c.tamanho;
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
		if (['S', 'N'].includes(q.ativo)) where.push(q.ativo === 'S' ? { ativo: { [Op.or]: ['S', null] } } : { ativo: 'N' });
		if (q.data_inicial) where.push({ data_cadastro: { [Op.gte]: q.data_inicial } });
		if (q.data_final) where.push({ data_cadastro: { [Op.lte]: q.data_final } });
		// Filtro avançado (JSON, catálogo em controllers/compra/unidade_medida_filtros.js)
		try {
			const avancado = await listagem.condicaoAvancada(q, filtrosUnidade, req, (v) => Unidade.sequelize.escape(v));
			if (avancado) where.push(avancado);
		} catch (erro) {
			if (listagem.respondeuFiltroInvalido(erro, res)) return;
			throw erro;
		}
		if (q.somente_total === '1') return res.json({ total: await Unidade.count({ where: { [Op.and]: where } }) });

		// Colunas escolhidas na grid que não são atributos do cadastro (devolvidas como col_<chave>)
		const catalogo = filtrosUnidade.colunas();
		const extras = listagem.colunasExtras(catalogo, q.colunas);
		const order = listagem.ordem(q, ORDENACOES, extras, [['sigla', 'ASC']], ['codigo', 'ASC']);

		const condicao = { where: { [Op.and]: where }, order, attributes: { include: [...EXTRAS, ...listagem.atributosExtras(catalogo, extras)] } };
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

/** GET /unidade_medida/filtros — catálogo do filtro avançado da listagem. */
module.exports.filtros = (req, res) => filtrosUnidade.catalogo(req, res);

/** GET /unidade_medida/contexto — integrações ligadas (unidade do XKEY PDV) e os tipos de medida do CT-e. */
module.exports.contexto = async function (req, res) {
	res.json({ integracoes: await integracoes.ativas(), tipos_medida: filtrosUnidade.TIPOS_MEDIDA });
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
		if (problemas.length) return res.status(422).json({ message: problemas.join('; '), erros: problemas });

		dados.data_cadastro = hoje();
		const unidade = await Unidade.create(dados);
		await auditoria.registrar(req, { ...LOG, registroId: unidade.get('codigo'), acao: 'I', depois: paraLog(unidade), descricao: `${unidade.sigla} - ${unidade.descricao}` });
		res.json(unidade);
	} catch (erro) {
		console.log(erro);
		res.status(500).send({ erro: erro.message || erro });
	}
}

/*
 * Alteração. Produtos e grades guardam uma cópia da sigla e da descrição da unidade (unid_prod/unid_grade): ao mudar
 * a sigla ou a descrição de uma unidade em uso, a API pede confirmação (409 com `confirmar` e as contagens) e, com
 * `confirmar: true`, atualiza as cópias na mesma transação. Os descontos máximos por unidade (descmax_prod) ligam
 * pelo item da unidade do produto, não pela sigla, e não mudam.
 */
module.exports.update = async function (req, res) {
	if (!await helper.verificarPermissao(PERMISSAO_ALTERAR, req.userId)) return semPermissao(res, 'alterar', 'Alterar (1003.03)');
	const id = req.params.id;
	const body = req.body || {};
	try {
		const codigo = Number(helper.verificarDecodificarPk(id)) || 0;
		const unidade = await Unidade.findOne({ where: { codigo } });
		if (!unidade) return res.status(404).json({ message: `Unidade de medida ${id} não encontrada.` });

		const atual = { codigo, sigla: String(unidade.sigla || '').trim(), descricao: String(unidade.descricao || '').trim() };
		const { dados, problemas } = await montarDados(body, atual);
		if (problemas.length) return res.status(422).json({ message: problemas.join('; '), erros: problemas });

		const mudouCopia = atual.sigla !== dados.sigla || atual.descricao !== dados.descricao;
		const uso = mudouCopia ? await usoDaUnidade(codigo) : { produtos: 0, grades: 0 };
		const emUsoAgora = uso.produtos + uso.grades > 0;
		if (emUsoAgora && body.confirmar !== true && body.confirmar !== 'S') {
			const partes = [uso.produtos && `${uso.produtos.toLocaleString('pt-BR')} produto(s)`, uso.grades && `${uso.grades.toLocaleString('pt-BR')} grade(s)`].filter(Boolean).join(' e ');
			return res.status(409).json({
				confirmar: true, produtos: uso.produtos, grades: uso.grades,
				message: `A unidade ${atual.sigla} é usada em ${partes}. Ao salvar, a sigla e a descrição novas também serão gravadas nas unidades desses produtos e grades.`,
			});
		}
		if (emUsoAgora && uso.grades && dados.sigla.length > await tamanhoSiglaGrade()) {
			return res.status(422).json({ message: `A sigla das unidades das grades aceita até ${await tamanhoSiglaGrade()} caracteres nesta base (aplique o script de banco dos cadastros auxiliares de produtos ou use uma sigla menor).` });
		}

		const antes = paraLog(unidade);
		const transaction = await Unidade.sequelize.transaction();
		let copias = { produtos: 0, grades: 0 };
		try {
			await unidade.update(dados, { transaction });
			if (emUsoAgora) {
				const replacements = { codigo, sigla: dados.sigla, descricao: dados.descricao.slice(0, DESCRICAO_COPIA) };
				const [r1] = await Unidade.sequelize.query('UPDATE unid_prod SET SIGLA = :sigla, DESCRICAO = :descricao WHERE CODUNID = :codigo', { replacements, transaction });
				const [r2] = await Unidade.sequelize.query('UPDATE unid_grade SET SIGLA = :sigla, DESCRICAO = :descricao WHERE CODUNID = :codigo', { replacements, transaction });
				copias = { produtos: (r1 && r1.affectedRows) || 0, grades: (r2 && r2.affectedRows) || 0 };
			}
			await transaction.commit();
		} catch (erro) {
			await transaction.rollback().catch(() => {});
			throw erro;
		}
		const extra = emUsoAgora ? ` (atualizada também em ${copias.produtos} unidade(s) de produtos e ${copias.grades} de grades)` : '';
		await auditoria.registrar(req, { ...LOG, registroId: unidade.get('codigo'), acao: 'A', antes, depois: paraLog(unidade), descricao: `${unidade.sigla} - ${unidade.descricao}${extra}` });
		res.json(unidade);
	} catch (erro) {
		console.log(erro);
		res.status(500).send({ erro: erro.message || erro });
	}
}

module.exports.delete = async function (req, res) {
	if (!await helper.verificarPermissao(PERMISSAO_EXCLUIR, req.userId)) return semPermissao(res, 'excluir', 'Excluir (1003.04)');
	const id = req.params.id;
	const codigos = listagem.codigosDaUrl(id, helper.verificarDecodificarPk);
	try {
		const unidades = codigos.length ? await Unidade.findAll({ where: { codigo: { [Op.in]: codigos } } }) : [];
		if (!unidades.length) return res.status(404).json({ message: `Unidade(s) de medida ${id} não encontrada(s).` });

		// Unidade em uso não é excluída: o caminho é inativar (tudo ou nada)
		const bloqueadas = [];
		for (const unidade of unidades) {
			const usos = await emUso(USOS, { codigo: Number(helper.verificarDecodificarPk(unidade.codigo)) });
			if (usos.length) bloqueadas.push(`${String(unidade.sigla).trim()}: ${usos.join(', ')}`);
		}
		if (bloqueadas.length) return res.status(409).json({ message: `Unidade de medida em uso não pode ser excluída; inative o cadastro. ${bloqueadas.join('; ')}`, bloqueados: bloqueadas });

		await Unidade.destroy({ where: { codigo: { [Op.in]: codigos } } });
		for (const unidade of unidades) await auditoria.registrar(req, { ...LOG, registroId: unidade.get('codigo'), acao: 'E', antes: paraLog(unidade), descricao: `${unidade.sigla} - ${unidade.descricao}` });
		res.json({ message: `${unidades.length} unidade(s) de medida removida(s).` });
	} catch (erro) {
		// Chave estrangeira do banco (ex.: balanços do desktop) ainda aponta para o registro
		const tabela = referenciaBloqueada(erro);
		if (tabela) return res.status(409).json({ message: `A unidade de medida não pode ser excluída porque ainda é usada na tabela ${tabela} do MaestriaTech desktop; inative o cadastro.` });
		console.log(erro);
		res.status(500).send({ erro: erro.message || erro });
	}
}

module.exports.montarDados = montarDados;
