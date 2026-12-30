const b = require('../baixa/banco');
const servico = require('./index');
const convenioApi = require('./convenio_api');
const sicoob = require('./sicoob_api');
const auditoria = require('../../../utils/auditoria');

const { ErroRemessa } = servico;
const { ErroBanco } = sicoob;

/*
 * Envio e consulta dos pagamentos no canal API (Sicoob), sobre as mesmas remessas do arquivo (index.js).
 *
 * Ordem que evita o pagamento em dobro:
 *   1. RESERVA    numa transação própria, o item recebe CHAVE_ENVIO (só se ainda estava vazia) e a remessa vira "Enviada";
 *   2. ENVIO      a chamada ao banco, fora de transação;
 *   3. RESPOSTA   outra transação grava o resultado. ID_BANCO vazio com CHAVE_ENVIO preenchida = o banco não respondeu:
 *                 o título fica travado ("Conferir no banco") e NUNCA é reenviado sozinho. A consulta resolve o PIX, o
 *                 boleto e a TED; o que ela não resolver, o Financeiro confere no extrato e informa (resolver()).
 * A chave só é solta quando há certeza de que o banco não processou (ErroBanco NAO_ENVIADO).
 *
 * PIX e transferência entre contas Sicoob não têm cancelamento na API: só são enviados no dia do pagamento (cron.js).
 */

const FIN = b.FIN;
const txt = (v) => String(v ?? '').trim();
const agoraTexto = () => { const a = b.agora(); return `${a.data} ${a.hora}`; };
const REQ_ROTINA = () => ({ userId: 0, headers: {}, origemAuditoria: 'API BANCO' });
const ROTULOS_BAIXA = { data_pagamento: 'Data de pagamento', valor_pago: 'Valor pago', juros: 'Juros', desconto: 'Desconto' };
const JANELA_CONSULTA_DIAS = 60;

async function auditarBaixas(req, baixas) {
	for (const f of baixas) {
		await auditoria.registrar(req || REQ_ROTINA(), { tabela: 'ct_pagar', entidade: 'Conta a pagar', registroId: f.codigo, acao: 'A', antes: f.antes, depois: f.depois, rotulos: ROTULOS_BAIXA, descricao: 'baixa pela API do banco' });
	}
}

const SQL_ITENS = () => `SELECT i.ID AS id, i.PAGAR_ID AS codigo, i.REMESSA_ID AS remessa, i.FORMA AS forma, i.VALOR AS valor, i.DADOS AS dados, i.SITUACAO AS situacao,
		DATE_FORMAT(i.DATA_PAGAMENTO, '%Y-%m-%d') AS data, i.CHAVE_ENVIO AS chave, i.LOTE_API AS lote, i.ID_BANCO AS id_banco, r.CONVENIO_ID AS convenio, r.SITUACAO AS remessa_situacao,
		pt.AGUARDA_ASSINATURA AS assinatura, pt.CANCELAR AS cancelar, pt.ITEM_ID AS item_atual, DATE_FORMAT(i.ATUALIZADO_EM, '%Y-%m-%d %H:%i:%s') AS atualizado_em
	FROM ${FIN()}.pagamento_remessa_item i JOIN ${FIN()}.pagamento_remessa r ON r.ID = i.REMESSA_ID
	LEFT JOIN ${FIN()}.pagamento_titulo pt ON pt.PAGAR_ID = i.PAGAR_ID LEFT JOIN ${FIN()}.ct_pagar p ON p.CODIGO = i.PAGAR_ID
	WHERE i.MOVIMENTO = 'I' AND r.NOME_ARQUIVO LIKE '${servico.PREFIXO_API}%'`;
const itemDe = (l) => ({ ...l, pagamento: (() => { try { return JSON.parse(l.dados); } catch (e) { return {}; } })() });

// ---------- resposta do banco ----------

