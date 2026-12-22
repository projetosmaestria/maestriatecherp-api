const b = require('../dfe/banco');
const auditoria = require('../../../utils/auditoria');
const { PRI, FIN, ErroPagamento } = require('./estrutura');
const regras = require('./regras');

/*
 * Ligação do pagamento informado pela Receita com o DARF e o título do SAX (decisões 6 a 10 de docs/fiscal/pagamentos_cbs.md):
 *   - automática: primeiro pelo número do DARF, depois pela comparação (regras.escolherDarf). Um candidato liga; mais de um
 *     fica "A conferir" com os ids em CANDIDATOS;
 *   - manual (1063.03): a um DARF do mesmo tipo, raiz e ambiente, ou a um título do contas a pagar de uma empresa da raiz;
 *   - ligar a um DARF o deixa PAGO (data de arrecadação e número); desligar o devolve a GERADO ou VENCIDO quando não há
 *     outro pagamento ligado, e o DARF desligado não volta a ser ligado sozinho.
 * NUNCA baixa título (decisão 9): só lê ct_pagar e ct_receb. A situação é regravada por recalcular().
 */

const LOG_PAGAMENTO = {
	tabela: 'cbs_pagamento', entidade: 'Pagamento de CBS',
	rotulos: { ligacao: 'Ligação', darf: 'DARF do MaestriaTech', titulo: 'Título a pagar', situacao: 'Situação' },
};
const LOG_DARF = { tabela: 'cbs_darf', entidade: 'DARF da CBS', rotulos: { situacao: 'Situação', pago_receita_em: 'Pago segundo a Receita em', numero_darf: 'Número do DARF' } };
const SITUACOES_DARF = { SOLICITADO: 'Aguardando a Receita', GERADO: 'Gerado', ERRO: 'Erro', SUBSTITUIDO: 'Substituído', VENCIDO: 'Vencido', PAGO: 'Pago segundo a Receita' };
const reqSistema = () => ({ userId: 0, headers: {}, origemAuditoria: 'SAXWEB PAGTOS CBS' });
const r2 = regras.r2;
const baixado = (alias) => `(${alias}.VALOR_PAGO > 0 AND ${alias}.DATA_PGTO IS NOT NULL AND ${alias}.DATA_PGTO <> '0000-00-00')`;

/** Pagamento cru (com os itens). */
async function ler(id, t = null, bloquear = false) {
	const [p] = await b.consultar(`SELECT P.*, DATE_FORMAT(P.DATA_ARRECADACAO, '%Y-%m-%d') ARRECADACAO FROM ${PRI}.cbs_pagamento P WHERE P.ID = :id${bloquear ? ' FOR UPDATE' : ''}`, { id: Number(id) || 0 }, t);
	if (!p) return null;
	p.itens = (await b.consultar(`SELECT SEQUENCIAL, DATE_FORMAT(PERIODO, '%Y-%m-%d') PERIODO, CHAVE, PRINCIPAL, TOTAL FROM ${PRI}.cbs_pagamento_item WHERE PAGAMENTO_ID = :id ORDER BY SEQUENCIAL`, { id: p.ID }, t))
		.map((i) => ({ sequencial: Number(i.SEQUENCIAL), periodo: i.PERIODO, chave: i.CHAVE, principal: r2(i.PRINCIPAL), total: r2(i.TOTAL) }));
	return p;
}

/** Pagamento no formato das regras. */
const paraRegras = (p) => ({ numeroDarf: p.NUMERO_DARF, tipo: p.TIPO, dataArrecadacao: p.ARRECADACAO, total: r2(p.TOTAL), itens: p.itens });

/**
 * DARFs do SAX que podem receber o pagamento: mesmo tipo, raiz e ambiente, não ligados a outro pagamento, com o mesmo
 * número, ou do mesmo período (PCONT) ou com alguma das chaves (RAD). Formato de regras.escolherDarf.
 */
