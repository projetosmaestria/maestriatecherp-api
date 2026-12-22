/*
 * API de créditos da CBS simulada (Plataforma da CBS, Receita Federal) para o demo e os testes: token, solicitação,
 * situação e download, com os mesmos campos e erros da documentação oficial.
 *
 *   node demo/receita_cbs_simulada.js [porta]          (padrão 3086; API demo com CBS_URL_API=http://127.0.0.1:3086)
 *
 * Credencial aceita: qualquer ClientId que comece com "demo" e ClientSecret "segredo-demo". O arquivo devolvido vem de
 * RECEITA_CBS_DADOS (JSON { "<raiz>": [apuracao...] } com os créditos, gravado por demo/dados/creditos_ibscbs.js, e
 * { "debitos": { "<raiz>": [apuracao...] } } com os débitos, gravado por demo/dados/debitos_cbs.js); sem ele, lista vazia.
 * A cota de 4 solicitações por dia é por API (créditos, débitos, pagamentos e recolhimentos), como na Receita.
 *
 * Pagamentos e recolhimentos (services/fiscal/pagamento_cbs): o arquivo traz a lista de RECEITA_CBS_DADOS em
 * { "pagamentos": { "<raiz>": [apuracao...] } } e { "recolhimentos": { "<raiz>": [apuracao...] } }, gravados por
 * demo/dados/pagamentos_cbs.js.
 *
 * DARF (pcont, saldo do período; rad, notas do fornecedor): não gasta a cota. O arquivo de retorno traz o DARF com o
 * valor pedido (total = saldo devedor do período nos débitos ou o "a apropriar" da nota nos créditos), vencimento no
 * dia 20 do mês seguinte ao período (PCONT; vencido gera multa e juros) ou em 5 dias (RAD), código de barras de
 * arrecadação (48 posições com os dígitos), número do DARF (numeroDocumento, 17 dígitos, o mesmo das posições 20 a 36 do
 * código de barras), PIX copia e cola e o link de um PDF servido aqui mesmo (/darf_pdf/<tíquete>).
 * Pedido inválido (parcial acima do saldo, RAD abaixo de R$ 10,00, nota sem crédito) volta com cdRetorno de erro.
 *
 * Situações para testar o painel e os alertas da CBS (services/fiscal/painel_cbs), pela variável RECEITA_CBS_MODO
 * (separadas por vírgula) ou pela chave "simular" de RECEITA_CBS_DADOS (lida a cada pedido, sem reiniciar):
 *   - credencial_recusada[:<início do ClientId>]: o /token responde 401 no formato do OAuth2 ({ "error": "invalid_client",
 *     "error_description": ... }), todas as credenciais ou as do início dado (credencial errada também: RECUSADA);
 *   - token_fora: o /token responde 503 (Receita fora do ar: o "Testar credencial" dá SEM_RESPOSTA, services/fiscal/credencial_cbs);
 *   - recusa_desconhecida: o /token responde 400 com um corpo fora do padrão (SEM_RESPOSTA e "formato novo" da API TOKEN,
 *     services/fiscal/credito_ibscbs/recusa_token.js);
 *   - token_html: o /token responde 502 com uma página HTML de gateway (SEM_RESPOSTA);
 *   - falha:<api>[:<raiz>]: o pedido da API (creditos, debitos, pagamentos ou recolhimentos) responde 503;
 *   - campo_desconhecido[:<api>]: o arquivo vem com campos que a documentação não tem (e, nos pagamentos, tipo 3).
 *   Na chave "simular": { "credencial_recusada": true | "<início>", "token_fora": true, "recusa_desconhecida": true, "token_html": true, "falha": ["debitos"] | { "debitos": ["<raiz>"] },
 *   "campo_desconhecido": true | ["creditos"] }.
 */
const http = require('http');
const fs = require('fs');
const crypto = require('crypto');

const LIMITE_DIA = 4;
const APIS = ['creditos', 'debitos', 'pagamentos', 'recolhimentos'];

/**
 * Situações simuladas: { recusada: null | '' (todas) | início do ClientId, tokenFora, recusaDesconhecida, tokenHtml,
 * falha: Map(api → null | [raízes]), campoNovo: Set(api) }.
 */
