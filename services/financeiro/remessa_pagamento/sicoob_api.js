const crypto = require('crypto');
const { requisicao } = require('../cobranca_bancaria/http');

/*
 * Pagamentos a fornecedores pela API do Sicoob (canal API do convênio): cliente HTTP, montagem dos corpos e leitura das
 * respostas. Sem banco de dados: quem grava é envio_api.js. Resumo das APIs em
 * docs/manuais/bancos/sicoob/pagamentos_api.md.
 *
 *   PIX (chave ou dados bancários)   Pix Pagamentos v3: lote de até 10 (POST .../lotes/{uuid}); só no dia (não há cancelamento)
 *   BOLETO                           Cobrança Bancária Pagamentos v3: consulta o boleto e paga ou agenda
 *   TED (outros bancos)              SPB Transferências v3: no dia ou agendada
 *   CREDITO (conta Sicoob)           Conta Corrente Transferências v4: só no dia (sem consulta nem cancelamento)
 *
 * Toda falha vira ErroBanco com `tipo`:
 *   NAO_ENVIADO    certeza de que o pedido não foi processado (autenticação, limite de chamadas, servidor fora): pode tentar de novo
 *   RECUSADO       o banco respondeu que não aceita (dados, saldo, horário)
 *   SEM_RESPOSTA   o banco pode ter recebido (tempo esgotado, erro 5xx, chave repetida): NUNCA enviar de novo sozinho
 */

const ISPB = '02038232';
const PRODUCAO = 'https://api.sicoob.com.br';
const SANDBOX = 'https://sandbox.sicoob.com.br/sicoob/sandbox';
const TOKEN = 'https://auth.sicoob.com.br/auth/realms/cooperado/protocol/openid-connect/token';
const LIBERACAO = 'PAGAMENTO_BANCARIO_LIBERADO';

const APIS = {
	pix: { caminho: '/pix-pagamentos/v3', sandbox: '/pix-pagamentos/v2', escopos: 'pixpagamentos_escrita pixpagamentos_consulta', porSegundo: 1 },
	boleto: { caminho: '/pagamentos/v3', sandbox: '/cobranca-bancaria-pagamentos/v3', escopos: 'pagamentos_inclusao pagamentos_consulta pagamentos_alteracao', porSegundo: 2 },
	ted: { caminho: '/spb/v3', sandbox: '/spb/v2', escopos: 'spb_escrita spb_consulta openid', porSegundo: 2 },
	conta: { caminho: '/conta-corrente/v4', sandbox: '/conta-corrente/v4', escopos: 'cco_transferencias openid', porSegundo: 2 },
};
const ITENS_POR_LOTE = 10;

class ErroBanco extends Error {
	constructor(tipo, mensagem, extra = {}) {
		super(mensagem);
		this.name = 'ErroBanco';
		this.tipo = tipo;
		Object.assign(this, extra);
	}
}