/** Grava o resultado (sicoob_api.js) de um item em andamento; baixa o título quando pago. */
async function aplicar(conv, itemId, r, resumo) {
	return b.comTravaCodBaixa(() => b.emTransacao(null, async (t) => {
		// Trava o item: duas consultas ao mesmo tempo não dão baixa duas vezes
		const [item] = await b.consultar(`SELECT ID AS id, PAGAR_ID AS codigo, REMESSA_ID AS remessa, SITUACAO AS situacao, VALOR AS valor, SEU_NUMERO AS seu,
				DATE_FORMAT(DATA_PAGAMENTO, '%Y-%m-%d') AS data FROM ${FIN()}.pagamento_remessa_item WHERE ID = :id FOR UPDATE`, { id: itemId }, t);
		if (!item || !['EN', 'AG'].includes(item.situacao)) return;
		const agora = agoraTexto();
		const [pt] = await b.consultar(`SELECT AGUARDA_ASSINATURA AS assinatura, ITEM_ID AS atual FROM ${FIN()}.pagamento_titulo WHERE PAGAR_ID = :p`, { p: item.codigo }, t);
		const atual = pt && Number(pt.atual) === Number(item.id);
		const paga = r.situacao === 'PG';
		// Sem a data no retorno: o dia do pagamento, ou hoje quando a assinatura saiu depois dele
		const hoje = b.agora().data;
		const dataReal = paga ? (b.dataValida(r.dataReal) || (pt && pt.assinatura === 'S' && hoje > item.data ? hoje : item.data)) : null;
		await b.executar(`UPDATE ${FIN()}.pagamento_remessa_item SET SITUACAO = :sit, MENSAGEM = :msg, ID_BANCO = IF(:id_banco = '', ID_BANCO, :id_banco),
				AUTENTICACAO = IF(:aut = '', AUTENTICACAO, :aut), DATA_REAL = :dreal, VALOR_REAL = :vreal, CONSULTADO_EM = :agora, ATUALIZADO_EM = :agora WHERE ID = :id`, {
			id: item.id, sit: r.situacao, msg: txt(r.mensagem).slice(0, 255), id_banco: txt(r.idBanco).slice(0, 64), aut: txt(r.autenticacao).slice(0, 64),
			dreal: dataReal, vreal: paga ? b.r2(r.valorReal) || b.r2(item.valor) : 0, agora,
		}, t);
		const assinatura = r.situacao === 'EN' && r.assinatura;
		if (atual) {
			await b.executar(`UPDATE ${FIN()}.pagamento_titulo SET AGUARDA_ASSINATURA = :a, MOTIVO = IF(:en = 1, :msg, MOTIVO), ATUALIZADO_EM = :agora WHERE PAGAR_ID = :p`,
				{ p: item.codigo, a: assinatura ? 'S' : 'N', en: r.situacao === 'EN' ? 1 : 0, msg: txt(r.mensagem).slice(0, 255), agora }, t);
		}
		const ref = { codigo: item.codigo, seu_numero: item.seu, mensagem: txt(r.mensagem).slice(0, 200) };
		if (r.situacao === 'EN') { (assinatura ? resumo.assinatura : resumo.andamento).push(ref); return; }
		await servico.aplicarSituacao(t, { conv, item, it: { situacao: r.situacao, data: item.data, dataReal, valorReal: r.valorReal, autenticacao: r.autenticacao }, ref, resumo, agora });
		await b.executar(`UPDATE ${FIN()}.pagamento_remessa SET SITUACAO = 'R' WHERE ID = :r AND SITUACAO IN ('L', 'E')`, { r: item.remessa }, t);
	}));
}

/** O banco respondeu, com todas as letras, que o pagamento não existe (tempo esgotado ou outro erro não diz isso). */
const NAO_EXISTE = (e) => e.tipo === 'RECUSADO' && (e.status === 404 || /n[ãa]o (foi )?(encontrad|localizad)/i.test(e.message));

const novoResumo = () => ({ ...servico.resumoVazio(), assinatura: [], andamento: [], conferir: [], nao_enviados: [], ausentes: [], enviados: 0 });
const contar = (resumo) => Object.fromEntries(Object.entries(resumo).map(([k, v]) => [k, Array.isArray(v) ? v.length : v]));

// ---------- envio ----------

/** Item que não vai mais ao banco (dia passou, título alterado): encerra o envio e devolve o título a "Títulos a enviar". */
async function encerrar(t, item, situacao, motivo) {
	const agora = agoraTexto();
	await b.executar(`UPDATE ${FIN()}.pagamento_remessa_item SET SITUACAO = :s, MENSAGEM = :m, ATUALIZADO_EM = :agora WHERE ID = :id`, { id: item.id, s: situacao, m: motivo.slice(0, 255), agora }, t);
	await b.executar(`UPDATE ${FIN()}.pagamento_titulo SET SITUACAO = :s, CANCELAR = 'N', AGUARDA_ASSINATURA = 'N', MOTIVO = :m, ATUALIZADO_EM = :agora WHERE PAGAR_ID = :p AND ITEM_ID = :id`,
		{ p: item.codigo, id: item.id, s: situacao, m: motivo.slice(0, 255), agora }, t);
}

