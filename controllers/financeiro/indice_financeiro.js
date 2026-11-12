const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const indices = require('../../services/financeiro/indice_financeiro');
const filtrosIndice = require('./indice_financeiro_filtros');

/*
 * Financeiro > Cadastros > Índice financeiro: só a parte HTTP (permissão, leitura da requisição, resposta e auditoria).
 * As regras ficam em services/financeiro/indice_financeiro.js. A consulta (GET) não é barrada: o índice também é
 * escolhido em contas a receber, tipos de recebimento e locações.
 */

// Parâmetros > Colaboradores > Configurar Permissões > Aba Financeiro > Cadastros > 066 - Índice financeiro
const PERMISSAO = {
	novo: { codigo: '066.02', funcao: 'Novo (066.02)', acao: 'cadastrar' },
	alterar: { codigo: '066.03', funcao: 'Alterar (066.03)', acao: 'alterar' },
	excluir: { codigo: '066.04', funcao: 'Excluir (066.04)', acao: 'excluir' },
};
const CAMINHO_PERMISSAO = 'Módulo Parâmetros e Configurações &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Financeiro &gt; Cadastros &gt; 066 - Índice financeiro';
const STATUS_DO_ERRO = { invalido: 422, nao_encontrado: 404, em_uso: 409, sem_tabela: 409 };

// Auditoria (xlog.log_alteracao): nomes dos campos como aparecem na tela; os meses entram como texto legível
const LOG = {
	tabela: 'indice_financeiro', entidade: 'Índice financeiro',
	rotulos: { descricao: 'Descrição', data_cadastro: 'Data de cadastro', ativo: 'Ativo', meses: 'Índices mensais' },
};
const paraLog = ({ descricao, data_cadastro, ativo, meses }) => ({ descricao, data_cadastro, ativo, meses: indices.mesesParaLog(meses) });

/**
 * Na alteração, os meses entram no log só com o que mudou (alterados, incluídos e removidos), para o histórico não
 * repetir a lista inteira a cada mês informado.
 */
function paraLogAlteracao(antes, depois) {
	const de = new Map((antes.meses || []).map((m) => [m.mes, Number(m.valor)]));
	const para = new Map((depois.meses || []).map((m) => [m.mes, Number(m.valor)]));
	const mudaram = [...new Set([...de.keys(), ...para.keys()])].filter((mes) => de.get(mes) !== para.get(mes)).sort().reverse();
	const lista = (mapa) => mudaram.filter((mes) => mapa.has(mes)).map((mes) => ({ mes, valor: mapa.get(mes) }));
	return {
		antes: { ...paraLog(antes), meses: indices.mesesParaLog(lista(de)) },
		depois: { ...paraLog(depois), meses: indices.mesesParaLog(lista(para)) },
	};
}

async function barrarSemPermissao(req, res, permissao) {
	if (await helper.verificarPermissao(permissao.codigo, req.userId)) return null;
	return res.status(403).json({
		message: `Você não tem permissão para ${permissao.acao} índices financeiros.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHO_PERMISSAO} &gt; Marcar ${permissao.funcao}</small>`,
		permissao: permissao.codigo,
	});
}

function responderErro(res, erro, contexto) {
	if (erro instanceof indices.ErroIndice) {
		return res.status(STATUS_DO_ERRO[erro.tipo] || 422).json({ message: erro.message, ...erro.detalhes });
	}
	console.error(`Índice financeiro: erro ao ${contexto}:`, erro);
	return res.status(500).json({ message: `Erro ao ${contexto}.` });
}

/** GET /indice_financeiro — listagem (texto, situacao, avancado, somente_total, colunas, ordem, offset, limit). */
module.exports.index = async function (req, res) {
	try {
		res.json(await indices.listar(req.query, { permitido: await filtrosIndice.permitido(req) }));
	} catch (erro) {
		responderErro(res, erro, 'carregar os índices financeiros');
	}
};

/** GET /indice_financeiro/filtros — catálogo do filtro avançado. */
module.exports.filtros = (req, res) => filtrosIndice.catalogo(req, res);

module.exports.read = async function (req, res) {
	try {
		res.json(await indices.ler(Number(helper.verificarDecodificarPk(req.params.id)) || 0));
	} catch (erro) {
		responderErro(res, erro, 'carregar o índice financeiro');
	}
};

module.exports.create = async function (req, res) {
	try {
		if (await barrarSemPermissao(req, res, PERMISSAO.novo)) return;
		const indice = await indices.incluir(req.body);
		await auditoria.registrar(req, { ...LOG, registroId: indice.codigo, acao: 'I', depois: paraLog(indice), descricao: indice.descricao });
		res.status(201).json(indice);
	} catch (erro) {
		responderErro(res, erro, 'cadastrar o índice financeiro');
	}
};

module.exports.update = async function (req, res) {
	try {
		if (await barrarSemPermissao(req, res, PERMISSAO.alterar)) return;
		const { antes, depois } = await indices.alterar(req.params.id, req.body);
		const log = paraLogAlteracao(antes, depois);
		await auditoria.registrar(req, { ...LOG, rotulos: { ...LOG.rotulos, meses: 'Índices mensais (meses alterados)' }, registroId: depois.codigo, acao: 'A', antes: log.antes, depois: log.depois, descricao: depois.descricao });
		res.json(depois);
	} catch (erro) {
		responderErro(res, erro, 'alterar o índice financeiro');
	}
};

/** DELETE /indice_financeiro/:id — um ou vários códigos separados por vírgula, tudo ou nada (409 com os que estão em uso). */
module.exports.delete = async function (req, res) {
	try {
		if (await barrarSemPermissao(req, res, PERMISSAO.excluir)) return;
		const excluidos = await indices.excluir(req.params.id);
		for (const indice of excluidos) {
			await auditoria.registrar(req, { ...LOG, registroId: indice.codigo, acao: 'E', antes: paraLog(indice), descricao: indice.descricao });
		}
		res.json({ message: excluidos.length === 1 ? `Índice ${excluidos[0].descricao} excluído.` : `${excluidos.length} índices excluídos.` });
	} catch (erro) {
		responderErro(res, erro, 'excluir o(s) índice(s) financeiro(s)');
	}
};

module.exports.paraLogAlteracao = paraLogAlteracao;