async function darfsPossiveis(p, t = null) {
	const tipo = regras.TIPO_DARF[p.ORIGEM];
	if (!tipo) return [];
	const periodos = [...new Set(p.itens.map((i) => i.periodo).filter(Boolean))];
	const chaves = [...new Set(p.itens.map((i) => i.chave).filter(Boolean))];
	const ou = ['D.NUMERO_DARF = :numero'];
	if (tipo === 'CONTRIBUINTE' && periodos.length) ou.push('D.PERIODO IN (:periodos)');
	if (tipo === 'ADQUIRENTE' && chaves.length) ou.push(`D.ID IN (SELECT DARF_ID FROM ${PRI}.cbs_darf_documento WHERE CHAVE IN (:chaves))`);
	const linhas = await b.consultar(`SELECT D.ID, D.TIPO, D.SITUACAO, D.NUMERO_DARF, DATE_FORMAT(D.PERIODO, '%Y-%m-%d') PERIODO, D.VALOR_TOTAL, DATE_FORMAT(D.VENCIMENTO, '%Y-%m-%d') VENCIMENTO
		FROM ${PRI}.cbs_darf D WHERE D.CNPJ_BASE = :base AND D.AMBIENTE = :ambiente AND D.TIPO = :tipo AND D.SITUACAO IN ('GERADO', 'VENCIDO', 'PAGO', 'SUBSTITUIDO')
			AND (${ou.join(' OR ')}) AND NOT EXISTS (SELECT 1 FROM ${PRI}.cbs_pagamento X WHERE X.DARF_ID = D.ID AND X.ID <> :id) ORDER BY D.ID`,
	{ base: p.CNPJ_BASE, ambiente: p.AMBIENTE, tipo, numero: p.NUMERO_DARF, periodos, chaves, id: p.ID }, t);
	const darfs = linhas.map((l) => ({
		id: Number(l.ID), tipo: l.TIPO, situacao: l.SITUACAO, numero: l.NUMERO_DARF || '', periodo: l.PERIODO, total: r2(l.VALOR_TOTAL), vencimento: l.VENCIMENTO, chaves: {},
	}));
	if (tipo === 'ADQUIRENTE' && darfs.length) {
		(await b.consultar(`SELECT DARF_ID, CHAVE, IFNULL(VALOR_INFORMADO, VALOR_ESTIMADO) V FROM ${PRI}.cbs_darf_documento WHERE DARF_ID IN (:ids)`, { ids: darfs.map((d) => d.id) }, t))
			.forEach((l) => { const d = darfs.find((x) => x.id === Number(l.DARF_ID)); d.chaves[regras.digitos(l.CHAVE)] = r2(d.chaves[regras.digitos(l.CHAVE)] || 0) + r2(l.V); });
	}
	return darfs;
}

const estadoDarf = (d) => ({ situacao: SITUACOES_DARF[d.SITUACAO] || d.SITUACAO, pago_receita_em: d.PAGO ? String(d.PAGO).slice(0, 10) : '', numero_darf: d.NUMERO_DARF || '' });
const lerDarf = async (id, t) => (await b.consultar(`SELECT ID, TIPO, SITUACAO, PAGAR_ID, NUMERO_DARF, DATE_FORMAT(PAGO_RECEITA_EM, '%Y-%m-%d') PAGO, CNPJ_BASE, AMBIENTE
	FROM ${PRI}.cbs_darf WHERE ID = :id FOR UPDATE`, { id }, t))[0] || null;

/** Liga o pagamento ao DARF (na transação t). Devolve o log do DARF (antes e depois) para gravar depois do commit. */
async function ligarDarf(p, darfId, ligacao, usuario, t) {
	const d = await lerDarf(darfId, t);
	if (!d) throw new ErroPagamento(404, 'DARF não encontrado.');
	await b.executar(`UPDATE ${PRI}.cbs_pagamento SET DARF_ID = :darf, PAGAR_ID = :pagar, LIGACAO = :ligacao, CANDIDATOS = NULL, LIGADO_POR = :usuario, LIGADO_EM = NOW()
		${ligacao === 'MANUAL' ? ", LIGACAO_BLOQUEADA = 'N', DARF_DESLIGADO_ID = NULL" : ''} WHERE ID = :id`,
	{ darf: d.ID, pagar: d.PAGAR_ID || null, ligacao, usuario: Number(usuario) || null, id: p.ID }, t);
	// O DARF substituído continua substituído (a prévia avisa que ele foi pago); os demais passam a PAGO. O número só é
	// gravado no DARF que ainda não tem (o da geração nunca é trocado)
	await b.executar(`UPDATE ${PRI}.cbs_darf SET SITUACAO = IF(SITUACAO = 'SUBSTITUIDO', SITUACAO, 'PAGO'), PAGO_RECEITA_EM = :data, NUMERO_DARF = IFNULL(NUMERO_DARF, :numero) WHERE ID = :id`,
		{ data: p.ARRECADACAO, numero: p.NUMERO_DARF, id: d.ID }, t);
	const depois = await lerDarf(d.ID, t);
	return { registroId: Number(d.ID), antes: estadoDarf(d), depois: estadoDarf(depois), descricao: `DARF nº ${d.ID} ligado ao pagamento ${p.NUMERO_DARF} informado pela Receita` };
}

