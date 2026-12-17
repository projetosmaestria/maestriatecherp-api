const helper = require('./helper.util');

/*
 * Leitura e validação dos filtros comuns aos relatórios de estoque (Extrato de produtos, Movimentação de produtos e
 * Movimentação por intervalo): datas, códigos das buscas, opções, transação, subgrupo, paginação e a resposta de erro.
 */

/** Erro de filtro: vira a resposta HTTP com o status (422 por padrão) e a mensagem ou o corpo informado. */
class ErroFiltro extends Error {
	constructor(message, status = 422, corpo = null) {
		super(message);
		this.status = status;
		this.corpo = corpo;
	}
}

const inteiro = (v) => (/^\d+$/.test(String(v ?? '').trim()) ? parseInt(v, 10) : 0);
const simNao = (v) => ['S', '1', 'TRUE'].includes(String(v ?? '').trim().toUpperCase());

/** Data AAAA-MM-DD que existe no calendário (2026-02-30 não vale); senão ''. */
function dataIso(v) {
	const t = String(v ?? '').trim();
	if (!/^\d{4}-\d{2}-\d{2}$/.test(t)) return '';
	const d = new Date(`${t}T00:00:00Z`);
	return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === t ? t : '';
}

/** Código como as buscas do front devolvem (codificado quando a empresa usa COD_HASHED); 0 se vazio ou inválido. */
function codigo(v) {
	const t = String(v ?? '').trim();
	if (!t) return 0;
	const n = Number(helper.verificarDecodificarPk(t));
	return Number.isInteger(n) && n > 0 ? n : 0;
}

/** Uma das chaves de `lista` (vazio = padrão); outro valor é erro. */
function opcao(v, lista, padrao) {
	const t = String(v ?? '').trim().toLowerCase();
	if (!t) return padrao;
	if (!lista[t]) throw new ErroFiltro(`Valor inválido: ${t}. Use ${Object.keys(lista).join(', ')}.`);
	return t;
}

/** Transação "filial:codigo" (as transações são por empresa); null se vazio. */
function lerTransacao(v) {
	const t = String(v ?? '').trim();
	if (!t) return null;
	const r = /^(\d+):(\d+)$/.exec(t);
	if (!r) throw new ErroFiltro('Transação inválida: use filial:código.');
	return { filial: parseInt(r[1], 10), codigo: parseInt(r[2], 10) };
}

/** Lista de transações "filial:codigo,filial:codigo" (ou array). */
function lerTransacoes(v) {
	const itens = (Array.isArray(v) ? v : String(v ?? '').split(',')).map((t) => String(t).trim()).filter(Boolean);
	return itens.map(lerTransacao);
}

/** Subgrupo como as listas mandam ("grupo:subgrupo") ou só o código, junto do grupo. */
function lerSubgrupo(v, grupo) {
	const t = String(v ?? '').trim();
	if (!t) return { grupo, subgrupo: 0 };
	const r = /^(\d+):(\d+)$/.exec(t);
	if (r) return { grupo: parseInt(r[1], 10), subgrupo: parseInt(r[2], 10) };
	if (!inteiro(t)) throw new ErroFiltro('Subgrupo inválido.');
	return { grupo, subgrupo: inteiro(t) };
}

/** offset e limit da página (até `maximo`); limit ausente = 50, limit ≤ 0 = todos (exportação). */
function lerPaginacao(q = {}, maximo = 200) {
	const pedido = q.limit === undefined ? 50 : parseInt(q.limit, 10);
	const limit = Number.isFinite(pedido) && pedido > 0 ? Math.min(pedido, maximo) : -1;
	return { limit, offset: limit > 0 ? Math.max(parseInt(q.offset, 10) || 0, 0) : 0 };
}

/** Roda a rotina da rota: ErroFiltro vira a resposta dele, o resto 500 com a mensagem padrão (e o log). */
async function responder(res, rotina, padrao) {
	try {
		await rotina();
	} catch (erro) {
		if (erro instanceof ErroFiltro) return res.status(erro.status).json(erro.corpo || { message: erro.message, erros: [erro.message] });
		console.error(padrao, erro);
		return res.status(500).json({ message: padrao });
	}
	return undefined;
}

/** Hoje em AAAA-MM-DD no fuso de Brasília. */
const hoje = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'America/Sao_Paulo' });

/** Lista {valor, texto} de um objeto chave → texto (ou chave → { texto }). */
const paraLista = (objeto) => Object.entries(objeto).map(([valor, v]) => ({ valor, texto: typeof v === 'string' ? v : v.texto }));

module.exports = {
	ErroFiltro, inteiro, simNao, dataIso, codigo, opcao, lerTransacao, lerTransacoes, lerSubgrupo, lerPaginacao, responder, hoje, paraLista,
};