/**
 * Reserva os itens para envio (chaves: Map id → CHAVE_ENVIO). Confere de novo, com o título travado: alterado, baixado ou
 * com a aprovação desfeita não vai. Devolve os ids reservados.
 */
async function reservar(remessaId, itens, chaves, lote, usuario, resumo) {
	return b.emTransacao(null, async (t) => {
		const [rem] = await b.consultar(`SELECT SITUACAO AS situacao FROM ${FIN()}.pagamento_remessa WHERE ID = :id FOR UPDATE`, { id: remessaId }, t);
		if (!rem || !['L', 'E', 'R'].includes(rem.situacao)) return [];
		const agora = agoraTexto();
		const reservados = [];
		for (const item of itens) {
			const [l] = await b.consultar(`SELECT i.SITUACAO AS situacao, i.CHAVE_ENVIO AS chave, p.CODIGO AS existe, p.VALOR_PAGO AS valor_pago, p.LIBERADO_PAGAMENTO AS liberado,
					a.SITUACAO AS alcada, pt.CANCELAR AS cancelar, pt.ITEM_ID AS atual, pt.SITUACAO AS titulo
				FROM ${FIN()}.pagamento_remessa_item i LEFT JOIN ${FIN()}.ct_pagar p ON p.CODIGO = i.PAGAR_ID LEFT JOIN ${FIN()}.pagamento_titulo pt ON pt.PAGAR_ID = i.PAGAR_ID
				LEFT JOIN ${FIN()}.aprovacao_titulo a ON a.PAGAR_ID = i.PAGAR_ID WHERE i.ID = :id FOR UPDATE`, { id: item.id }, t);
			if (!l || l.situacao !== 'EN' || l.chave) continue;
			const aprovado = l.alcada ? l.alcada === 'AP' : l.liberado === 'S';
			if (!l.existe || Number(l.valor_pago) > 0 || l.cancelar === 'S' || Number(l.atual) !== Number(item.id) || l.titulo !== 'RE' || !aprovado) {
				const motivo = 'Não enviado: o título foi alterado, baixado ou perdeu a aprovação depois de gerada a remessa.';
				await encerrar(t, item, 'CA', motivo);
				resumo.cancelados.push({ codigo: item.codigo, mensagem: motivo });
				continue;
			}
			await b.executar(`UPDATE ${FIN()}.pagamento_remessa_item SET CHAVE_ENVIO = :chave, LOTE_API = :lote, ID_BANCO = '', MENSAGEM = 'Enviando ao banco', ATUALIZADO_EM = :agora WHERE ID = :id`,
				{ id: item.id, chave: chaves.get(item.id), lote, agora }, t);
			reservados.push(item.id);
		}
		if (reservados.length) {
			await b.executar(`UPDATE ${FIN()}.pagamento_remessa SET SITUACAO = 'E', ENVIADA_EM = :agora, ENVIADA_POR = :u WHERE ID = :id AND SITUACAO = 'L'`, { id: remessaId, agora, u: Number(usuario) || 0 }, t);
		}
		return reservados;
	});
}

/** O banco com certeza não recebeu: solta a chave, para o item poder ser enviado de novo. */
async function soltar(ids, mensagem) {
	await b.executar(`UPDATE ${FIN()}.pagamento_remessa_item SET CHAVE_ENVIO = '', LOTE_API = '', MENSAGEM = :m, ATUALIZADO_EM = :agora WHERE ID IN (:ids) AND SITUACAO = 'EN' AND ID_BANCO = ''`,
		{ ids, m: `Ainda não enviado: ${mensagem}`.slice(0, 255), agora: agoraTexto() });
}

