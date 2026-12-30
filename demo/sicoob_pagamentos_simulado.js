// Simulador das APIs de pagamento do Sicoob para o ambiente demo e os testes (dados fictícios; nada sai da máquina).
// Formato: docs/manuais/bancos/sicoob/pagamentos_api.md. A API demo usa PAGAMENTO_SICOOB_URL e PAGAMENTO_SICOOB_TOKEN_URL
// apontando para cá (subir.sh). Sozinho: node demo/sicoob_pagamentos_simulado.js [porta]   (padrão 3112)
// Nos testes: const sim = require('../demo/sicoob_pagamentos_simulado').criar(); const porta = await sim.ouvir(0); ... sim.fechar()
//
// Rotas imitadas (sem TLS): POST /token; /pix-pagamentos/v3 (lotes e consulta); /pagamentos/v3 (boletos); /spb/v3 (TED);
// /conta-corrente/v4 (transferência entre contas Sicoob).
// Controle (fora da API do banco):
//   POST /_simular/assinar    {}                        o responsável assina tudo o que está pendente
//   POST /_simular/recusar    { motivo? }               o responsável recusa tudo o que está pendente
//   POST /_simular/liquidar   {}                        chega o dia: paga os agendados
//   POST /_simular/configurar { assinatura: bool, boletos: { "<código de barras>": { valorPagamento, permiteAlterarValor, bloquearPagamento, ... } } }
//   POST /_simular/falhar     { vezes, status?, perder? }  próximos N envios: respondem `status`, ou com `perder` o banco grava e a
//                             conexão cai sem resposta (o caso do pagamento em dobro)
//   POST /_simular/falharConsulta { vezes }            próximas N consultas respondem 503
//   GET  /_simular/estado     pagamentos e chamadas · POST /_simular/limpar
const http = require('http');
const crypto = require('crypto');

