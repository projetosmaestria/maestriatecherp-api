const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const resumo = require('../../services/contabil/resumo_balancete');

/*
 * Contábil > Resumo do balancete: só a parte HTTP (permissão, resposta e auditoria). O cálculo e os blocos ficam em
 * services/contabil/resumo_balancete.js.
 *
 * Permissões (o desktop não conferia nenhuma): 167.02 (Resumo do balancete) emite o resumo e exporta; 167.03
 * (Configurar o resumo) inclui, altera, ordena e exclui os blocos. A lista dos blocos abre com qualquer uma das duas.
 */

const CAMINHO = 'Módulo Parâmetros e Configurações &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Contábil e Escrita &gt; Contábil &gt; 167 - Relatório Balancete';
const PERMISSAO = {
	resumo: { codigos: ['167.02'], caminho: `${CAMINHO} &gt; Marcar Resumo do balancete (167.02)`, acao: 'emitir o resumo do balancete' },
	configurar: { codigos: ['167.03'], caminho: `${CAMINHO} &gt; Marcar Configurar o resumo (167.03)`, acao: 'configurar os blocos do resumo do balancete' },
	consultarBlocos: { codigos: ['167.02', '167.03'], caminho: `${CAMINHO} &gt; Marcar Resumo do balancete (167.02) ou Configurar o resumo (167.03)`, acao: 'ver os blocos do resumo do balancete' },
};
const STATUS_DO_ERRO = { invalido: 422, nao_encontrado: 404 };

// Auditoria (xlog.log_alteracao): nomes dos campos como aparecem na tela
const LOG = {
	tabela: 'resumo_contabil',
	entidade: 'Bloco do resumo do balancete',
	rotulos: { nome: 'Nome do bloco', ordem: 'Ordem', operacao: 'No resultado', diferenca: 'Linha de diferença depois do bloco', contas: 'Contas' },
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
	if (erro instanceof resumo.ErroLote) {
		return res.status(STATUS_DO_ERRO[erro.tipo] || 422).json({ message: erro.message, ...(erro.detalhes || {}) });
	}
	console.error(`Resumo do balancete: erro ao ${contexto}:`, erro);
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

/** GET /contabil_resumo_balancete — o resumo (modo, exercicio, mes, filiais). */
module.exports.index = rota(PERMISSAO.resumo, 'montar o resumo do balancete', async (req, res) => res.json(await resumo.consultarResumo(req, req.query)));

/** GET /contabil_resumo_balancete/opcoes — empresas liberadas, competência inicial e se há blocos. */
module.exports.opcoes = rota(PERMISSAO.resumo, 'carregar as opções do resumo do balancete', async (req, res) => res.json(await resumo.opcoes(req)));

/** GET /contabil_resumo_balancete/blocos — os blocos com as contas. */
module.exports.blocos = rota(PERMISSAO.consultarBlocos, 'carregar os blocos do resumo', async (req, res) => res.json(await resumo.listarBlocos()));

/** GET /contabil_resumo_balancete/blocos/:id — um bloco. */
module.exports.bloco = rota(PERMISSAO.consultarBlocos, 'carregar o bloco do resumo', async (req, res) => {
	const [bloco] = await resumo.lerBlocos({ id: Number(req.params.id) || -1 });
	if (!bloco) return res.status(404).json({ message: 'Bloco do resumo não encontrado.' });
	return res.json(bloco);
});

module.exports.incluir = rota(PERMISSAO.configurar, 'incluir o bloco do resumo', async (req, res) => {
	const bloco = await resumo.incluirBloco(req.body);
	await auditoria.registrar(req, { ...LOG, registroId: bloco.id, acao: 'I', depois: resumo.paraLog(bloco), descricao: bloco.nome });
	res.status(201).json(bloco);
});

module.exports.alterar = rota(PERMISSAO.configurar, 'alterar o bloco do resumo', async (req, res) => {
	const { antes, depois } = await resumo.alterarBloco(req.params.id, req.body);
	await auditoria.registrar(req, { ...LOG, registroId: depois.id, acao: 'A', antes: resumo.paraLog(antes), depois: resumo.paraLog(depois), descricao: depois.nome });
	res.json(depois);
});

module.exports.excluir = rota(PERMISSAO.configurar, 'excluir o bloco do resumo', async (req, res) => {
	const bloco = await resumo.excluirBloco(req.params.id);
	await auditoria.registrar(req, { ...LOG, registroId: bloco.id, acao: 'E', antes: resumo.paraLog(bloco), descricao: bloco.nome });
	res.json({ message: `Bloco "${bloco.nome}" excluído.` });
});

module.exports.ordenar = rota(PERMISSAO.configurar, 'mudar a ordem dos blocos', async (req, res) => {
	const mudaram = await resumo.ordenarBlocos(req.body);
	for (const b of mudaram) {
		await auditoria.registrar(req, { ...LOG, registroId: b.id, acao: 'A', antes: { ordem: b.antes }, depois: { ordem: b.depois }, descricao: b.nome });
	}
	res.json({ message: mudaram.length ? 'Ordem dos blocos gravada.' : 'A ordem não mudou.', alterados: mudaram.length });
});