/** Envio sem resposta: fica travado como "Conferir no banco". */
async function semResposta(itens, erro, resumo) {
	const m = `Conferir no banco: o envio ficou sem resposta (${erro.message})`.slice(0, 255);
	const repl = { ids: itens.map((i) => i.id), codigos: itens.map((i) => i.codigo), m, agora: agoraTexto() };
	await b.executar(`UPDATE ${FIN()}.pagamento_remessa_item SET MENSAGEM = :m, ATUALIZADO_EM = :agora WHERE ID IN (:ids)`, repl);
	await b.executar(`UPDATE ${FIN()}.pagamento_titulo SET MOTIVO = :m, ATUALIZADO_EM = :agora WHERE PAGAR_ID IN (:codigos) AND ITEM_ID IN (:ids)`, repl);
	for (const i of itens) resumo.conferir.push({ codigo: i.codigo, mensagem: m });
}

/** Envia um grupo (um lote de PIX ou um pagamento das outras formas). Devolve false quando não adianta continuar agora. */
async function enviarGrupo({ conv, api, empresa, itens, usuario, resumo }) {
	const { forma } = itens[0];
	let corpo = null;
	if (forma === 'BOLETO') {
		// A consulta do boleto não paga nada: vem antes da reserva
		const p = itens[0].pagamento;
		try {
			const boleto = await api.consultarBoleto(p.boleto.codigoBarras, empresa, p.data);
			const r = sicoob.corpoBoleto(empresa, p, boleto);
			if (r.recusa) { await aplicar(conv, itens[0].id, { situacao: 'ER', mensagem: r.recusa }, resumo); return true; }
			corpo = r.corpo;
		} catch (e) {
			if (!(e instanceof ErroBanco)) throw e;
			if (e.tipo === 'RECUSADO') { await aplicar(conv, itens[0].id, { situacao: 'ER', mensagem: e.message }, resumo); return true; }
			await soltar([itens[0].id], e.message);
			resumo.nao_enviados.push({ codigo: itens[0].codigo, mensagem: e.message });
			return e.tipo !== 'NAO_ENVIADO';
		}
	}
	const chaves = new Map(itens.map((i) => [i.id, forma === 'BOLETO' ? sicoob.chaveBoleto(empresa) : sicoob.uuid()]));
	const lote = forma === 'PIX' ? sicoob.uuid() : '';
	const ids = await reservar(itens[0].remessa, itens, chaves, lote, usuario, resumo);
	const vao = itens.filter((i) => ids.includes(i.id));
	if (!vao.length) return true;
	const item = vao[0];
	try {
		let respostas;
		if (forma === 'PIX') {
			const doBanco = await api.enviarPix(lote, empresa, vao.map((i) => ({ chave: chaves.get(i.id), pagamento: i.pagamento })));
			respostas = new Map(vao.map((i) => [i.id, doBanco.get(chaves.get(i.id))]));
		} else if (forma === 'BOLETO') respostas = new Map([[item.id, await api.pagarBoleto(item.pagamento.boleto.codigoBarras, corpo, chaves.get(item.id))]]);
		else if (forma === 'TED') respostas = new Map([[item.id, await api.enviarTed(empresa, item.pagamento, { idExterno: item.id, finalidade: conv.finalidade_ted, chave: chaves.get(item.id) })]]);
		else respostas = new Map([[item.id, await api.transferir(empresa, item.pagamento, chaves.get(item.id))]]);
		resumo.enviados += vao.length;
		for (const i of vao) await aplicar(conv, i.id, respostas.get(i.id), resumo);
		return true;
	} catch (e) {
		// Falha do SAX Web depois da resposta (ex.: banco de dados): o item segue reservado e a consulta resolve
		if (!(e instanceof ErroBanco)) { await semResposta(vao, new Error('falha ao gravar a resposta'), resumo).catch(() => {}); throw e; }
		if (e.tipo === 'NAO_ENVIADO') {
			await soltar(vao.map((i) => i.id), e.message);
			for (const i of vao) resumo.nao_enviados.push({ codigo: i.codigo, mensagem: e.message });
			return false;
		}
		if (e.tipo === 'RECUSADO') for (const i of vao) await aplicar(conv, i.id, { situacao: 'ER', mensagem: e.message }, resumo);
		else await semResposta(vao, e, resumo);
		return true;
	}
}

const enviando = new Set();

/**
 * Envia ao banco o que está liberado no convênio e já pode ir: boleto e TED até a data do pagamento (o banco agenda); PIX
 * e transferência entre contas Sicoob só no dia. remessa: só essa. Devolve o resumo.
 */
