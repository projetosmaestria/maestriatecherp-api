const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const produtos = require('../../services/geral/produto_gnre');
const filtrosProduto = require('./produto_gnre_filtros');

/*
 * Tributações > Produtos GNRe: só a parte HTTP (permissão, leitura da requisição, resposta e auditoria).
 * As regras ficam em services/geral/produto_gnre.js. A consulta (GET) não é barrada: a lista de produtos
 * também serve aos parâmetros GNRe por estado.
 */

// Parâmetros > Colaboradores > Configurar Permissões > Aba Venda e Faturamento > Cadastros > 700 - Produtos GNRe
const PERMISSAO = {
	novo: { codigo: '700.02', funcao: 'Novo (700.02)', acao: 'cadastrar' },
	alterar: { codigo: '700.03', funcao: 'Alterar (700.03)', acao: 'alterar' },
	excluir: { codigo: '700.04', funcao: 'Excluir (700.04)', acao: 'excluir' },
};
const CAMINHO_PERMISSAO = 'Módulo Parâmetros e Configurações &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Venda e Faturamento &gt; Cadastros &gt; 700 - Produtos GNRe';
const STATUS_DO_ERRO = { invalido: 422, nao_encontrado: 404, em_uso: 409, sem_tabela: 409 };

// Auditoria (xlog.log_alteracao): nomes dos campos como aparecem na tela
const LOG = { tabela: 'produtos_gnre', entidade: 'Produto GNRe', rotulos: { uf: 'UF', codigo_gnre: 'Código', descricao: 'Descrição' } };
const paraLog = ({ codigo, ...campos }) => campos;
const rotulo = (d) => `${d.uf} ${d.codigo_gnre}`;

/** 403 com o caminho da permissão; null quando o usuário pode fazer a ação. */
async function barrarSemPermissao(req, res, permissao) {
	if (await helper.verificarPermissao(permissao.codigo, req.userId)) return null;
	return res.status(403).json({
		message: `Você não tem permissão para ${permissao.acao} produtos GNRe.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHO_PERMISSAO} &gt; Marcar ${permissao.funcao}</small>`,
		permissao: permissao.codigo,
	});
}

function responderErro(res, erro, contexto) {
	if (erro instanceof produtos.ErroProdutoGnre) {
		return res.status(STATUS_DO_ERRO[erro.tipo] || 422).json({ message: erro.message, ...erro.detalhes });
	}
	console.error(`Produtos GNRe: erro ao ${contexto}:`, erro);
	return res.status(500).json({ message: `Erro ao ${contexto}.` });
}

/** GET /produto_gnre — listagem (texto, avancado, somente_total, colunas, ordem, offset, limit). */
module.exports.index = async function (req, res) {
	try {
		res.json(await produtos.listar(req.query, { permitido: await filtrosProduto.permitido(req) }));
	} catch (erro) {
		responderErro(res, erro, 'carregar os produtos GNRe');
	}
};

/** GET /produto_gnre/filtros — catálogo do filtro avançado da listagem. */
module.exports.filtros = (req, res) => filtrosProduto.catalogo(req, res);

module.exports.read = async function (req, res) {
	try {
		res.json(await produtos.ler(Number(helper.verificarDecodificarPk(req.params.id)) || 0));
	} catch (erro) {
		responderErro(res, erro, 'carregar o produto GNRe');
	}
};

module.exports.create = async function (req, res) {
	try {
		if (await barrarSemPermissao(req, res, PERMISSAO.novo)) return;
		const produto = await produtos.incluir(req.body);
		await auditoria.registrar(req, { ...LOG, registroId: produto.codigo, acao: 'I', depois: paraLog(produto), descricao: rotulo(produto) });
		res.status(201).json(produto);
	} catch (erro) {
		responderErro(res, erro, 'cadastrar o produto GNRe');
	}
};

module.exports.update = async function (req, res) {
	try {
		if (await barrarSemPermissao(req, res, PERMISSAO.alterar)) return;
		const { antes, depois } = await produtos.alterar(req.params.id, req.body);
		await auditoria.registrar(req, { ...LOG, registroId: depois.codigo, acao: 'A', antes: paraLog(antes), depois: paraLog(depois), descricao: rotulo(depois) });
		res.json(depois);
	} catch (erro) {
		responderErro(res, erro, 'alterar o produto GNRe');
	}
};

/** DELETE /produto_gnre/:id — um ou vários códigos separados por vírgula, tudo ou nada (409 com os que estão em uso). */
module.exports.delete = async function (req, res) {
	try {
		if (await barrarSemPermissao(req, res, PERMISSAO.excluir)) return;
		const excluidos = await produtos.excluir(req.params.id);
		for (const produto of excluidos) {
			await auditoria.registrar(req, { ...LOG, registroId: produto.codigo, acao: 'E', antes: paraLog(produto), descricao: rotulo(produto) });
		}
		res.json({ message: excluidos.length === 1 ? `Produto ${rotulo(excluidos[0])} excluído.` : `${excluidos.length} produtos excluídos.` });
	} catch (erro) {
		responderErro(res, erro, 'excluir o(s) produto(s) GNRe');
	}
};
