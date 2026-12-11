// Simulador da API Cobrança Bancária v3 do Sicoob para o ambiente demo e os testes (dados fictícios; nada sai da
// máquina). Nenhum teste do SAX Web chama o Sicoob de verdade. Formato: docs/manuais/bancos/sicoob/cobranca_bancaria_v3.md.
// Sobe junto com a API demo (subir.sh): a API demo usa COBRANCA_SICOOB_URL/COBRANCA_SICOOB_TOKEN_URL apontando para cá.
// Sozinho: node demo/sicoob_simulado.js [porta]   (padrão 3091)
// Nos testes: const sim = require('./demo/sicoob_simulado').criar(); const porta = await sim.ouvir(0); ... sim.fechar()
//
// Rotas imitadas (sem TLS: o certificado não é conferido; o client_id e o Bearer são):
//   POST /token                                   client_credentials → { access_token, expires_in: 300 }
//   POST /cobranca-bancaria/v3/boletos            inclusão (nosso número informado ou gerado; 400 com mensagens nas regras abaixo)
//   GET  /cobranca-bancaria/v3/boletos            consulta por nossoNumero (204 quando não existe)
//   PATCH /cobranca-bancaria/v3/boletos/:nn       um objeto por requisição (prorrogacaoVencimento, valorNominal, desconto...)
//   POST /cobranca-bancaria/v3/boletos/:nn/baixar
//   GET  /cobranca-bancaria/v3/boletos/segunda-via   PDF fictício em Base64
//   GET  /cobranca-bancaria/v3/boletos/faixas-nosso-numero
//   POST/GET /cobranca-bancaria/v3/boletos/movimentacoes  e  GET .../movimentacoes/download  (ZIP em Base64 com JSON)
//   POST/GET/PATCH/DELETE /cobranca-bancaria/v3/webhooks
// Controle dos testes (fora da API do banco):
//   POST /_simular/pagar   { nossoNumero, valor?, data?, juros?, desconto?, tarifa?, canal?, vencimento? }  → liquidação no movimento
//                          (boleto que o simulador não conhece, ex.: da remessa do desktop: informe valor e vencimento)
//   POST /_simular/vencer  { nossoNumero, data? }                                              → baixa por decurso de prazo
//   POST /_simular/falhar  { vezes, status }   próximas N inclusões respondem com o status (ex.: 503, 429) ou tempo esgotado (0)
//   POST /_simular/rejeitar { mensagem, codigo }  próxima inclusão é recusada (400)
//   GET  /_simular/estado   boletos, movimentos, webhooks e chamadas recebidas
//   POST /_simular/limpar
// Regras de recusa imitadas: CEP sem 8 dígitos, CPF/CNPJ inválido no tamanho, nosso número repetido, vencimento anterior a hoje.
const http = require('http');
const zlib = require('zlib');

const CLIENT_ID = 'cliente-demo-sicoob';
const p2 = (n) => String(n).padStart(2, '0');
const hoje = () => { const d = new Date(); return `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`; };