async function enviarPendentes(convenioId, { remessa = 0, usuario = 0, req = null } = {}) {
	const resumo = novoResumo();
	const conv = await servico.lerConvenio(convenioId);
	if (!conv || conv.canal !== 'API' || conv.ativo !== 'S') return resumo;
	const trava = `${b.FIN()}:${conv.id}`;
	if (enviando.has(trava)) return { ...resumo, em_andamento: true };
	enviando.add(trava);
	try {
		const hoje = b.agora().data;
		const linhas = (await b.consultar(`${SQL_ITENS()} AND r.CONVENIO_ID = :c AND r.SITUACAO IN ('L', 'E', 'R') AND i.SITUACAO = 'EN' AND i.CHAVE_ENVIO = ''
			${remessa ? 'AND r.ID = :remessa' : ''} ORDER BY i.DATA_PAGAMENTO, i.ID LIMIT 1000`, { c: conv.id, remessa })).map(itemDe);
		const vencidos = linhas.filter((i) => i.data < hoje);
		for (const i of vencidos) {
			const motivo = 'O dia do pagamento passou sem o envio ao banco: confira e envie de novo com pagamento hoje.';
			await b.emTransacao(null, (t) => encerrar(t, i, 'ER', motivo));
			resumo.recusados.push({ codigo: i.codigo, mensagem: motivo });
		}
		const vao = linhas.filter((i) => i.data === hoje || (i.data > hoje && !sicoob.soNoDia(i.forma)));
		if (vao.length) {
			const api = await convenioApi.cliente(conv);
			const empresa = (await servico.empresaDoConvenio(conv)).dados;
			const grupos = vao.filter((i) => i.forma !== 'PIX').map((i) => [i]);
			const porRemessa = new Map();
			for (const i of vao.filter((x) => x.forma === 'PIX')) { if (!porRemessa.has(i.remessa)) porRemessa.set(i.remessa, []); porRemessa.get(i.remessa).push(i); }
			for (const pix of porRemessa.values()) for (let k = 0; k < pix.length; k += sicoob.ITENS_POR_LOTE) grupos.push(pix.slice(k, k + sicoob.ITENS_POR_LOTE));
			const parados = new Set();
			for (const itens of grupos) {
				if (parados.has(itens[0].forma)) continue;
				if (!await enviarGrupo({ conv, api, empresa, itens, usuario, resumo })) parados.add(itens[0].forma);
			}
		}
		if (linhas.length) await concluir(conv, resumo, 'Envio', req);
		return resumo;
	} catch (e) {
		await convenioApi.anotar(conv.id, e.message).catch(() => {});
		throw e;
	} finally {
		enviando.delete(trava);
	}
}

/** Anota no convênio, audita as baixas e avisa o Financeiro do que depende de alguém. */
async function concluir(conv, resumo, titulo, req) {
	const c = contar(resumo);
	const partes = [[c.enviados, 'enviado(s)'], [c.assinatura, 'aguardando assinatura'], [c.agendados, 'agendado(s)'], [c.pagos, 'pago(s)'], [c.recusados, 'recusado(s)'], [c.cancelados, 'cancelado(s)'],
		[c.conferir, 'para conferir no banco'], [c.nao_enviados, 'não enviado(s)'], [c.erros, 'com erro na baixa']].filter(([n]) => n > 0).map(([n, x]) => `${n} ${x}`);
	const falha = resumo.nao_enviados[0] || resumo.conferir[0];
	await convenioApi.anotar(conv.id, `${titulo}: ${partes.join(', ') || 'sem novidades'}.${falha ? ` ${falha.mensagem}` : ''}`);
	await auditarBaixas(req, resumo.baixas);
	const avisos = [];
	if (resumo.novasAssinaturas === undefined ? c.assinatura && titulo === 'Envio' : resumo.novasAssinaturas) {
		const n = resumo.novasAssinaturas === undefined ? c.assinatura : resumo.novasAssinaturas;
		avisos.push([`${n} pagamento(s) aguardando assinatura no banco`, 'Assine no aplicativo ou no Internet Banking do Sicoob. Sem a assinatura, o banco não paga.']);
	}
	if (c.conferir) avisos.push([`${c.conferir} pagamento(s) para conferir no banco`, 'O banco não respondeu ao envio. O MaestriaTech não envia de novo sozinho: confira no extrato se foi pago.']);
	if (c.recusados) avisos.push([`${c.recusados} pagamento(s) recusado(s) pelo banco`, `Título ${resumo.recusados[0].codigo}: ${resumo.recusados[0].mensagem}`]);
	if (c.erros) avisos.push([`${c.erros} pagamento(s) pago(s) sem a baixa do título`, `Título ${resumo.erros[0].codigo}: ${resumo.erros[0].mensagem}`]);
	if (!avisos.length) return;
	const usuarios = await servico.usuariosRemessa();
	for (const [t, m] of avisos) await servico.avisar(usuarios, { titulo: t, mensagem: `${conv.conta_nome}: ${m}`.slice(0, 500) });
}

