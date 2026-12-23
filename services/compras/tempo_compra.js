/*
 * Tempo de compra e urgência das solicitações de compra (SAX Web) — regras sem acesso ao banco, usadas por
 * controllers/compra/solicitacao_previsao.js, solicitacao_compra.js, solicitacao_sem_cadastro.js e pela integração Mercos;
 * testadas em test/compra/tempo_compra.test.js.
 *
 * Decisões de 22/12/2026: a data esperada já vem com hoje + os dias (corridos) necessários para a compra, na ordem
 * produto (cad_prod.TEMPO_COMPRA_DIAS) → grupo do produto (cad_pgru.TEMPO_COMPRA_DIAS) → parâmetro da empresa
 * (empresa_parametros.solicitacao_tempo_compra_dias). Vazio (NULL) passa ao próximo nível; 0 é "no mesmo dia". Sem nenhum
 * dos três, a data fica em branco, como antes.
 *
 * Data esperada anterior à prevista = compra urgente: exige a justificativa. A urgência é calculada
 * (DATA_EXPEC_RECEB < DATA_PREVISTA); DATA_PREVISTA é a gravada na inclusão, então mudar os dias no cadastro não torna
 * urgente uma solicitação antiga.
 */

const MAX_DIAS = 999;
const MAX_JUSTIFICATIVA = 500;

const ORIGENS = { produto: 'do cadastro do produto', grupo: 'do grupo', parametro: 'do prazo padrão da empresa' };

const texto = (v) => String(v ?? '').replace(/\r\n/g, '\n').trim();
const ehData = (v) => /^\d{4}-\d{2}-\d{2}$/.test(String(v || '')) && String(v) > '1900-01-01';
const dataBr = (d) => (ehData(d) ? String(d).split('-').reverse().join('/') : '');

/** Dias do cadastro: inteiro de 0 a MAX_DIAS, ou null quando vazio (0 é diferente de vazio) ou inválido. */
function dias(v) {
	if (v === null || v === undefined || String(v).trim() === '') return null;
	const n = Number(v);
	return Number.isInteger(n) && n >= 0 && n <= MAX_DIAS ? n : null;
}

/** Lê os dias digitados num cadastro: { valor: inteiro|null, erro }. */
function lerDias(v, rotulo = 'Tempo de compra (dias)') {
	if (v === null || v === undefined || String(v).trim() === '') return { valor: null, erro: '' };
	const valor = dias(typeof v === 'string' ? v.trim().replace(',', '.') : v);
	return { valor, erro: valor === null ? `${rotulo}: informe um número inteiro de 0 a ${MAX_DIAS} ou deixe em branco` : '' };
}

/** AAAA-MM-DD + n dias corridos (sem fuso: conta em UTC). */
function somarDias(iso, n) {
	const [a, m, d] = String(iso).split('-').map(Number);
	return new Date(Date.UTC(a, m - 1, d + Number(n))).toISOString().slice(0, 10);
}

const textoDias = (n) => (n === 0 ? 'no mesmo dia' : `${n} ${n === 1 ? 'dia' : 'dias'}`);

/**
 * Previsão pelo primeiro nível preenchido. `niveis` = { produto, grupo, grupo_nome, parametro } (dias ou null); `hoje` em
 * AAAA-MM-DD. Devolve { dias, origem, texto, data } — tudo null/'' sem nenhum nível.
 */
function prever(niveis, hoje) {
	const n = niveis || {};
	for (const origem of ['produto', 'grupo', 'parametro']) {
		const valor = dias(n[origem]);
		if (valor === null) continue;
		const nome = origem === 'grupo' && texto(n.grupo_nome) ? ` ${texto(n.grupo_nome)}` : '';
		return { dias: valor, origem, texto: `${textoDias(valor)}, ${ORIGENS[origem]}${nome}`, data: somarDias(hoje, valor) };
	}
	return { dias: null, origem: null, texto: '', data: null };
}

/** Data esperada anterior à prevista? Sem uma das duas, não é urgente. */
const urgente = (dataEsperada, dataPrevista) => ehData(dataEsperada) && ehData(dataPrevista) && String(dataEsperada) < String(dataPrevista);

/**
 * Justificativa da urgência. `informada`: o que veio no corpo — undefined é o aplicativo de versão antiga, que ainda não
 * tem o campo: a solicitação é aceita e fica "urgente sem justificativa" (na alteração, mantém a `atual`); vazia é recusada.
 * Sem urgência a justificativa não é guardada. Devolve { urgente, justificativa, erro }.
 */
function validarUrgencia({ dataEsperada, dataPrevista, informada, atual = null, rotulo = 'Produto' }) {
	if (!urgente(dataEsperada, dataPrevista)) return { urgente: false, justificativa: null, erro: '' };
	if (informada === undefined) return { urgente: true, justificativa: texto(atual) || null, erro: '' };
	const j = texto(informada);
	let erro = '';
	if (!j) erro = `${rotulo}: a data esperada (${dataBr(dataEsperada)}) é anterior ao prazo normal de compra (${dataBr(dataPrevista)}); informe a justificativa da urgência.`;
	else if (j.length > MAX_JUSTIFICATIVA) erro = `${rotulo}: justificativa da urgência com até ${MAX_JUSTIFICATIVA} caracteres.`;
	return { urgente: true, justificativa: j.slice(0, MAX_JUSTIFICATIVA) || null, erro };
}

module.exports = { MAX_DIAS, MAX_JUSTIFICATIVA, dias, lerDias, somarDias, textoDias, prever, urgente, validarUrgencia };
