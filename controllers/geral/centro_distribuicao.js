const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const centros = require('../../services/geral/centro_distribuicao');
const filtrosCentro = require('./centro_distribuicao_filtros');

/*
 * Cadastros > Centros de distribuição: só a parte HTTP (permissão, leitura da requisição, resposta e auditoria).
 * As regras ficam em services/geral/centro_distribuicao.js. A consulta (GET) não é barrada: a lista de centros
 * também serve às telas das integrações.
 */

// Parâmetros > Colaboradores > Configurar Permissões > Aba Venda e Faturamento > Cadastros > 1019 - Centros de distribuição
const PERMISSAO = {
	novo: { codigo: '1019.02', funcao: 'Novo (1019.02)', acao: 'cadastrar' },
	alterar: { codigo: '1019.03', funcao: 'Alterar (1019.03)', acao: 'alterar' },
	excluir: { codigo: '1019.04', funcao: 'Excluir (1019.04)', acao: 'excluir' },
};
const CAMINHO_PERMISSAO = 'Módulo Parâmetros e Configurações &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Venda e Faturamento &gt; Cadastros &gt; 1019 - Centros de distribuição';
const STATUS_DO_ERRO = { invalido: 422, nao_encontrado: 404, em_uso: 409, sem_tabela: 409 };

// Auditoria (xlog.log_alteracao): nomes dos campos como aparecem na tela
const LOG = { tabela: 'centro_distribuicao', entidade: 'Centro de distribuição', rotulos: {
	descricao: 'Descrição', ativo: 'Ativo', traycorp_id: 'Código TrayCorp', precode_id: 'Código Precode', intelipost_id: 'Código Intelipost',
} };
const paraLog = ({ codigo, data_cadastro, ...campos }) => campos;

/** 403 com o caminho da permissão; null quando o usuário pode fazer a ação. */
async function barrarSemPermissao(req, res, permissao) {
	if (await helper.verificarPermissao(permissao.codigo, req.userId)) return null;
	return res.status(403).json({
		message: `Você não tem permissão para ${permissao.acao} centros.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHO_PERMISSAO} &gt; Marcar ${permissao.funcao}</small>`,
		permissao: permissao.codigo,
	});
}

function responderErro(res, erro, contexto) {
	if (erro instanceof centros.ErroCentroDistribuicao) {
		return res.status(STATUS_DO_ERRO[erro.tipo] || 422).json({ message: erro.message, ...erro.detalhes });
	}
	console.error(`Centros de distribuição: erro ao ${contexto}:`, erro);
	return res.status(500).json({ message: `Erro ao ${contexto}.` });
}

/** GET /centro_distribuicao — listagem (texto, avancado, somente_total, colunas, ordem, offset, limit). */
module.exports.index = async function (req, res) {
	try {
		res.json(await centros.listar(req.query, { permitido: await filtrosCentro.permitido(req) }));
	} catch (erro) {
		responderErro(res, erro, 'carregar os centros de distribuição');
	}
};

/** GET /centro_distribuicao/filtros — catálogo do filtro avançado da listagem. */
module.exports.filtros = (req, res) => filtrosCentro.catalogo(req, res);

module.exports.read = async function (req, res) {
	try {
		res.json(await centros.ler(Number(helper.verificarDecodificarPk(req.params.id)) || 0));
	} catch (erro) {
		responderErro(res, erro, 'carregar o centro de distribuição');
	}
};

module.exports.create = async function (req, res) {
	try {
		if (await barrarSemPermissao(req, res, PERMISSAO.novo)) return;
		const centro = await centros.incluir(req.body);
		await auditoria.registrar(req, { ...LOG, registroId: centro.codigo, acao: 'I', depois: paraLog(centro), descricao: centro.descricao });
		res.status(201).json(centro);
	} catch (erro) {
		responderErro(res, erro, 'cadastrar o centro de distribuição');
	}
};

module.exports.update = async function (req, res) {
	try {
		if (await barrarSemPermissao(req, res, PERMISSAO.alterar)) return;
		const { antes, depois } = await centros.alterar(req.params.id, req.body);
		await auditoria.registrar(req, { ...LOG, registroId: depois.codigo, acao: 'A', antes: paraLog(antes), depois: paraLog(depois), descricao: depois.descricao });
		res.json(depois);
	} catch (erro) {
		responderErro(res, erro, 'alterar o centro de distribuição');
	}
};

/** DELETE /centro_distribuicao/:id — um ou vários códigos separados por vírgula, tudo ou nada (409 com os que estão em uso). */
module.exports.delete = async function (req, res) {
	try {
		if (await barrarSemPermissao(req, res, PERMISSAO.excluir)) return;
		const excluidos = await centros.excluir(req.params.id);
		for (const centro of excluidos) {
			await auditoria.registrar(req, { ...LOG, registroId: centro.codigo, acao: 'E', antes: paraLog(centro), descricao: centro.descricao });
		}
		res.json({ message: excluidos.length === 1 ? `Centro de distribuição ${excluidos[0].descricao} excluído.` : `${excluidos.length} centros de distribuição excluídos.` });
	} catch (erro) {
		responderErro(res, erro, 'excluir o(s) centro(s) de distribuição');
	}
};