// ---------- consulta ----------

/**
 * Pergunta ao banco a situação dos pagamentos enviados. Agendado para outro dia: uma consulta por dia. A transferência
 * entre contas não tem consulta. O que o banco não encontra continua "Conferir no banco": quem decide é o Financeiro.
 */
async function consultar(convenioId, { remessa = 0, forcar = false, req = null } = {}) {
	const resumo = novoResumo();
	const conv = await servico.lerConvenio(convenioId);
	if (!conv || conv.canal !== 'API') return resumo;
	const hoje = b.agora().data;
	const linhas = (await b.consultar(`${SQL_ITENS()} AND r.CONVENIO_ID = :c AND r.SITUACAO <> 'D' AND i.SITUACAO IN ('EN', 'AG') AND i.CHAVE_ENVIO <> '' AND i.FORMA <> 'CREDITO'
		AND i.DATA_PAGAMENTO >= DATE_SUB(:hoje, INTERVAL ${JANELA_CONSULTA_DIAS} DAY)
		${remessa ? 'AND r.ID = :remessa' : ''} ${forcar ? '' : "AND (i.SITUACAO = 'EN' OR i.DATA_PAGAMENTO <= :hoje OR i.CONSULTADO_EM IS NULL OR i.CONSULTADO_EM < :hoje)"}
		ORDER BY i.CONSULTADO_EM, i.ID LIMIT 500`, { c: conv.id, remessa, hoje })).map(itemDe);
	if (!linhas.length) return resumo;
	const api = await convenioApi.cliente(conv);
	const empresa = (await servico.empresaDoConvenio(conv)).dados;
	resumo.novasAssinaturas = 0;
	const gravar = async (item, r) => {
		if (!r) return;
		// O banco reconheceu o pagamento, mesmo sem dizer o número (TED à espera de assinatura): não é mais "sem resposta"
		if (!r.idBanco && !item.id_banco) r.idBanco = item.forma === 'TED' ? String(item.id) : item.chave;
		if (r.assinatura && item.assinatura !== 'S') resumo.novasAssinaturas += 1;
		await aplicar(conv, item.id, r, resumo);
	};
	const marcar = (item, mensagem) => b.executar(`UPDATE ${FIN()}.pagamento_remessa_item SET CONSULTADO_EM = :agora${mensagem ? ', MENSAGEM = :m' : ''} WHERE ID = :id`,
		{ id: item.id, agora: agoraTexto(), m: String(mensagem || '').slice(0, 255) });
	const falhou = async (itens, e) => {
		if (!(e instanceof ErroBanco)) throw e;
		// Sem autenticação ou sem conexão não adianta seguir; "não encontrado" fica para conferência
		if (e.tipo === 'NAO_ENVIADO') throw e;
		if (NAO_EXISTE(e)) resumo.ausentes.push(...itens.map((i) => i.id));
		for (const i of itens) await marcar(i, i.id_banco || e.tipo !== 'RECUSADO' ? '' : `Conferir no banco: a consulta não achou o pagamento (${e.message})`);
	};
	try {
		const lotes = new Map();
		for (const i of linhas.filter((x) => x.forma === 'PIX')) { if (!lotes.has(i.lote)) lotes.set(i.lote, []); lotes.get(i.lote).push(i); }
		for (const [lote, itens] of lotes) {
			try {
				const respostas = await api.consultarPix(lote);
				for (const i of itens) { if (respostas.has(i.chave)) await gravar(i, respostas.get(i.chave)); else await marcar(i); }
			} catch (e) { await falhou(itens, e); }
		}
		for (const i of linhas.filter((x) => x.forma !== 'PIX')) {
			try {
				let r;
				if (i.forma === 'BOLETO') r = await api.consultarPagamentoBoleto({ chave: i.chave, idBanco: i.id_banco }, empresa);
				else {
					r = await api.consultarTed(i.id);
					// Número externo usado por outra base com a mesma credencial: a TED encontrada não é esta
					if (r.valorInformado && Math.abs(r.valorInformado - b.r2(i.valor)) >= 0.01) { await marcar(i, 'Conferir no banco: a TED encontrada com este número tem outro valor.'); continue; }
				}
				if (r) await gravar(i, r); else await marcar(i);
			} catch (e) { await falhou([i], e); }
		}
	} catch (e) {
		await concluir(conv, resumo, 'Consulta', req);
		await convenioApi.anotar(conv.id, `Consulta interrompida: ${e.message}`);
		if (e instanceof ErroBanco) throw new ErroRemessa(502, `Não foi possível consultar o Sicoob agora: ${e.message}`);
		throw e;
	}
	await concluir(conv, resumo, 'Consulta', req);
	return resumo;
}

