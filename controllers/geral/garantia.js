const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const garantias = require('../../services/geral/garantia');
const filtrosGarantia = require('./garantia_filtros');

/*
 * Cadastros > Garantias: só a parte HTTP (permissão, leitura da requisição, resposta e auditoria).
 * As regras ficam em services/geral/garantia.js. A consulta (GET) não é barrada: a lista de garantias
 * também serve aos cadastros de produto e de grade.
 */

// Parâmetros > Colaboradores > Configurar Permissões > Aba Venda e Faturamento > Cadastros > Produtos > 1016 - Garantias
const PERMISSAO = {
	novo: { codigo: '1016.02', funcao: 'Novo (1016.02)', acao: 'cadastrar' },
	alterar: { codigo: '1016.03', funcao: 'Alterar (1016.03)', acao: 'alterar' },
	excluir: { codigo: '1016.04', funcao: 'Excluir (1016.04)', acao: 'excluir' },
};
const CAMINHO_PERMISSAO = 'Módulo Parâmetros e Configurações &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Venda e Faturamento &gt; Cadastros &gt; Produtos &gt; 1016 - Garantias';
const STATUS_DO_ERRO = { invalido: 422, nao_encontrado: 404, em_uso: 409, sem_tabela: 409 };

// Auditoria (xlog.log_alteracao): nomes dos campos como aparecem na tela
const LOG = { tabela: 'garantia', entidade: 'Garantia', rotulos: { descricao: 'Descrição' } };
const paraLog = (g) => ({ descricao: g.descricao });

/** 403 com o caminho da permissão; null quando o usuário pode fazer a ação. */
async function barrarSemPermissao(req, res, permissao) {
	if (await helper.verificarPermissao(permissao.codigo, req.userId)) return null;
	return res.status(403).json({
		message: `Você não tem permissão para ${permissao.acao} garantias.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHO_PERMISSAO} &gt; Marcar ${permissao.funcao}</small>`,
		permissao: permissao.codigo,
	});
}

function responderErro(res, erro, contexto) {
	if (erro instanceof garantias.ErroGarantia) {
		return res.status(STATUS_DO_ERRO[erro.tipo] || 422).json({ message: erro.message, ...erro.detalhes });
	}
	console.error(`Garantias: erro ao ${contexto}:`, erro);
	return res.status(500).json({ message: `Erro ao ${contexto}.` });
}

/** GET /garantia — listagem (texto, avancado, somente_total, colunas, ordem, offset, limit). */
module.exports.index = async function (req, res) {
	try {
		res.json(await garantias.listar(req.query, { permitido: await filtrosGarantia.permitido(req) }));
	} catch (erro) {
		responderErro(res, erro, 'carregar as garantias');
	}
};

/** GET /garantia/filtros — catálogo do filtro avançado da listagem. */
module.exports.filtros = (req, res) => filtrosGarantia.catalogo(req, res);

module.exports.read = async function (req, res) {
	try {
		res.json(await garantias.ler(Number(helper.verificarDecodificarPk(req.params.id)) || 0));
	} catch (erro) {
		responderErro(res, erro, 'carregar a garantia');
	}
};

module.exports.create = async function (req, res) {
	try {
		if (await barrarSemPermissao(req, res, PERMISSAO.novo)) return;
		const garantia = await garantias.incluir(req.body);
		await auditoria.registrar(req, { ...LOG, registroId: garantia.codigo, acao: 'I', depois: paraLog(garantia), descricao: garantia.descricao });
		res.status(201).json(garantia);
	} catch (erro) {
		responderErro(res, erro, 'cadastrar a garantia');
	}
};

module.exports.update = async function (req, res) {
	try {
		if (await barrarSemPermissao(req, res, PERMISSAO.alterar)) return;
		const { antes, depois } = await garantias.alterar(req.params.id, req.body);
		await auditoria.registrar(req, { ...LOG, registroId: depois.codigo, acao: 'A', antes: paraLog(antes), depois: paraLog(depois), descricao: depois.descricao });
		res.json(depois);
	} catch (erro) {
		responderErro(res, erro, 'alterar a garantia');
	}
};

/** DELETE /garantia/:id — um ou vários códigos separados por vírgula, tudo ou nada (409 com as que estão em uso). */
module.exports.delete = async function (req, res) {
	try {
		if (await barrarSemPermissao(req, res, PERMISSAO.excluir)) return;
		const excluidas = await garantias.excluir(req.params.id);
		for (const garantia of excluidas) {
			await auditoria.registrar(req, { ...LOG, registroId: garantia.codigo, acao: 'E', antes: paraLog(garantia), descricao: garantia.descricao });
		}
		res.json({ message: excluidas.length === 1 ? `Garantia ${excluidas[0].descricao} excluída.` : `${excluidas.length} garantias excluídas.` });
	} catch (erro) {
		responderErro(res, erro, 'excluir a(s) garantia(s)');
	}
};
