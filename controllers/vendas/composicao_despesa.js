const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const filiais = require('../../utils/filiais_usuario');
const composicao = require('../../services/vendas/composicao_despesa');
const filtrosComposicao = require('./composicao_despesa_filtros');
const acoesFaturamento = require('../financeiro/faturamento_acoes');

/*
 * Vendas > Cadastros > Composição de outras despesas acessórias: só a parte HTTP (permissão, leitura da requisição,
 * resposta e auditoria). As regras ficam em services/vendas/composicao_despesa.js. A consulta (GET /) não é barrada:
 * a lista também serve à composição das outras despesas do faturamento.
 */

// Cadastros > Colaboradores > Configurar Permissões > Aba Venda e Faturamento > Cadastros > 353 - Composição de Outras Despesas Acessórias
const PERMISSAO = {
	novo: { codigo: '353.02', funcao: 'Nova (353.02)', acao: 'cadastrar' },
	alterar: { codigo: '353.03', funcao: 'Alterar (353.03)', acao: 'alterar' },
	excluir: { codigo: '353.04', funcao: 'Excluir (353.04)', acao: 'excluir' },
};
const CAMINHO_PERMISSAO = 'Cadastros &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Venda e Faturamento &gt; Cadastros &gt; 353 - Composição de Outras Despesas Acessórias';
const STATUS_DO_ERRO = { invalido: 422, nao_encontrado: 404, em_uso: 409, sem_tabela: 409 };

// Auditoria (xlog.log_alteracao): nomes dos campos como aparecem na tela; tipo e situação com o texto da tela
const LOG = { tabela: 'comp_outras_desp', entidade: 'Despesa da composição de outras despesas', rotulos: { descricao: 'Descrição', tipo: 'Tipo', situacao: 'Situação' } };
const paraLog = (r) => r && { descricao: r.descricao, tipo: composicao.TIPOS[r.tipo] || r.tipo, situacao: composicao.SITUACOES[r.situacao] || r.situacao };

/** 403 com o caminho da permissão; null quando o usuário pode fazer a ação. */
async function barrarSemPermissao(req, res, permissao) {
	if (await helper.verificarPermissao(permissao.codigo, req.userId)) return null;
	return res.status(403).json({
		message: `Você não tem permissão para ${permissao.acao} despesas da composição de outras despesas.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHO_PERMISSAO} &gt; Marcar ${permissao.funcao}</small>`,
		permissao: permissao.codigo,
	});
}

function responderErro(res, erro, contexto) {
	if (erro instanceof composicao.ErroComposicao) {
		return res.status(STATUS_DO_ERRO[erro.tipo] || 422).json({ message: erro.message, ...erro.detalhes });
	}
	console.error(`Composição de outras despesas: erro ao ${contexto}:`, erro);
	return res.status(500).json({ message: `Erro ao ${contexto}.` });
}

/** GET /composicao_despesa — listagem (texto, tipo, situacao, avancado, somente_total, colunas, ordem, offset, limit). */
module.exports.index = async function (req, res) {
	try {
		const filialNf = await filiais.condicao(req, 'nf.FILIAL');
		res.json(await composicao.listar(req.query, { permitido: await filtrosComposicao.permitido(req), filialNf }));
	} catch (erro) {
		responderErro(res, erro, 'carregar as despesas');
	}
};

/** GET /composicao_despesa/filtros — catálogo do filtro avançado da listagem. */
module.exports.filtros = (req, res) => filtrosComposicao.catalogo(req, res);

module.exports.read = async function (req, res) {
	try {
		res.json(await composicao.ler(Number(helper.verificarDecodificarPk(req.params.id)) || 0));
	} catch (erro) {
		responderErro(res, erro, 'carregar a despesa');
	}
};

module.exports.create = async function (req, res) {
	try {
		if (await barrarSemPermissao(req, res, PERMISSAO.novo)) return;
		const despesa = await composicao.incluir(req.body);
		await auditoria.registrar(req, { ...LOG, registroId: despesa.codigo, acao: 'I', depois: paraLog(despesa), descricao: despesa.descricao });
		res.status(201).json(despesa);
	} catch (erro) {
		responderErro(res, erro, 'cadastrar a despesa');
	}
};

module.exports.update = async function (req, res) {
	try {
		if (await barrarSemPermissao(req, res, PERMISSAO.alterar)) return;
		const { antes, depois } = await composicao.alterar(req.params.id, req.body);
		await auditoria.registrar(req, { ...LOG, registroId: depois.codigo, acao: 'A', antes: paraLog(antes), depois: paraLog(depois), descricao: depois.descricao });
		res.json(depois);
	} catch (erro) {
		responderErro(res, erro, 'alterar a despesa');
	}
};

/** DELETE /composicao_despesa/:id — um ou vários códigos separados por vírgula, tudo ou nada (409 com as usadas). */
module.exports.delete = async function (req, res) {
	try {
		if (await barrarSemPermissao(req, res, PERMISSAO.excluir)) return;
		const excluidas = await composicao.excluir(req.params.id);
		for (const despesa of excluidas) {
			await auditoria.registrar(req, { ...LOG, registroId: despesa.codigo, acao: 'E', antes: paraLog(despesa), descricao: despesa.descricao });
		}
		res.json({ message: excluidas.length === 1 ? `Despesa ${excluidas[0].descricao} excluída.` : `${excluidas.length} despesas excluídas.` });
	} catch (erro) {
		responderErro(res, erro, 'excluir a(s) despesa(s)');
	}
};

/** 403 sem a permissão Consultar do Gerenciador de faturamentos (033.01); null quando pode. */
async function barrarSemConsultarFaturamentos(req, res) {
	if (await helper.verificarPermissao('033.01', req.userId)) return null;
	return res.status(403).json({
		message: `Você não tem permissão para consultar faturamentos.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>Cadastros &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Venda e Faturamento &gt; Faturamento &gt; 033 - Gerenciador de faturamentos &gt; Marcar Consultar (033.01)</small>`,
		permissao: '033.01',
	});
}

/**
 * GET /composicao_despesa/faturamento/:id — composição das outras despesas de um faturamento (só leitura), com a
 * visibilidade do Gerenciador de faturamentos (404 fora dela); exige 033.01.
 */
module.exports.doFaturamento = async function (req, res) {
	try {
		if (await barrarSemConsultarFaturamentos(req, res)) return;
		const condicaoNf = await acoesFaturamento.condicao(req, 'nf');
		res.json(await composicao.doFaturamento(req.params.id, { condicaoNf }));
	} catch (erro) {
		responderErro(res, erro, 'carregar a composição das outras despesas do faturamento');
	}
};

/**
 * GET /composicao_despesa/:id/faturamentos — faturamentos que usam a despesa (Mais ações), com a visibilidade do
 * Gerenciador de faturamentos; exige 033.01 (Consultar faturamentos).
 */
module.exports.faturamentos = async function (req, res) {
	try {
		if (await barrarSemConsultarFaturamentos(req, res)) return;
		const [condicaoNf, modo] = await Promise.all([acoesFaturamento.condicao(req, 'nf'), acoesFaturamento.modoNome(req)]);
		res.json(await composicao.faturamentos(req.params.id, req.query, { condicaoNf, modo, sqlNome: acoesFaturamento.sqlNome }));
	} catch (erro) {
		responderErro(res, erro, 'carregar os faturamentos da despesa');
	}
};
