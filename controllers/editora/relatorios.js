const filiais = require('../../utils/filiais_usuario');
const contratos = require('../../services/editora/relatorios/contratos');
const exportacao = require('../../services/editora/relatorios/exportacao');
const { criarRota, permissao, pode } = require('./rota');

/*
 * Editora > Relatórios gerenciais: relatórios de contrato (017.08) e exportar contratos (017.64).
 * Sem 019.26 (relatório de outros vendedores) o usuário vê só os contratos dele. Sempre nas empresas liberadas.
 */

const CAMINHO = 'Aba Vendas &gt; 017 - Contratos/Orçamentos/O.S.';
const PERMISSOES = {
	contratos: permissao('017.08', 'Relatórios', 'emitir os relatórios de contratos', CAMINHO),
	exportar: permissao('017.64', 'Exportação Excel', 'exportar os contratos', CAMINHO),
};
const DE_OUTROS = { codigo: '019.26' };
const rota = criarRota('Relatórios gerenciais');

const proprioDe = async (req) => (await pode(req, DE_OUTROS) ? 0 : Number(req.userId) || -1);

/** Condição por empresa já resolvida, para aplicar em várias colunas. */
async function condicaoPorEmpresa(req) {
	const lista = await filiais.permitidas(req);
	if (lista === null) return () => '';
	return (coluna) => (lista.length ? ` AND ${coluna} IN (${lista.join(',')})` : ' AND 1 = 0');
}

module.exports.contratos = rota(PERMISSOES.contratos, 'emitir o relatório de contratos', async (req, res) => {
	res.json(await contratos.relatorio(req.query, { restricao: await filiais.condicao(req, 'a.FILIAL'), proprio: await proprioDe(req) }));
});
module.exports.contratosOpcoes = rota(PERMISSOES.contratos, 'carregar as opções do relatório', async (req, res) => {
	const opcoes = await contratos.opcoes(await filiais.condicao(req, 'e.FILIAL'));
	res.json({ ...opcoes, filial_inicial: await contratos.empresaInicial(opcoes.empresas), so_proprios: await proprioDe(req) ? 'S' : 'N' });
});

module.exports.exportar = rota(PERMISSOES.exportar, 'carregar os contratos para exportação', async (req, res) => {
	res.json(await exportacao.listar(req.query, { condicaoContrato: await filiais.condicao(req, 'a.FILIAL'), condicaoNota: await filiais.condicao(req, 'nf.FILIAL'), proprio: await proprioDe(req) }));
});
module.exports.exportarOpcoes = rota(PERMISSOES.exportar, 'carregar as opções da exportação', async (req, res) => {
	const { periodicos, status } = await contratos.opcoes(await filiais.condicao(req, 'e.FILIAL'));
	res.json({ periodicos, status, cursos: await exportacao.cursos(), colunas: exportacao.COLUNAS, so_proprios: await proprioDe(req) ? 'S' : 'N' });
});