/**
 * Desfaz o PAGO do DARF quando nenhum outro pagamento está ligado a ele. O número que veio do pagamento (ligação pela
 * comparação ou manual) sai; o da geração fica. p: o pagamento cru. Devolve o log do DARF (ou null).
 */
async function soltarDarf(darfId, p, t) {
	const d = await lerDarf(darfId, t);
	if (!d) return null;
	const [outro] = await b.consultar(`SELECT ID FROM ${PRI}.cbs_pagamento WHERE DARF_ID = :darf AND ID <> :id LIMIT 1`, { darf: darfId, id: p.ID }, t);
	if (outro) return null;
	const numeroDoPagamento = p.LIGACAO !== 'NUMERO' && d.NUMERO_DARF && d.NUMERO_DARF === p.NUMERO_DARF;
	await b.executar(`UPDATE ${PRI}.cbs_darf SET SITUACAO = IF(SITUACAO = 'PAGO', IF(VENCIMENTO < CURDATE(), 'VENCIDO', 'GERADO'), SITUACAO), PAGO_RECEITA_EM = NULL
		${numeroDoPagamento ? ', NUMERO_DARF = NULL' : ''} WHERE ID = :id`, { id: darfId }, t);
	const depois = await lerDarf(darfId, t);
	return { registroId: Number(darfId), antes: estadoDarf(d), depois: estadoDarf(depois), descricao: `DARF nº ${darfId} desligado do pagamento informado pela Receita` };
}

/** Resumo da ligação para o log do pagamento. */
async function resumo(id, t = null) {
	const [l] = await b.consultar(`SELECT LIGACAO, DARF_ID, PAGAR_ID, SITUACAO, NUMERO_DARF FROM ${PRI}.cbs_pagamento WHERE ID = :id`, { id }, t);
	if (!l) return {};
	return {
		ligacao: regras.LIGACOES[l.LIGACAO] || 'Sem ligação', darf: l.DARF_ID ? `nº ${l.DARF_ID}` : '', titulo: l.PAGAR_ID ? String(l.PAGAR_ID) : '',
		situacao: regras.SITUACOES[l.SITUACAO] || l.SITUACAO, numero: l.NUMERO_DARF,
	};
}

async function registrarLogs(req, logs) {
	for (const l of logs.filter(Boolean)) {
		const { darf, ...resto } = l;
		await auditoria.registrar(req || reqSistema(), { ...(darf ? LOG_DARF : LOG_PAGAMENTO), acao: 'A', ...resto });
	}
}

