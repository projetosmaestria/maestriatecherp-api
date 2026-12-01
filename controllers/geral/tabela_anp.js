const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const tabela = require('../../services/geral/tabela_anp');
const filtrosAnp = require('./tabela_anp_filtros');

/*
 * Tributações > Tabela ANP: só a parte HTTP (permissão, leitura da requisição, resposta e auditoria).
 * As regras ficam em services/geral/tabela_anp.js.
 */

// Parâmetros > Colaboradores > Configurar Permissões > Aba Venda e Faturamento > Legislações > Federais > 472 - Tabela ANP
// (o desktop conferia a 380 no Alterar e nada no Nova e no Excluir)
const PERMISSAO = {
	consultar: { codigo: '472.01', funcao: 'Consultar (472.01)', acao: 'consultar' },
	novo: { codigo: '472.02', funcao: 'Nova (472.02)', acao: 'cadastrar' },
	alterar: { codigo: '472.03', funcao: 'Alterar (472.03)', acao: 'alterar' },
	excluir: { codigo: '472.04', funcao: 'Excluir (472.04)', acao: 'excluir' },
};
const CAMINHO_PERMISSAO = 'Módulo Parâmetros e Configurações &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Venda e Faturamento &gt; Legislações &gt; Federais &gt; 472 - Tabela ANP';
const STATUS_DO_ERRO = { invalido: 422, nao_encontrado: 404, em_uso: 409, sem_tabela: 409 };

// Auditoria (xlog.log_alteracao): nomes dos campos como aparecem na tela
const LOG = { tabela: 'cad_anp', entidade: 'Item da tabela ANP', rotulos: { codigo_anp: 'Código ANP', descricao: 'Descrição', indicador_origem_combustivel: 'Indicar origem do combustível' } };
const paraLog = ({ codigo_anp, descricao, indicador_origem_combustivel }) => ({
	codigo_anp, descricao, indicador_origem_combustivel: indicador_origem_combustivel === 'N' ? 'Não' : 'Sim',
});
const titulo = (item) => `${item.codigo_anp} - ${item.descricao}`;

/** 403 com o caminho da permissão; null quando o usuário pode fazer a ação. */
async function barrarSemPermissao(req, res, permissao) {
	if (await helper.verificarPermissao(permissao.codigo, req.userId)) return null;
	return res.status(403).json({
		message: `Você não tem permissão para ${permissao.acao} itens da tabela ANP.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHO_PERMISSAO} &gt; Marcar ${permissao.funcao}</small>`,
		permissao: permissao.codigo,
	});
}

function responderErro(res, erro, contexto) {
	if (erro instanceof tabela.ErroTabelaAnp) {
		return res.status(STATUS_DO_ERRO[erro.tipo] || 422).json({ message: erro.message, ...erro.detalhes });
	}
	console.error(`Tabela ANP: erro ao ${contexto}:`, erro);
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

/** GET /tabela_anp — listagem (texto, avancado, somente_total, colunas, ordem, offset, limit). */
module.exports.index = comPermissao(PERMISSAO.consultar, 'carregar a tabela ANP',
	async (req, res) => res.json(await tabela.listar(req.query, { permitido: await filtrosAnp.permitido(req) })));

/** GET /tabela_anp/filtros — catálogo do filtro avançado da listagem. */
module.exports.filtros = (req, res) => filtrosAnp.catalogo(req, res);

module.exports.read = comPermissao(PERMISSAO.consultar, 'carregar o item da tabela ANP',
	async (req, res) => res.json(await tabela.ler(Number(helper.verificarDecodificarPk(req.params.id)) || 0)));

module.exports.create = comPermissao(PERMISSAO.novo, 'cadastrar o item da tabela ANP', async (req, res) => {
	const item = await tabela.incluir(req.body);
	await auditoria.registrar(req, { ...LOG, registroId: item.id, acao: 'I', depois: paraLog(item), descricao: titulo(item) });
	res.status(201).json(item);
});

module.exports.update = comPermissao(PERMISSAO.alterar, 'alterar o item da tabela ANP', async (req, res) => {
	const { antes, depois } = await tabela.alterar(req.params.id, req.body);
	await auditoria.registrar(req, { ...LOG, registroId: depois.id, acao: 'A', antes: paraLog(antes), depois: paraLog(depois), descricao: titulo(depois) });
	res.json(depois);
});

/** DELETE /tabela_anp/:id — um ou vários IDs separados por vírgula, tudo ou nada (409 com os que estão em uso). */
module.exports.delete = comPermissao(PERMISSAO.excluir, 'excluir o(s) item(ns) da tabela ANP', async (req, res) => {
	const excluidos = await tabela.excluir(req.params.id);
	for (const item of excluidos) {
		await auditoria.registrar(req, { ...LOG, registroId: item.id, acao: 'E', antes: paraLog(item), descricao: titulo(item) });
	}
	res.json({ message: excluidos.length === 1 ? `Item ${titulo(excluidos[0])} excluído da tabela ANP.` : `${excluidos.length} itens excluídos da tabela ANP.` });
});

module.exports.PERMISSAO = PERMISSAO;