function modos(texto, simular) {
	const m = { recusada: null, tokenFora: false, recusaDesconhecida: false, tokenHtml: false, falha: new Map(), campoNovo: new Set() };
	for (const item of String(texto || '').split(',').map((x) => x.trim()).filter(Boolean)) {
		const [modo, a, c] = item.split(':');
		if (modo === 'credencial_recusada') m.recusada = a || '';
		if (modo === 'token_fora') m.tokenFora = true;
		if (modo === 'recusa_desconhecida') m.recusaDesconhecida = true;
		if (modo === 'token_html') m.tokenHtml = true;
		if (modo === 'falha' && APIS.includes(a)) m.falha.set(a, c ? [...(m.falha.get(a) || []), c] : null);
		if (modo === 'campo_desconhecido') (a ? [a] : APIS).forEach((x) => m.campoNovo.add(x));
	}
	const s = simular || {};
	if (s.credencial_recusada) m.recusada = typeof s.credencial_recusada === 'string' ? s.credencial_recusada : '';
	if (s.token_fora) m.tokenFora = true;
	if (s.recusa_desconhecida) m.recusaDesconhecida = true;
	if (s.token_html) m.tokenHtml = true;
	if (Array.isArray(s.falha)) s.falha.forEach((a) => m.falha.set(a, null));
	else if (s.falha && typeof s.falha === 'object') Object.entries(s.falha).forEach(([a, bases]) => m.falha.set(a, Array.isArray(bases) && bases.length ? bases : null));
	if (s.campo_desconhecido === true) APIS.forEach((x) => m.campoNovo.add(x));
	else if (Array.isArray(s.campo_desconhecido)) s.campo_desconhecido.forEach((x) => m.campoNovo.add(x));
	return m;
}

/** O arquivo com o que a documentação não tem: um campo na raiz, um em cada apuração e, nos pagamentos, tipo 3. */
function comCampoNovo(api, arquivo) {
	const copia = JSON.parse(JSON.stringify(arquivo));
	copia.versaoLeiaute = '1.6-simulada';
	for (const a of copia.apuracao) {
		a.observacaoReceita = 'campo novo simulado';
		const lista = a[api === 'creditos' ? 'creditos' : api === 'debitos' ? 'debitos' : 'pagamentos'] || [];
		if (lista[0] && lista[0].cbs) lista[0].cbs.ajusteNovo = 0;
	}
	if (['pagamentos', 'recolhimentos'].includes(api) && copia.apuracao[0]) {
		const a = copia.apuracao[0];
		a.pagamentos = [...(a.pagamentos || []), { numeroDARF: '07999999999999999', tipo: 3, niAdquirente: copia.ni, niContribuinte: copia.ni, composicao: [] }];
	}
	return copia;
}

const r2 = (v) => Math.round((Number(v) || 0) * 100) / 100;
const iso = (d) => d.toISOString().slice(0, 10);

function modulo10(bloco) {
	let soma = 0;
	let peso = 2;
	for (let i = bloco.length - 1; i >= 0; i--) {
		const p = Number(bloco[i]) * peso;
		soma += p > 9 ? Math.floor(p / 10) + (p % 10) : p;
		peso = peso === 2 ? 1 : 2;
	}
	return (10 - (soma % 10)) % 10;
}

/**
 * Código de barras de arrecadação (44 posições) de um DARF fictício: 8 (arrecadação), 5 (órgão público), 6 (valor,
 * módulo 10), dígito, valor (11), órgão (0064), número do DARF (17, posições 20 a 36) e vencimento (AAAAMMDD).
 */
function codigoBarras(total, vencimento, numero) {
	const corpo = `856${String(Math.round(total * 100)).padStart(11, '0')}0064${String(numero).replace(/\D/g, '').padStart(17, '0').slice(-17)}${vencimento.replace(/-/g, '')}`;
	const dv = modulo10(corpo);
	return corpo.slice(0, 3) + dv + corpo.slice(3);
}

/** Quatro blocos de 11 + dígito (módulo 10): a linha digitável que a Receita devolve em codigoBarras. */
const comDigitos = (c) => [0, 11, 22, 33].map((i) => c.slice(i, i + 11) + modulo10(c.slice(i, i + 11))).join('');

