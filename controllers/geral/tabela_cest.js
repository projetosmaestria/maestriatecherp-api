const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const tabela = require('../../services/geral/tabela_cest');
const filtrosCest = require('./tabela_cest_filtros');

/*
 * Tributações > Tabela CEST: só a parte HTTP (permissão, leitura da requisição, resposta e auditoria).
 * As regras ficam em services/geral/tabela_cest.js.
 */

// Parâmetros > Colaboradores > Configurar Permissões > Aba Venda e Faturamento > Legislações > Federais > 473 - Tabela CAMEX / CEST (a mesma permissão da Tabela Camex)
// (o desktop não tinha a exclusão: o botão Excluir não fazia nada)
const PERMISSAO = {
	consultar: { codigo: '473.01', funcao: 'Consultar (473.01)', acao: 'consultar' },
	novo: { codigo: '473.02', funcao: 'Nova (473.02)', acao: 'cadastrar' },
	alterar: { codigo: '473.03', funcao: 'Alterar (473.03)', acao: 'alterar' },
	excluir: { codigo: '473.04', funcao: 'Excluir (473.04)', acao: 'excluir' },
};
const CAMINHO_PERMISSAO = 'Módulo Parâmetros e Configurações &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Venda e Faturamento &gt; Legislações &gt; Federais &gt; 473 - Tabela CAMEX / CEST';
const STATUS_DO_ERRO = { invalido: 422, nao_encontrado: 404, em_uso: 409, sem_tabela: 409 };

// Auditoria (xlog.log_alteracao): nomes dos campos como aparecem na tela
const LOG = { tabela: 'cad_cest', entidade: 'Item da tabela CEST', rotulos: { cest: 'CEST', ncm: 'NCM', descricao: 'Descrição', classificacao: 'Classificação fiscal' } };
const paraLog = ({ cest_formatado, ncm, descricao, classificacao }) => ({ cest: cest_formatado, ncm, descricao, classificacao });
const titulo = (item) => `${item.cest_formatado}${item.ncm ? ` / NCM ${item.ncm}` : ''} - ${String(item.descricao).slice(0, 80)}`;

/** 403 com o caminho da permissão; null quando o usuário pode fazer a ação. */
async function barrarSemPermissao(req, res, permissao) {
	if (await helper.verificarPermissao(permissao.codigo, req.userId)) return null;
	return res.status(403).json({
		message: `Você não tem permissão para ${permissao.acao} itens da tabela CEST.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHO_PERMISSAO} &gt; Marcar ${permissao.funcao}</small>`,
		permissao: permissao.codigo,
	});
}

function responderErro(res, erro, contexto) {
	if (erro instanceof tabela.ErroTabelaCest) {
		return res.status(STATUS_DO_ERRO[erro.tipo] || 422).json({ message: erro.message, ...erro.detalhes });
	}
	console.error(`Tabela CEST: erro ao ${contexto}:`, erro);
	return res.status(500).json({ message: `Erro ao ${contexto}.` });
}

/** Executa uma ação já com a permissão e o tratamento de erro. */
const comPermissao = (permissao, contexto, executar) => async (req, res) => {
	try {
		if (await barrarSemPermissao(req, res, permissao)) return;
		await executar(req, res);
	} catch (erro) {
		responderErro(res, erro, contexto);
	}
};

/** GET /tabela_cest — listagem (texto, avancado, somente_total, colunas, ordem, offset, limit). */
module.exports.index = comPermissao(PERMISSAO.consultar, 'carregar a tabela CEST',
	async (req, res) => res.json(await tabela.listar(req.query, { permitido: await filtrosCest.permitido(req) })));

/** GET /tabela_cest/classificacoes — busca nas classificações fiscais para preencher a NCM. */
module.exports.classificacoes = comPermissao(PERMISSAO.consultar, 'buscar as classificações fiscais',
	async (req, res) => res.json(await tabela.buscarClassificacoes(req.query)));

/** GET /tabela_cest/filtros — catálogo do filtro avançado da listagem. */
module.exports.filtros = (req, res) => filtrosCest.catalogo(req, res);

module.exports.read = comPermissao(PERMISSAO.consultar, 'carregar o item da tabela CEST',
	async (req, res) => res.json(await tabela.ler(Number(helper.verificarDecodificarPk(req.params.id)) || 0)));

module.exports.create = comPermissao(PERMISSAO.novo, 'cadastrar o item da tabela CEST', async (req, res) => {
	const item = await tabela.incluir(req.body);
	await auditoria.registrar(req, { ...LOG, registroId: item.codigo, acao: 'I', depois: paraLog(item), descricao: titulo(item) });
	res.status(201).json(item);
});

module.exports.update = comPermissao(PERMISSAO.alterar, 'alterar o item da tabela CEST', async (req, res) => {
	const { antes, depois } = await tabela.alterar(req.params.id, req.body);
	await auditoria.registrar(req, { ...LOG, registroId: depois.codigo, acao: 'A', antes: paraLog(antes), depois: paraLog(depois), descricao: titulo(depois) });
	res.json(depois);
});

/** DELETE /tabela_cest/:id — um ou vários IDs separados por vírgula, tudo ou nada (409 com os que estão em uso). */
module.exports.delete = comPermissao(PERMISSAO.excluir, 'excluir o(s) item(ns) da tabela CEST', async (req, res) => {
	const excluidos = await tabela.excluir(req.params.id);
	for (const item of excluidos) {
		await auditoria.registrar(req, { ...LOG, registroId: item.codigo, acao: 'E', antes: paraLog(item), descricao: titulo(item) });
	}
	res.json({ message: excluidos.length === 1 ? `Item ${titulo(excluidos[0])} excluído da tabela CEST.` : `${excluidos.length} itens excluídos da tabela CEST.` });
});

module.exports.PERMISSAO = PERMISSAO;