/** Ligação automática dos pagamentos ainda sem DARF nem título. Devolve quantos foram ligados. */
async function ligarAutomatico(ids) {
	const lista = [...new Set((ids || []).map(Number).filter((n) => n > 0))];
	let ligados = 0;
	for (const id of lista) {
		const logs = [];
		await b.emTransacao(null, async (t) => {
			const p = await ler(id, t, true);
			if (!p || !regras.TIPO_DARF[p.ORIGEM] || p.DARF_ID || p.PAGAR_ID) return;
			const escolha = regras.escolherDarf(paraRegras(p), await darfsPossiveis(p, t), { excluir: p.LIGACAO_BLOQUEADA === 'S' ? [p.DARF_DESLIGADO_ID] : [] });
			if (escolha.darf) {
				const antes = await resumo(p.ID, t);
				logs.push({ ...(await ligarDarf(p, escolha.darf, escolha.ligacao, null, t)), darf: true });
				await recalcular([p.ID], t);
				logs.push({ registroId: p.ID, antes, depois: await resumo(p.ID, t), descricao: `Pagamento ${p.NUMERO_DARF} ligado ao DARF nº ${escolha.darf} (${regras.LIGACOES[escolha.ligacao].replace(/^./, (c) => c.toLowerCase())})` });
				ligados += 1;
			} else {
				await b.executar(`UPDATE ${PRI}.cbs_pagamento SET CANDIDATOS = :c WHERE ID = :id`, { c: regras.textoCandidatos(escolha.candidatos), id: p.ID }, t);
			}
		});
		await registrarLogs(null, logs);
	}
	return ligados;
}

/** Títulos a receber em aberto das notas de venda: Map nota → { abertos, valor, desconto }. */
async function receberDasNotas(notas, t = null) {
	const lista = [...new Set((notas || []).map(Number).filter((n) => n > 0))];
	const m = new Map();
	if (!lista.length) return m;
	// baixas-somente-leitura: só lê os títulos a receber da nota (a ligação nunca baixa)
	(await b.consultar(`SELECT CHAVE_MVTO NOTA, COUNT(*) ABERTOS, SUM(VALOR) VALOR, SUM(DESCONTO) DESCONTO FROM ${FIN}.ct_receb WHERE CHAVE_MVTO IN (:lista) AND VALOR_PAGO = 0 GROUP BY CHAVE_MVTO`, { lista }, t))
		.forEach((l) => m.set(Number(l.NOTA), { abertos: Number(l.ABERTOS), valor: r2(l.VALOR), desconto: r2(l.DESCONTO) }));
	return m;
}

/** Entradas de regras.situacao de cada pagamento: Map id → { entrada, situacao, alertas, ambiente, numero, origem }. */
async function entradas(ids, t = null) {
	const linhas = await b.consultar(`SELECT P.ID, P.ORIGEM, P.TOTAL, P.PRINCIPAL, P.DARF_ID, P.PAGAR_ID, P.CANDIDATOS, P.SITUACAO, P.ALERTAS, P.AMBIENTE, P.NUMERO_DARF, P.CNPJ_BASE,
			D.ID DARF, D.TIPO DARF_TIPO, D.VALOR_TOTAL DARF_TOTAL, T.CODIGO TITULO, T.VALOR TITULO_VALOR, ${baixado('T')} BAIXADO,
			(SELECT SUM(X.VALOR_ABATIDO) FROM ${PRI}.cbs_darf_documento X WHERE X.DARF_ID = P.DARF_ID) ABATIDO
		FROM ${PRI}.cbs_pagamento P LEFT JOIN ${PRI}.cbs_darf D ON D.ID = P.DARF_ID LEFT JOIN ${FIN}.ct_pagar T ON T.CODIGO = P.PAGAR_ID WHERE P.ID IN (:ids)`, { ids }, t);
	const clientes = linhas.filter((l) => l.ORIGEM === 'RECOLHIDO_POR_CLIENTE').map((l) => Number(l.ID));
	const recolhidoPorNota = clientes.length ? await b.consultar(`SELECT PAGAMENTO_ID, NOTA, SUM(TOTAL) RECOLHIDO FROM ${PRI}.cbs_pagamento_item WHERE PAGAMENTO_ID IN (:clientes) AND NOTA IS NOT NULL
		GROUP BY PAGAMENTO_ID, NOTA`, { clientes }, t) : [];
	const receber = await receberDasNotas(recolhidoPorNota.map((l) => l.NOTA), t);
	const m = new Map();
	for (const l of linhas) {
		const notas = recolhidoPorNota.filter((x) => Number(x.PAGAMENTO_ID) === Number(l.ID));
		const receberAberto = notas.some((x) => { const r = receber.get(Number(x.NOTA)); return r && r.abertos > 0 && r.desconto < r2(x.RECOLHIDO) - regras.TOLERANCIA; });
		const entrada = {
			origem: l.ORIGEM, receberAberto, darf: !!l.DARF, titulo: !!l.TITULO, candidatos: regras.lerCandidatos(l.CANDIDATOS).length, total: r2(l.TOTAL),
			darfTotal: l.DARF ? r2(l.DARF_TOTAL) : null, tituloValor: l.TITULO ? r2(l.TITULO_VALOR) : null, tituloBaixado: Number(l.BAIXADO) === 1,
			abatido: !(l.DARF && l.DARF_TIPO === 'ADQUIRENTE' && r2(l.ABATIDO) < r2(l.PRINCIPAL) - regras.TOLERANCIA),
		};
		m.set(Number(l.ID), { entrada, situacao: l.SITUACAO, alertas: l.ALERTAS, ambiente: l.AMBIENTE, numero: l.NUMERO_DARF, origem: l.ORIGEM, base: l.CNPJ_BASE });
	}
	return m;
}

