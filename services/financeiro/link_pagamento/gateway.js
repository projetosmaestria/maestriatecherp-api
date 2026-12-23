const fetch = require('node-fetch');
const b = require('../baixa/banco');
const { ErroLink, T, texto, n, temColuna } = require('./comum');

/*
 * Gateway XKEY Pagamentos (Increazy): criação e consulta do link.
 *
 * Criação, como TIntegracaoIncreazy.RequestLink do desktop:
 *   POST {URLECOMMERCE}/exec/invoice/create   header api-key = TOKENECOMMERCE
 * O corpo é o mesmo do desktop (montarCorpo), inclusive o valor do título como preço do item E como freight_value.
 *
 * Consulta, como TIntegracaoIncreazy.GetLink:
 *   POST {URLECOMMERCE}/exec/admin/invoices  { filters: { slug }, page: 1, perPage: 1 }
 *   headers: App = APP do link; api-key = WHITEHASH (principal.integracao_increazy da empresa do link)
 * A resposta traz items[] com status do link e payments[] (o último vale): status, method e details (installments, nsu, brand).
 *
 * Situação gravada: link CANCELED -> CANCELED; senão a situação do pagamento (payments.status); sem pagamento, a do link.
 * Método: PIX, CREDITCARD -> CREDITO, DEBITCARD -> DEBITO, BILLET -> BOLETO.
 * Diferenças em relação ao desktop (correções): grava pelo ID do link (o desktop atualizava por CT_RECEB_ID, o que mexia em
 * todos os links do mesmo título e, nos links de orçamento, em todos com título 0) e guarda o retorno do pagamento em
 * PAGAMENTO_JSON (coluna "para conferência" que o desktop não preenchia), só na base que tem a coluna.
 */

const CAMINHO = '/exec/admin/invoices';
const CAMINHO_CRIAR = '/exec/invoice/create';
const TEMPO_LIMITE_MS = 20000;
const STATUS_VALIDOS = ['WAITING', 'SUCCESS', 'CANCELED'];
const METODO_DO_GATEWAY = { PIX: 'PIX', CREDITCARD: 'CREDITO', DEBITCARD: 'DEBITO', BILLET: 'BOLETO' };

/**
 * Parâmetros do XKEY Pagamentos da empresa (o token e o hash ficam nesta camada). A integração vale por empresa: sem
 * configuração própria não usa a de outra. Só o link sem empresa (título ou orçamento excluído) usa a primeira ativa.
 */
async function parametros(empresaId) {
	const empresa = n(empresaId);
	const linhas = await b.consultar(`SELECT ID AS id, EMPRESA_ID AS empresa, TRIM(IFNULL(URLECOMMERCE, '')) AS url, TRIM(IFNULL(TOKENECOMMERCE, '')) AS token,
			TRIM(IFNULL(WHITEHASH, '')) AS hash, IFNULL(ATIVOECOMMERCE, 'N') AS ativo, IFNULL(CARTA_COBRANCA_ID, 0) AS carta,
			IFNULL(TIPO_RECEBIMENTO_CREDITO_ORCAMENTO_ID, 0) AS tipo_orcamento
		FROM ${b.PRI()}.integracao_increazy ${empresa > 0 ? 'WHERE EMPRESA_ID = :empresa' : ''} ORDER BY (ATIVOECOMMERCE = 'S') DESC, ID DESC LIMIT 1`, { empresa })
		.catch(() => []);
	const p = linhas[0];
	if (!p || (empresa > 0 && n(p.empresa) !== empresa)) return null;
	return { ...p, url: texto(p.url).replace(/\/+$/, ''), hash: texto(p.hash), token: texto(p.token), carta: n(p.carta), tipo_orcamento: n(p.tipo_orcamento) };
}

/** POST em JSON com tempo limite. Falha de comunicação ou resposta de erro: ErroLink 502 com o motivo do serviço. */
async function postar(url, cabecalhos, corpo) {
	const controle = new AbortController();
	const tempo = setTimeout(() => controle.abort(), TEMPO_LIMITE_MS);
	let resposta;
	let textoResposta;
	try {
		resposta = await fetch(url, {
			method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json', ...cabecalhos }, body: JSON.stringify(corpo), signal: controle.signal,
		});
		textoResposta = await resposta.text();
	} catch (erro) {
		const demorou = erro.name === 'AbortError';
		const falha = new ErroLink(502, `MaestriaTech Pagamentos indisponível: ${demorou ? 'tempo esgotado' : (erro.code || erro.message)}`);
		falha.demorou = demorou;
		throw falha;
	} finally {
		clearTimeout(tempo);
	}
	let dados = null;
	try { dados = textoResposta ? JSON.parse(textoResposta) : null; } catch (e) { dados = null; }
	if (!resposta.ok) throw new ErroLink(502, `O MaestriaTech Pagamentos respondeu ${resposta.status}${motivoDoErro(dados, textoResposta)}`);
	return dados;
}

/** Motivo do erro na resposta do serviço ({ codigo, mensagem } ou, em algumas rotas, "memsagem"). */
function motivoDoErro(dados, bruto = '') {
	const d = dados || {};
	const msg = d.mensagem || d.memsagem || d.message || d.error || String(bruto || '').replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 200);
	const t = typeof msg === 'string' ? msg : JSON.stringify(msg).slice(0, 200);
	return t ? `: ${t}${d.codigo ? ` (código ${d.codigo})` : ''}` : '';
}

