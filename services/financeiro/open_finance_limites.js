const fs = require('fs');
const path = require('path');
const bancoEmpresa = require('../../utils/banco_empresa');

/*
 * Limites da TecnoSpeed no Open Finance (docs.pagamentobancario.com.br, POST /statement/openfinance):
 *   - protocolo de extrato: em produção, 1 por conta (accountHash) e tipo (BANK/CREDIT_CARD) a cada 6 horas; a contagem
 *     recomeça todo dia às 00h. Pedir antes disso devolve 422 internalCode 4005 "É necessário aguardar 6 horas entre as
 *     requisições";
 *   - consultas: a produção também recusa (422 internalCode 4005) mais de 3 chamadas por minuto na consulta paginada do
 *     protocolo ("Limite de 3 chamadas por minuto atingido"; não está na documentação).
 *
 * A hora do último protocolo de cada conta fica num arquivo da API (OPEN_FINANCE_PROTOCOLOS_ARQUIVO, padrão
 * dados/open_finance_protocolos.json, fora do git), para valer depois de reiniciar e entre as instâncias do PM2 da mesma
 * máquina (antes ficava só na memória: a cada reinício a API pedia o protocolo de novo e levava o 4005).
 */

/*
 * Só as rotinas automáticas chamam a TecnoSpeed (decisão de 23/11/2026, depois do bloqueio pela segurança deles por excesso
 * de requisições): o extrato nos HORARIOS_AUTOMATICOS, o protocolo a cada 30 min (reaproveitado por 6 h, sem chamada) e, ao
 * subir a API, só o que a automática não fez desde o último horário. O botão "Sincronizar", o "Buscar saldo agora" e as
 * telas só leem o que a automática gravou. Recusa do provedor (fora os limites e a liberação do banco) põe a conta em pausa
 * (PAUSA_MS) para a rotina não repetir a chamada recusada a cada 30 minutos.
 */
const HORARIOS_AUTOMATICOS = [4, 10, 14];
const PAUSA_MS = { credencial: 60 * 60 * 1000, consentimento: 6 * 60 * 60 * 1000, outra: 30 * 60 * 1000 };

const INTERVALO_PROTOCOLO_MS = 6 * 60 * 60 * 1000;
// A sincronização feita logo depois do protocolo pode não ter os dados ainda (o protocolo fica PROCESSING por alguns
// minutos): só depois deste tempo a leitura conta como "já lida" e o botão aguarda o próximo protocolo
const PROCESSAMENTO_MS = 10 * 60 * 1000;
const GUARDAR_MS = 3 * 24 * 60 * 60 * 1000;
// Consulta paginada do protocolo: no máximo 3 por minuto (uma a cada 21 s, com folga)
const INTERVALO_CONSULTA_MS = 21 * 1000;
const ESPERA_LIMITE_MS = 61 * 1000;
// Páginas do extrato (GET /statement/transactions/openfinance): uma a cada 2 s, no máximo 30 por minuto somando as contas.
// A TecnoSpeed não documenta o limite desta consulta e já bloqueou a conta por excesso de requisições (23/11/2026)
const INTERVALO_PAGINA_MS = 2 * 1000;

const arquivo = () => process.env.OPEN_FINANCE_PROTOCOLOS_ARQUIVO || path.join(__dirname, '..', '..', 'dados', 'open_finance_protocolos.json');

function lerArquivo() {
	try {
		const dados = JSON.parse(fs.readFileSync(arquivo(), 'utf8'));
		return dados && typeof dados === 'object' && !Array.isArray(dados) ? dados : {};
	} catch (e) {
		return {};
	}
}

function gravarArquivo(dados) {
	try {
		const agora = Date.now();
		const limpo = Object.fromEntries(Object.entries(dados).filter(([, r]) => r && (agora - Number(r.em || 0) < GUARDAR_MS || Number(r.pausaAte || 0) > agora)));
		fs.mkdirSync(path.dirname(arquivo()), { recursive: true });
		fs.writeFileSync(arquivo(), JSON.stringify(limpo, null, 1));
	} catch (e) {
		console.error('[Open Finance] controle de protocolos:', e.message);
	}
}

/** Chave da conta: servidor e banco da empresa + accountHash + tipo do extrato. */
function chave(accountHash, tipo = 'BANK') {
	let empresa = '';
	try { empresa = bancoEmpresa.chave(); } catch (e) { empresa = ''; }
	return `${empresa}|${String(accountHash || '').trim()}|${tipo}`;
}