// ---------- cancelamento e conferência ----------

/**
 * Cancela pagamentos da API. Ainda não enviado: sai da fila. Boleto e TED agendados: cancela no banco na hora. PIX,
 * transferência e o que espera assinatura não têm cancelamento pela API. codigos: títulos (sem eles, os alterados depois
 * do envio). Devolve { cancelados: [códigos], erros: [{ codigo, mensagem }] }.
 */
async function cancelar({ codigos = null, convenio = 0, condicaoFilial = '' }) {
	const saida = { cancelados: [], erros: [] };
	if (!await convenioApi.instalada()) return saida;
	const manual = Array.isArray(codigos) && codigos.length > 0;
	const linhas = (await b.consultar(`${SQL_ITENS()} AND pt.ITEM_ID = i.ID AND i.SITUACAO IN ('EN', 'AG') AND r.SITUACAO IN ('L', 'E', 'R')
		${manual ? 'AND i.PAGAR_ID IN (:codigos)' : "AND pt.CANCELAR = 'S'"} ${Number(convenio) ? 'AND r.CONVENIO_ID = :convenio' : ''} ${condicaoFilial}`,
	{ codigos: manual ? codigos.map(Number) : [0], convenio: Number(convenio) || 0 })).map(itemDe);
	const clientes = new Map();
	for (const i of linhas) {
		const motivo = manual ? 'Envio cancelado pelo usuário' : 'Cancelado: o título foi alterado depois do envio';
		try {
			if (!i.chave) {
				const feito = await b.emTransacao(null, async (t) => {
					const [l] = await b.consultar(`SELECT CHAVE_ENVIO AS chave, SITUACAO AS situacao FROM ${FIN()}.pagamento_remessa_item WHERE ID = :id FOR UPDATE`, { id: i.id }, t);
					if (!l || l.chave || l.situacao !== 'EN') return false;
					await encerrar(t, i, 'CA', motivo);
					return true;
				});
				if (feito) { saida.cancelados.push(i.codigo); continue; }
				throw new ErroRemessa(409, 'O pagamento acabou de ser enviado ao banco: consulte a situação e tente de novo.');
			}
			if (sicoob.soNoDia(i.forma)) throw new ErroRemessa(409, `${i.forma === 'PIX' ? 'O PIX' : 'A transferência'} já foi ao banco e a API não cancela. Se ainda espera a assinatura, recuse no aplicativo do Sicoob.`);
			if (i.situacao !== 'AG') throw new ErroRemessa(409, 'O banco ainda não confirmou o agendamento. Se espera a assinatura, recuse no aplicativo do Sicoob; senão, consulte a situação e tente de novo.');
			if (!clientes.has(i.convenio)) {
				const conv = await servico.lerConvenio(i.convenio);
				clientes.set(i.convenio, { conv, api: await convenioApi.cliente(conv), empresa: (await servico.empresaDoConvenio(conv)).dados });
			}
			const { conv, api, empresa } = clientes.get(i.convenio);
			if (i.forma === 'BOLETO') await api.cancelarBoleto(i.id_banco, empresa);
			else await api.cancelarTed(i.id);
			await aplicar(conv, i.id, { situacao: 'CA', mensagem: motivo }, novoResumo());
			saida.cancelados.push(i.codigo);
		} catch (e) {
			if (!(e instanceof ErroBanco) && !(e instanceof ErroRemessa)) throw e;
			saida.erros.push({ codigo: i.codigo, mensagem: e.message });
		}
	}
	return saida;
}