/** Regrava a situação dos pagamentos. Devolve [{ id, antes, depois }] dos que mudaram. */
async function recalcular(ids, t = null) {
	const lista = [...new Set((ids || []).map(Number).filter((n) => n > 0))];
	const mudaram = [];
	for (let i = 0; i < lista.length; i += 500) {
		const parte = lista.slice(i, i + 500);
		for (const [id, e] of await entradas(parte, t)) {
			const nova = regras.situacao(e.entrada);
			if (nova === e.situacao) continue;
			await b.executar(`UPDATE ${PRI}.cbs_pagamento SET SITUACAO = :s WHERE ID = :id`, { s: nova, id }, t);
			mudaram.push({ id, antes: e.situacao, depois: nova });
		}
	}
	return mudaram;
}

/** Depois de uma busca: liga, regrava a situação e avisa. */
async function processar(ids) {
	const ligados = await ligarAutomatico(ids);
	const mudaram = await recalcular(ids);
	await require('./avisos').avisarPagamentos(ids).catch((e) => console.error('[pagamentos CBS] avisos:', e.message));
	return { ligados, mudaram };
}

/** Conferência de 5 minutos: os pagamentos não finais e os dos últimos 120 dias (título baixado, nota recebida...). */
async function recalcularAbertos() {
	const ids = (await b.consultar(`SELECT ID FROM ${PRI}.cbs_pagamento WHERE SITUACAO IN (:pendentes) OR DATA_ARRECADACAO >= DATE_SUB(CURDATE(), INTERVAL ${regras.DIAS_RECALCULO} DAY)`,
		{ pendentes: regras.PENDENTES })).map((l) => Number(l.ID));
	if (!ids.length) return 0;
	await processar(ids);
	return ids.length;
}