/** Meia-noite (horário de Brasília) do dia seguinte ao instante informado. */
function meiaNoiteSeguinte(ms) {
	const dia = new Date(ms).toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' });
	return Date.parse(`${dia}T00:00:00-03:00`) + 24 * 60 * 60 * 1000;
}

/** Quando a TecnoSpeed aceita o próximo protocolo: 6 h depois do último ou à meia-noite, o que vier antes. */
const liberadoEm = (emMs) => Math.min(emMs + INTERVALO_PROTOCOLO_MS, meiaNoiteSeguinte(emMs));

/**
 * Último protocolo da conta: { em, uniqueId, proximo } (ms) ou null. proximo = quando um protocolo novo é aceito.
 */
function ultimoProtocolo(accountHash, tipo = 'BANK') {
	const r = lerArquivo()[chave(accountHash, tipo)];
	if (!r || !Number(r.em)) return null;
	return { em: Number(r.em), uniqueId: r.uniqueId || null, proximo: Number(r.proximo) || liberadoEm(Number(r.em)) };
}

/**
 * Guarda o protocolo da conta. Com o 4005 sem protocolo conhecido (ex.: gerado antes de a API reiniciar), não se sabe
 * a hora exata do último: vale a mais conservadora (agora + 6 h, ou a meia-noite).
 */
function registrarProtocolo(accountHash, { uniqueId = null, emMs = Date.now(), proximo = null } = {}, tipo = 'BANK') {
	const dados = lerArquivo();
	dados[chave(accountHash, tipo)] = { em: emMs, uniqueId, proximo: proximo || liberadoEm(emMs) };
	gravarArquivo(dados);
}

/**
 * Tempo de pausa depois de uma recusa do provedor: credencial (401/403) 1 h; conta sem o consentimento concluído no banco
 * (404 "openfinanceId e openfinanceContaId") 6 h; o resto (503 "Erro ao validar licença", 5xx, falha de rede) 30 min.
 */
function tempoPausa(status, motivo = '') {
	const s = Number(status) || 0;
	if (s === 401 || s === 403) return PAUSA_MS.credencial;
	if (s === 404 || /openfinanceId|openfinanceContaId/i.test(String(motivo))) return PAUSA_MS.consentimento;
	return PAUSA_MS.outra;
}

/** Guarda a recusa do provedor na conta (o protocolo anterior, se houver, continua guardado). Devolve a hora liberada. */
function registrarFalha(accountHash, { status = 0, motivo = '' } = {}, tipo = 'BANK', agoraMs = Date.now()) {
	const dados = lerArquivo();
	const k = chave(accountHash, tipo);
	const pausaAte = agoraMs + tempoPausa(status, motivo);
	dados[k] = { ...(dados[k] || {}), pausaAte, motivo: String(motivo || '').slice(0, 300), status: Number(status) || 0 };
	gravarArquivo(dados);
	return pausaAte;
}

/** Pausa em andamento da conta: { ate, motivo, status } ou null. Some quando um protocolo novo é guardado. */
function pausa(accountHash, tipo = 'BANK', agoraMs = Date.now()) {
	const r = lerArquivo()[chave(accountHash, tipo)];
	if (!r || !(Number(r.pausaAte) > agoraMs)) return null;
	return { ate: Number(r.pausaAte), motivo: r.motivo || '', status: Number(r.status) || 0 };
}

/** Horário da rotina automática (Brasília): o último que já passou (proximo = false) ou o próximo. */
function horarioAutomatico(agoraMs = Date.now(), { proximo = false } = {}) {
	const diaDe = (msDia) => new Date(msDia).toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' });
	const meioDia = Date.parse(`${diaDe(agoraMs)}T12:00:00-03:00`);
	const dias = [-1, 0, 1].map((n) => diaDe(meioDia + n * 24 * 60 * 60 * 1000));
	const horarios = dias.flatMap((d) => HORARIOS_AUTOMATICOS.map((h) => Date.parse(`${d}T${String(h).padStart(2, '0')}:00:00-03:00`)));
	return proximo ? horarios.find((h) => h > agoraMs) : horarios.filter((h) => h <= agoraMs).pop();
}

/** "hoje às 10:00" / "amanhã às 04:00" (Brasília). */
function quandoTexto(ms, agoraMs = Date.now()) {
	const hora = new Date(ms).toLocaleTimeString('pt-BR', { timeZone: 'America/Sao_Paulo', hour: '2-digit', minute: '2-digit' });
	const dia = (x) => new Date(x).toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' });
	const amanha = dia(Date.parse(`${dia(agoraMs)}T12:00:00-03:00`) + 24 * 60 * 60 * 1000);
	const d = dia(ms);
	const quando = d === dia(agoraMs) ? 'hoje' : d === amanha ? 'amanhã' : `em ${d.slice(8, 10)}/${d.slice(5, 7)}`;
	return `${quando} às ${hora}`;
}

