const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const dre = require('../../services/contabil/dre');

/*
 * Contábil > DRE contábil: só a parte HTTP (permissão, resposta e auditoria). O cálculo e as linhas ficam em
 * services/contabil/dre.js. Permissões (167 - Relatório Balancete): 167.05 emite e exporta; 167.06 configura as linhas.
 */

const CAMINHO = 'Módulo Parâmetros e Configurações &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Contábil e Escrita &gt; Contábil &gt; 167 - Relatório Balancete';
const PERMISSAO = {
	relatorio: { codigos: ['167.05'], caminho: `${CAMINHO} &gt; Marcar DRE contábil (167.05)`, acao: 'emitir o DRE contábil' },
	configurar: { codigos: ['167.06'], caminho: `${CAMINHO} &gt; Marcar Configurar o DRE contábil (167.06)`, acao: 'configurar as linhas do DRE contábil' },
	consultarLinhas: { codigos: ['167.05', '167.06'], caminho: `${CAMINHO} &gt; Marcar DRE contábil (167.05) ou Configurar o DRE contábil (167.06)`, acao: 'ver as linhas do DRE contábil' },
};
const STATUS_DO_ERRO = { invalido: 422, nao_encontrado: 404, em_uso: 409 };
const LOG = { tabela: 'contabil_dre_linha', entidade: 'Linha do DRE contábil', rotulos: { ordem: 'Ordem', tipo: 'Tipo', nome: 'Nome', contas: 'Contas' } };

const rota = (permissao, contexto, acao) => async function (req, res) {
	try {
		let pode = false;
		for (const codigo of permissao.codigos) pode = pode || await helper.verificarPermissao(codigo, req.userId);
		if (!pode) {
			return res.status(403).json({
				message: `Você não tem permissão para ${permissao.acao}.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${permissao.caminho}</small>`,
				permissao: permissao.codigos[0],
			});
		}
		return await acao(req, res);
	} catch (erro) {
		if (erro instanceof dre.ErroLote) return res.status(STATUS_DO_ERRO[erro.tipo] || 422).json({ message: erro.message, ...(erro.detalhes || {}) });
		console.error(`DRE contábil: erro ao ${contexto}:`, erro);
		return res.status(500).json({ message: `Erro ao ${contexto}.` });
	}
};
const registrar = (req, linha, dados) => auditoria.registrar(req, { ...LOG, registroId: linha.id, descricao: linha.nome, ...dados });

module.exports.index = rota(PERMISSAO.relatorio, 'montar o DRE contábil', async (req, res) => res.json(await dre.consultarDre(req, req.query)));
module.exports.opcoes = rota(PERMISSAO.relatorio, 'carregar as opções do DRE contábil', async (req, res) => res.json(await dre.opcoes(req)));
module.exports.linhas = rota(PERMISSAO.consultarLinhas, 'carregar as linhas do DRE', async (req, res) => res.json(await dre.listarLinhas()));

module.exports.incluir = rota(PERMISSAO.configurar, 'incluir a linha do DRE', async (req, res) => {
	const linha = await dre.incluirLinha(req.body);
	await registrar(req, linha, { acao: 'I', depois: dre.paraLog(linha) });
	return res.status(201).json(linha);
});

module.exports.modelo = rota(PERMISSAO.configurar, 'criar as linhas do modelo', async (req, res) => {
	const linhas = await dre.criarModelo();
	for (const l of linhas) await registrar(req, l, { acao: 'I', depois: dre.paraLog(l) });
	return res.status(201).json({ message: `${linhas.length} linhas criadas. Agora ligue as contas do plano a cada linha.`, linhas: linhas.length });
});

module.exports.alterar = rota(PERMISSAO.configurar, 'alterar a linha do DRE', async (req, res) => {
	const { antes, depois } = await dre.alterarLinha(req.params.id, req.body);
	await registrar(req, depois, { acao: 'A', antes: dre.paraLog(antes), depois: dre.paraLog(depois) });
	return res.json(depois);
});

module.exports.excluir = rota(PERMISSAO.configurar, 'excluir a linha do DRE', async (req, res) => {
	const linha = await dre.excluirLinha(req.params.id);
	await registrar(req, linha, { acao: 'E', antes: dre.paraLog(linha) });
	return res.json({ message: `Linha "${linha.nome}" excluída.` });
});

module.exports.ordenar = rota(PERMISSAO.configurar, 'mudar a ordem das linhas', async (req, res) => {
	const mudaram = await dre.ordenarLinhas(req.body);
	for (const l of mudaram) await registrar(req, l, { acao: 'A', antes: { ordem: l.antes }, depois: { ordem: l.depois } });
	return res.json({ message: mudaram.length ? 'Ordem das linhas gravada.' : 'A ordem não mudou.', alterados: mudaram.length });
});
