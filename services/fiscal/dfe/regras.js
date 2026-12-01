const { NSU, PRAZOS, EVENTOS_NFE, EVENTOS_CTE, SITUACOES, SITUACOES_CTE } = require('./constantes');

/*
 * Regras puras dos documentos fiscais recebidos: espera e bloqueio da Distribuição DF-e (NT 2014.002), prazos da
 * manifestação e do desacordo do CT-e, avisos de prazo e o que cada situação permite manifestar.
 */

const MIN = 60000;
const DIA = 86400000;
const big = (v) => { try { return BigInt(String(v ?? '0').replace(/\D/g, '') || '0'); } catch (e) { return 0n; } };
const data = (v) => {
	if (!v) return null;
	if (v instanceof Date) return Number.isNaN(v.getTime()) ? null : v;
	const t = String(v).trim();
	if (!t || t.startsWith('0000')) return null;
	const d = new Date(t.length === 10 ? `${t}T00:00:00` : t.replace(' ', 'T'));
	return Number.isNaN(d.getTime()) ? null : d;
};

/**
 * Pode consultar agora? estado: { proxima, bloqueio } (datas). Bloqueio do 656: 1 h a partir do registro.
 * Devolve { pode, ate (Date|null), motivo }. Não existe "consultar mesmo assim".
 */
function podeConsultar(estado = {}, agora = new Date()) {
	const bloqueio = data(estado.bloqueio);
	if (bloqueio) {
		const fim = new Date(bloqueio.getTime() + NSU.esperaMinutos * MIN);
		if (agora < fim) return { pode: false, ate: fim, motivo: 'A SEFAZ bloqueou as consultas deste CNPJ por consumo indevido (656). A busca volta a ser permitida depois do horário indicado.' };
	}
	const proxima = data(estado.proxima);
	if (proxima && agora < proxima) return { pode: false, ate: proxima, motivo: 'Não há documentos novos na SEFAZ desde a última busca. A NT 2014.002 pede 1 hora de espera antes de buscar de novo.' };
	return { pode: true, ate: null, motivo: '' };
}

/**
 * Depois de um retorno da distribuição: { continuar (buscar o próximo lote), proxima, bloqueio, ultNsu, maxNsu, erro }.
 *   138 com ultNSU < maxNSU → continua; 138 com ultNSU = maxNSU ou 137 → espera 1 h; 656 → bloqueio de 1 h;
 *   outra rejeição → espera 1 h (não insiste) e devolve o motivo.
 */
function aposRetorno({ cStat, xMotivo, ultNSU, maxNSU }, anterior = {}, agora = new Date()) {
	const umaHora = new Date(agora.getTime() + NSU.esperaMinutos * MIN);
	const ult = String(big(ultNSU) || big(anterior.ultNsu));
	const max = String(big(maxNSU) || big(ult));
	if (cStat === 138) {
		const fim = big(ult) >= big(max);
		return { continuar: !fim, proxima: fim ? umaHora : null, bloqueio: null, ultNsu: ult, maxNsu: max, erro: null };
	}
	if (cStat === 137) return { continuar: false, proxima: umaHora, bloqueio: null, ultNsu: ult, maxNsu: max, erro: null };
	if (cStat === 656) {
		return { continuar: false, proxima: umaHora, bloqueio: agora, ultNsu: String(big(anterior.ultNsu)), maxNsu: String(big(anterior.maxNsu)), erro: `656 - ${xMotivo || 'Consumo indevido'}` };
	}
	return { continuar: false, proxima: umaHora, bloqueio: null, ultNsu: String(big(anterior.ultNsu)), maxNsu: String(big(anterior.maxNsu)), erro: `${cStat} - ${xMotivo || 'rejeição da SEFAZ'}` };
}

/** Prazo conclusivo da NF-e em dias para a data de autorização e a configuração da empresa. */
function diasConclusiva(autorizacao, conf = {}) {
	if (conf.prazosReduzidos) {
		const d = Number(conf.prazoConclusivaDias);
		return d >= PRAZOS.reduzidaMin && d <= PRAZOS.reduzidaMax ? d : PRAZOS.reduzidaPadrao;
	}
	const a = data(autorizacao);
	return a && a < new Date(`${PRAZOS.inicio90}T00:00:00`) ? PRAZOS.conclusivaDiasAntes : PRAZOS.conclusivaDias;
}

const iso = (d) => (d ? `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}` : null);
const diasAte = (fim, agora) => (fim ? Math.ceil((fim.getTime() - agora.getTime()) / DIA) : null);

/**
 * Prazos de um documento: { base, ciencia_ate, conclusiva_ate, desacordo_ate, dias_ciencia, dias_conclusiva, dias_desacordo,
 * pendente: 'ciencia'|'conclusiva'|'desacordo'|null, vencido }. base = autorização (ou a data da consulta/emissão).
 */