const CLIENT_ID = 'cliente-demo-sicoob-pagamentos';
const hoje = () => new Date().toLocaleDateString('sv-SE');
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function criar({ clientId = CLIENT_ID } = {}) {
	const novo = () => ({ pagamentos: [], chamadas: [], falhar: null, assinatura: true, boletos: {}, chaves: new Set(), proximo: 5000 });
	let e = novo();
	const tokens = new Set();
	let servidor = null;

	const json = (res, status, corpo) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(status === 204 || corpo === undefined ? '' : JSON.stringify(corpo)); };
	const erroMensagens = (res, status, codigo, mensagem) => json(res, status, { mensagens: [{ codigo, mensagem }] });
	const erroPix = (res, status, detail, violacoes) => json(res, status, { type: 'about:blank', title: 'Requisição inválida', status, detail, violacoes });

	/** Situação do pagamento novo: pendente de assinatura, agendado (data futura) ou pago. */
	const depoisDeAssinar = (p) => (p.data > hoje() ? 'AGENDADO' : 'PAGO');
	function gravar(p) {
		const g = { id: e.proximo++, situacao: 'PENDENTE', ...p };
		if (!e.assinatura) g.situacao = depoisDeAssinar(g);
		e.pagamentos.push(g);
		return g;
	}
	/** Falha simulada do envio. true = já respondeu (ou derrubou a conexão). */
	function falha(req, res, aoPerder) {
		if (!e.falhar || e.falhar.vezes <= 0) return false;
		e.falhar.vezes -= 1;
		if (e.falhar.perder) { aoPerder(); req.socket.destroy(); return true; }
		erroMensagens(res, e.falhar.status || 503, '9999', 'Serviço temporariamente indisponível.');
		return true;
	}
	const comprovante = (p) => ({
		idPagamento: p.id, situacaoPagamento: { AGENDADO: 'Agendado', PAGO: 'Efetivado', RECUSADO: 'Rejeitado', CANCELADO: 'Cancelado' }[p.situacao],
		descricaoDetalheSituacao: p.motivo || '', valorPagamento: p.valor, dataPagamento: p.data, numeroAutenticacaoPagamento: p.situacao === 'PAGO' ? `SIM-${p.id}` : null,
	});

	async function tratar(req, res) {
		const u = new URL(req.url, 'http://x');
		const c = u.pathname.replace(/\/+$/, '');
		const partes = []; for await (const x of req) partes.push(x);
		const texto = Buffer.concat(partes).toString('utf8');
		let corpo = {};
		try { corpo = !texto ? {} : ((req.headers['content-type'] || '').includes('json') ? JSON.parse(texto) : Object.fromEntries(new URLSearchParams(texto))); } catch (x) { return erroPix(res, 400, 'JSON inválido'); }

		if (c === '/_simular/estado') return json(res, 200, { pagamentos: e.pagamentos, chamadas: e.chamadas });
		if (c === '/_simular/limpar') { e = novo(); return json(res, 200, { ok: true }); }
		if (c === '/_simular/configurar') { if (corpo.assinatura !== undefined) e.assinatura = !!corpo.assinatura; Object.assign(e.boletos, corpo.boletos || {}); return json(res, 200, { ok: true }); }
		if (c === '/_simular/falhar') { e.falhar = { vezes: Number(corpo.vezes) || 1, status: Number(corpo.status) || 0, perder: !!corpo.perder }; return json(res, 200, { ok: true }); }
		if (c === '/_simular/falharConsulta') { e.falharConsulta = Number(corpo.vezes) || 1; return json(res, 200, { ok: true }); }
		if (c === '/_simular/assinar') { for (const p of e.pagamentos) if (p.situacao === 'PENDENTE') p.situacao = depoisDeAssinar(p); return json(res, 200, { ok: true }); }
		if (c === '/_simular/recusar') { for (const p of e.pagamentos) if (p.situacao === 'PENDENTE') Object.assign(p, { situacao: 'RECUSADO', motivo: corpo.motivo || 'Recusado pelo responsável.' }); return json(res, 200, { ok: true }); }
		if (c === '/_simular/liquidar') { for (const p of e.pagamentos) if (p.situacao === 'AGENDADO') p.situacao = 'PAGO'; return json(res, 200, { ok: true }); }

		if (c === '/token') {
			if (corpo.client_id !== clientId || corpo.grant_type !== 'client_credentials') return json(res, 401, { error: 'invalid_client', error_description: 'client_id não encontrado' });
			const tk = crypto.randomUUID(); tokens.add(tk);
			return json(res, 200, { access_token: tk, id_token: `id-${tk}`, expires_in: 300, token_type: 'Bearer' });
		}
		e.chamadas.push({ metodo: req.method, caminho: c, chave: req.headers['x-idempotency-key'] || '', corpo });
		if (!tokens.has(String(req.headers.authorization || '').replace('Bearer ', '')) || req.headers.client_id !== clientId) return json(res, 401, { mensagem: 'Token inválido' });
		let m;
		if (req.method === 'GET' && e.falharConsulta > 0) { e.falharConsulta -= 1; return erroMensagens(res, 503, '9999', 'Serviço temporariamente indisponível.'); }

		// ---- PIX
		if ((m = c.match(/^\/pix-pagamentos\/v3\/pagamentos\/lotes\/([^/]+)$/))) {
			const lote = m[1];
			if (req.method === 'POST') {
				const itens = corpo.lote || [];
				if (!UUID.test(lote) || !itens.length || itens.length > 10) return erroPix(res, 400, 'O lote deve ter de 1 a 10 pagamentos.');
				const v = [];
				for (const i of itens) {
					if (!UUID.test(i.idItem)) v.push({ razao: 'idItem inválido', propriedade: 'idItem' });
					if (!/^\d+,\d{2}$/.test(i.valor)) v.push({ razao: 'valor inválido', propriedade: 'valor' });
					if (!/^[A-Za-zÀ-ÿ' -]+$/.test((i.destino && i.destino.nome) || '')) v.push({ razao: 'nome do destino inválido', propriedade: 'destino.nome' });
					if (i.meioIniciacao === 'CHAVE' ? !i.destino.chavePix : !(i.destino.ispb && i.destino.conta && i.destino.agencia)) v.push({ razao: 'destino incompleto', propriedade: 'destino' });
				}
				if (v.length) return erroPix(res, 422, 'Pagamento inválido.', v);
				if (e.pagamentos.some((p) => p.lote === lote)) return erroPix(res, 409, 'Lote já cadastrado.');
				const salvar = () => itens.forEach((i) => gravar({ forma: 'PIX', lote, idItem: i.idItem, valor: Number(i.valor.replace(',', '.')), data: i.dataAgendamento, destino: i.destino, e2e: `E02038232${hoje().replace(/-/g, '')}${crypto.randomBytes(8).toString('hex')}`.slice(0, 32) }));
				if (falha(req, res, salvar)) return null;
				salvar();
				return json(res, 202);
			}
			const itens = e.pagamentos.filter((p) => p.lote === lote);
			if (!itens.length) return erroPix(res, 404, 'Lote não encontrado.');
			return json(res, 200, {
				situacao: itens.some((p) => p.situacao === 'PENDENTE') ? 'PENDENTE_ASSINATURA' : 'PROCESSADO', dataHoraCadastramento: new Date().toISOString(),
				lote: itens.map((p) => ({ idItem: p.idItem, endToEndId: p.situacao === 'PENDENTE' ? undefined : p.e2e, status: { PENDENTE: 'PENDENTE_ASSINATURA', AGENDADO: 'AGENDADO', PAGO: 'PROCESSADO_SUCESSO', RECUSADO: 'PROCESSADO_REJEICAO' }[p.situacao], motivo: p.motivo })),
			});
		}
		if ((m = c.match(/^\/pix-pagamentos\/v3\/pagamentos\/pix\/([^/]+)$/))) {
			const p = e.pagamentos.find((x) => x.e2e === m[1]);
			if (!p) return erroPix(res, 404, 'Pagamento não encontrado.');
			return json(res, 200, { endToEndId: p.e2e, valor: p.valor.toFixed(2), estado: { PAGO: 'FINALIZADO', RECUSADO: 'REJEITADO' }[p.situacao] || 'EM_PROCESSAMENTO', dataHoraAtualizacao: `${hoje()}T10:00:00-03:00`, detalheRejeicao: p.motivo });
		}

		// ---- Boleto
		if ((m = c.match(/^\/pagamentos\/v3\/boletos\/pagamentos\/agendamentos\/(\d+)$/)) && req.method === 'DELETE') {
			const p = e.pagamentos.find((x) => x.id === Number(m[1]));
			if (!p || p.situacao !== 'AGENDADO') return erroMensagens(res, 400, '10020', 'Agendamento não encontrado ou já processado.');
			Object.assign(p, { situacao: 'CANCELADO', motivo: 'Cancelado pela API' });
			return json(res, 204);
		}
		if ((m = c.match(/^\/pagamentos\/v3\/boletos\/pagamentos\/([^/]+)\/(idempotency\/)?comprovantes$/))) {
			const p = e.pagamentos.find((x) => (m[2] ? x.chave === decodeURIComponent(m[1]) : x.id === Number(m[1])));
			if (!p) return erroMensagens(res, 404, '10030', 'Pagamento não encontrado.');
			if (p.situacao === 'PENDENTE') return json(res, 200, { resultado: { idPagamento: p.id, situacaoPagamento: 'Pendente de assinatura' } });
			return json(res, 200, { resultado: comprovante(p) });
		}
		if ((m = c.match(/^\/pagamentos\/v3\/boletos\/pagamentos\/(\d{44})$/)) && req.method === 'POST') {
			const chave = req.headers['x-idempotency-key'] || '';
			if (!/^\d{4}-\d{2,14}-[0-9a-f-]{36}$/i.test(chave)) return erroMensagens(res, 400, '10001', 'x-idempotency-key inválida.');
			if (!corpo.identificadorConsulta) return erroMensagens(res, 400, '10003', 'Consulte o boleto antes do pagamento.');
			const salvar = () => gravar({ forma: 'BOLETO', chave, codigoBarras: m[1], valor: corpo.amount, data: corpo.date });
			if (falha(req, res, salvar)) return null;
			const p = salvar();
			return p.situacao === 'PENDENTE' ? json(res, 202) : json(res, 200, { resultado: comprovante(p) });
		}
		if ((m = c.match(/^\/pagamentos\/v3\/boletos\/(\d{44})$/))) {
			const valor = Number(m[1].slice(9, 19)) / 100;
			return json(res, 200, { resultado: { codigoBarras: m[1], valorBoleto: valor, valorAbatimentoDesconto: 0, valorMultaMora: 0, valorPagamento: valor, permiteAlterarValor: false, bloquearPagamento: false, codigoSituacaoBoletoPagamento: '12', identificadorConsulta: crypto.randomUUID(), ...(e.boletos[m[1]] || {}) } });
		}

		// ---- TED
		if ((m = c.match(/^\/spb\/v3\/transferencias\/agendamentos\/(\d+)$/)) && req.method === 'DELETE') {
			const p = e.pagamentos.find((x) => x.forma === 'TED' && x.idExterno === Number(m[1]));
			if (!p || p.situacao !== 'AGENDADO') return erroMensagens(res, 400, 'TED-90', 'Agendamento não encontrado.');
			Object.assign(p, { situacao: 'CANCELADO', motivo: 'Cancelado pela API' });
			return json(res, 200, { resultado: { mensagem: 'Agendamento cancelado.' } });
		}
		if (c === '/spb/v3/transferencias' && req.method === 'POST') {
			const f = corpo.creditorAccount || {};
			if (f.ispb === '02038232') return erroMensagens(res, 400, 'TED-69', 'Conta de destino do Sicoob: use a transferência entre contas.');
			if (!/^\d{8}$/.test(f.ispb || '') || !/^\d{2,13}$/.test(f.number || '')) return erroMensagens(res, 400, 'TED-10', 'Dados da conta de destino inválidos.');
			if (e.pagamentos.some((p) => p.forma === 'TED' && p.idExterno === corpo.idExterno)) return erroMensagens(res, 400, 'TED-71', 'idExterno já utilizado.');
			const salvar = () => gravar({ forma: 'TED', idExterno: corpo.idExterno, valor: corpo.amount, data: corpo.date });
			if (falha(req, res, salvar)) return null;
			salvar();
			return json(res, 202, { resultado: { mensagem: 'Transferência recebida. É necessária a assinatura.' } });
		}
		if ((m = c.match(/^\/spb\/v3\/transferencias\/(\d+)$/))) {
			const p = e.pagamentos.find((x) => x.forma === 'TED' && x.idExterno === Number(m[1]));
			if (!p) return erroMensagens(res, 404, 'TED-102', 'Transferência não encontrada.');
			if (p.situacao === 'PENDENTE') return json(res, 200, { resultado: { status: 'PENDENTE_ASSINATURA', codigoStatus: 1, mensagem: 'Aguardando assinatura' } });
			return json(res, 200, { resultado: { situacao: { AGENDADO: 'AGENDADA', PAGO: 'EFETIVADA', RECUSADO: 'REJEITADA', CANCELADO: 'CANCELADA' }[p.situacao], agendamento: p.situacao === 'AGENDADO', idAgendamento: p.id, numeroControleIF: p.situacao === 'PAGO' ? `STR${p.id}` : null, mensagemErro: p.motivo || null, amount: p.valor, dataLancamento: p.situacao === 'PAGO' ? p.data : null } });
		}

		// ---- Conta Sicoob → conta Sicoob
		if (c === '/conta-corrente/v4/transferencias' && req.method === 'POST') {
			const chave = req.headers['x-idempotency-key'];
			if (!req.headers.id_token || !chave) return json(res, 400, { errors: [{ code: '1', title: 'Cabeçalho obrigatório', detail: 'Informe id_token e x-idempotency-key.' }] });
			const salvar = () => gravar({ forma: 'CREDITO', chave, valor: corpo.amount, data: String(corpo.date).slice(0, 10), situacao: 'PAGO' });
			if (falha(req, res, salvar)) return null;
			const p = salvar(); p.situacao = 'PAGO';
			return json(res, 201, { id: String(p.id) });
		}
		return json(res, 404, { mensagem: 'Rota não simulada' });
	}

	return {
		ouvir: (porta = 0) => new Promise((ok) => { servidor = http.createServer((q, r) => tratar(q, r).catch((x) => json(r, 500, { mensagem: x.message }))); servidor.listen(porta, '127.0.0.1', () => ok(servidor.address().port)); }),
		fechar: () => new Promise((ok) => (servidor ? servidor.close(ok) : ok())),
		estado: () => e,
	};
}

module.exports = { criar, CLIENT_ID };

if (require.main === module) {
	const porta = Number(process.argv[2]) || 3112;
	criar().ouvir(porta).then(() => console.log(`Pagamentos do Sicoob simulados em http://127.0.0.1:${porta}`));
}
