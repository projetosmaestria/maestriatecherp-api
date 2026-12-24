const helper = require('../../utils/helper.util');
const servico = require('../../services/estoque/relatorio_transferencias');
const filiais = require('../../utils/filiais_usuario');
const requisicoes = require('./requisicoes');

/*
 * Compras e Estoque > Estoque > Relatório de transferências (desktop VENDAS/RelMvtoInterno.pas). Só HTTP aqui; consulta
 * em services/estoque/relatorio_transferencias.js e decisões em docs/relatorio_transferencias/01_levantamento.md.
 *
 *   GET /relatorio_transferencias          data_inicial e data_final (AAAA-MM-DD), tipo (T | Q | todos;
 *                                          padrão T), situacao (lista A,R,E,C,X), requerente, origem, destino,
 *                                          centro_custo, producao (código da OP), com_producao=1 (só com OP), pedido;
 *                                          com producao ou pedido o período é opcional; produtos=1 (traz os produtos de cada movimentação),
 *                                          valor (nenhum | custo | preco), tabela (com valor=preco), offset, limit (-1 = todas)
 *   GET /relatorio_transferencias/opcoes   tipos, situações, setores (empresas liberadas), centros de custo, tabelas de preço
 *                                          do usuário e os valores que ele pode ver (a tela não depende da 053.01)
 *
 * Permissões do desktop: 052.01 (Movimentação interna > 052 - Relatório > Acessar) para emitir; 053.08 para ver o custo
 * médio e 053.09 para ver o preço de venda. Visibilidade das telas de Requisições e de Transferências (empresas liberadas).
 */

const PERMISSAO = '052.01';
const PERMISSAO_CUSTO = '053.08';
const PERMISSAO_PRECO = '053.09';
const CAMINHO = 'Cadastros &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Venda e Faturamento &gt; Estoque &gt; Movimentação interna';
const LIMITE_PAGINA = 500;
// Exportação (limit -1): acima disso pede um período menor
const LIMITE_EXPORTACAO = 20000;

class ErroFiltro extends Error {
	constructor(message, status = 422) { super(message); this.status = status; }
}

const semPermissao = (o_que, permissao, item) => ({
	message: `Você não tem permissão para ${o_que}.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHO} &gt; ${item} (${permissao})</small>`,
	permissao,
});