function prazos(doc, conf = {}, agora = new Date()) {
	const base = data(doc.autorizacao) || data(doc.data_consulta) || data(doc.emissao);
	const r = { base: iso(base), ciencia_ate: null, conclusiva_ate: null, desacordo_ate: null, dias_ciencia: null, dias_conclusiva: null, dias_desacordo: null, pendente: null, vencido: false };
	if (!base) return r;
	const sit = Number(doc.situacao_manifesto) || 0;
	if (doc.tipo === 'CTE') {
		const fim = new Date(base.getTime() + PRAZOS.desacordoCteDias * DIA);
		r.desacordo_ate = iso(fim);
		r.dias_desacordo = diasAte(fim, agora);
		if (sit === 0 && doc.situacao !== 'C') { r.pendente = 'desacordo'; r.vencido = r.dias_desacordo < 0; }
		return r;
	}
	const ciencia = new Date(base.getTime() + PRAZOS.cienciaDias * DIA);
	const conclusiva = new Date(base.getTime() + diasConclusiva(base, conf) * DIA);
	Object.assign(r, { ciencia_ate: iso(ciencia), conclusiva_ate: iso(conclusiva), dias_ciencia: diasAte(ciencia, agora), dias_conclusiva: diasAte(conclusiva, agora) });
	if (doc.situacao === 'C' || doc.situacao === 'D') return r;
	// Ciência fora dos 10 dias: a SEFAZ recusa (NT 2020.001, regra H03, rejeição 596); a nota segue aceitando a conclusiva
	r.ciencia_vencida = sit === 0 && agora > ciencia;
	if (sit === 0 && !r.ciencia_vencida) r.pendente = 'ciencia';
	else if (sit === 2 || (sit === 0 && conf.prazosReduzidos)) { r.pendente = 'conclusiva'; r.vencido = r.dias_conclusiva < 0; }
	return r;
}

/**
 * Avisos de prazo que ainda faltam mandar ao sino: C5 (ciência vence em até 5 dias), N15 e N5 (conclusiva em até 15 e
 * 5 dias). enviados: texto gravado em AVISOS_PRAZO ("C5,N15"). Devolve a lista de códigos novos.
 */
function avisosDevidos(doc, conf = {}, agora = new Date(), enviados = '') {
	if (doc.tipo !== 'NFE') return [];
	const ja = new Set(String(enviados || '').split(',').filter(Boolean));
	const p = prazos(doc, conf, agora);
	const novos = [];
	if (p.pendente === 'ciencia' && p.dias_ciencia <= PRAZOS.avisoCiencia[0] && p.dias_ciencia >= 0) novos.push('C5');
	if (p.pendente === 'conclusiva' && p.dias_conclusiva >= 0) {
		if (p.dias_conclusiva <= 5) novos.push('N5');
		else if (p.dias_conclusiva <= 15) novos.push('N15');
	}
	return novos.filter((c) => !ja.has(c));
}

const dataBr = (d) => (d ? `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}/${d.getFullYear()}` : '');

/**
 * Prazo que a SEFAZ confere ao receber o evento (NT 2020.001, item 4 e regra H03 — rejeição 596 "Evento apresentado fora
 * do prazo"; Ajuste SINIEF 44/20 e 14/26): ciência 10 dias, conclusivas 90 dias (180 para a NF-e autorizada antes de
 * 01/06/2026), desacordo do CT-e 45 dias, contados da autorização. O prazo reduzido das empresas obrigadas é obrigação da
 * empresa, não regra de recusa da SEFAZ: não entra aqui. Devolve '' (dentro do prazo ou sem data) ou o motivo.
 */
function motivoPrazo(doc, evento, agora = new Date()) {
	const base = data(doc.autorizacao) || data(doc.data_consulta) || data(doc.emissao);
	if (!base) return '';
	const def = EVENTOS_NFE[evento] || EVENTOS_CTE[evento];
	if (!def) return '';
	let dias;
	if (EVENTOS_CTE[evento]) dias = PRAZOS.desacordoCteDias;
	else if (evento === 210210) dias = PRAZOS.cienciaDias;
	else dias = diasConclusiva(base);
	const fim = new Date(base.getTime() + dias * DIA);
	if (agora <= fim) return '';
	const texto = `O prazo para "${def.rotulo}" (${dias} dias da autorização) venceu em ${dataBr(fim)}: a SEFAZ recusa o evento fora do prazo (rejeição 596).`;
	if (evento !== 210210) return texto;
	const conclusiva = new Date(base.getTime() + diasConclusiva(base) * DIA);
	return agora <= conclusiva
		? `${texto} Para baixar o XML completo, registre a confirmação da operação (ou outra manifestação conclusiva), aceita até ${dataBr(conclusiva)}.`
		: texto;
}

/**
 * O evento pode ser enviado para a situação atual? Devolve '' (pode) ou o motivo.
 * NF-e: ciência só sem manifestação; conclusivas (confirmação, desconhecimento, não realizada) sem manifestação ou
 * depois da ciência. CT-e: desacordo só sem manifestação. Documento cancelado ou denegado não é manifestado.
 */
function motivoBloqueio(doc, evento, agora = new Date()) {
	const sit = Number(doc.situacao_manifesto) || 0;
	if (doc.situacao === 'C') return 'O documento foi cancelado pelo emitente.';
	if (doc.situacao === 'D') return 'O uso do documento foi denegado.';
	if (doc.tipo === 'CTE') {
		if (!EVENTOS_CTE[evento]) return 'No CT-e o tomador só registra a prestação do serviço em desacordo.';
		return sit === 0 ? motivoPrazo(doc, evento, agora) : `O CT-e já está "${SITUACOES_CTE[sit] || sit}".`;
	}
	const def = EVENTOS_NFE[evento];
	if (!def) return 'Evento inválido para a NF-e.';
	if (evento === 210210) return sit === 0 ? motivoPrazo(doc, evento, agora) : `A NF-e já está "${SITUACOES[sit] || sit}": a ciência só vale para nota sem manifestação.`;
	return sit === 0 || sit === 2 ? motivoPrazo(doc, evento, agora) : `A NF-e já tem a manifestação conclusiva "${SITUACOES[sit] || sit}".`;
}

module.exports = { podeConsultar, aposRetorno, prazos, diasConclusiva, avisosDevidos, motivoBloqueio, motivoPrazo, data, big };