const METODO_PARA_GATEWAY = { PIX: 'pix', BOLETO: 'billet', DEBITO: 'debitcard', CREDITO: 'creditcard' };

/** Corpo da criação do link (o mesmo do desktop). */
function montarCorpo({ documento, valor, cliente, endereco, metodos, parcelas, validade, unidade }) {
	const c = { name: cliente.nome, document: cliente.documento, email: cliente.email, phone: cliente.celular, dob: cliente.nascimento };
	const e = endereco && texto(endereco.logradouro) ? {
		street: texto(endereco.logradouro), number: texto(endereco.numero), complement: texto(endereco.complemento), state: texto(endereco.estado), uf: texto(endereco.estado),
		city: texto(endereco.cidade), neighborhood: texto(endereco.bairro), postcode: texto(endereco.cep),
	} : {};
	const emMinutos = unidade === 'MINUTO';
	return {
		customer: cliente.pessoa_fisica ? c : { social: cliente.nome, ...c },
		address: e,
		products: [{ name: documento, id: '1', sku: '1', price: valor, image: '', quantity: 1 }],
		options: {
			name: documento, is_unique: 1, methods: metodos.map((m) => METODO_PARA_GATEWAY[m]), installments: parcelas, has_delivery: 1, has_coupon: 0,
			expires_days: emMinutos ? 0 : validade, expires_minutes: emMinutos ? validade : 0, webhook: '', back_url: '',
			freight_label: 'MaestriaTech PAGAMENTOS', freight_value: valor,
		},
	};
}

/** Cria o link no gateway. Devolve { slug, nome, solicitacao, carrinho, app, url, criado_em }. */
async function criar(p, dados) {
	const r = await postar(`${p.url}${CAMINHO_CRIAR}`, { 'api-key': p.token }, montarCorpo(dados)) || {};
	const slug = texto(r.slug);
	const url = texto(r.url);
	if (!slug || !url) throw new ErroLink(502, `O MaestriaTech Pagamentos não devolveu o link${motivoDoErro(r)}.`);
	// Data com fuso ("...Z", "+00:00") não é a hora local: fica a hora da geração no SAX
	const m = /^(\d{4}-\d{2}-\d{2})[T ](\d{2}:\d{2}:\d{2})(\.\d+)?$/.exec(texto(r.created_at));
	return {
		slug, url, nome: texto((r.extra && r.extra.name) || r.name || dados.documento), solicitacao: n(r.id), carrinho: n(r.cart_id), app: texto(r.app),
		criado_em: m ? `${m[1]} ${m[2]}` : null,
	};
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
	if (!p) throw new ErroLink(409, 'O MaestriaTech Pagamentos não está configurado para a empresa deste link (Parâmetros e Configurações > Integrações > MaestriaTech Pagamentos).');
	if (!p.url) throw new ErroLink(409, 'A URL de integração do MaestriaTech Pagamentos (e-commerce) não está configurada.');
	if (!p.hash) throw new ErroLink(409, 'O acesso da API MaestriaTech Pagamentos (hash) não está configurado.');
	const dados = await postar(`${p.url}${CAMINHO}`, { App: link.app, 'api-key': p.hash }, { filters: { slug: link.slug }, page: 1, perPage: 1 });
	const itens = Array.isArray(dados && dados.items) ? dados.items : [];
	const item = itens.find((i) => String(i.slug || '') === link.slug) || itens[0];
	if (!item) throw new ErroLink(502, `O MaestriaTech Pagamentos não encontrou o link ${link.slug}.`);
	const lido = interpretar(item);
	const mudou = lido.status !== link.status;
	if (mudou || (lido.metodo && lido.metodo !== link.metodo)) {
		const sets = ['STATUS = :status', 'INSTALLMENTS = :parcelas', 'NSU = :nsu', 'BANDEIRA = :bandeira'];
		const repl = { status: lido.status, parcelas: lido.parcelas, nsu: lido.nsu, bandeira: lido.bandeira, id: link.id };
		if (lido.metodo) { sets.push('METODO = :metodo'); repl.metodo = lido.metodo; }
		if (lido.pagamento && await temColuna('ct_receb_linkpagamento', 'PAGAMENTO_JSON')) { sets.push('PAGAMENTO_JSON = :json'); repl.json = lido.pagamento.slice(0, 60000); }
		await b.executar(`UPDATE ${T.link()} SET ${sets.join(', ')} WHERE ID = :id`, repl);
	}
	return { status: lido.status, anterior: link.status, mudou, metodo: lido.metodo || link.metodo, parcelas_pagas: lido.parcelas, nsu: lido.nsu, bandeira: lido.bandeira };
}

/**
 * Testa o acesso sem criar link: consulta a lista de links com o hash (o token só é usado na criação, que geraria um link
 * de verdade; por isso o teste não o confere).
 */
async function testar({ url, hash, app = '' }) {
	const dados = await postar(`${String(url).replace(/\/+$/, '')}${CAMINHO}`, { ...(app ? { App: app } : {}), 'api-key': hash }, { filters: {}, page: 1, perPage: 1 });
	if (!dados || !Array.isArray(dados.items)) throw new ErroLink(502, `O MaestriaTech Pagamentos respondeu sem a lista de links${motivoDoErro(dados)}.`);
	return { links: n(dados.total ?? dados.count ?? dados.items.length) };
}

module.exports = { consultar, criar, testar, interpretar, montarCorpo, motivoDoErro, parametros };