const PDF = (t) => Buffer.from(`%PDF-1.4
1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj
2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj
3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 595 300]/Contents 4 0 R/Resources<</Font<</F1 5 0 R>>>>>>endobj
4 0 obj<</Length 160>>stream
BT /F1 14 Tf 40 250 Td (DARF ficticio - ambiente de demonstracao) Tj 0 -30 Td /F1 11 Tf (Valor: R$ ${t.total.toFixed(2)}  Vencimento: ${t.vencimento}) Tj 0 -20 Td (${t.codigo}) Tj ET
endstream endobj
5 0 obj<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>endobj
trailer<</Root 1 0 R>>
%%EOF
`, 'latin1');

/** Retorno do pedido de DARF, como o arquivo da Receita (cdRetorno DARF_GERADO ou o erro). */
function retornoDarf(t, dados, porta, tiquete) {
	const erro = (mensagem, dadosInvalidos = []) => ({ cdRetorno: 'DADOS_INVALIDOS', mensagem, dadosInvalidos });
	const p = t.pedido || {};
	const parcial = p.opcaoPagamento === 'PAGAMENTO_PARCIAL';
	let principal;
	let multa = 0;
	let juros = 0;
	let vencimento;
	if (t.api === 'pcont') {
		if (!/^\d{2}\/\d{4}$/.test(String(p.pa || ''))) return erro('Período de apuração inválido.', ['pa']);
		const periodo = ((dados.debitos || {})[t.base] || []).find((x) => x.pa === p.pa);
		const saldo = Math.max(r2((periodo ? periodo.debitos : []).reduce((s, d) => s + (Number((d.cbs || {}).saldoDevedor) || 0), 0)), 0);
		if (!(saldo > 0)) return erro('Não há saldo devedor de CBS no período informado.', ['pa']);
		principal = parcial ? r2(p.valorDarfParcial) : saldo;
		if (!(principal > 0) || principal > saldo + 0.001) return erro(`O valor parcial deve ser maior que zero e até o saldo devedor (R$ ${saldo.toFixed(2)}).`, ['valorDarfParcial']);
		const [mes, ano] = p.pa.split('/').map(Number);
		vencimento = iso(new Date(Date.UTC(ano, mes, 20)));
		const atraso = Math.floor((Date.now() - Date.parse(`${vencimento}T23:59:59Z`)) / 86400000);
		if (atraso > 0) { multa = r2(principal * Math.min(0.0033 * atraso, 0.2)); juros = r2(principal * 0.01); }
		if (atraso > 0) vencimento = iso(new Date(Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth() + 1, 0)));
	} else {
		const chaves = Array.isArray(p.chaveDFE) ? p.chaveDFE : [];
		if (!chaves.length || chaves.length > 99) return erro('Informe de 1 a 99 chaves de documentos.', ['chaveDFE']);
		const creditos = ((dados.creditos || dados)[t.base] || []).flatMap((x) => x.creditos || []);
		const valores = [];
		for (let i = 0; i < chaves.length; i++) {
			const c = creditos.find((x) => x.chave === chaves[i]);
			const aApropriar = c ? r2((((c.cbs || {}).apropriacao) || {}).aApropriar) : 0;
			if (!(aApropriar > 0)) return erro(`O documento ${chaves[i]} não tem crédito a apropriar para este adquirente.`, [`chaveDFE[${i}]`]);
			const v = parcial ? r2((p.valorDarfParcial || [])[i]) : aApropriar;
			if (!(v > 0) || v > aApropriar + 0.001) return erro(`O valor do documento ${chaves[i]} deve ser maior que zero e até R$ ${aApropriar.toFixed(2)}.`, [`valorDarfParcial[${i}]`]);
			valores.push(v);
		}
		principal = r2(valores.reduce((s, v) => s + v, 0));
		if (principal < 10) return erro('A soma do valor principal deve ser de pelo menos R$ 10,00.', ['valorDarfParcial']);
		vencimento = iso(new Date(Date.now() + 5 * 86400000));
	}
	const total = r2(principal + multa + juros);
	// Número do DARF fictício: 17 dígitos começando por 07 (o da Receita não é calculável fora dela)
	const numero = `07${String(BigInt(`0x${crypto.createHash('sha1').update(tiquete).digest('hex').slice(0, 13)}`)).padStart(15, '0').slice(-15)}`;
	const codigo = codigoBarras(total, vencimento, numero);
	t.pdf = { total, vencimento, codigo: comDigitos(codigo) };
	return {
		cdRetorno: 'DARF_GERADO',
		darf: {
			numeroDocumento: numero,
			chavePIX: `00020101021226860014br.gov.bcb.pix2564pix.demo.invalido/darf/${tiquete.slice(0, 20)}5204000053039865406${total.toFixed(2)}5802BR5915RECEITA FEDERAL6008BRASILIA62070503***6304ABCD`,
			codigoBarras: comDigitos(codigo),
			linkDarfPDF: `http://127.0.0.1:${porta}/darf_pdf/${encodeURIComponent(tiquete)}`,
		},
		informacoesPagamento: { dataMaximaPagamento: vencimento, valorDarfPrincipal: principal, ...(t.api === 'pcont' ? { valorDarfMulta: multa, valorDarfJuros: juros } : {}), valorDarfTotal: total },
	};
}

