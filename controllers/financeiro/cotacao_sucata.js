const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const cotacoes = require('../../services/financeiro/cotacao_sucata');
const filtrosCotacao = require('./cotacao_sucata_filtros');

/*
 * Financeiro > Cadastros > Cotação de sucata: só a parte HTTP (permissão, leitura da requisição, resposta e auditoria).
 * As regras ficam em services/financeiro/cotacao_sucata.js. A consulta (GET) não é barrada: a cotação vigente
 * também serve ao Controle de Sucata.
 */

// Parâmetros > Colaboradores > Configurar Permissões > Aba Financeiro > Cadastros > 717 - Cotação de Sucata
// (o desktop conferia 171.02 no Novo por engano; aqui vale 717.02)
const PERMISSAO = {
	novo: { codigo: '717.02', funcao: 'Novo (717.02)', acao: 'cadastrar' },
	alterar: { codigo: '717.03', funcao: 'Alterar (717.03)', acao: 'alterar' },
	excluir: { codigo: '717.04', funcao: 'Excluir (717.04)', acao: 'excluir' },
};
const CAMINHO_PERMISSAO = 'Módulo Parâmetros e Configurações &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Financeiro &gt; Cadastros &gt; 717 - Cotação de Sucata';
const STATUS_DO_ERRO = { invalido: 422, nao_encontrado: 404, sem_tabela: 409 };

// Auditoria (xlog.log_alteracao): nomes dos campos como aparecem na tela
const LOG = { tabela: 'cotacao_sucata', entidade: 'Cotação de sucata', rotulos: { data: 'Data', valor: 'Valor da cotação' } };
const paraLog = ({ data, valor }) => ({ data, valor });
const descricao = (c) => `Cotação de ${String(c.data).split('-').reverse().join('/')}`;

async function barrarSemPermissao(req, res, permissao) {
	if (await helper.verificarPermissao(permissao.codigo, req.userId)) return null;
	return res.status(403).json({
		message: `Você não tem permissão para ${permissao.acao} cotações de sucata.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHO_PERMISSAO} &gt; Marcar ${permissao.funcao}</small>`,
		permissao: permissao.codigo,
	});
}

function responderErro(res, erro, contexto) {
	if (erro instanceof cotacoes.ErroCotacao) {
		return res.status(STATUS_DO_ERRO[erro.tipo] || 422).json({ message: erro.message, ...erro.detalhes });
	}
	console.error(`Cotação de sucata: erro ao ${contexto}:`, erro);
	return res.status(500).json({ message: `Erro ao ${contexto}.` });
}

/** GET /cotacao_sucata — listagem (texto, data_inicial, data_final, avancado, somente_total, colunas, ordem, offset, limit). */
module.exports.index = async function (req, res) {
	try {
		res.json(await cotacoes.listar(req.query, { permitido: await filtrosCotacao.permitido(req) }));
	} catch (erro) {
		responderErro(res, erro, 'carregar as cotações de sucata');
	}
};

/** GET /cotacao_sucata/filtros — catálogo do filtro avançado. */
module.exports.filtros = (req, res) => filtrosCotacao.catalogo(req, res);

/** GET /cotacao_sucata/vigente?data=AAAA-MM-DD — cotação que vale na data (sem data, hoje). */
module.exports.vigente = async function (req, res) {
	try {
		res.json({ cotacao: await cotacoes.vigente(req.query.data) });
	} catch (erro) {
		responderErro(res, erro, 'carregar a cotação vigente');
	}
};

module.exports.read = async function (req, res) {
	try {
		res.json(await cotacoes.ler(Number(helper.verificarDecodificarPk(req.params.id)) || 0));
	} catch (erro) {
		responderErro(res, erro, 'carregar a cotação de sucata');
	}
};

module.exports.create = async function (req, res) {
	try {
		if (await barrarSemPermissao(req, res, PERMISSAO.novo)) return;
		const cotacao = await cotacoes.incluir(req.body);
		await auditoria.registrar(req, { ...LOG, registroId: cotacao.codigo, acao: 'I', depois: paraLog(cotacao), descricao: descricao(cotacao) });
		res.status(201).json(cotacao);
	} catch (erro) {
		responderErro(res, erro, 'cadastrar a cotação de sucata');
	}
};

module.exports.update = async function (req, res) {
	try {
		if (await barrarSemPermissao(req, res, PERMISSAO.alterar)) return;
		const { antes, depois } = await cotacoes.alterar(req.params.id, req.body);
		await auditoria.registrar(req, { ...LOG, registroId: depois.codigo, acao: 'A', antes: paraLog(antes), depois: paraLog(depois), descricao: descricao(depois) });
		res.json(depois);
	} catch (erro) {
		responderErro(res, erro, 'alterar a cotação de sucata');
	}
};

/** DELETE /cotacao_sucata/:id — um ou vários códigos separados por vírgula. */
module.exports.delete = async function (req, res) {
	try {
		if (await barrarSemPermissao(req, res, PERMISSAO.excluir)) return;
		const excluidas = await cotacoes.excluir(req.params.id);
		for (const cotacao of excluidas) {
			await auditoria.registrar(req, { ...LOG, registroId: cotacao.codigo, acao: 'E', antes: paraLog(cotacao), descricao: descricao(cotacao) });
		}
		res.json({ message: excluidas.length === 1 ? `${descricao(excluidas[0])} excluída.` : `${excluidas.length} cotações excluídas.` });
	} catch (erro) {
		responderErro(res, erro, 'excluir a(s) cotação(ões) de sucata');
	}
};
