const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const detalhamentos = require('../../services/geral/detalhamento_gnre');
const filtrosDetalhamento = require('./detalhamento_gnre_filtros');

/*
 * Tributações > Detalhamentos GNRe: só a parte HTTP (permissão, leitura da requisição, resposta e auditoria).
 * As regras ficam em services/geral/detalhamento_gnre.js. A consulta (GET) não é barrada: a lista de detalhamentos
 * também serve aos parâmetros GNRe por estado.
 */

// Parâmetros > Colaboradores > Configurar Permissões > Aba Venda e Faturamento > Cadastros > 711 - Detalhamentos GNRe
const PERMISSAO = {
	novo: { codigo: '711.02', funcao: 'Novo (711.02)', acao: 'cadastrar' },
	alterar: { codigo: '711.03', funcao: 'Alterar (711.03)', acao: 'alterar' },
	excluir: { codigo: '711.04', funcao: 'Excluir (711.04)', acao: 'excluir' },
};
const CAMINHO_PERMISSAO = 'Módulo Parâmetros e Configurações &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Venda e Faturamento &gt; Cadastros &gt; 711 - Detalhamentos GNRe';
const STATUS_DO_ERRO = { invalido: 422, nao_encontrado: 404, em_uso: 409, sem_tabela: 409 };

// Auditoria (xlog.log_alteracao): nomes dos campos como aparecem na tela
const LOG = { tabela: 'detalhamentos_gnre', entidade: 'Detalhamento GNRe', rotulos: { uf: 'UF', codigo_gnre: 'Código', descricao: 'Descrição' } };
const paraLog = ({ codigo, ...campos }) => campos;
const rotulo = (d) => `${d.uf} ${d.codigo_gnre}`;

/** 403 com o caminho da permissão; null quando o usuário pode fazer a ação. */
async function barrarSemPermissao(req, res, permissao) {
	if (await helper.verificarPermissao(permissao.codigo, req.userId)) return null;
	return res.status(403).json({
		message: `Você não tem permissão para ${permissao.acao} detalhamentos GNRe.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHO_PERMISSAO} &gt; Marcar ${permissao.funcao}</small>`,
		permissao: permissao.codigo,
	});
}

function responderErro(res, erro, contexto) {
	if (erro instanceof detalhamentos.ErroDetalhamentoGnre) {
		return res.status(STATUS_DO_ERRO[erro.tipo] || 422).json({ message: erro.message, ...erro.detalhes });
	}
	console.error(`Detalhamentos GNRe: erro ao ${contexto}:`, erro);
	return res.status(500).json({ message: `Erro ao ${contexto}.` });
}

/** GET /detalhamento_gnre — listagem (texto, avancado, somente_total, colunas, ordem, offset, limit). */
module.exports.index = async function (req, res) {
	try {
		res.json(await detalhamentos.listar(req.query, { permitido: await filtrosDetalhamento.permitido(req) }));
	} catch (erro) {
		responderErro(res, erro, 'carregar os detalhamentos GNRe');
	}
};

/** GET /detalhamento_gnre/filtros — catálogo do filtro avançado da listagem. */
module.exports.filtros = (req, res) => filtrosDetalhamento.catalogo(req, res);

module.exports.read = async function (req, res) {
	try {
		res.json(await detalhamentos.ler(Number(helper.verificarDecodificarPk(req.params.id)) || 0));
	} catch (erro) {
		responderErro(res, erro, 'carregar o detalhamento GNRe');
	}
};

module.exports.create = async function (req, res) {
	try {
		if (await barrarSemPermissao(req, res, PERMISSAO.novo)) return;
		const detalhamento = await detalhamentos.incluir(req.body);
		await auditoria.registrar(req, { ...LOG, registroId: detalhamento.codigo, acao: 'I', depois: paraLog(detalhamento), descricao: rotulo(detalhamento) });
		res.status(201).json(detalhamento);
	} catch (erro) {
		responderErro(res, erro, 'cadastrar o detalhamento GNRe');
	}
};

module.exports.update = async function (req, res) {
	try {
		if (await barrarSemPermissao(req, res, PERMISSAO.alterar)) return;
		const { antes, depois } = await detalhamentos.alterar(req.params.id, req.body);
		await auditoria.registrar(req, { ...LOG, registroId: depois.codigo, acao: 'A', antes: paraLog(antes), depois: paraLog(depois), descricao: rotulo(depois) });
		res.json(depois);
	} catch (erro) {
		responderErro(res, erro, 'alterar o detalhamento GNRe');
	}
};

/** DELETE /detalhamento_gnre/:id — um ou vários códigos separados por vírgula, tudo ou nada (409 com os que estão em uso). */
module.exports.delete = async function (req, res) {
	try {
		if (await barrarSemPermissao(req, res, PERMISSAO.excluir)) return;
		const excluidos = await detalhamentos.excluir(req.params.id);
		for (const detalhamento of excluidos) {
			await auditoria.registrar(req, { ...LOG, registroId: detalhamento.codigo, acao: 'E', antes: paraLog(detalhamento), descricao: rotulo(detalhamento) });
		}
		res.json({ message: excluidos.length === 1 ? `Detalhamento ${rotulo(excluidos[0])} excluído.` : `${excluidos.length} detalhamentos excluídos.` });
	} catch (erro) {
		responderErro(res, erro, 'excluir o(s) detalhamento(s) GNRe');
	}
};