function criar({ dados = null, segundos = 5, limite = LIMITE_DIA, modo = process.env.RECEITA_CBS_MODO } = {}) {
	const tiquetes = new Map();
	const usos = new Map();
	const lerDados = () => (typeof dados === 'function' ? dados() : dados) || {};
	const servidor = http.createServer((req, res) => {
		const partes = [];
		req.on('data', (p) => partes.push(p));
		req.on('end', () => {
			const responder = (status, corpo) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(corpo)); };
			const url = new URL(req.url, 'http://127.0.0.1');
			const corpo = Buffer.concat(partes).toString('utf8');
			const simulado = modos(modo, lerDados().simular);
			if (url.pathname === '/token') {
				if (simulado.tokenFora) return responder(503, { error: 'temporarily_unavailable', error_description: 'Serviço temporariamente indisponível (simulado)' });
				if (simulado.tokenHtml) { res.writeHead(502, { 'Content-Type': 'text/html' }); return res.end('<html><head><title>502 Bad Gateway</title></head><body><h1>502 Bad Gateway</h1></body></html>'); }
				if (simulado.recusaDesconhecida) return responder(400, { status: 400, codigo: 'RF-TOKEN-999', detalhe: 'Requisição rejeitada (simulado, fora do padrão do OAuth2)' });
				const [id, segredo] = Buffer.from(String(req.headers.authorization || '').replace(/^Basic /, ''), 'base64').toString('utf8').split(':');
				if (!/grant_type=client_credentials/.test(corpo)) return responder(400, { error: 'invalid_request', error_description: 'grant_type ausente (simulado)' });
				if (!/^demo/.test(id || '')) return responder(401, { error: 'invalid_client', error_description: 'ClientId inexistente (simulado)' });
				if (segredo !== 'segredo-demo') return responder(401, { error: 'invalid_client', error_description: 'ClientSecret inválido (simulado)' });
				if (simulado.recusada !== null && String(id).startsWith(simulado.recusada)) return responder(401, { error: 'invalid_client', error_description: 'credencial revogada (simulado)' });
				return responder(200, { access_token: 'token-demo', token_type: 'Bearer', expires_in: 3600 });
			}
			const pdf = url.pathname.match(/^\/darf_pdf\/([^/]+)$/);
			if (pdf) {
				const t = tiquetes.get(decodeURIComponent(pdf[1]));
				if (!t || !t.pdf) return responder(404, {});
				res.writeHead(200, { 'Content-Type': 'application/pdf' });
				return res.end(PDF(t.pdf));
			}
			const arquivo = url.pathname.match(/^\/arquivo\/([^/]+)$/);
			if (arquivo) {
				const t = tiquetes.get(arquivo[1]);
				if (!t || url.searchParams.get('assinatura') !== t.assinatura || req.headers.authorization) return responder(403, {});
				const dados = lerDados();
				if (t.api === 'pcont' || t.api === 'rad') { if (!t.retorno) t.retorno = retornoDarf(t, dados, servidor.address().port, arquivo[1]); return responder(200, t.retorno); }
				const lista = ['debitos', 'pagamentos', 'recolhimentos'].includes(t.api) ? (dados[t.api] || {})[t.base] : (dados.creditos || dados)[t.base];
				const json = { tiqueteSolicitacao: arquivo[1], ni: t.base, niConsumidor: `${t.base}000191`, geradoEm: new Date().toISOString(), apuracao: lista || [] };
				return responder(200, simulado.campoNovo.has(t.api) ? comCampoNovo(t.api, json) : json);
			}
			const m = url.pathname.match(/^\/(?:prr-)?apuracao-cbs\/v2\/(creditos|debitos|pagamentos|recolhimentos|pcont|rad|situacao|download)\/([^/]+)$/);
			if (!m) return responder(404, { codigoErro: 'NAO_ENCONTRADO', mensagemErro: 'recurso inexistente' });
			if (req.headers.authorization !== 'Bearer token-demo') return responder(401, { codigoErro: 'NAO_AUTORIZADO', mensagemErro: 'token inválido' });
			if ((m[1] === 'pcont' || m[1] === 'rad') && req.method === 'POST') {
				if (!/^\d{8}$/.test(m[2])) return responder(400, { codigoErro: 'REQUISICAO_INVALIDA', mensagemErro: 'NI inválido' });
				let pedido;
				try { pedido = JSON.parse(corpo || '{}'); } catch (e) { return responder(400, { codigoErro: 'REQUISICAO_INVALIDA', mensagemErro: 'corpo inválido' }); }
				const tiquete = `${crypto.randomUUID()}.${crypto.randomBytes(4).toString('hex').toUpperCase()}`;
				tiquetes.set(tiquete, { api: m[1], base: m[2], pedido, pronto: Date.now() + segundos * 1000, assinatura: crypto.randomBytes(8).toString('hex') });
				return responder(201, { tiqueteSolicitacao: tiquete, tEASegundos: segundos || -1 });
			}
			if (APIS.includes(m[1]) && req.method === 'POST') {
				if (simulado.falha.has(m[1]) && (simulado.falha.get(m[1]) === null || simulado.falha.get(m[1]).includes(m[2]))) {
					return responder(503, { codigoErro: 'INDISPONIVEL', mensagemErro: 'Serviço temporariamente indisponível (simulado)' });
				}
				const dia = `${m[1]}|${m[2]}|${new Date().toDateString()}`;
				if ((usos.get(dia) || 0) >= limite) return responder(429, { codigoErro: 'LIMITE', mensagemErro: 'Too many requests' });
				if (!/^\d{8}$/.test(m[2])) return responder(400, { codigoErro: 'REQUISICAO_INVALIDA', mensagemErro: 'NI inválido' });
				usos.set(dia, (usos.get(dia) || 0) + 1);
				const tiquete = `${crypto.randomUUID()}.${crypto.randomBytes(4).toString('hex').toUpperCase()}`;
				tiquetes.set(tiquete, { api: m[1], base: m[2], pronto: Date.now() + segundos * 1000, assinatura: crypto.randomBytes(8).toString('hex') });
				return responder(201, { tiqueteSolicitacao: tiquete, tEASegundos: segundos || -1 });
			}
			const t = tiquetes.get(decodeURIComponent(m[2]));
			if (!t) return responder(404, { situacao: m[1] === 'situacao' ? 'ERRO' : undefined, codigoErro: 'ARQUIVO_INDISPONIVEL', mensagemErro: 'solicitação inexistente' });
			const pronto = Date.now() >= t.pronto;
			if (m[1] === 'situacao') return responder(200, { situacao: pronto ? 'CONCLUIDA' : 'EM_PROCESSAMENTO' });
			if (!pronto) return responder(404, { codigoErro: 'ARQUIVO_INDISPONIVEL', mensagemErro: 'Arquivo de retorno indisponível' });
			return responder(200, { urlAssinada: `http://127.0.0.1:${servidor.address().port}/arquivo/${decodeURIComponent(m[2])}?assinatura=${t.assinatura}`, urlAssinadaExpiraEm: new Date(Date.now() + 3600000).toISOString() });
		});
	});
	return servidor;
}

module.exports = { criar, modos, comCampoNovo };

if (require.main === module) {
	const porta = Number(process.argv[2]) || 3086;
	const arquivo = process.env.RECEITA_CBS_DADOS;
	criar({ dados: () => (arquivo && fs.existsSync(arquivo) ? JSON.parse(fs.readFileSync(arquivo, 'utf8')) : {}) }).listen(porta, '127.0.0.1', () => console.log(`Receita (CBS) simulada em http://127.0.0.1:${porta}`));
}