/** Ligação manual (1063.03): { darf } ou { titulo }. Devolve { antes, depois } do pagamento. req: quem ligou. */
async function ligarManual(req, id, { darf, titulo }) {
	const usuario = Number(req && req.userId) || null;
	const logs = [];
	let antes;
	await b.emTransacao(null, async (t) => {
		const p = await ler(id, t, true);
		if (!p) throw new ErroPagamento(404, 'Pagamento não encontrado.');
		if (!regras.TIPO_DARF[p.ORIGEM]) throw new ErroPagamento(422, 'O recolhimento feito pelo cliente não tem DARF nem título da empresa para ligar.');
		if (p.DARF_ID || p.PAGAR_ID) throw new ErroPagamento(409, 'O pagamento já está ligado. Desligue antes de ligar a outro DARF ou título.');
		antes = await resumo(p.ID, t);
		if (Number(darf) > 0) {
			const d = await lerDarf(Number(darf), t);
			const problemas = [];
			if (!d || d.CNPJ_BASE !== p.CNPJ_BASE) problemas.push('O DARF não é desta raiz de CNPJ.');
			else {
				if (d.TIPO !== regras.TIPO_DARF[p.ORIGEM]) problemas.push(`O DARF é do tipo errado (o pagamento é ${regras.ORIGENS[p.ORIGEM].toLowerCase()}).`);
				if (d.AMBIENTE !== p.AMBIENTE) problemas.push('O DARF é de outro ambiente da Receita.');
				if (![...regras.DARF_LIGAVEIS, 'SUBSTITUIDO'].includes(d.SITUACAO)) problemas.push('O DARF ainda não foi gerado ou deu erro.');
				const [outro] = await b.consultar(`SELECT NUMERO_DARF FROM ${PRI}.cbs_pagamento WHERE DARF_ID = :darf AND ID <> :id LIMIT 1`, { darf: d.ID, id: p.ID }, t);
				if (outro) problemas.push(`O DARF já está ligado ao pagamento ${outro.NUMERO_DARF}.`);
			}
			if (problemas.length) throw new ErroPagamento(422, problemas.join(' '), { erros: problemas });
			logs.push({ ...(await ligarDarf(p, d.ID, 'MANUAL', usuario, t)), darf: true });
		} else if (Number(titulo) > 0) {
			// baixas-somente-leitura: confere o título, sem baixar
			const [tt] = await b.consultar(`SELECT T.CODIGO, T.FILIAL, E.CNPJ FROM ${FIN}.ct_pagar T LEFT JOIN ${PRI}.empresas E ON E.FILIAL = T.FILIAL WHERE T.CODIGO = :c`, { c: Number(titulo) }, t);
			if (!tt) throw new ErroPagamento(404, 'Título a pagar não encontrado.');
			if (regras.digitos(tt.CNPJ).slice(0, 8) !== p.CNPJ_BASE) throw new ErroPagamento(422, 'O título é de uma empresa de outra raiz de CNPJ.');
			const [outro] = await b.consultar(`SELECT NUMERO_DARF FROM ${PRI}.cbs_pagamento WHERE PAGAR_ID = :c AND ID <> :id LIMIT 1`, { c: tt.CODIGO, id: p.ID }, t);
			if (outro) throw new ErroPagamento(422, `O título já está ligado ao pagamento ${outro.NUMERO_DARF}.`);
			await b.executar(`UPDATE ${PRI}.cbs_pagamento SET DARF_ID = NULL, PAGAR_ID = :c, LIGACAO = 'MANUAL', CANDIDATOS = NULL, LIGACAO_BLOQUEADA = 'N', LIGADO_POR = :u, LIGADO_EM = NOW() WHERE ID = :id`,
				{ c: tt.CODIGO, u: usuario, id: p.ID }, t);
		} else throw new ErroPagamento(422, 'Escolha o DARF ou o título para ligar.');
		await recalcular([p.ID], t);
	});
	await registrarLogs(req, logs);
	await require('./avisos').avisarPagamentos([Number(id)]).catch(() => {});
	return { antes, depois: await resumo(Number(id)) };
}

/** Desfaz a ligação (1063.03). Devolve { antes, depois } do pagamento. */
async function desligar(req, id) {
	const logs = [];
	let antes;
	await b.emTransacao(null, async (t) => {
		const p = await ler(id, t, true);
		if (!p) throw new ErroPagamento(404, 'Pagamento não encontrado.');
		if (!p.DARF_ID && !p.PAGAR_ID) throw new ErroPagamento(422, 'O pagamento não está ligado a DARF nem a título.');
		antes = await resumo(p.ID, t);
		await b.executar(`UPDATE ${PRI}.cbs_pagamento SET DARF_ID = NULL, PAGAR_ID = NULL, LIGACAO = NULL, CANDIDATOS = NULL, LIGADO_POR = NULL, LIGADO_EM = NULL,
			LIGACAO_BLOQUEADA = 'S', DARF_DESLIGADO_ID = :darf WHERE ID = :id`, { darf: p.DARF_ID || null, id: p.ID }, t);
		if (p.DARF_ID) { const l = await soltarDarf(Number(p.DARF_ID), p, t); if (l) logs.push({ ...l, darf: true }); }
		await recalcular([p.ID], t);
	});
	await registrarLogs(req, logs);
	return { antes, depois: await resumo(Number(id)) };
}

module.exports = {
	ler, darfsPossiveis, ligarAutomatico, receberDasNotas, entradas, recalcular, processar, recalcularAbertos, ligarManual, desligar, resumo, soltarDarf,
	LOG_PAGAMENTO, LOG_DARF, SITUACOES_DARF,
};