// ---------------------------------------------------------------- ZIP (armazenado, sem compressão) para o download
const TABELA_CRC = (() => { const t = new Uint32Array(256); for (let i = 0; i < 256; i++) { let c = i; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[i] = c >>> 0; } return t; })();
function crc32(buf) { let c = 0xffffffff; for (const b of buf) c = TABELA_CRC[(c ^ b) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; }
function zipar(nome, conteudo, deflate = true) {
	const dados = Buffer.from(conteudo, 'utf8');
	const comp = deflate ? zlib.deflateRawSync(dados) : dados;
	const metodo = deflate ? 8 : 0;
	const nomeBuf = Buffer.from(nome);
	const crc = crc32(dados);
	const local = Buffer.alloc(30); local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(20, 4); local.writeUInt16LE(metodo, 8);
	local.writeUInt32LE(crc, 14); local.writeUInt32LE(comp.length, 18); local.writeUInt32LE(dados.length, 22); local.writeUInt16LE(nomeBuf.length, 26);
	const central = Buffer.alloc(46); central.writeUInt32LE(0x02014b50, 0); central.writeUInt16LE(20, 4); central.writeUInt16LE(20, 6); central.writeUInt16LE(metodo, 10);
	central.writeUInt32LE(crc, 16); central.writeUInt32LE(comp.length, 20); central.writeUInt32LE(dados.length, 24); central.writeUInt16LE(nomeBuf.length, 28);
	const fim = Buffer.alloc(22); fim.writeUInt32LE(0x06054b50, 0); fim.writeUInt16LE(1, 8); fim.writeUInt16LE(1, 10);
	const tamCentral = 46 + nomeBuf.length; const inicioCentral = 30 + nomeBuf.length + comp.length;
	fim.writeUInt32LE(tamCentral, 12); fim.writeUInt32LE(inicioCentral, 16);
	return Buffer.concat([local, nomeBuf, comp, central, nomeBuf, fim]);
}

function criar({ clientId = CLIENT_ID } = {}) {
	const estado = { boletos: new Map(), movimentos: [], solicitacoes: new Map(), webhooks: [], chamadas: [], proximoNN: 1000, proximaSolic: 1, falhar: { vezes: 0, status: 503 }, rejeitar: null, tokens: new Set() };
	let servidor = null;

	const erro = (res, status, mensagem, codigo = '5000') => json(res, status, { mensagens: [{ mensagem, codigo }] });
	function json(res, status, corpo) {
		if (status === 204) { res.writeHead(204); return res.end(); }
		const t = JSON.stringify(corpo);
		res.writeHead(status, { 'Content-Type': 'application/json' });
		res.end(t);
	}
	const lerCorpo = (req) => new Promise((ok) => { const p = []; req.on('data', (x) => p.push(x)); req.on('end', () => ok(Buffer.concat(p).toString('utf8'))); });

	function movimento(sigla, b, extra = {}) {
		estado.movimentos.push({
			codigoTipoMovimento: { ENTR: 1, PROR: 2, LIQUI: 5, BAIX: 6 }[sigla], siglaMovimento: sigla, numeroCliente: b.numeroCliente, modalidade: 1,
			numeroTitulo: b.nossoNumero, seuNumero: b.seuNumero, dataVencimentoTitulo: `${b.dataVencimento}T00:00:00-03:00`, valorTitulo: b.valor,
			codigoBarras: b.codigoBarras, numeroContaCorrente: b.numeroContaCorrente, dataMovimento: extra.data || hoje(), ...extra,
		});
	}

	async function tratar(req, res) {
		const u = new URL(req.url, 'http://x');
		const caminho = u.pathname.replace(/\/+$/, '');
		const texto = await lerCorpo(req);
		let corpo = {};
		try { corpo = texto ? (req.headers['content-type'] || '').includes('json') ? JSON.parse(texto) : Object.fromEntries(new URLSearchParams(texto)) : {}; } catch (e) { return erro(res, 400, 'JSON inválido'); }
		estado.chamadas.push({ metodo: req.method, caminho, corpo, em: Date.now() });

		// ---- controle dos testes
		if (caminho === '/_simular/estado') return json(res, 200, { boletos: [...estado.boletos.values()], movimentos: estado.movimentos, webhooks: estado.webhooks, chamadas: estado.chamadas.length });
		if (caminho === '/_simular/limpar') { estado.boletos.clear(); estado.movimentos = []; estado.webhooks = []; estado.chamadas = []; estado.falhar = { vezes: 0, status: 503 }; estado.rejeitar = null; return json(res, 200, { ok: true }); }
		if (caminho === '/_simular/falhar') { estado.falhar = { vezes: Number(corpo.vezes) || 1, status: Number(corpo.status) || 0 }; return json(res, 200, { ok: true }); }
		if (caminho === '/_simular/rejeitar') { estado.rejeitar = { mensagem: corpo.mensagem || 'Recusado pelo simulador.', codigo: corpo.codigo || '4001' }; return json(res, 200, { ok: true }); }
		if (caminho === '/_simular/pagar') {
			let b = estado.boletos.get(Number(corpo.nossoNumero));
			// Boleto registrado fora do simulador (ex.: pela remessa CNAB do desktop no mesmo contrato): informe valor e vencimento
			if (!b && corpo.valor !== undefined) {
				b = { nossoNumero: Number(corpo.nossoNumero), numeroCliente: corpo.numeroCliente || 0, seuNumero: corpo.seuNumero || '', valor: Number(corpo.valor), dataVencimento: corpo.vencimento || hoje(), codigoBarras: '', numeroContaCorrente: 0 };
				estado.boletos.set(b.nossoNumero, b);
			}
			if (!b) return erro(res, 404, 'Boleto não encontrado no simulador.');
			const data = corpo.data || hoje();
			const valor = corpo.valor !== undefined ? Number(corpo.valor) : b.valor;
			b.situacaoBoleto = 'Liquidado';
			movimento('LIQUI', b, {
				data, dataLiquidacao: `${data}T10:00:00-03:00`, dataPrevisaoCredito: `${corpo.credito || data}T00:00:00-03:00`, valorLiquido: valor,
				valorMora: Number(corpo.juros) || 0, valorDesconto: Number(corpo.desconto) || 0, valorAbatimento: 0, valorTarifaMovimento: corpo.tarifa !== undefined ? Number(corpo.tarifa) : 1.5,
				idTipoOpFinanceira: corpo.canal === 'pix' ? 212 : 58, tipoOpFinanceira: corpo.canal === 'pix' ? '07 - Via Pix' : '04 - Via Compensação', tipoCarteiraOpCredito: 'COBRANÇA',
			});
			return json(res, 200, { ok: true });
		}
		if (caminho === '/_simular/vencer') {
			const b = estado.boletos.get(Number(corpo.nossoNumero));
			if (!b) return erro(res, 404, 'Boleto não encontrado no simulador.');
			b.situacaoBoleto = 'Baixado';
			const data = corpo.data || hoje();
			movimento('BAIX', b, { data, dataLiquidacao: `${data}T00:00:00-03:00`, idTipoOpFinanceira: 11, tipoOpFinanceira: '01 - Por Decurso de Prazo', valorTarifaMovimento: 0 });
			return json(res, 200, { ok: true });
		}

		// ---- token
		if (caminho === '/token' && req.method === 'POST') {
			if (corpo.grant_type !== 'client_credentials' || corpo.client_id !== clientId) return json(res, 401, { error: 'unauthorized_client', error_description: 'client_id inválido' });
			const tk = `tk-${Math.random().toString(36).slice(2)}`;
			estado.tokens.add(tk);
			return json(res, 200, { access_token: tk, expires_in: 300, token_type: 'Bearer', scope: corpo.scope });
		}

		const base = '/cobranca-bancaria/v3';
		if (!caminho.startsWith(base)) return erro(res, 404, 'Rota inexistente.');
		const rota = caminho.slice(base.length);
		if (rota === '/health') return json(res, 200, { status: 'UP' });
		const auth = String(req.headers.authorization || '').replace(/^Bearer\s+/i, '');
		if (!estado.tokens.has(auth) || req.headers.client_id !== clientId) return json(res, 401, { mensagens: [{ mensagem: 'Não autorizado.', codigo: '401' }] });
		const q = Object.fromEntries(u.searchParams);

		if (rota === '/boletos' && req.method === 'POST') {
			if (estado.falhar.vezes > 0) {
				estado.falhar.vezes -= 1;
				if (!estado.falhar.status) return; // sem resposta: o cliente esgota o tempo
				return erro(res, estado.falhar.status, 'Serviço indisponível (simulado).', String(estado.falhar.status));
			}
			if (estado.rejeitar) { const r = estado.rejeitar; estado.rejeitar = null; return erro(res, 400, r.mensagem, r.codigo); }
			const p = corpo.pagador || {};
			const msgs = [];
			if (!/^\d{8}$/.test(String(p.cep || ''))) msgs.push({ mensagem: 'CEP do pagador inválido.', codigo: '4012' });
			if (![11, 14].includes(String(p.numeroCpfCnpj || '').length)) msgs.push({ mensagem: 'CPF/CNPJ do pagador inválido.', codigo: '4013' });
			if (String(corpo.dataVencimento) < hoje()) msgs.push({ mensagem: 'Data de vencimento não pode ser anterior à data atual.', codigo: '4020' });
			if (String(p.nome || '').length > 50 || String(p.endereco || '').length > 40) msgs.push({ mensagem: 'Campo do pagador acima do tamanho.', codigo: '4014' });
			// Rateio de crédito (cobranca_bancaria/rateio.js): uma conta principal, percentuais que somam 100%, dados do titular
			if (Array.isArray(corpo.rateioCreditos) && corpo.rateioCreditos.length) {
				const rc = corpo.rateioCreditos;
				const soma = Math.round(rc.reduce((s2, x) => s2 + Number(x.valorRateio || 0), 0) * 1000) / 1000;
				if (rc.filter((x) => x.contaPrincipal).length !== 1) msgs.push({ mensagem: 'Rateio de crédito: informe uma conta principal.', codigo: '4070' });
				if (rc.some((x) => x.codigoTipoValorRateio !== 1) || soma !== 100) msgs.push({ mensagem: `Rateio de crédito: a soma dos percentuais deve ser 100 (veio ${soma}).`, codigo: '4071' });
				if (rc.some((x) => !x.numeroBanco || !x.numeroAgencia || !x.numeroContaCorrente || !x.nomeTitular || ![11, 14].includes(String(x.numeroCpfCnpjTitular || '').length) || !['CC', 'CD', 'CG'].includes(x.codigoTipoContaDestinoTed))) {
					msgs.push({ mensagem: 'Rateio de crédito: dados da conta de destino incompletos.', codigo: '4072' });
				}
			}
			const nn = Number(corpo.nossoNumero) || estado.proximoNN++;
			if (estado.boletos.has(nn)) msgs.push({ mensagem: 'Nosso número já utilizado.', codigo: '4030' });
			if (msgs.length) return json(res, 400, { mensagens: msgs });
			const barras = `7569${String(nn).padStart(10, '0')}${String(Math.round(corpo.valor * 100)).padStart(10, '0')}${'1'.repeat(20)}`.slice(0, 44);
			const b = {
				...corpo, nossoNumero: nn, codigoBarras: barras, linhaDigitavel: `75691${String(nn).padStart(42, '0')}`.slice(0, 47),
				qrCode: corpo.codigoCadastrarPIX === 1 ? `00020101021226930014br.gov.bcb.pix2571pix.sicoob.com.br/qr/v2/cobv/DEMO${nn}5204000053039865802BR5925EMPRESA FICTICIA6007MARINGA62070503***6304ABCD` : null,
				situacaoBoleto: 'Em Aberto',
			};
			estado.boletos.set(nn, b);
			movimento('ENTR', b);
			const resultado = { ...b };
			if (corpo.gerarPdf) resultado.pdfBoleto = Buffer.from('%PDF-1.4 boleto ficticio').toString('base64');
			return json(res, 200, { resultado });
		}
		if (rota === '/boletos' && req.method === 'GET') {
			const b = estado.boletos.get(Number(q.nossoNumero));
			return b ? json(res, 200, { resultado: b }) : json(res, 204);
		}
		if (rota === '/boletos/segunda-via') {
			const b = estado.boletos.get(Number(q.nossoNumero));
			if (!b) return json(res, 204);
			return json(res, 200, { resultado: { ...b, pdfBoleto: Buffer.from(`%PDF-1.4 segunda via ficticia ${b.nossoNumero}`).toString('base64') } });
		}
		if (rota === '/boletos/faixas-nosso-numero') {
			return json(res, 200, { resultado: [{ numeroCliente: Number(q.numeroCliente), nomeCliente: 'EMPRESA FICTICIA LTDA', numeroInicial: 1, numeroFinal: 9999999, quantidade: 9999999, validaDigitoVerificadorNossoNumero: false }] });
		}
		let m = rota.match(/^\/boletos\/(\d+)$/);
		if (m && req.method === 'PATCH') {
			const b = estado.boletos.get(Number(m[1]));
			if (!b) return erro(res, 400, 'Boleto não encontrado.', '4040');
			const objetos = ['seuNumero', 'desconto', 'abatimento', 'multa', 'jurosMora', 'rateioCredito', 'pix', 'prorrogacaoVencimento', 'prorrogacaoLimitePagamento', 'valorNominal'].filter((k) => corpo[k]);
			if (objetos.length !== 1) return erro(res, 406, 'Informe somente um objeto de alteração por requisição.', '4060');
			if (corpo.prorrogacaoVencimento) {
				const anterior = b.dataVencimento;
				b.dataVencimento = corpo.prorrogacaoVencimento.dataVencimento;
				movimento('PROR', b, { dataMovimentoProrrogacao: `${hoje()}T00:00:00-03:00`, dataVencimentoAnterior: `${anterior}T00:00:00-03:00` });
			}
			if (corpo.valorNominal) b.valor = corpo.valorNominal.valor;
			b.alteracoes = (b.alteracoes || 0) + 1;
			return json(res, 204);
		}
		m = rota.match(/^\/boletos\/(\d+)\/baixar$/);
		if (m && req.method === 'POST') {
			const b = estado.boletos.get(Number(m[1]));
			if (!b) return erro(res, 400, 'Boleto não encontrado.', '4040');
			if (b.situacaoBoleto === 'Liquidado') return erro(res, 400, 'Boleto já liquidado.', '4050');
			b.situacaoBoleto = 'Baixado';
			movimento('BAIX', b, { dataLiquidacao: `${hoje()}T00:00:00-03:00`, idTipoOpFinanceira: 82, tipoOpFinanceira: '02 - A Pedido do Cedente', valorTarifaMovimento: 0 });
			return json(res, 204);
		}
		if (rota === '/boletos/movimentacoes' && req.method === 'POST') {
			const cod = estado.proximaSolic++;
			const sigla = { 1: 'ENTR', 2: 'PROR', 5: 'LIQUI', 6: 'BAIX' }[corpo.tipoMovimento];
			const lista = estado.movimentos.filter((x) => x.siglaMovimento === sigla && x.dataMovimento >= corpo.dataInicial && x.dataMovimento <= corpo.dataFinal);
			estado.solicitacoes.set(cod, { lista, prontaEm: Date.now() + 300 });
			return json(res, 200, { resultado: { mensagem: 'Solicitação recebida com sucesso.', codigoSolicitacao: cod } });
		}
		if (rota === '/boletos/movimentacoes' && req.method === 'GET') {
			const s = estado.solicitacoes.get(Number(q.codigoSolicitacao));
			if (!s || s.prontaEm > Date.now()) return json(res, 204);
			return json(res, 200, { resultado: { quantidadeTotalRegistros: s.lista.length, quantidadeRegistrosArquivo: 500000, quantidadeArquivo: 1, idArquivos: [1] } });
		}
		if (rota === '/boletos/movimentacoes/download') {
			const s = estado.solicitacoes.get(Number(q.codigoSolicitacao));
			if (!s) return erro(res, 400, 'Solicitação não encontrada.', '4070');
			const zipBuf = zipar(`movimento_${q.codigoSolicitacao}.json`, JSON.stringify(s.lista));
			return json(res, 200, { resultado: { arquivo: zipBuf.toString('base64'), nomeArquivo: `movimento_${q.codigoSolicitacao}.zip` } });
		}
		if (rota === '/webhooks' && req.method === 'POST') {
			const id = estado.webhooks.length + 1;
			estado.webhooks.push({ idWebhook: id, url: corpo.url, codigoTipoMovimento: 7, descricaoTipoMovimento: 'Pagamento', codigoPeriodoMovimento: 1, codigoSituacao: 2, descricaoSituacao: 'Validado com sucesso' });
			return json(res, 201, { resultado: { idWebhook: id } });
		}
		if (rota === '/webhooks' && req.method === 'GET') return estado.webhooks.length ? json(res, 200, { resultado: estado.webhooks }) : json(res, 204);
		m = rota.match(/^\/webhooks\/(\d+)(\/reativar)?$/);
		if (m) {
			const w = estado.webhooks.find((x) => x.idWebhook === Number(m[1]));
			if (!w) return erro(res, 400, 'Webhook não encontrado.', '4080');
			if (req.method === 'DELETE') { estado.webhooks = estado.webhooks.filter((x) => x !== w); return json(res, 204); }
			if (m[2]) w.codigoSituacao = 2; else if (corpo.url) w.url = corpo.url;
			return json(res, 204);
		}
		return erro(res, 404, 'Rota inexistente.');
	}

	return {
		estado, clientId,
		ouvir(porta = 3091) {
			servidor = http.createServer((req, res) => tratar(req, res).catch((e) => erro(res, 500, e.message)));
			return new Promise((ok) => servidor.listen(porta, '127.0.0.1', () => ok(servidor.address().port)));
		},
		fechar() { return new Promise((ok) => (servidor ? servidor.close(() => ok()) : ok())); },
	};
}

module.exports = { criar, zipar, CLIENT_ID };

if (require.main === module) {
	const porta = Number(process.argv[2]) || 3091;
	criar().ouvir(porta).then((p) => console.log(`Sicoob simulado em http://127.0.0.1:${p} (client_id ${CLIENT_ID})`));
}
