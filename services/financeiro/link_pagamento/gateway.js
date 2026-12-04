const fetch = require('node-fetch');
const b = require('../baixa/banco');
const { ErroLink, T, texto, n } = require('./comum');

/*
 * Consulta do link no gateway XKEY Pagamentos (Increazy), como TIntegracaoIncreazy.GetLink do desktop:
 *   POST {URLECOMMERCE}/exec/admin/invoices  { filters: { slug }, page: 1, perPage: 1 }
 *   headers: App = APP do link; api-key = WHITEHASH (principal.integracao_increazy da empresa do link)
 * A resposta traz items[] com status do link e payments[] (o último vale): status, method e details (installments, nsu, brand).
 *
 * Situação gravada: link CANCELED -> CANCELED; senão a situação do pagamento (payments.status); sem pagamento, a do link.
 * Método: PIX, CREDITCARD -> CREDITO, DEBITCARD -> DEBITO, BILLET -> BOLETO.
 * Diferenças em relação ao desktop (correções): grava pelo ID do link (o desktop atualizava por CT_RECEB_ID, o que mexia em
 * todos os links do mesmo título e, nos links de orçamento, em todos com título 0) e guarda o retorno do pagamento em
 * PAGAMENTO_JSON (coluna "para conferência" que o desktop não preenchia).
 */

const CAMINHO = '/exec/admin/invoices';
const TEMPO_LIMITE_MS = 20000;
const STATUS_VALIDOS = ['WAITING', 'SUCCESS', 'CANCELED'];
const METODO_DO_GATEWAY = { PIX: 'PIX', CREDITCARD: 'CREDITO', DEBITCARD: 'DEBITO', BILLET: 'BOLETO' };

/** Parâmetros do XKEY Pagamentos da empresa (o token fica nesta camada). */
async function parametros(empresaId) {
	const linhas = await b.consultar(`SELECT ID AS id, EMPRESA_ID AS empresa, TRIM(IFNULL(URLECOMMERCE, '')) AS url, TRIM(IFNULL(WHITEHASH, '')) AS hash,
			IFNULL(ATIVOECOMMERCE, 'N') AS ativo
		FROM ${b.PRI()}.integracao_increazy ORDER BY (EMPRESA_ID = :empresa) DESC, (ATIVOECOMMERCE = 'S') DESC, ID DESC LIMIT 1`, { empresa: n(empresaId) })
		.catch(() => []);
	const p = linhas[0];
	if (!p || (n(empresaId) > 0 && n(p.empresa) !== n(empresaId) && p.ativo !== 'S')) return null;
	return { ...p, url: texto(p.url).replace(/\/+$/, ''), hash: texto(p.hash) };
}

/** Lê o item do gateway (sem banco): situação, método, parcelas, NSU, bandeira e o retorno do pagamento. */
function interpretar(item) {
	const pagamentos = Array.isArray(item && item.payments) ? item.payments : [];
	const pagamento = pagamentos.length ? pagamentos[pagamentos.length - 1] || {} : {};
	const detalhes = pagamento.details || {};
	const statusLink = String((item && item.status) || '').toUpperCase();
	const statusPagamento = String(pagamento.status || '').toUpperCase();
	let status = statusLink === 'CANCELED' ? 'CANCELED' : statusPagamento || statusLink;
	if (!STATUS_VALIDOS.includes(status)) status = STATUS_VALIDOS.includes(statusLink) ? statusLink : 'WAITING';
	const bandeira = detalhes.brand || detalhes.card_brand || detalhes.flag || '';
	return {
		status,
		metodo: METODO_DO_GATEWAY[String(pagamento.method || '').toUpperCase()] || null,
		parcelas: n(detalhes.installments),
		nsu: String(detalhes.nsu || '').slice(0, 20),
		bandeira: String(bandeira).trim().slice(0, 30),
		pagamento: pagamentos.length ? JSON.stringify(pagamentos) : null,
		url: item && item.url ? String(item.url) : '',
	};
}

/**
 * Consulta o link no gateway e grava a situação no link (quando mudou). Devolve { status, anterior, mudou, metodo }.
 * Falha de comunicação: ErroLink 502 com a mensagem (o link não muda).
 */
async function consultar(link) {
	const p = await parametros(link.empresa_id);
	if (!p) throw new ErroLink(409, 'O MaestriaTech Pagamentos não está configurado para a empresa deste link (Integrações > MaestriaTech Pagamentos no MaestriaTech desktop).');
	if (!p.url) throw new ErroLink(409, 'A URL de integração do MaestriaTech Pagamentos (e-commerce) não está configurada.');
	if (!p.hash) throw new ErroLink(409, 'O acesso da API MaestriaTech Pagamentos (hash) não está configurado.');
	const controle = new AbortController();
	const tempo = setTimeout(() => controle.abort(), TEMPO_LIMITE_MS);
	let resposta;
	try {
		resposta = await fetch(`${p.url}${CAMINHO}`, {
			method: 'POST',
			headers: { 'Content-Type': 'application/json', Accept: 'application/json', App: link.app, 'api-key': p.hash },
			body: JSON.stringify({ filters: { slug: link.slug }, page: 1, perPage: 1 }),
			signal: controle.signal,
		});
	} catch (erro) {
		throw new ErroLink(502, `MaestriaTech Pagamentos indisponível: ${erro.name === 'AbortError' ? 'tempo esgotado' : (erro.code || erro.message)}`);
	} finally {
		clearTimeout(tempo);
	}
	const corpo = await resposta.text();
	let dados = null;
	try { dados = corpo ? JSON.parse(corpo) : null; } catch (e) { dados = null; }
	if (!resposta.ok) {
		const detalhe = (dados && (dados.message || dados.mensagem || dados.error)) || corpo.slice(0, 200);
		throw new ErroLink(502, `O MaestriaTech Pagamentos respondeu ${resposta.status}${detalhe ? `: ${detalhe}` : ''}`);
	}
	const itens = Array.isArray(dados && dados.items) ? dados.items : [];
	const item = itens.find((i) => String(i.slug || '') === link.slug) || itens[0];
	if (!item) throw new ErroLink(502, `O MaestriaTech Pagamentos não encontrou o link ${link.slug}.`);
	const lido = interpretar(item);
	const mudou = lido.status !== link.status;
	if (mudou || (lido.metodo && lido.metodo !== link.metodo)) {
		const sets = ['STATUS = :status', 'INSTALLMENTS = :parcelas', 'NSU = :nsu', 'BANDEIRA = :bandeira'];
		const repl = { status: lido.status, parcelas: lido.parcelas, nsu: lido.nsu, bandeira: lido.bandeira, id: link.id };
		if (lido.metodo) { sets.push('METODO = :metodo'); repl.metodo = lido.metodo; }
		if (lido.pagamento) { sets.push('PAGAMENTO_JSON = :json'); repl.json = lido.pagamento.slice(0, 60000); }
		await b.executar(`UPDATE ${T.link()} SET ${sets.join(', ')} WHERE ID = :id`, repl);
	}
	return { status: lido.status, anterior: link.status, mudou, metodo: lido.metodo || link.metodo, parcelas_pagas: lido.parcelas, nsu: lido.nsu, bandeira: lido.bandeira };
}

module.exports = { consultar, interpretar, parametros };