/** O provedor recusou por limite de chamadas (6 horas do protocolo ou chamadas por minuto)? */
const ehLimiteProtocolo = (msg) => /aguardar\s+6\s*horas|6\s*horas\s+entre/i.test(String(msg || ''));
const ehLimitePorMinuto = (msg) => /chamadas\s+por\s+minuto|requisi[cç][oõ]es\s+por\s+minuto|por\s+minuto\s+atingido/i.test(String(msg || ''));

/**
 * Situação do botão "Sincronizar" da conta: liberado enquanto um protocolo novo puder ser pedido, ou enquanto o último
 * protocolo ainda não foi lido por uma sincronização concluída. Senão aguarda o próximo protocolo.
 * conta: { hash, of_situacao | situacao, of_ultima_sinc | ultima_sinc ('AAAA-MM-DD HH:MM[:SS]') }.
 * Devolve { liberada, proxima (ISO com fuso de Brasília) | null, mensagem }.
 */
function situacaoSincronizacao(conta, agoraMs = Date.now()) {
	const hash = conta && (conta.hash || conta.of_hash);
	const ultimo = hash ? ultimoProtocolo(hash) : null;
	if (!ultimo || ultimo.proximo <= agoraMs) return { liberada: true, proxima: null, mensagem: '' };
	const situacao = String((conta.of_situacao ?? conta.situacao) || '');
	const textoSinc = String((conta.of_ultima_sinc ?? conta.ultima_sinc) || '');
	const ultimaSinc = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}/.test(textoSinc) ? Date.parse(`${textoSinc.replace(' ', 'T').slice(0, 19).padEnd(19, ':00')}-03:00`) : 0;
	const jaLido = situacao === 'O' && ultimaSinc >= ultimo.em + PROCESSAMENTO_MS;
	if (!jaLido) return { liberada: true, proxima: null, mensagem: '' };
	return { liberada: false, proxima: isoBrasilia(ultimo.proximo), mensagem: mensagemAguardar(ultimo.proximo, agoraMs) };
}

function isoBrasilia(ms) {
	const p = new Date(ms).toLocaleString('sv-SE', { timeZone: 'America/Sao_Paulo' }).replace(' ', 'T');
	return `${p}-03:00`;
}

function mensagemAguardar(proximoMs, agoraMs = Date.now()) {
	const hora = new Date(proximoMs).toLocaleTimeString('pt-BR', { timeZone: 'America/Sao_Paulo', hour: '2-digit', minute: '2-digit' });
	const mesmoDia = new Date(proximoMs).toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' }) === new Date(agoraMs).toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' });
	return `O extrato desta conta já foi buscado. O Open Finance libera uma nova busca de extrato a cada 6 horas por conta (a contagem recomeça à meia-noite): a próxima sincronização fica disponível ${mesmoDia ? 'hoje' : 'amanhã'} às ${hora}.`;
}

// Fila por pagador para a consulta paginada do protocolo (no máximo 3 por minuto)
const filas = new Map();
/** Espera a vez da chamada (uma a cada INTERVALO_CONSULTA_MS por chave). */
function aguardarVez(chaveFila, intervaloMs = INTERVALO_CONSULTA_MS) {
	const anterior = filas.get(chaveFila) || { fim: Promise.resolve(), ultima: 0 };
	const vez = anterior.fim.then(async () => {
		const espera = anterior.ultima + intervaloMs - Date.now();
		if (espera > 0) await new Promise((ok) => setTimeout(ok, espera));
	});
	const registro = { fim: vez.then(() => { registro.ultima = Date.now(); }), ultima: anterior.ultima };
	filas.set(chaveFila, registro);
	return registro.fim;
}

module.exports = {
	INTERVALO_PROTOCOLO_MS, ESPERA_LIMITE_MS, INTERVALO_CONSULTA_MS, INTERVALO_PAGINA_MS, HORARIOS_AUTOMATICOS, PAUSA_MS,
	ultimoProtocolo, registrarProtocolo, liberadoEm, meiaNoiteSeguinte, situacaoSincronizacao, mensagemAguardar, isoBrasilia,
	tempoPausa, registrarFalha, pausa, horarioAutomatico, quandoTexto,
	ehLimiteProtocolo, ehLimitePorMinuto, aguardarVez,
};
