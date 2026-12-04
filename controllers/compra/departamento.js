const Op = require('sequelize').Op;
const Sequelize = require('sequelize');
const Departamento = require('../../models/compra/departamento');
const helper = require('../../utils/helper.util');
const xkeychatVinculos = require('../../services/integracao/xkeychat_vinculos');
const auditoria = require('../../utils/auditoria');
const { emUso, referenciaBloqueada, PRINCIPAL } = require('../../utils/usos');
const bancoEmpresa = require('../../utils/banco_empresa');
const listagem = require('../../utils/listagem_cadastro');
const filtrosDepartamento = require('./departamento_filtros');
const principal = require('../../databases/sq_principal');

/*
 * GET /departamento: texto, ativo, data_inicial/data_final, avancado, somente_total, colunas, ordem, offset, limit (-1 = todos).
 * Sem `avancado` e sem `colunas` a resposta é a de sempre (a lista é usada pelas buscas de outras telas).
 *
 * Cadastro de departamentos (Compras > Cadastros > Departamentos no SAX Web). O departamento é usado no
 * cadastro de colaboradores (cad_vend.DEPARTAMENTO_ID), nas tarefas e lotes de tarefas do CRM e nas metas
 * por departamento. A consulta /geral/departamento (Dashboard de vendedores) continua em controllers/geral.
 */

// Cadastros > Colaboradores > Configurar Permissões > Venda e Faturamento > Cadastros > 409 - Departamentos
// (a consulta não é barrada: a lista é usada por outras telas, como o cadastro de colaboradores)
const PERMISSAO_NOVO = '409.02';
const PERMISSAO_ALTERAR = '409.03';
const PERMISSAO_EXCLUIR = '409.04';
const CAMINHO_PERMISSAO = 'Cadastros &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Venda e Faturamento &gt; Cadastros &gt; 409 - Departamentos';

const PUBLICO = bancoEmpresa.banco('publico');
const SQL_COLABORADORES = () => `(SELECT COUNT(*) FROM ${PUBLICO}.cad_vend v WHERE v.DEPARTAMENTO_ID = departamento.ID)`;

const ORDENACOES = {
	codigo: 'codigo', descricao: Sequelize.literal('TRIM(departamento.DESCRICAO)'), ativo: 'ativo', data_cadastro: 'data_cadastro',
	qtd_colaboradores: Sequelize.literal('qtd_colaboradores'),
};
const EXTRAS = () => [[Sequelize.literal(SQL_COLABORADORES()), 'qtd_colaboradores']];
// HELENA_ID (equipe do departamento no XKEYchat) fica fora do model: xkeychat_equipe, services/integracao/xkeychat_vinculos.js
const ATRIBUTOS = ['codigo', 'descricao', 'ativo', 'cor', 'data_cadastro'];

// Onde o departamento é usado: com algum deles ele não pode ser excluído (o caminho é inativar).
// emUso() roda no banco _publico; as tabelas do _principal levam o prefixo.
const USOS = () => [
	{ nome: 'colaborador(es)', sql: 'SELECT COUNT(*) qtd FROM cad_vend WHERE DEPARTAMENTO_ID = :codigo' },
	{ nome: 'tarefa(s) do CRM', sql: `SELECT COUNT(*) qtd FROM ${PRINCIPAL}.crm_tarefa WHERE DEPARTAMENTO_ID = :codigo` },
	{ nome: 'lote(s) de tarefas do CRM', sql: `SELECT COUNT(*) qtd FROM ${PRINCIPAL}.crm_lotes_tarefa WHERE DEPARTAMENTO_ID_MODELO = :codigo` },
	{ nome: 'meta(s) de departamento', sql: `SELECT COUNT(*) qtd FROM ${PRINCIPAL}.metas_departamento WHERE LIG_ID_DEPARTAMENTO = :codigo` },
];

const LOG = {
	tabela: 'departamento',
	entidade: 'Departamento',
	rotulos: { descricao: 'Descrição', cor: 'Cor', ativo: 'Situação', xkeychat_equipe: 'Equipe no MaestriaTech Chat' },
	ignorar: ['qtd_colaboradores', 'data_cadastro', 'sincronizado'],
};

function semPermissao(res, acao, funcao) {
	return res.status(403).json({
		message: `Você não tem permissão para ${acao} departamentos.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHO_PERMISSAO} &gt; Marcar ${funcao}</small>`
	});
}

const hoje = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'America/Sao_Paulo' });
const paraLog = (departamento) => {
	const d = { ...departamento.get({ plain: true }) };
	d.ativo = d.ativo === 'N' ? 'Inativo' : 'Ativo';
	return d;
};
const rotulo = (d) => `${d.codigo} - ${String(d.descricao || '').trim()}`;