async function exigirPermissao(req, res) {
	if (await helper.verificarPermissao(PERMISSAO, req.userId)) return true;
	res.status(403).json(semPermissao('emitir o relatório de transferências', PERMISSAO, '052 - Relatório &gt; Acessar'));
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

function lerTipos(v) {
	const t = String(v ?? 'T').trim().toUpperCase();
	if (t === 'TODOS') return Object.keys(servico.TIPOS);
	if (!servico.TIPOS[t]) throw new ErroFiltro('Tipo de movimento inválido: use T (transferências), Q (requisições) ou todos.');
	return [t];
}

/** Filtros validados. O período é obrigatório, menos com uma OP ou um pedido escolhido. */
function lerFiltros(q = {}) {
	const f = {
		data_inicial: dataIso(q.data_inicial),
		data_final: dataIso(q.data_final),
		tipos: lerTipos(q.tipo),
		situacoes: [...new Set(String(q.situacao ?? '').toUpperCase().split(',').map((s) => s.trim()).filter(Boolean))],
		requerente: codigo(q.requerente),
		origem: codigo(q.origem),
		destino: codigo(q.destino),
		centro_custo: codigo(q.centro_custo),
		producao: codigo(q.producao),
		com_producao: String(q.com_producao) === '1',
		pedido: codigo(q.pedido),
	};
	// Código ou data que não se lê não pode virar "sem filtro": o relatório sairia com movimentações que ninguém pediu
	for (const [campo, nome] of [['producao', 'Ordem de produção inválida'], ['pedido', 'Pedido inválido']]) {
		if (String(q[campo] ?? '').trim() && !f[campo]) throw new ErroFiltro(`${nome}: informe o número.`);
	}
	for (const [campo, nome] of [['data_inicial', 'inicial'], ['data_final', 'final']]) {
		if (String(q[campo] ?? '').trim() && !f[campo]) throw new ErroFiltro(`Data ${nome} inválida. Informe a data inicial e a data final do movimento.`);
	}
	if (!f.producao && !f.pedido && (!f.data_inicial || !f.data_final)) {
		throw new ErroFiltro('Informe a data inicial e a data final do movimento, ou escolha uma ordem de produção ou um pedido.');
	}
	if (f.data_inicial && f.data_final && f.data_inicial > f.data_final) throw new ErroFiltro('A data inicial não pode ser depois da data final.');
	const invalida = f.situacoes.find((s) => !servico.SITUACOES[s]);
	if (invalida) throw new ErroFiltro(`Situação inválida: ${invalida}.`);
	return f;
}

/** Valor pedido (nenhum, custo médio ou preço de uma tabela), conferido com as permissões e as tabelas do usuário. */
async function lerValor(req, q = {}) {
	const modo = String(q.valor ?? servico.VALORES.nenhum).trim().toLowerCase();
	if (!servico.VALORES[modo]) throw new ErroFiltro('Valor inválido: use nenhum, custo ou preco.');
	if (modo === servico.VALORES.custo && !(await helper.verificarPermissao(PERMISSAO_CUSTO, req.userId))) {
		throw Object.assign(new ErroFiltro('', 403), { corpo: semPermissao('ver o custo médio no relatório', PERMISSAO_CUSTO, '053 - Requisições e Transferências &gt; Visualizar relatório com o custo médio do produto') });
	}
	if (modo !== servico.VALORES.preco) return { modo };
	if (!(await helper.verificarPermissao(PERMISSAO_PRECO, req.userId))) {
		throw Object.assign(new ErroFiltro('', 403), { corpo: semPermissao('ver o preço de venda no relatório', PERMISSAO_PRECO, '053 - Requisições e Transferências &gt; Visualizar relatório com o preço de venda do produto') });
	}
	const tabela = parseInt(q.tabela, 10) || 0;
	if (!tabela) throw new ErroFiltro('Escolha a tabela de preços.');
	const tabelas = await servico.tabelasDePreco(req.userId, ehSupervisor(req));
	if (!tabelas.some((t) => t.codigo === tabela)) throw new ErroFiltro('Tabela de preços inativa ou não liberada para você.', 403);
	return { modo, tabela };
}

const ehSupervisor = (req) => !!(req.restrito || helper.ehSupervisor(req.supervisor));

function lerPaginacao(q = {}) {
	const pedido = q.limit === undefined ? 50 : parseInt(q.limit, 10);
	const limit = Number.isFinite(pedido) && pedido > 0 ? Math.min(pedido, LIMITE_PAGINA) : -1;
	return { limit, offset: limit > 0 ? Math.max(parseInt(q.offset, 10) || 0, 0) : 0 };
}

async function responder(res, rotina, padrao) {
	try {
		await rotina();
	} catch (erro) {
		if (erro instanceof ErroFiltro) return res.status(erro.status).json(erro.corpo || { message: erro.message });
		console.error(padrao, erro);
		return res.status(500).json({ message: padrao });
	}
	return undefined;
}

/** GET /relatorio_transferencias */
async function index(req, res) {
	await responder(res, async () => {
		if (!(await exigirPermissao(req, res))) return;
		const f = lerFiltros(req.query);
		const valor = await lerValor(req, req.query);
		f.condicaoVisivel = ` AND ${await requisicoes.condicaoVisivelDosDoisTipos(req)}`;
		const pagina = lerPaginacao(req.query);
		const totais = await servico.totalizar(f, valor);
		if (pagina.limit <= 0 && totais.movimentos > LIMITE_EXPORTACAO) {
			throw new ErroFiltro(`O filtro tem ${totais.movimentos.toLocaleString('pt-BR')} movimentações. Exporte no máximo ${LIMITE_EXPORTACAO.toLocaleString('pt-BR')}: escolha um período menor ou mais filtros.`);
		}
		let data = await servico.listar(f, pagina);
		if (String(req.query.produtos) === '1') data = await servico.comProdutos(data, valor);
		res.json({ total: totais.movimentos, data, totais, valor: valor.modo });
	}, 'Não foi possível montar o relatório de transferências agora. Tente novamente.');
}

/** GET /relatorio_transferencias/opcoes */
async function opcoes(req, res) {
	await responder(res, async () => {
		if (!(await exigirPermissao(req, res))) return;
		const [custo, preco, setores, centros] = await Promise.all([
			helper.verificarPermissao(PERMISSAO_CUSTO, req.userId),
			helper.verificarPermissao(PERMISSAO_PRECO, req.userId),
			filiais.condicao(req, 's.FILIAL').then((c) => servico.setores(c)),
			servico.centrosDeCusto(),
		]);
		res.json({
			tipos: Object.entries(servico.TIPOS).map(([cod, nome]) => ({ codigo: cod, nome })),
			situacoes: Object.entries(servico.SITUACOES).map(([cod, nome]) => ({ codigo: cod, nome })),
			setores,
			centros_custo: centros,
			pode_custo: !!custo,
			pode_preco: !!preco,
			tabelas: preco ? await servico.tabelasDePreco(req.userId, ehSupervisor(req)) : [],
			limite_exportacao: LIMITE_EXPORTACAO,
		});
	}, 'Não foi possível carregar as opções da tela.');
}

module.exports = { index, opcoes, lerFiltros, lerValor, lerPaginacao, ErroFiltro, PERMISSAO, LIMITE_EXPORTACAO };
