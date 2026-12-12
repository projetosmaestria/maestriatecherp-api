const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const demonstrativo = require('../../services/contabil/demonstrativo_anual');

/*
 * Contábil > Demonstrativo anual: só a parte HTTP (permissão, resposta e auditoria). O cálculo e as linhas ficam em
 * services/contabil/demonstrativo_anual.js.
 *
 * Permissões (item 169 - Previsão e Realização de receitas e despesas, como no menu do desktop): 169.02 (Relatórios)
 * emite o demonstrativo e exporta; 169.03 (Configurar o demonstrativo anual) inclui, altera, ordena e exclui as
 * linhas. A lista das linhas abre com qualquer uma das duas.
 */

const CAMINHO = 'Módulo Parâmetros e Configurações &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Contábil e Escrita &gt; Contábil &gt; 169 - Previsão e Realização de receitas e despesas';
const PERMISSAO = {
	relatorio: { codigos: ['169.02'], caminho: `${CAMINHO} &gt; Marcar Relatórios (169.02)`, acao: 'emitir o demonstrativo anual' },
	configurar: { codigos: ['169.03'], caminho: `${CAMINHO} &gt; Marcar Configurar o demonstrativo anual (169.03)`, acao: 'configurar as linhas do demonstrativo anual' },
	consultarLinhas: { codigos: ['169.02', '169.03'], caminho: `${CAMINHO} &gt; Marcar Relatórios (169.02) ou Configurar o demonstrativo anual (169.03)`, acao: 'ver as linhas do demonstrativo anual' },
};
const STATUS_DO_ERRO = { invalido: 422, nao_encontrado: 404 };

// Auditoria (xlog.log_alteracao): nomes dos campos como aparecem na tela
const LOG = {
	tabela: 'contabil_demonstrativo_linha',
	entidade: 'Linha do demonstrativo anual',
	rotulos: { ordem: 'Ordem', tipo: 'Tipo', nome: 'Nome', qtde_linhas: 'Linhas somadas no líquido', contas: 'Contas' },
};

/** 403 com o caminho da permissão; null quando o usuário pode fazer a ação. */
async function barrarSemPermissao(req, res, permissao) {
	for (const codigo of permissao.codigos) {
		if (await helper.verificarPermissao(codigo, req.userId)) return null;
	}
	return res.status(403).json({
		message: `Você não tem permissão para ${permissao.acao}.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${permissao.caminho}</small>`,
		permissao: permissao.codigos[0],
	});
}

function responderErro(res, erro, contexto) {
	if (erro instanceof demonstrativo.ErroLote) {
		return res.status(STATUS_DO_ERRO[erro.tipo] || 422).json({ message: erro.message, ...(erro.detalhes || {}) });
	}
	console.error(`Demonstrativo anual: erro ao ${contexto}:`, erro);
	return res.status(500).json({ message: `Erro ao ${contexto}.` });
}

const rota = (permissao, contexto, acao) => async function (req, res) {
	try {
		if (await barrarSemPermissao(req, res, permissao)) return;
		await acao(req, res);
	} catch (erro) {
		responderErro(res, erro, contexto);
	}
};

/** GET /contabil_demonstrativo_anual — o demonstrativo (filial, exercicio, mes, zeradas). */
module.exports.index = rota(PERMISSAO.relatorio, 'montar o demonstrativo anual', async (req, res) => res.json(await demonstrativo.consultarDemonstrativo(req, req.query)));

/** GET /contabil_demonstrativo_anual/opcoes — empresas liberadas, ano e mês iniciais e se há linhas. */
module.exports.opcoes = rota(PERMISSAO.relatorio, 'carregar as opções do demonstrativo anual', async (req, res) => res.json(await demonstrativo.opcoes(req)));

/** GET /contabil_demonstrativo_anual/mes_padrao — "até o mês" padrão da empresa no ano. */
module.exports.mesPadrao = rota(PERMISSAO.relatorio, 'carregar o mês inicial', async (req, res) => res.json(await demonstrativo.mesInicial(req, req.query)));

/** GET /contabil_demonstrativo_anual/linhas — as linhas com as contas. */
module.exports.linhas = rota(PERMISSAO.consultarLinhas, 'carregar as linhas do demonstrativo', async (req, res) => res.json(await demonstrativo.listarLinhas()));

/** GET /contabil_demonstrativo_anual/linhas/:id — uma linha. */
module.exports.linha = rota(PERMISSAO.consultarLinhas, 'carregar a linha do demonstrativo', async (req, res) => {
	const [linha] = await demonstrativo.lerLinhas({ id: Number(req.params.id) || -1 });
	if (!linha) return res.status(404).json({ message: 'Linha do demonstrativo não encontrada.' });
	return res.json(linha);
});

module.exports.incluir = rota(PERMISSAO.configurar, 'incluir a linha do demonstrativo', async (req, res) => {
	const linha = await demonstrativo.incluirLinha(req.body);
	await auditoria.registrar(req, { ...LOG, registroId: linha.id, acao: 'I', depois: demonstrativo.paraLog(linha), descricao: linha.nome_exibido });
	res.status(201).json(linha);
});

module.exports.alterar = rota(PERMISSAO.configurar, 'alterar a linha do demonstrativo', async (req, res) => {
	const { antes, depois } = await demonstrativo.alterarLinha(req.params.id, req.body);
	await auditoria.registrar(req, { ...LOG, registroId: depois.id, acao: 'A', antes: demonstrativo.paraLog(antes), depois: demonstrativo.paraLog(depois), descricao: depois.nome_exibido });
	res.json(depois);
});

module.exports.excluir = rota(PERMISSAO.configurar, 'excluir a linha do demonstrativo', async (req, res) => {
	const linha = await demonstrativo.excluirLinha(req.params.id);
	await auditoria.registrar(req, { ...LOG, registroId: linha.id, acao: 'E', antes: demonstrativo.paraLog(linha), descricao: linha.nome_exibido });
	res.json({ message: `Linha "${linha.nome_exibido}" excluída.` });
});

module.exports.ordenar = rota(PERMISSAO.configurar, 'mudar a ordem das linhas', async (req, res) => {
	const mudaram = await demonstrativo.ordenarLinhas(req.body);
	for (const l of mudaram) {
		await auditoria.registrar(req, { ...LOG, registroId: l.id, acao: 'A', antes: { ordem: l.antes }, depois: { ordem: l.depois }, descricao: l.nome });
	}
	res.json({ message: mudaram.length ? 'Ordem das linhas gravada.' : 'A ordem não mudou.', alterados: mudaram.length });
});
