const helper = require('../../utils/helper.util');
const filiais = require('../../utils/filiais_usuario');
const servico = require('../../services/compras/cruzamento_frete');

/*
 * Compras > Arquivos transportadora > Relatório cruzamento de frete (desktop u_relatorioCruzamentoFrete.pas +
 * relatorioCruzamentoFrete.fr3). Só HTTP aqui; consulta em services/compras/cruzamento_frete.js e decisões em
 * docs/cruzamento_frete/01_levantamento.md.
 *
 *   GET /cruzamento_frete              data_inicial e data_final (obrigatórias, AAAA-MM-DD), empresa, transportadora,
 *                                      vendedor, incluir (códigos de notas avulsas), notas (só estes códigos: impressão
 *                                      das selecionadas; dispensa o período), offset, limit (-1 = todas)
 *   GET /cruzamento_frete/nota/:codigo nota avulsa (botão "Incluir nota"), mesmo cancelada (com o aviso)
 *   GET /cruzamento_frete/opcoes       empresas liberadas ao usuário
 *
 * Só leitura. O desktop não pede permissão nesta tela: usa a 486.04 (Arquivo OCORREN > Relatórios), do mesmo grupo
 * "Arquivos Transportadora", como fizemos no relatório de comissão sobre montagem. Só notas das empresas liberadas.
 */

const PERMISSAO = '486.04';
const CAMINHO = 'Cadastros &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Venda e Faturamento &gt; Compra &gt; Arquivos Transportadora &gt; 486 - Arquivo OCORREN &gt; Marcar Relatórios (486.04)';
const LIMITE_PAGINA = 500;
// Quantas notas avulsas ou selecionadas cabem num pedido (a URL da impressão leva a lista)
const LIMITE_LISTA = 2000;

class ErroFiltro extends Error {
	constructor(message, status = 422) { super(message); this.status = status; }
}

async function exigirPermissao(req, res) {
	if (await helper.verificarPermissao(PERMISSAO, req.userId)) return true;
	res.status(403).json({
		message: `Você não tem permissão para emitir o relatório de cruzamento de frete.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHO}</small>`,
		permissao: PERMISSAO,
	});
	return false;
}

const dataIso = (v) => {
	const t = String(v ?? '').trim();
	return /^\d{4}-\d{2}-\d{2}$/.test(t) && !Number.isNaN(Date.parse(`${t}T00:00:00Z`)) && new Date(`${t}T00:00:00Z`).toISOString().slice(0, 10) === t ? t : '';
};
// Código como as buscas do front devolvem (codificado quando a empresa usa COD_HASHED)
const codigo = (v) => {
	const t = String(v ?? '').trim();
	if (!t) return 0;
	const n = Number(helper.verificarDecodificarPk(t));
	return Number.isInteger(n) && n > 0 ? n : 0;
};
function lista(v, nome) {
	const itens = [...new Set(String(v ?? '').split(',').map(codigo).filter(Boolean))];
	if (itens.length > LIMITE_LISTA) throw new ErroFiltro(`Escolha no máximo ${LIMITE_LISTA.toLocaleString('pt-BR')} ${nome}.`);
	return itens;
}

/** Filtros validados. Sem `notas`, o período é obrigatório (como o botão Filtrar do desktop). */
function lerFiltros(q = {}) {
	const f = {
		data_inicial: dataIso(q.data_inicial),
		data_final: dataIso(q.data_final),
		empresa: /^\d{1,5}$/.test(String(q.empresa ?? '').trim()) ? parseInt(q.empresa, 10) : 0,
		transportadora: codigo(q.transportadora),
		vendedor: codigo(q.vendedor),
		incluir: lista(q.incluir, 'notas incluídas'),
		notas: lista(q.notas, 'notas selecionadas'),
	};
	if (!f.notas.length) {
		if (!f.data_inicial || !f.data_final) throw new ErroFiltro('Informe a data inicial e a data final da emissão.');
		if (f.data_inicial > f.data_final) throw new ErroFiltro('A data inicial não pode ser depois da data final.');
	}
	return f;
}

function lerPaginacao(q = {}) {
	const pedido = q.limit === undefined ? 50 : parseInt(q.limit, 10);
	const limit = Number.isFinite(pedido) && pedido > 0 ? Math.min(pedido, LIMITE_PAGINA) : -1;
	return { limit, offset: limit > 0 ? Math.max(parseInt(q.offset, 10) || 0, 0) : 0 };
}

async function responder(res, rotina, padrao) {
	try {
		await rotina();
	} catch (erro) {
		if (erro instanceof ErroFiltro) return res.status(erro.status).json({ message: erro.message });
		console.error(padrao, erro);
		return res.status(500).json({ message: padrao });
	}
	return undefined;
}

/** GET /cruzamento_frete */
async function index(req, res) {
	await responder(res, async () => {
		if (!(await exigirPermissao(req, res))) return;
		const f = lerFiltros(req.query);
		if (f.empresa && !(await filiais.liberada(req, f.empresa))) {
			throw new ErroFiltro('Esta empresa não está liberada para você (Cadastros > Colaboradores > Liberação de filial).', 403);
		}
		f.condicaoVisivel = await filiais.condicao(req, 'nf.FILIAL');
		const pagina = lerPaginacao(req.query);
		const [totais, data] = await Promise.all([servico.totalizar(f), servico.listar(f, pagina)]);
		res.json({ total: totais.notas, data, totais });
	}, 'Não foi possível montar o relatório de cruzamento de frete agora. Tente novamente.');
}

/** GET /cruzamento_frete/nota/:codigo */
async function nota(req, res) {
	await responder(res, async () => {
		if (!(await exigirPermissao(req, res))) return;
		const cod = codigo(req.params.codigo);
		if (!cod) throw new ErroFiltro('Informe o código da nota.');
		const n = await servico.nota(cod, await filiais.condicao(req, 'nf.FILIAL'));
		if (!n) {
			res.status(404).json({ message: 'Nota não encontrada, sem valor de frete ou de empresa não liberada para você.' });
			return;
		}
		res.json({ data: n, aviso: n.cancelada ? 'Atenção: nota cancelada ou rejeitada.' : '' });
	}, 'Não foi possível buscar a nota agora. Tente novamente.');
}

/** GET /cruzamento_frete/opcoes */
async function opcoes(req, res) {
	await responder(res, async () => {
		if (!(await exigirPermissao(req, res))) return;
		res.json({ empresas: await servico.empresas(await filiais.condicao(req, 'e.FILIAL')), limite_lista: LIMITE_LISTA });
	}, 'Não foi possível carregar as opções da tela.');
}

module.exports = { index, nota, opcoes, lerFiltros, lerPaginacao, ErroFiltro, PERMISSAO, LIMITE_LISTA };