async function montarDados(body, codigoAtual = null) {
	const dados = {
		descricao: String(body.descricao || '').trim(),
		ativo: body.ativo === 'N' ? 'N' : 'S',
	};
	const problemas = [];
	if (!dados.descricao) problemas.push('Informe a descrição');
	else if (dados.descricao.length > 50) problemas.push('A descrição deve ter até 50 caracteres');
	else {
		// Sem diferenciar maiúsculas de minúsculas; os repetidos que já existem ficam
		const where = [Sequelize.where(Sequelize.fn('UPPER', Sequelize.fn('TRIM', Sequelize.col('DESCRICAO'))), dados.descricao.toUpperCase())];
		if (codigoAtual) where.push({ codigo: { [Op.ne]: codigoAtual } });
		if (await Departamento.count({ where: { [Op.and]: where } })) problemas.push('Já existe um departamento com esta descrição');
	}

	// Cor no formato #RRGGBB (o model converte para o inteiro do desktop); sem cor, fica a padrão do desktop (0)
	const cor = String(body.cor || '').trim();
	if (cor) {
		if (/^#?[0-9a-f]{6}$/i.test(cor)) dados.cor = '#' + cor.replace('#', '').toUpperCase();
		else problemas.push('Informe a cor no formato #RRGGBB');
	} else if (!codigoAtual) {
		dados.cor = '#000000';
	}
	return { dados, problemas };
}

module.exports.index = async function (req, res) {
	try {
		const q = req.query;
		const where = [];

		const texto = String(q.texto || '').trim();
		// Código seguido de caractere especial ("12*") = exatamente aquele departamento
		const exato = /^(\d+)\s*[^a-zA-Z0-9\s]$/.exec(texto);
		if (exato) {
			where.push({ codigo: Number(helper.verificarDecodificarPk(exato[1])) });
		} else if (texto) {
			const busca = [{ descricao: { [Op.like]: `%${texto}%` } }];
			if (/^\d+$/.test(texto)) busca.push({ codigo: Number(helper.verificarDecodificarPk(texto)) });
			where.push({ [Op.or]: busca });
		}
		// ATIVO no banco: -1 = ativo, 0 = inativo
		if (q.ativo === 'S' || q.ativo === '-1') where.push({ ativo: { [Op.ne]: 0 } });
		if (q.ativo === 'N' || q.ativo === '0') where.push({ ativo: 0 });
		if (q.data_inicial) where.push({ data_cadastro: { [Op.gte]: q.data_inicial } });
		if (q.data_final) where.push({ data_cadastro: { [Op.lte]: q.data_final } });

		// Filtro avançado: só campos do catálogo (departamento_filtros.js), valores escapados
		try {
			const avancado = await listagem.condicaoAvancada(q, filtrosDepartamento, req, (v) => principal.escape(v));
			if (avancado) where.push(avancado);
		} catch (erro) {
			if (listagem.respondeuFiltroInvalido(erro, res)) return;
			throw erro;
		}
		if (q.somente_total === '1') return res.json({ total: await Departamento.count({ where: { [Op.and]: where } }) });

		// Colunas escolhidas na grid que não são campos da tabela entram como col_<chave>
		const catalogo = filtrosDepartamento.colunas();
		const extras = listagem.colunasExtras(catalogo, q.colunas);
		const order = listagem.ordem(q, ORDENACOES, extras, [[ORDENACOES.descricao, 'ASC'], ['codigo', 'ASC']], ['codigo', 'ASC']);

		const condicao = { where: { [Op.and]: where }, order, attributes: [...ATRIBUTOS, ...EXTRAS(), ...listagem.atributosExtras(catalogo, extras)] };
		const limit = q.limit === undefined ? 100 : parseInt(q.limit, 10);
		if (limit > 0) {
			condicao.limit = limit;
			condicao.offset = Math.max(parseInt(q.offset, 10) || 0, 0);
		}

		const total = await Departamento.count({ where: condicao.where });
		res.json({ total, data: await Departamento.findAll(condicao) });
	} catch (erro) {
		console.log(erro);
		res.status(500).send({ erro: erro.message || erro });
	}
}

/** GET /departamento/filtros — catálogo do filtro avançado da listagem. */
module.exports.filtros = (req, res) => filtrosDepartamento.catalogo(req, res);

module.exports.read = async function (req, res) {
	try {
		const codigo = helper.verificarDecodificarPk(req.params.id);
		const departamento = await Departamento.findOne({ where: { codigo }, attributes: [...ATRIBUTOS, ...EXTRAS()] });
		if (!departamento) return res.status(404).json({ message: 'Departamento não encontrado.' });
		const dados = departamento.toJSON();
		dados.usos = await emUso(USOS(), { codigo: Number(codigo) });
		dados.xkeychat_equipe = await xkeychatVinculos.lerDepartamento(codigo);
		res.json(dados);
	} catch (erro) {
		console.log(erro);
		res.status(500).send({ erro: erro.message || erro });
	}
}

module.exports.create = async function (req, res) {
	if (!await helper.verificarPermissao(PERMISSAO_NOVO, req.userId)) return semPermissao(res, 'cadastrar', 'Novo (409.02)');
	try {
		const { dados, problemas } = await montarDados(req.body || {});
		if (problemas.length) return res.status(422).json({ message: problemas.join('; ') });

		dados.data_cadastro = hoje();
		const criado = await Departamento.create(dados);
		const departamento = await Departamento.findOne({ where: { codigo: criado.get('codigo') }, attributes: ATRIBUTOS });
		if ((req.body || {}).xkeychat_equipe !== undefined) await xkeychatVinculos.gravarDepartamento(departamento.get('codigo'), req.body.xkeychat_equipe);
		await auditoria.registrar(req, { ...LOG, registroId: departamento.get('codigo'), acao: 'I', depois: { ...paraLog(departamento), xkeychat_equipe: await xkeychatVinculos.lerDepartamento(departamento.get('codigo')) }, descricao: rotulo(departamento) });
		res.json(departamento);
	} catch (erro) {
		console.log(erro);
		res.status(500).send({ erro: erro.message || erro });
	}
}

module.exports.update = async function (req, res) {
	if (!await helper.verificarPermissao(PERMISSAO_ALTERAR, req.userId)) return semPermissao(res, 'alterar', 'Alterar (409.03)');
	const id = req.params.id;
	try {
		const codigo = helper.verificarDecodificarPk(id);
		const departamento = await Departamento.findOne({ where: { codigo }, attributes: ATRIBUTOS });
		if (!departamento) return res.status(404).json({ message: `Departamento ${id} não encontrado.` });

		const { dados, problemas } = await montarDados(req.body || {}, codigo);
		if (problemas.length) return res.status(422).json({ message: problemas.join('; ') });

		const antes = { ...paraLog(departamento), xkeychat_equipe: await xkeychatVinculos.lerDepartamento(codigo) };
		await departamento.update(dados, { fields: Object.keys(dados) });
		if ((req.body || {}).xkeychat_equipe !== undefined) await xkeychatVinculos.gravarDepartamento(codigo, req.body.xkeychat_equipe);
		await auditoria.registrar(req, { ...LOG, registroId: departamento.get('codigo'), acao: 'A', antes, depois: { ...paraLog(departamento), xkeychat_equipe: await xkeychatVinculos.lerDepartamento(codigo) }, descricao: rotulo(departamento) });
		res.json(departamento);
	} catch (erro) {
		console.log(erro);
		res.status(500).send({ erro: erro.message || erro });
	}
}

module.exports.delete = async function (req, res) {
	if (!await helper.verificarPermissao(PERMISSAO_EXCLUIR, req.userId)) return semPermissao(res, 'excluir', 'Excluir (409.04)');
	const id = req.params.id;
	const codigos = String(id).split(',').map((valor) => Number(helper.verificarDecodificarPk(valor)) || 0);
	try {
		const departamentos = await Departamento.findAll({ where: { codigo: { [Op.in]: codigos } }, attributes: ATRIBUTOS });
		if (!departamentos.length) return res.status(404).json({ message: `Departamento(s) ${id} não encontrado(s).` });

		// Tudo ou nada: se algum estiver em uso, nenhum é excluído (o caminho é inativar)
		const bloqueados = [];
		for (const departamento of departamentos) {
			const usos = await emUso(USOS(), { codigo: Number(helper.verificarDecodificarPk(departamento.codigo)) });
			if (usos.length) bloqueados.push(`${rotulo(departamento)}: ${usos.join(', ')}`);
		}
		if (bloqueados.length) {
			return res.status(409).json({ message: `Nenhum departamento foi excluído: departamento em uso não pode ser excluído; desmarque-o ou inative o cadastro. ${bloqueados.join('; ')}` });
		}

		await Departamento.destroy({ where: { codigo: { [Op.in]: codigos } } });
		for (const departamento of departamentos) await auditoria.registrar(req, { ...LOG, registroId: departamento.get('codigo'), acao: 'E', antes: paraLog(departamento), descricao: rotulo(departamento) });
		res.json({ message: `${departamentos.length} departamento(s) removido(s).` });
	} catch (erro) {
		// Chave estrangeira do banco ainda aponta para o registro (ex.: tabela de outro módulo)
		const tabela = referenciaBloqueada(erro);
		if (tabela) return res.status(409).json({ message: `O departamento não pode ser excluído porque ainda é usado na tabela ${tabela}; inative o cadastro.` });
		console.log(erro);
		res.status(500).send({ erro: erro.message || erro });
	}
}