/** O Financeiro conferiu no extrato um pagamento sem resposta do banco: pago (dá baixa) ou não pago (volta a poder ser enviado). */
async function resolver(itemId, { pago, data }) {
	const ler = async () => itemDe((await b.consultar(`${SQL_ITENS()} AND i.ID = :id`, { id: Number(itemId) || 0 }))[0] || {});
	const item = await ler();
	if (!item.id) throw new ErroRemessa(404, 'Pagamento não encontrado.');
	if (item.situacao !== 'EN' || !item.chave || item.id_banco || !(item.atualizado_em < servico.limiteConferir())) {
		throw new ErroRemessa(409, 'Só o pagamento "Conferir no banco" (enviado e sem resposta) é resolvido à mão. Use "Consultar o banco".');
	}
	const hoje = b.agora().data;
	const dia = pago ? b.dataValida(data) : null;
	if (pago && (!dia || dia > hoje)) throw new ErroRemessa(422, 'Informe a data em que o pagamento saiu na conta (até hoje).');
	// "Não pago" libera um novo envio: antes, a última pergunta ao banco (a transferência entre contas não tem consulta).
	// Só o "não existe" do banco libera; sem conseguir consultar, fica como está
	if (!pago && item.forma !== 'CREDITO') {
		const r = await consultar(item.convenio, { remessa: item.remessa, forcar: true });
		const agora = await ler();
		if (agora.situacao !== 'EN' || agora.id_banco) throw new ErroRemessa(409, 'O banco acabou de responder que recebeu este pagamento: ele não pode ser marcado como não pago. Confira a situação atualizada.');
		if (!r.ausentes.includes(item.id)) throw new ErroRemessa(409, 'O banco ainda não confirmou que este pagamento não existe, então ele não é liberado para um novo envio. Tente de novo em alguns minutos.');
	}
	const resumo = novoResumo();
	const conv = await servico.lerConvenio(item.convenio);
	await aplicar(conv, item.id, pago
		? { situacao: 'PG', dataReal: dia, valorReal: b.r2(item.valor), mensagem: 'Pagamento conferido no extrato pelo Financeiro.' }
		: { situacao: 'ER', mensagem: 'Conferido no extrato pelo Financeiro: não foi pago. Pode ser enviado de novo.' }, resumo);
	if (resumo.erros.length) throw new ErroRemessa(409, resumo.erros[0].mensagem);
	return { item, resumo };
}

/** Testa a conexão do convênio: autentica nas quatro APIs de pagamento, sem movimentar nada. */
async function testar(convenioId) {
	const conv = await servico.lerConvenio(convenioId);
	if (!conv) throw new ErroRemessa(404, 'Convênio não encontrado.');
	if (conv.canal !== 'API') throw new ErroRemessa(409, 'O teste de conexão é só para o canal API.');
	await servico.empresaDoConvenio(conv);
	const nomes = { pix: 'PIX', boleto: 'Boleto', ted: 'TED', conta: 'Transferência entre contas Sicoob' };
	const apis = (await (await convenioApi.cliente(conv)).testar()).map((x) => ({ ...x, nome: nomes[x.api] }));
	const ok = apis.every((x) => x.ok);
	await convenioApi.anotar(conv.id, ok ? 'Teste de conexão: tudo certo.' : `Teste de conexão: falhou em ${apis.filter((x) => !x.ok).map((x) => x.nome).join(', ')}. ${apis.find((x) => !x.ok).mensagem}`);
	return { ok, apis };
}

/** Rotina periódica (cron.js): envia o que é do dia e consulta o que está em andamento, em cada convênio da API. */
async function rotina() {
	if (!await convenioApi.instalada()) return null;
	const convs = (await servico.listarConvenios()).filter((c) => c.canal === 'API');
	const total = { convenios: convs.length, enviados: 0, pagos: 0 };
	for (const c of convs) {
		for (const passo of [enviarPendentes, consultar]) {
			try {
				const r = await passo(c.id);
				total.enviados += r.enviados; total.pagos += r.pagos.length;
			} catch (e) { console.error(`[Pagamento pela API] Convênio ${c.id}:`, e.message || e); }
		}
	}
	return total;
}

module.exports = { enviarPendentes, consultar, cancelar, resolver, testar, rotina, contar, _internos: { aplicar, reservar } };