const texto = (v) => String(v ?? '').trim();
const dig = (v) => String(v ?? '').replace(/\D/g, '');
const dinheiro = (v) => Math.round((Number(v) || 0) * 100) / 100;
const ascii = (v) => String(v ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '');
/** Nome como o PIX aceita: só letras, espaço, apóstrofo e hífen. */
const nomePix = (v) => ascii(v).replace(/&/g, ' E ').replace(/[^A-Za-z' -]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 100);
const valorPix = (v) => dinheiro(v).toFixed(2).replace('.', ',');
const uuid = () => crypto.randomUUID();
const dataDe = (v) => (/^\d{4}-\d{2}-\d{2}/.test(String(v || '')) ? String(v).slice(0, 10) : '');

// ---------- montagem ----------

/** Conta do Sicoob como a API espera: cooperativa com 4 dígitos (sem o dígito) e conta com o dígito, só números. */
const contaDaEmpresa = (e) => ({ cooperativa: dig(e.agencia).padStart(4, '0').slice(-4), conta: `${dig(e.conta)}${dig(e.contaDv)}`, pessoa: dig(e.documento).length === 11 ? 'F' : 'J' });
const contaDoFavorecido = (f) => `${dig(f.conta)}${/^\d$/.test(texto(f.contaDv)) ? f.contaDv : (texto(f.contaDv).toUpperCase() === 'X' ? '0' : '')}`;
const pessoaIso = (doc) => (dig(doc).length === 11 ? 'NATURAL_PERSON' : 'LEGAL_PERSON');
const TIPO_CONTA_ISO = { CC: 'CACC', PP: 'SVGS', PG: 'TRAN' };
const TIPO_CONTA_PIX = { CC: 'CORRENTE', PP: 'POUPANCA', PG: 'CONTAPAGAMENTO' };

/**
 * Forma do pagamento por conta (sem boleto e sem chave PIX): conta corrente Sicoob → transferência interna; poupança
 * Sicoob (a transferência interna só aceita conta corrente e a TED não aceita destino Sicoob) e conta de pagamento de
 * fintech (nem sempre recebe TED) → PIX por dados bancários; demais → TED.
 */
const formaDaConta = (banco, tipoConta) => {
	if (tipoConta === 'PG' || (banco === '756' && tipoConta === 'PP')) return 'PIX';
	return banco === '756' ? 'CREDITO' : 'TED';
};

/** Formas que a API não cancela: só saem do SAX Web no dia do pagamento. */
const soNoDia = (forma) => forma === 'PIX' || forma === 'CREDITO';

/** O que impede o pagamento de ir pela API. Devolve a lista de { codigo, mensagem }. */
function problemas(p) {
	const erros = [];
	const falta = (mensagem) => erros.push({ codigo: 'API', mensagem });
	const f = p.favorecido || {};
	if (p.forma === 'BOLETO') {
		if (!/^\d{44}$/.test(p.boleto && p.boleto.codigoBarras)) falta('Código de barras do boleto incompleto.');
		else if (p.boleto.codigoBarras[0] === '8') falta('Conta de consumo ou tributo ainda não vai pela API do Sicoob: pague pelo aplicativo do banco.');
		return erros;
	}
	if (!nomePix(f.nome)) falta('Nome do favorecido vazio.');
	if (p.forma === 'PIX' && f.pixChave) return erros;
	if (!dig(f.conta)) falta('Conta do fornecedor vazia no cadastro.');
	if (p.forma !== 'CREDITO' && !/^\d{8}$/.test(dig(f.ispb))) falta('O banco do fornecedor está sem o código ISPB no cadastro de Bancos.');
	return erros;
}

function corpoPix(empresa, itens) {
	const c = contaDaEmpresa(empresa);
	return {
		lote: itens.map(({ chave, pagamento: p }) => {
			const f = p.favorecido;
			const comum = {
				idItem: chave, valor: valorPix(p.valor), descricao: ascii(p.mensagem).slice(0, 140), dataAgendamento: p.data,
				origem: { cpfCnpj: dig(empresa.documento), nome: nomePix(empresa.nome), ispb: ISPB, conta: c.conta, agencia: c.cooperativa, tipo: 'CORRENTE' },
			};
			if (f.pixChave) return { ...comum, meioIniciacao: 'CHAVE', destino: { chavePix: f.pixChave, cpfCnpj: dig(f.documento), nome: nomePix(f.nome) } };
			return {
				...comum, meioIniciacao: 'MANUAL',
				destino: { ispb: dig(f.ispb), conta: contaDoFavorecido(f), agencia: dig(f.agencia).padStart(4, '0'), tipo: TIPO_CONTA_PIX[f.tipoConta] || 'CORRENTE', cpfCnpj: dig(f.documento), nome: nomePix(f.nome) },
			};
		}),
	};
}

/**
 * Corpo do pagamento do boleto a partir da consulta (`b`). Sem corpo e com `recusa` quando não pode ser pago: bloqueado
 * no banco, ou com valor diferente do título num boleto que não aceita outro valor.
 */
function corpoBoleto(empresa, p, b) {
	const moeda = (v) => dinheiro(v).toFixed(2).replace('.', ',');
	if (b.bloquearPagamento === true) return { recusa: texto(b.mensagemBloqueioPagamento) || 'O banco bloqueou o pagamento deste boleto.' };
	const noBanco = dinheiro(b.valorPagamento || b.valorBoleto);
	const valor = dinheiro(p.valor);
	const diferente = noBanco > 0 && Math.abs(noBanco - valor) >= 0.01;
	if (diferente && b.permiteAlterarValor !== true) return { recusa: `O banco informa R$ ${moeda(noBanco)} para este boleto e o título está com R$ ${moeda(valor)}: ajuste os juros ou o desconto do título.` };
	const c = contaDaEmpresa(empresa);
	return {
		corpo: {
			identificadorConsulta: b.identificadorConsulta, valorBoleto: dinheiro(b.valorBoleto), valorDescontoAbatimento: dinheiro(b.valorAbatimentoDesconto),
			valorMultaMora: dinheiro(b.valorMultaMora), descricaoObservacao: ascii(p.mensagem).slice(0, 40), aceitaValorDivergente: diferente,
			numeroCpfCnpjPortador: dig(empresa.documento), nomePortador: ascii(empresa.nome).slice(0, 50), amount: valor, date: p.data,
			debtorAccount: { issuer: c.cooperativa, number: c.conta, accountType: 0, personType: c.pessoa === 'F' ? 0 : 1 },
		},
	};
}

function corpoTed(empresa, p, { idExterno, finalidade }) {
	const c = contaDaEmpresa(empresa);
	const f = p.favorecido;
	return {
		idExterno, date: p.data, amount: dinheiro(p.valor), finalidade: String(Number(finalidade) || 5), numeroPa: '0', historico: ascii(p.mensagem).slice(0, 100),
		debtorAccount: { ispb: ISPB, issuer: c.cooperativa, number: c.conta, accountType: 'CACC', personType: pessoaIso(empresa.documento) },
		creditorAccount: { ispb: dig(f.ispb), issuer: dig(f.agencia).padStart(4, '0').slice(-4), number: contaDoFavorecido(f), accountType: TIPO_CONTA_ISO[f.tipoConta] || 'CACC', personType: pessoaIso(f.documento) },
		creditor: { name: ascii(f.nome).slice(0, 80), personType: pessoaIso(f.documento), cpfCnpj: dig(f.documento) },
	};
}

function corpoConta(empresa, p) {
	const c = contaDaEmpresa(empresa);
	const f = p.favorecido;
	const pessoa = (doc) => (dig(doc).length === 11 ? 0 : 1);
	return {
		amount: dinheiro(p.valor), date: `${p.data}T00:00:00.000Z`,
		debtorAccount: { issuer: c.cooperativa, number: c.conta, accountType: 0, personType: pessoa(empresa.documento) },
		creditorAccount: { issuer: dig(f.agencia).padStart(4, '0').slice(-4), number: contaDoFavorecido(f), accountType: 0, personType: pessoa(f.documento) },
	};
}

// ---------- leitura das respostas ----------
// Resultado comum: { situacao: EN|AG|PG|ER|CA, assinatura, mensagem, idBanco, autenticacao, dataReal, valorReal }

const ASSINATURA = 'Aguardando a assinatura do responsável no aplicativo do Sicoob.';
const resultado = (situacao, extra = {}) => ({ situacao, assinatura: false, mensagem: '', idBanco: '', autenticacao: '', dataReal: '', valorReal: 0, ...extra });

function lerItemPix(i) {
	const e2e = texto(i.endToEndId);
	const base = { idBanco: e2e || texto(i.idItem), autenticacao: e2e, mensagem: texto(i.motivo) };
	switch (texto(i.status).toUpperCase()) {
		case 'PENDENTE_ASSINATURA': return resultado('EN', { ...base, assinatura: true, mensagem: ASSINATURA });
		case 'AGENDADO': return resultado('AG', base);
		case 'PROCESSADO_SUCESSO': return resultado('PG', base);
		case 'PROCESSADO_ERRO': case 'PROCESSADO_REJEICAO': return resultado('ER', { ...base, mensagem: base.mensagem || 'PIX recusado pelo banco.' });
		default: return resultado('EN', { ...base, mensagem: base.mensagem || 'Em processamento no banco.' });
	}
}

/** Situação do PIX pelo endToEndId: só FINALIZADO é pago. */
function lerPix(x, anterior) {
	const estado = texto(x.estado).toUpperCase();
	const valorReal = dinheiro(String(x.valor ?? '').replace(',', '.'));
	if (estado === 'FINALIZADO') return { ...anterior, situacao: 'PG', valorReal, dataReal: dataDe(x.dataHoraAtualizacao), mensagem: '' };
	if (estado === 'REJEITADO' || estado === 'NAO_REALIZADO') {
		const d = x.detalheRejeicao;
		return { ...anterior, situacao: 'ER', mensagem: texto(d && typeof d === 'object' ? (d.descricao || d.motivo || d.codigo) : d) || anterior.mensagem || 'PIX recusado pelo banco.' };
	}
	return { ...anterior, situacao: 'EN', mensagem: 'Em processamento no banco.' };
}

function lerComprovante(x) {
	const detalhe = texto(x.descricaoDetalheSituacao);
	const s = ascii(x.situacaoPagamento).toUpperCase();
	const base = { idBanco: texto(x.idPagamento), autenticacao: texto(x.numeroAutenticacaoPagamento), mensagem: detalhe };
	if (/ASSINATURA/.test(s) || (!s && /ASSINATURA/i.test(ascii(detalhe)))) return resultado('EN', { ...base, assinatura: true, mensagem: ASSINATURA });
	if (/^EFETIVAD/.test(s)) return resultado('PG', { ...base, mensagem: '', dataReal: dataDe(x.dataPagamento), valorReal: dinheiro(x.valorPagamento) });
	if (/^AGENDAD/.test(s)) return resultado('AG', base);
	if (/^REJEITAD/.test(s)) return resultado('ER', { ...base, mensagem: detalhe || 'Pagamento rejeitado pelo banco.' });
	if (/^CANCELAD/.test(s)) return resultado('CA', { ...base, mensagem: detalhe || 'Agendamento cancelado no banco.' });
	return resultado('EN', { ...base, mensagem: detalhe || 'Em processamento no banco.' });
}

/**
 * Situação da TED. O manual não traz a lista dos códigos: só uma palavra inequívoca muda a situação (o pago dá baixa no
 * título); qualquer outra fica "em processamento", com o texto do banco à vista.
 */
function lerTed(x) {
	const s = ascii(x.situacao || x.status).toUpperCase().replace(/_/g, ' ');
	const detalhe = texto(x.mensagemErro || x.mensagem);
	const controle = texto(x.numeroControleIF);
	const base = { idBanco: controle || texto(x.idAgendamento), autenticacao: controle, mensagem: detalhe };
	if (/ASSINATURA/.test(`${s} ${ascii(detalhe).toUpperCase()}`)) return resultado('EN', { ...base, assinatura: true, mensagem: ASSINATURA });
	if (/\bNAO\b|REJEIT|RECUS|DEVOLV|ERRO|FALHA|INVALID/.test(s)) return resultado('ER', { ...base, mensagem: detalhe || `TED recusada pelo banco (${texto(x.situacao || x.status)}).` });
	if (/CANCELAD/.test(s)) return resultado('CA', { ...base, mensagem: detalhe || 'Agendamento cancelado no banco.' });
	if (/^(TED )?(EFETIVAD|LIQUIDAD|CONCLUID|FINALIZAD)[AO]$/.test(s)) return resultado('PG', { ...base, mensagem: '', dataReal: dataDe(x.dataLancamento), valorReal: dinheiro(x.amount) });
	if (/^(TED )?AGENDAD[AO]$/.test(s) || (!s && x.agendamento === true)) return resultado('AG', base);
	return resultado('EN', { ...base, mensagem: detalhe || (s ? `Situação no banco: ${texto(x.situacao || x.status)}.` : 'Em processamento no banco.') });
}

// ---------- erros ----------

const SEM_CONEXAO = /^(ECONNREFUSED|ENOTFOUND|EAI_AGAIN|EHOSTUNREACH|ENETUNREACH|EPROTO|CERT_|DEPTH_ZERO|UNABLE_TO|SELF_SIGNED|ERR_TLS|ERR_SSL|ERR_OSSL)/;
// Chave de idempotência ou número externo repetido: o banco já recebeu este pedido
const REPETIDO = new Set(['TED-45', 'TED-71']);

function mensagensDoErro(r) {
	const j = r.json || {};
	const lista = [];
	for (const m of j.mensagens || []) lista.push([texto(m.codigo), texto(m.mensagem)]);
	for (const m of j.errors || (Array.isArray(j) ? j : [])) lista.push([texto(m.code || m.codigo), texto(m.detail || m.title || m.mensagem)]);
	for (const v of j.violacoes || []) lista.push(['', `${texto(v.razao)}${v.propriedade ? ` (${v.propriedade})` : ''}`]);
	if (!lista.length && (j.detail || j.title)) lista.push([texto(j.code), texto(j.detail || j.title)]);
	if (!lista.length && (j.mensagem || j.message)) lista.push([texto(j.codigo || j.code), texto(j.mensagem || j.message)]);
	return lista.filter(([, m]) => m);
}

function erroDaResposta(r) {
	const lista = mensagensDoErro(r);
	const codigos = lista.map(([c]) => c).filter(Boolean);
	const mensagem = lista.map(([c, m]) => (c && !m.includes(c) ? `${c} - ${m}` : m)).join('; ').slice(0, 400) || `O Sicoob respondeu com o erro HTTP ${r.status}.`;
	let tipo = 'RECUSADO';
	if ([401, 403, 429].includes(r.status)) tipo = 'NAO_ENVIADO';
	else if (r.status >= 500 || r.status === 408 || r.status === 409 || codigos.some((c) => REPETIDO.has(c))) tipo = 'SEM_RESPOSTA';
	return new ErroBanco(tipo, mensagem, { status: r.status, codigos });
}

/** Falha de rede de um envio: sem conexão = não chegou ao banco; o resto pode ter chegado. */
function erroDaRede(e) {
	if (e instanceof ErroBanco) return e;
	const nao = SEM_CONEXAO.test(String(e.codigoRede || '')) || (e.status && e.status !== 502);
	return new ErroBanco(nao ? 'NAO_ENVIADO' : 'SEM_RESPOSTA', e.message, { status: 0 });
}

// ---------- cliente ----------

const tokens = new Map();

/** conf: { chave (empresa:convênio), ambiente: PRODUCAO|TESTES, clientId, certPem, chavePem } */
function criarCliente(conf) {
	const testes = conf.ambiente === 'TESTES';
	const simulador = texto(process.env.PAGAMENTO_SICOOB_URL).replace(/\/+$/, '');
	const base = (api) => (simulador ? simulador + APIS[api].caminho : (testes ? SANDBOX + APIS[api].sandbox : PRODUCAO + APIS[api].caminho));

	async function token(api, forcar = false) {
		if (testes && !simulador) {
			const fixo = texto(process.env.PAGAMENTO_SICOOB_SANDBOX_TOKEN);
			if (!fixo) throw new ErroBanco('NAO_ENVIADO', 'O ambiente de testes do Sicoob usa um token fixo, que não está configurado no servidor (PAGAMENTO_SICOOB_SANDBOX_TOKEN).');
			return { acesso: fixo, identidade: fixo };
		}
		const chave = `${conf.chave}|${conf.ambiente}|${conf.clientId}|${api}`;
		const guardado = tokens.get(chave);
		if (!forcar && guardado && guardado.validade > Date.now()) return guardado;
		let r;
		try {
			r = await requisicao({
				url: process.env.PAGAMENTO_SICOOB_TOKEN_URL || TOKEN, metodo: 'POST', cert: conf.certPem, key: conf.chavePem, liberacao: LIBERACAO,
				form: { grant_type: 'client_credentials', client_id: conf.clientId, scope: APIS[api].escopos },
			});
		} catch (e) {
			throw new ErroBanco('NAO_ENVIADO', e.message);
		}
		const j = r.json || {};
		if (r.status !== 200 || !j.access_token) {
			const motivo = texto(j.error_description || j.error);
			throw new ErroBanco('NAO_ENVIADO', `O Sicoob recusou a autenticação (HTTP ${r.status}${motivo ? `: ${motivo}` : ''}). Confira o client_id, o certificado, o IP cadastrado e as permissões de pagamento do aplicativo no portal do Sicoob.`, { status: r.status });
		}
		const novo = { acesso: j.access_token, identidade: j.id_token || j.access_token, validade: Date.now() + (Math.max(Number(j.expires_in) || 300, 60) - 30) * 1000 };
		tokens.set(chave, novo);
		return novo;
	}

	async function chamar(api, metodo, caminho, { query = null, corpo = null, chave = '', identidade = false } = {}) {
		const qs = query ? `?${new URLSearchParams(query).toString()}` : '';
		for (let tentativa = 1; ; tentativa += 1) {
			const tk = await token(api, tentativa === 2);
			let r;
			try {
				r = await requisicao({
					url: `${base(api)}${caminho}${qs}`, metodo, corpo, cert: conf.certPem, key: conf.chavePem, liberacao: LIBERACAO,
					cabecalhos: {
						Authorization: `Bearer ${tk.acesso}`, client_id: conf.clientId || '',
						...(chave ? { 'x-idempotency-key': chave } : {}), ...(identidade ? { id_token: tk.identidade } : {}),
					},
					limite: { chave: `pagar|${api}|${conf.chave}`, porSegundo: simulador ? 0 : APIS[api].porSegundo },
				});
			} catch (e) {
				throw erroDaRede(e);
			}
			if (r.status === 401 && tentativa === 1) continue;
			if (r.status >= 200 && r.status < 300) return r;
			throw erroDaResposta(r);
		}
	}
	const corpoDe = (r) => { const x = r.json && r.json.resultado !== undefined ? r.json.resultado : r.json; return (Array.isArray(x) ? x[0] : x) || {}; };

	return {
		/** Autentica nas quatro APIs. Devolve [{ api, ok, mensagem }]. */
		async testar() {
			const saida = [];
			for (const api of Object.keys(APIS)) {
				try { await token(api, true); saida.push({ api, ok: true, mensagem: '' }); } catch (e) { saida.push({ api, ok: false, mensagem: e.message }); }
			}
			return saida;
		},

		async enviarPix(lote, empresa, itens) {
			await chamar('pix', 'POST', `/pagamentos/lotes/${lote}`, { corpo: corpoPix(empresa, itens) });
			return new Map(itens.map((i) => [i.chave, resultado('EN', { idBanco: i.chave, mensagem: 'Recebido pelo banco.' })]));
		},

		/** Situação dos itens do lote: Map idItem → resultado. */
		async consultarPix(lote) {
			const j = corpoDe(await chamar('pix', 'GET', `/pagamentos/lotes/${lote}`));
			const itens = j.lote || [];
			const saida = new Map();
			for (const i of itens) {
				let r = lerItemPix(!i.status && /PENDENTE_ASSINATURA/i.test(j.situacao || '') ? { ...i, status: 'PENDENTE_ASSINATURA' } : i);
				if (r.situacao === 'PG') {
					// Sem o endToEndId não há como confirmar a liquidação: espera a próxima consulta
					if (!texto(i.endToEndId)) r = { ...r, situacao: 'EN', mensagem: 'Processado, aguardando a confirmação do banco.' };
					else r = lerPix(corpoDe(await chamar('pix', 'GET', `/pagamentos/pix/${encodeURIComponent(i.endToEndId)}`)), r);
				}
				saida.set(texto(i.idItem), r);
			}
			return saida;
		},

		async consultarBoleto(codigoBarras, empresa, data) {
			return corpoDe(await chamar('boleto', 'GET', `/boletos/${codigoBarras}`, { query: { numeroConta: contaDaEmpresa(empresa).conta, dataPagamento: data } }));
		},
		async pagarBoleto(codigoBarras, corpo, chave) {
			const r = await chamar('boleto', 'POST', `/boletos/pagamentos/${codigoBarras}`, { corpo, chave });
			if (r.status === 200) return lerComprovante(corpoDe(r));
			// 202: pendente de assinatura. O número do pagamento só vem depois; a consulta é pela chave do envio
			return resultado('EN', { assinatura: r.status === 202, idBanco: texto(corpoDe(r).idPagamento) || chave, mensagem: r.status === 202 ? ASSINATURA : 'Recebido pelo banco.' });
		},
		async consultarPagamentoBoleto({ chave, idBanco }, empresa) {
			const porId = idBanco && idBanco !== chave;
			const caminho = porId ? `/boletos/pagamentos/${encodeURIComponent(idBanco)}/comprovantes` : `/boletos/pagamentos/${encodeURIComponent(chave)}/idempotency/comprovantes`;
			const r = await chamar('boleto', 'GET', caminho, porId ? { query: { numeroConta: contaDaEmpresa(empresa).conta } } : {});
			if (r.status === 204) return null;
			return lerComprovante(corpoDe(r));
		},
		async cancelarBoleto(idPagamento, empresa) {
			await chamar('boleto', 'DELETE', `/boletos/pagamentos/agendamentos/${encodeURIComponent(idPagamento)}`, { corpo: { numeroConta: Number(contaDaEmpresa(empresa).conta) } });
		},

		async enviarTed(empresa, pagamento, { idExterno, finalidade, chave }) {
			await chamar('ted', 'POST', '/transferencias', { corpo: corpoTed(empresa, pagamento, { idExterno, finalidade }), chave });
			return resultado('EN', { assinatura: true, idBanco: String(idExterno), mensagem: ASSINATURA });
		},
		async consultarTed(idExterno) {
			const x = corpoDe(await chamar('ted', 'GET', `/transferencias/${idExterno}`));
			return { ...lerTed(x), valorInformado: dinheiro(x.amount) };
		},
		async cancelarTed(idExterno) {
			await chamar('ted', 'DELETE', `/transferencias/agendamentos/${idExterno}`, { chave: uuid() });
		},

		/** 201 = transferência feita (a API não tem consulta: é a única confirmação). */
		async transferir(empresa, pagamento, chave) {
			const r = await chamar('conta', 'POST', '/transferencias', { corpo: corpoConta(empresa, pagamento), chave, identidade: true });
			const x = corpoDe(r);
			if (r.status !== 201) return resultado('EN', { assinatura: r.status === 202, idBanco: chave, mensagem: r.status === 202 ? ASSINATURA : `O banco respondeu HTTP ${r.status}, sem confirmar a transferência.` });
			return resultado('PG', { idBanco: texto(x.id || x.idTransferencia || x.numeroDocumento) || chave, dataReal: pagamento.data, valorReal: dinheiro(pagamento.valor) });
		},
	};
}

/** Chave de idempotência do boleto: cooperativa-conta-UUID. */
const chaveBoleto = (empresa) => { const c = contaDaEmpresa(empresa); return `${c.cooperativa}-${c.conta}-${uuid()}`; };

module.exports = {
	ErroBanco, ISPB, ITENS_POR_LOTE, APIS, criarCliente, problemas, formaDaConta, soNoDia, uuid, chaveBoleto, contaDaEmpresa,
	corpoPix, corpoBoleto, corpoTed, corpoConta, lerItemPix, lerPix, lerComprovante, lerTed, erroDaResposta, erroDaRede, nomePix,
};
