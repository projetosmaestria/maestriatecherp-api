const helper = require('../../utils/helper.util');
const colunasGrid = require('../../utils/colunas_grid');
const { ErroFiltro, catalogoPublico } = require('../../utils/filtro_avancado');
const { ErroBaixa } = require('../../services/financeiro/baixa/banco');

/*
 * Parte HTTP comum das telas da Editora que não são cadastros simples (parâmetros, direitos autorais, contratos e
 * relatórios): confere a permissão, executa e transforma o erro de regra na resposta. Uso:
 *
 *   const rota = criarRota('Apuração de direitos autorais');
 *   module.exports.index = rota(PERMISSOES.consultar, 'carregar as apurações', async (req, res) => res.json(...));
 */

const CAMINHO = 'Cadastros &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso';

/** Permissão { codigo, acao, orientacao } de um item da árvore (`caminho`: aba e grupos até o item). */
const permissao = (codigo, funcao, acao, caminho) => ({
	codigo, acao, orientacao: `<b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHO} &gt; ${caminho} &gt; Marcar ${funcao} (${codigo})</small>`,
});

const negar = (res, p) => res.status(403).json({ message: `Você não tem permissão para ${p.acao}.<br><br>${p.orientacao}`, permissao: p.codigo });

const pode = (req, p) => helper.verificarPermissao(p.codigo, req.userId);

function responderErro(res, erro, tela, contexto) {
	if (erro instanceof ErroBaixa) {
		const lista = Array.isArray(erro.detalhes);
		return res.status(erro.status).json({ message: erro.message, erros: lista ? erro.detalhes : [erro.message], ...(lista ? {} : erro.detalhes) });
	}
	if (erro instanceof ErroFiltro) return res.status(422).json({ message: erro.message, erros: [erro.message] });
	console.error(`Editora (${tela}): erro ao ${contexto}:`, erro);
	return res.status(500).json({ message: `Não foi possível ${contexto} agora.` });
}

/** `exigidas`: uma permissão ou uma lista (todas). */
const criarRota = (tela) => (exigidas, contexto, executar) => async (req, res) => {
	try {
		for (const p of [].concat(exigidas)) if (!await pode(req, p)) return negar(res, p);
		return await executar(req, res);
	} catch (erro) {
		return responderErro(res, erro, tela, contexto);
	}
};

const codigoDe = (v) => Number(helper.verificarDecodificarPk(String(v ?? '').trim())) || 0;

/** Códigos separados por vírgula na URL. */
const codigosDe = (v) => [...new Set(String(v ?? '').split(',').map(codigoDe).filter(Boolean))];

/** Colunas do catálogo pedidas pela tela que têm SQL próprio (as outras já vêm no registro). */
function extrasDe(req, servico) {
	const catalogo = servico.colunas();
	const pedidas = req.query.colunas ? colunasGrid.colunasValidas(catalogo, req.query.colunas) : colunasGrid.colunasPadrao(catalogo);
	return pedidas.filter((c) => catalogo[c].sql);
}

/** Catálogo do filtro avançado de um serviço, com as opções dos campos de lista. */
async function filtrosDe(servico) {
	const opcoes = await servico.opcoes();
	return { campos: catalogoPublico(servico.campos()).map((c) => (opcoes[c.campo] ? { ...c, opcoes: opcoes[c.campo] } : c)), atalhos: servico.ATALHOS };
}

module.exports = { criarRota, permissao, negar, pode, codigoDe, codigosDe, extrasDe, filtrosDe };
