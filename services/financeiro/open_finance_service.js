const fs = require('fs');
const { limpar: limparDocumento } = require('../../utils/documentos'); // CPF/CNPJ com letras (CNPJ alfanumérico)
const path = require('path');
const b = require('./baixa/banco');
const bancoEmpresa = require('../../utils/banco_empresa');
const notificacao = require('../../utils/notificacao');
const extrato = require('./conciliacao/extrato');
const sugestao = require('./conciliacao/sugestao');
const saldos = require('./conciliacao/saldos');
const empresasOpenFinance = require('./open_finance_empresas');
const limites = require('./open_finance_limites');

const fetchHttp = (...a) => (globalThis.fetch || require('node-fetch'))(...a);

/*
 * Open Finance (TecnoSpeed / Pagamento Bancário) na conciliação bancária, por conta movimento:
 *   - endereço e credenciais da software house vêm da configuração (.env da API, por empresa com EMPRESA_<PREFIXO>_...):
 *       OPEN_FINANCE_URL     ex.: https://api.pagamentobancario.com.br/api/v1 (produção) ou o de homologação
 *       OPEN_FINANCE_CNPJSH  CNPJ da software house (só dígitos)
 *       OPEN_FINANCE_TOKENSH token da software house
 *       OPEN_FINANCE_SIMULADO=S  usa o provedor simulado (demo/open_finance_simulado.json), sem chamar a TecnoSpeed
 *     nada fica gravado no código;
 *   - cada conta retoma da última data já lida (ct_mvto.OPENFINANCE_SINCRONIZADO_ATE, com 3 dias de folga para lançamentos
 *     que o banco publica depois), até 90 dias na primeira vez, e lê todas as páginas de transações;
 *   - entrada/saída pela lista do provedor (credit/debit) ou pelo tipo exato (CREDIT/CREDITO, DEBIT/DEBITO); só sem
 *     isso, pelo sinal (antes "CREDIT" e "PIX" viravam saída porque o teste por "D"/"P" vinha antes);
 *   - linhas gravadas pela mesma rotina do OFX (únicas por conta + id do provedor) e sugestões recalculadas;
 *   - falha de sincronização e consentimento vencendo (até 15 dias) avisam no sino o usuário da conta;
 *   - transação PENDING fica gravada como pendente (fora do saldo e da sugestão), passa a lançada quando volta POSTED e
 *     sai do extrato se sumir do banco;
 *   - ao fim de cada sincronização automática lê o saldo disponível da conta (GET /balance/openfinance/realtime),
 *     respeitando o nextUpdate (o banco só atualiza o saldo a cada 6 horas), e guarda em cad_extratobanco_saldo; falha na
 *     leitura do saldo só avisa, não derruba a sincronização;
 *   - SÓ AS ROTINAS AUTOMÁTICAS CHAMAM A TECNOSPEED (open_finance_cron.js; regra em open_finance_limites.js): o botão
 *     "Sincronizar" (atualizarPelaAutomatica), o "Buscar saldo agora" e as telas só leem o que a automática gravou. Ao
 *     subir a API, só as contas que perderam o último horário automático (sincronizarAtrasadas). O vínculo da conta
 *     (Contas movimento > Open Finance) continua chamando, por ser a configuração da conta no provedor.
 */

// A TecnoSpeed recusa pageLimit acima de 50 (422). Não há limite de páginas: lê até acabar (até 29/12/2026 parava em 100
// páginas, a data da leitura não avançava e as transações mais antigas nunca chegavam)
const PAGINA = 50;
// Páginas seguidas sem transação nova: a TecnoSpeed está repetindo a resposta (proteção contra laço sem fim)
const PAGINAS_REPETIDAS = 3;
const ESPERA_REPETIR_MS = 5000;
const DIAS_PRIMEIRA = 90;
const DIAS_FOLGA = 3;
const DIAS_AVISO_CONSENTIMENTO = 15;
// Limites da TecnoSpeed (protocolo a cada 6 horas por conta, chamadas por minuto): open_finance_limites.js

class ErroOpenFinance extends Error {
	constructor(status, mensagem) { super(mensagem); this.status = status; }
}

function configuracao() {
	const simulado = String(bancoEmpresa.config('OPEN_FINANCE_SIMULADO') || '').toUpperCase() === 'S';
	const url = String(bancoEmpresa.config('OPEN_FINANCE_URL') || '').replace(/\/+$/, '');
	const cnpjsh = String(bancoEmpresa.config('OPEN_FINANCE_CNPJSH') || '').replace(/\D/g, '');
	const tokensh = String(bancoEmpresa.config('OPEN_FINANCE_TOKENSH') || '');
	return { simulado, url, cnpjsh, tokensh, configurado: simulado || !!(url && cnpjsh && tokensh) };
}

// Nome e versão do sistema no User-Agent de toda chamada à TecnoSpeed: exigência da segurança deles (23/11/2026) para não
// bloquear as requisições. Valor fixo; o Xkey Chamados (saxwebv2, libraries/Tecnospeed_open_finance.php) usa "XkeyChamados/1.0".
const USER_AGENT = 'MaestriaTech/1.0';

/** Cabeçalhos da TecnoSpeed (credenciais da configuração). Lança 503 se o Open Finance não estiver configurado. */
function cabecalhos(cnpjPagador) {
	const c = configuracao();
	if (!c.configurado || c.simulado) throw new ErroOpenFinance(503, 'O Open Finance não está configurado nesta instalação (OPEN_FINANCE_URL, OPEN_FINANCE_CNPJSH e OPEN_FINANCE_TOKENSH no .env da API). Fale com o suporte da MaestriaTech.');
	return { cnpjsh: c.cnpjsh, tokensh: c.tokensh, ...(cnpjPagador ? { payercpfcnpj: limparDocumento(cnpjPagador) } : {}), Accept: 'application/json', 'Content-Type': 'application/json', 'User-Agent': USER_AGENT };
}

const urlBase = () => configuracao().url;

const hojeBr = () => new Date().toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' });
const somaDias = (iso, n) => { const d = new Date(`${iso}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };

const CREDITO = new Set(['C', 'CREDIT', 'CREDITO', 'CRÉDITO', 'ENTRADA', 'IN', 'INFLOW', 'RECEBIMENTO']);
const DEBITO = new Set(['D', 'DEBIT', 'DEBITO', 'DÉBITO', 'SAIDA', 'SAÍDA', 'OUT', 'OUTFLOW', 'PAGAMENTO']);

/** Entrada (C) ou saída (D): lado da lista do provedor, depois o tipo exato, por último o sinal. */
function ladoDaTransacao(raw, lista) {
	if (lista === 'credit') return 'C';
	if (lista === 'debit') return 'D';
	for (const campo of ['creditDebitType', 'creditDebitIndicator', 'transactionType', 'type', 'operationType', 'tipo']) {
		const v = String(raw[campo] || '').trim().toUpperCase();
		if (CREDITO.has(v)) return 'C';
		if (DEBITO.has(v)) return 'D';
	}
	const valor = Number(raw.amount !== undefined ? raw.amount : raw.valor);
	return valor < 0 ? 'D' : 'C';
}

/** Transação do provedor -> { chave, fitid, tipo, data, valor, descricao, documento, cnpjCpf } (null se inválida). */
function normalizarTransacao(raw, lista) {
	const id = raw.transactionId || raw.id || raw.uniqueId || raw.fitid || null;
	const data = String(raw.date || raw.transactionDate || raw.bookingDate || raw.data || '').slice(0, 10);
	const bruto = Number(raw.amount !== undefined ? raw.amount : raw.valor);
	if (!/^\d{4}-\d{2}-\d{2}$/.test(data) || !Number.isFinite(bruto) || !bruto) return null;
	const valor = Math.round(Math.abs(bruto) * 100) / 100;
	const tipo = ladoDaTransacao(raw, lista);
	const descricao = String(raw.description || raw.memo || raw.descricao || raw.historico || raw.name || 'Lançamento bancário').replace(/\s+/g, ' ').trim().slice(0, 255);
	const docObj = raw.documentNumber && typeof raw.documentNumber === 'object' ? raw.documentNumber.value : raw.documentNumber;
	const documento = String(raw.numeroDocumento || raw.checknum || raw.documento || '').trim().slice(0, 15);
	// Contraparte: no crédito quem pagou, no débito quem recebeu (o outro participante é a própria empresa); o número do
	// documento da transação costuma ser o do titular da conta e fica por último
	const docDe = (p) => p && p.documentNumber && (typeof p.documentNumber === 'object' ? p.documentNumber.value : p.documentNumber);
	const pagador = docDe(raw.participantPayer);
	const recebedor = docDe(raw.participantReceiver);
	const contraparte = [tipo === 'C' ? pagador : recebedor, raw.counterpartCpfCnpj, raw.cpfCnpj, raw.cnpjCpf, docObj]
		.map((x) => String(x || '').replace(/\D/g, '')).find((x) => x.length === 11 || x.length === 14) || '';
	const chave = id ? `OF:${id}` : `OF:SEMID|${data}|${valor.toFixed(2)}|${tipo}|${descricao.toUpperCase().slice(0, 50)}`;
	const pendente = /^(PENDING|PENDENTE)$/i.test(String(raw.status || raw.situacao || '').trim());
	return { chave: chave.slice(0, 120), fitid: id ? String(id).slice(0, 100) : '', tipo, data, valor, descricao, documento, cnpjCpf: contraparte, pendente };
}

/** Lista de transações com o lado (credit/debit) de cada uma, nos formatos conhecidos da TecnoSpeed. */
function extrairTransacoes(json) {
	if (!json) return [];
	const lista = [];
	const lados = (obj) => {
		if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return false;
		let achou = false;
		if (Array.isArray(obj.credit)) { obj.credit.forEach((t) => lista.push({ raw: t, lado: 'credit' })); achou = true; }
		if (Array.isArray(obj.debit)) { obj.debit.forEach((t) => lista.push({ raw: t, lado: 'debit' })); achou = true; }
		return achou;
	};
	const a = lados(json.data);
	const c = lados(json.transaction);
	const s = lados(json.statement);
	if (a || c || s) return lista;
	const plano = [json.data, json.transactions, json.transaction, json.statement, json.items].find(Array.isArray) || (Array.isArray(json) ? json : []);
	return plano.map((t) => ({ raw: t, lado: null }));
}

// ---------- situação da liberação do Open Finance no banco ----------
// A TecnoSpeed recusa o protocolo enquanto o banco não libera a conta (internalCode 40056: "Openfinance na função BANK
// não disponível. Status atual: PENDENTE_VALIDACAO"); com o protocolo gerado, a conta está liberada (LIBERADO).
const SITUACAO_LIBERADO = 'LIBERADO';
const ROTULOS_SITUACAO = { PENDENTE_VALIDACAO: 'pendente de validação pelo banco', [SITUACAO_LIBERADO]: 'liberado', FALHA: 'falha na conexão', REVOGADO: 'revogada', INATIVO: 'inativa' };
// Situações que não se resolvem esperando: a conexão precisa ser refeita (Contas movimento > Refazer conexão, acesso restrito)
const SITUACOES_REFAZER = new Set(['FALHA', 'REVOGADO', 'INATIVO']);

const SITUACAO_FALHA = 'FALHA';

/** Motivo da falha da conexão na conta da TecnoSpeed (GET /account/{hash}, openFinanceErrorMessage); '' sem falha ou se a consulta falhar. */
async function motivoFalhaConexao(accountHash, cnpj) {
	try {
		const json = await chamar('GET', `/account/${encodeURIComponent(accountHash)}`, cnpj);
		let acc = json && json.accounts !== undefined ? json.accounts : json;
		if (Array.isArray(acc)) acc = acc[0];
		return String((acc && (acc.openFinanceErrorMessage || acc.openfinanceErrorMessage)) || '').trim();
	} catch (e) {
		console.error('[Open Finance] consulta da conta para o motivo da pendência:', e.message || e);
		return '';
	}
}

function situacaoDaMensagem(msg) {
	const m = /status\s+atual\s*:?\s*([A-Z][A-Z_]+)/i.exec(String(msg || ''));
	return m ? m[1].toUpperCase() : null;
}

const rotuloSituacao = (s) => ROTULOS_SITUACAO[s] || String(s || '').toLowerCase().replace(/_/g, ' ');

// Quem é avisado: quem tem acesso a Contas movimento (122.xx), supervisores e o usuário do "Acesso restrito" (colaborador 1)
async function destinatariosSituacao() {
	const linhas = await b.consultar(`SELECT v.CODIGO AS usuario FROM ${b.PUB()}.cad_vend v
		WHERE v.ATIVO = 'S' AND IFNULL(v.BLOQUEADO, 'N') <> 'S'
		AND (UPPER(TRIM(IFNULL(v.SUPERVISOR, ''))) = 'S'
			OR EXISTS (SELECT 1 FROM ${b.PRI()}.permissoes p WHERE p.VENDEDOR = v.CODIGO AND p.OPCOES LIKE '122.%'))`).catch(() => []);
	return [...new Set([1, ...linhas.map((l) => Number(l.usuario))].filter((x) => x > 0))];
}

// Situação já avisada da conta: a da última notificação OPEN_FINANCE_STATUS (guardada em PARAMETROS), sem tabela nova
async function situacaoAvisada(codigo) {
	await notificacao.garantirEstrutura();
	const [u] = await b.consultar(`SELECT PARAMETROS AS parametros FROM ${bancoEmpresa.banco('xlog')}.avisoslog
		WHERE TIPO = 'OPEN_FINANCE_STATUS' AND REGISTRO_TABELA = 'ct_mvto' AND REGISTRO_ID = :c ORDER BY ID DESC LIMIT 1`, { c: String(codigo) });
	try { return u && u.parametros ? JSON.parse(u.parametros).situacao || null : null; } catch (e) { return null; }
}

const avisandoSituacao = bancoEmpresa.porEmpresa(() => new Map());

/**
 * Avisa no sino a situação da liberação do Open Finance da conta, só quando muda (sem notificação repetida).
 * A primeira situação "liberado" só é avisada logo após o vínculo; nas conferências seguintes, só depois de uma pendência.
 */
async function registrarSituacaoBanco(conta, resultado, { aposVinculo = false } = {}) {
	const situacao = resultado && resultado.situacaoBanco;
	if (!conta || !conta.codigo || !situacao) return;
	const travas = avisandoSituacao();
	const chave = String(conta.codigo);
	const anterior = travas.get(chave) || Promise.resolve();
	const atual = anterior.then(async () => {
		const avisada = await situacaoAvisada(conta.codigo);
		if (avisada === situacao) return;
		if (!avisada && situacao === SITUACAO_LIBERADO && !aposVinculo) return;
		const nome = conta.nome || `conta ${conta.codigo}`;
		let titulo, mensagem, sit;
		if (situacao === SITUACAO_LIBERADO) {
			titulo = `Open Finance liberado: ${nome}`;
			mensagem = `O banco liberou o Open Finance da conta ${nome}. A busca do extrato foi iniciada e as transações aparecem na Conciliação bancária.`;
			sit = 'C';
		} else {
			const recusa = /REJEIT|RECUS|NEGAD|CANCEL|ERRO|FALH|INATIV|EXPIR|REVOG|BLOQ/.test(situacao);
			titulo = `Open Finance ${recusa ? 'não liberado' : 'pendente'}: ${nome}`;
			mensagem = resultado.motivoFalha
				? `A conexão do Open Finance da conta ${nome} falhou na TecnoSpeed: ${resultado.motivoFalha} Ela não volta sozinha: é preciso refazer a conexão (Financeiro > Contas movimento > Open Finance, com o suporte da MaestriaTech) e o titular autorizar de novo no banco.`
				: recusa
				? `O banco não liberou o Open Finance da conta ${nome} (situação: ${rotuloSituacao(situacao)}). Confira o vínculo em Financeiro > Contas movimento > Open Finance.`
				: `O Open Finance da conta ${nome} está ${rotuloSituacao(situacao)}. O MaestriaTech confere de novo a cada 30 minutos e avisa aqui quando a situação mudar; até lá o extrato não é importado.`;
			sit = recusa ? 'E' : 'P';
		}
		for (const usuario of await destinatariosSituacao()) {
			await notificacao.criar(usuario, {
				tipo: 'OPEN_FINANCE_STATUS', titulo, mensagem, link: 'financial/movement_accounts', registroTabela: 'ct_mvto',
				registroId: conta.codigo, situacao: sit, parametros: { situacao },
			}).catch((e) => console.error('[Open Finance] aviso de situação:', e.message));
		}
	}).catch((e) => console.error(`[Open Finance] situação da conta ${conta.codigo}:`, e.message || e));
	travas.set(chave, atual);
	await atual;
	if (travas.get(chave) === atual) travas.delete(chave);
}

// ---------- provedor ----------

async function chamar(metodo, rota, cnpj, corpo) {
	for (let tentativa = 1; ; tentativa += 1) {
		try {
			return await chamarUmaVez(metodo, rota, cnpj, corpo);
		} catch (erro) {
			// "Limite de 3 chamadas por minuto atingido" ou HTTP 429: espera um minuto e tenta de novo (consultas, até 3 vezes)
			const excesso = erro.limitePorMinuto || (erro.statusHttp === 429 && !erro.limiteProtocolo);
			if (!(excesso && metodo === 'GET' && tentativa < 3)) throw erro;
			console.warn(`[Open Finance] limite de chamadas por minuto em ${rota.split('?')[0]}: nova tentativa em 1 minuto.`);
			await new Promise((ok) => setTimeout(ok, limites.ESPERA_LIMITE_MS));
		}
	}
}

// Cabeçalhos de resposta úteis para diagnosticar bloqueios (WAF/Cloudflare/API Gateway/TecnoSpeed), sem credenciais
const CABECALHOS_DIAGNOSTICO = ['server', 'content-type', 'cf-ray', 'x-cache', 'x-amzn-errortype', 'x-amzn-requestid', 'x-request-id', 'via'];

function lerCabecalhosDiagnostico(resposta) {
	const out = {};
	const h = resposta && resposta.headers;
	if (!h || typeof h.get !== 'function') return out;
	for (const nome of CABECALHOS_DIAGNOSTICO) {
		const valor = h.get(nome);
		if (valor) out[nome] = String(valor).trim();
	}
	return out;
}

function extrairTextoHtml(html) {
	const bruto = String(html || '');
	const decodificar = (s) => s
		.replace(/&nbsp;/gi, ' ')
		.replace(/&amp;/gi, '&')
		.replace(/&lt;/gi, '<')
		.replace(/&gt;/gi, '>')
		.replace(/&quot;/gi, '"')
		.replace(/&#39;/gi, "'")
		.replace(/\s+/g, ' ')
		.trim();
	const tags = [];
	for (const re of [/<title[^>]*>([\s\S]*?)<\/title>/i, /<h1[^>]*>([\s\S]*?)<\/h1>/i, /<h2[^>]*>([\s\S]*?)<\/h2>/i]) {
		const m = re.exec(bruto);
		if (m && m[1]) {
			const limpo = decodificar(m[1].replace(/<[^>]+>/g, ' '));
			if (limpo && !tags.includes(limpo)) tags.push(limpo);
		}
	}
	const corpoLimpo = decodificar(
		bruto
			.replace(/<script[\s\S]*?<\/script>/gi, ' ')
			.replace(/<style[\s\S]*?<\/style>/gi, ' ')
			.replace(/<[^>]+>/g, ' ')
	);
	if (tags.length && corpoLimpo) {
		const cab = tags.join(' - ');
		return (corpoLimpo.toLowerCase().includes(tags[0].toLowerCase()) ? corpoLimpo : `${cab}: ${corpoLimpo}`).slice(0, 400);
	}
	return (tags.join(' - ') || corpoLimpo).slice(0, 400);
}

/**
 * Extrai a mensagem real e cabeçalhos de diagnóstico de uma resposta de erro da TecnoSpeed (JSON, texto plano ou HTML),
 * sem substituir por mensagem fixa.
 */
function interpretarErroProvedor(resposta, texto, json = null) {
	const status = Number(resposta && resposta.status) || 0;
	const statusText = String((resposta && resposta.statusText) || '').trim();
	const cabecalhosResposta = lerCabecalhosDiagnostico(resposta);
	const textoBruto = String(texto || '');
	const lerErros = (v) => (Array.isArray(v)
		? v.map((e) => (e && typeof e === 'object' ? [e.field || e.param, e.message || e.msg || e.description || e.error].filter(Boolean).join(': ') || JSON.stringify(e) : String(e || ''))).filter(Boolean).join('; ')
		: v && typeof v === 'object'
			? Object.entries(v).map(([k, m]) => `${k}: ${Array.isArray(m) ? m.join(', ') : typeof m === 'object' ? JSON.stringify(m) : m}`).join('; ')
			: (v ? String(v) : ''));

	let motivo = '';
	if (json && typeof json === 'object') {
		const principal = [json.message, json.mensagem, json.title].find((x) => typeof x === 'string' && x.trim());
		const detalhes = [
			lerErros(json.errors),
			lerErros(json.error),
			json.erro,
			json.detail,
			json.data && typeof json.data === 'object' ? (json.data.message || json.data.error) : null,
		].filter((x) => typeof x === 'string' && x.trim() && x.trim() !== (principal || '').trim());
		const partes = [principal, ...detalhes].filter(Boolean);
		const codigo = json.internalCode || json.code;
		motivo = partes.join(' - ');
		if (!motivo) motivo = JSON.stringify(json).slice(0, 400);
		if (codigo && !motivo.includes(String(codigo))) motivo = `${motivo} (código ${codigo})`;
	} else if (textoBruto.trim()) {
		motivo = /<[a-z][\s\S]*>/i.test(textoBruto) ? extrairTextoHtml(textoBruto) : textoBruto.trim().slice(0, 400);
	}

	const resumoCabecalhos = ['server', 'cf-ray', 'x-cache', 'x-amzn-errortype', 'x-request-id', 'x-amzn-requestid']
		.filter((k) => cabecalhosResposta[k])
		.map((k) => `${k}: ${cabecalhosResposta[k]}`)
		.join(', ');

	return {
		status,
		statusText,
		contentType: cabecalhosResposta['content-type'] || null,
		cabecalhosResposta,
		resumoCabecalhos,
		motivo,
		corpoBruto: textoBruto ? textoBruto.slice(0, 1000) : null,
	};
}

async function chamarUmaVez(metodo, rota, cnpj, corpo) {
	const resposta = await fetchHttp(`${urlBase()}${rota}`, { method: metodo, headers: cabecalhos(cnpj), body: corpo ? JSON.stringify(corpo) : undefined });
	const texto = await resposta.text();
	let json = null;
	try { json = JSON.parse(texto); } catch (e) { json = null; }
	if (!resposta.ok) {
		const diag = interpretarErroProvedor(resposta, texto, json);
		const infoCab = diag.resumoCabecalhos ? ` [${diag.resumoCabecalhos}]` : '';
		const msg = diag.motivo
			? (json ? diag.motivo : `HTTP ${resposta.status}${diag.statusText ? ` ${diag.statusText}` : ''}${infoCab}: ${diag.motivo}`)
			: `HTTP ${resposta.status}${diag.statusText ? ` ${diag.statusText}` : ''}${infoCab}`;
		// Conta ainda não liberada pelo banco ("... Status atual: PENDENTE_VALIDACAO"): situação esperada, avisada no sino
		const situacaoBanco = situacaoDaMensagem(msg);
		if (situacaoBanco) {
			// FALHA/REVOGADO/INATIVO não se resolvem esperando: a conexão precisa ser refeita (open_finance_reconexao.js)
			const pendente = new ErroOpenFinance(409, SITUACOES_REFAZER.has(situacaoBanco)
				? `A conexão do Open Finance desta conta não está ativa no banco (situação: ${rotuloSituacao(situacaoBanco)}) e não volta sozinha: é preciso refazer a conexão e o titular autorizar de novo no banco. Fale com o suporte da MaestriaTech.`
				: `O banco ainda não liberou o Open Finance desta conta (situação: ${rotuloSituacao(situacaoBanco)}).`);
			pendente.situacaoBanco = situacaoBanco;
			pendente.statusHttp = resposta.status;
			pendente.motivoProvedor = msg;
			throw pendente;
		}
		// A TecnoSpeed responde 404 "Nenhuma transação foi encontrada" para período (ou página) sem lançamentos: não é falha
		if (resposta.status === 404 && /nenhuma transa/i.test(msg)) {
			const vazio = new ErroOpenFinance(404, msg);
			vazio.semTransacoes = true;
			vazio.statusHttp = 404;
			throw vazio;
		}
		// Limites da TecnoSpeed (internalCode 4005): recusa esperada, tratada por quem chamou (sem a resposta inteira no log)
		if (limites.ehLimiteProtocolo(msg) || limites.ehLimitePorMinuto(msg)) {
			const limite = new ErroOpenFinance(429, limites.ehLimiteProtocolo(msg)
				? 'O Open Finance só libera uma nova busca de extrato a cada 6 horas por conta (a contagem recomeça à meia-noite).'
				: 'O Open Finance recusou por excesso de consultas (limite de chamadas por minuto). Tente de novo em instantes.');
			limite.limiteProtocolo = limites.ehLimiteProtocolo(msg);
			limite.limitePorMinuto = limites.ehLimitePorMinuto(msg);
			limite.statusHttp = resposta.status;
			limite.motivoProvedor = msg;
			throw limite;
		}
		// Resposta inteira no console para o suporte (sem as credenciais, que vão só nos cabeçalhos; o hash da conta é encurtado)
		console.error(`[Open Finance] HTTP ${resposta.status} em ${metodo} ${rota.replace(/accountHash=([^&]{6})[^&]*/, 'accountHash=$1...')} (pagador ${String(cnpj || '').replace(/\D/g, '') || 'sem CNPJ'}):`, texto.slice(0, 2000));
		const falha = new ErroOpenFinance(502, `O provedor do Open Finance recusou a consulta: ${msg}`);
		falha.statusHttp = resposta.status;
		falha.motivoProvedor = msg;
		throw falha;
	}
	return json;
}

/**
 * 1ª Etapa Assíncrona da TecnoSpeed: gera o protocolo (POST /statement/openfinance) para localizar e replicar
 * as movimentações bancárias no Open Finance antes da consulta de transações.
 * Respeita o rate limit de 6 horas por conta e trata quando um protocolo já foi gerado recentemente.
 */
async function gerarProtocoloExtrato(accountHash, cnpj, inicio = null, fim = null, { forcar = false, conta = null, aposVinculo = false } = {}) {
	const resultado = await gerarProtocolo(accountHash, cnpj, inicio, fim, { forcar });
	// Com a conta informada, avisa no sino a situação da liberação no banco (só quando muda)
	if (conta) await registrarSituacaoBanco(conta, resultado, { aposVinculo });
	return resultado;
}

async function gerarProtocolo(accountHash, cnpj, inicio, fim, { forcar = false } = {}) {
	const hashLimpo = String(accountHash || '').trim();
	if (!hashLimpo) {
		return { ok: false, uniqueId: null, jaAtivo: false, status: 422, mensagem: 'Hash da conta Open Finance não informado.' };
	}
	const cfg = configuracao();
	if (!cfg.configurado) {
		return { ok: false, uniqueId: null, jaAtivo: false, status: 503, mensagem: 'O Open Finance não está configurado nesta instalação.' };
	}
	if (cfg.simulado) {
		return { ok: true, uniqueId: 'SIMULADO', jaAtivo: false, situacaoBanco: SITUACAO_LIBERADO, mensagem: 'Protocolo de busca de extrato gerado com sucesso.' };
	}

	const agoraMs = Date.now();
	// Protocolo pedido há menos de 6 horas (e antes da meia-noite): não pede de novo, usa o último
	const anterior = limites.ultimoProtocolo(hashLimpo);
	if (!forcar && anterior && anterior.proximo > agoraMs) {
		return {
			ok: true,
			uniqueId: anterior.uniqueId || null,
			jaAtivo: true,
			proximo: anterior.proximo,
			situacaoBanco: SITUACAO_LIBERADO,
			mensagem: 'O protocolo de busca de extrato já está ativo.',
		};
	}
	// O provedor recusou há pouco (credencial, consentimento não concluído, licença...): não repete até o fim da pausa
	const emPausa = limites.pausa(hashLimpo, 'BANK', agoraMs);
	if (!forcar && emPausa) {
		return {
			ok: false, uniqueId: null, jaAtivo: false, pausado: true, status: 503, proximo: emPausa.ate,
			mensagem: `O provedor do Open Finance recusou a última consulta (${emPausa.motivo || `HTTP ${emPausa.status}`}); nova tentativa automática ${limites.quandoTexto(emPausa.ate)}.`,
		};
	}

	const fimFinal = fim || hojeBr();
	const inicioFinal = inicio || somaDias(fimFinal, -DIAS_PRIMEIRA);
	const corpo = {
		accountHash: hashLimpo,
		today: inicioFinal === fimFinal && fimFinal === hojeBr(),
		dateStart: inicioFinal,
		dateEnd: fimFinal,
		statementType: 'BANK',
	};

	try {
		const json = await chamar('POST', '/statement/openfinance', cnpj, corpo);
		const uniqueId = (json && (json.uniqueId || (json.statement && json.statement.uniqueId) || (json.data && json.data.uniqueId))) || null;
		limites.registrarProtocolo(hashLimpo, { uniqueId, emMs: agoraMs });
		return {
			ok: true,
			uniqueId,
			jaAtivo: false,
			situacaoBanco: SITUACAO_LIBERADO,
			mensagem: 'Protocolo de busca de extrato gerado com sucesso.',
		};
	} catch (erro) {
		const msg = String(erro.motivoProvedor || erro.message || '');
		// Banco ainda não liberou a conta (ex.: PENDENTE_VALIDACAO): não gera protocolo; tenta de novo na próxima conferência
		if (erro.situacaoBanco) {
			// PENDENTE_VALIDACAO com openFinanceErrorMessage na conta é falha da conexão ("Falha na conexão open finance
			// informada pela Pluggy", "A conta open finance vinculada é diferente da conta cadastrada"), não espera do banco:
			// só refazer a conexão resolve (Xkey Chamados, 22/12/2026). Uma consulta da conta, só nessa recusa.
			if (!SITUACOES_REFAZER.has(erro.situacaoBanco)) {
				const motivo = await motivoFalhaConexao(hashLimpo, cnpj);
				if (motivo) {
					return {
						ok: false, uniqueId: null, jaAtivo: false, status: 409, situacaoBanco: SITUACAO_FALHA, motivoFalha: motivo,
						mensagem: `A conexão do Open Finance desta conta falhou na TecnoSpeed (${motivo}) e não volta sozinha: é preciso refazer a conexão e o titular autorizar de novo no banco. Fale com o suporte da MaestriaTech.`,
					};
				}
			}
			return { ok: false, uniqueId: null, jaAtivo: false, status: 409, situacaoBanco: erro.situacaoBanco, mensagem: erro.message };
		}
		// Limite de 6 horas (internalCode 4005) ou protocolo já existente: o protocolo já está ativo. Sem a hora do último
		// (ex.: pedido antes de a API reiniciar), vale a mais conservadora: agora + 6 h, ou a meia-noite
		if (erro.limiteProtocolo || erro.statusHttp === 429 || /rate\s*limit|aguarde|already|j[aá]\s*(existe|foi\s*gerado|solicitado|possui)/i.test(msg)) {
			const proximo = anterior && anterior.proximo > agoraMs ? anterior.proximo : limites.liberadoEm(agoraMs);
			limites.registrarProtocolo(hashLimpo, { uniqueId: anterior ? anterior.uniqueId : null, emMs: anterior ? anterior.em : agoraMs, proximo });
			return {
				ok: true,
				uniqueId: anterior ? anterior.uniqueId : null,
				jaAtivo: true,
				proximo,
				situacaoBanco: SITUACAO_LIBERADO,
				mensagem: 'O protocolo de busca de extrato já está ativo.',
			};
		}
		// Qualquer outra recusa: pausa a conta (as rotinas não repetem a chamada a cada 30 minutos)
		const pausaAte = limites.registrarFalha(hashLimpo, { status: erro.statusHttp || erro.status, motivo: msg }, 'BANK', agoraMs);
		return {
			ok: false,
			uniqueId: null,
			jaAtivo: false,
			status: erro.status || 502,
			proximo: pausaAte,
			mensagem: erro.message || 'Falha ao gerar o protocolo de extrato no Open Finance.',
		};
	}
}

/** Total de páginas da resposta (0 sem a informação). Crédito e débito são paginados em separado: vale o maior. */
function totalPaginas(json) {
	const j = json || {};
	const meta = j.meta || {};
	return Math.max(0, ...[j, j.pagination, j.statement, meta, meta.credit, meta.debit].map((x) => Number(x && x.totalPages) || 0));
}

/** Acrescenta à lista as transações da página e devolve quantas ainda não tinham vindo. */
function juntarPagina(todas, vistas, pagina) {
	let novas = 0;
	for (const item of pagina) {
		todas.push(item);
		const id = item.raw && item.raw.transactionId ? String(item.raw.transactionId) : JSON.stringify(item);
		if (!vistas.has(id)) { vistas.add(id); novas += 1; }
	}
	return novas;
}

function consentimentoDaResposta(json) {
	const c = json && (json.consentExpirationDate || json.expirationDate || (json.consent && json.consent.expirationDate));
	return c ? String(c).slice(0, 10) : null;
}

/**
 * Consulta paginada por protocolo (GET /statement/openfinance/{uniqueId}/paginated) como complemento quando recém-gerado,
 * sem limite de páginas. truncado: a leitura parou antes do fim (recusa no meio ou resposta repetida).
 */
async function transacoesPorProtocolo(uniqueId, cnpj) {
	if (!uniqueId || uniqueId === 'SIMULADO') return { transacoes: [], consentimento: null };
	const todas = [];
	const vistas = new Set();
	for (let pagina = 1; ; pagina += 1) {
		let json;
		try {
			await limites.aguardarVez(`${limparDocumento(cnpj)}|paginated`);
			json = await chamar('GET', `/statement/openfinance/${encodeURIComponent(uniqueId)}/paginated?pageLimit=${PAGINA}&page=${pagina}`, cnpj);
		} catch (erro) {
			return { transacoes: todas, consentimento: null, ...(erro.semTransacoes ? {} : { truncado: true }) };
		}
		const statusProt = String((json && json.statement && json.statement.status) || (json && json.status) || '').toUpperCase();
		if (statusProt && statusProt !== 'SUCCESS' && statusProt !== 'COMPLETED' && statusProt !== 'DONE') {
			return { transacoes: todas, consentimento: null, truncado: true };
		}
		const lista = extrairTransacoes(json);
		const novas = juntarPagina(todas, vistas, lista);
		const total = totalPaginas(json);
		if (lista.length < PAGINA || (total && pagina >= total)) return { transacoes: todas, consentimento: consentimentoDaResposta(json) };
		if (!novas) return { transacoes: todas, consentimento: null, truncado: true };
	}
}

/**
 * Lê as transações replicadas no período, sem limite de páginas (GET /statement/transactions/openfinance). A 1ª consulta é
 * por página e as seguintes pelo cursor (meta.nextCursor), até ele vir nulo, como a TecnoSpeed recomenda; sem o cursor na
 * resposta, segue por número de página. truncado: a TecnoSpeed parou de avançar; o período não é dado como lido.
 */
async function lerTransacoes(hash, cnpj, inicio, fim) {
	const rota = `/statement/transactions/openfinance?accountHash=${encodeURIComponent(hash)}&dateStart=${inicio}&dateEnd=${fim}&pageLimit=${PAGINA}`;
	const todas = [];
	const vistas = new Set();
	const cursores = new Set();
	let cursor = '';
	let consentimento = null;
	let semNovidade = 0;
	for (let pagina = 1; ; pagina += 1) {
		const endereco = `${rota}${cursor ? `&cursor=${encodeURIComponent(cursor)}` : `&page=${pagina}`}`;
		let json;
		try {
			await limites.aguardarVez('transacoes', limites.INTERVALO_PAGINA_MS);
			try {
				json = await chamar('GET', endereco, cnpj);
			} catch (erro) {
				// Falha passageira no meio da leitura (rede ou 5xx): uma nova tentativa antes de perder as páginas já lidas
				if (pagina === 1 || erro.semTransacoes || (erro.statusHttp && erro.statusHttp < 500)) throw erro;
				await new Promise((ok) => setTimeout(ok, ESPERA_REPETIR_MS));
				json = await chamar('GET', endereco, cnpj);
			}
		} catch (erro) {
			if (!erro.semTransacoes) throw erro;
			// Página depois da última (total múltiplo de PAGINA) ou período sem lançamentos no banco
			return { transacoes: todas, consentimento, ...(pagina === 1 ? { vazio: true } : {}) };
		}
		const lista = extrairTransacoes(json);
		const novas = juntarPagina(todas, vistas, lista);
		consentimento = consentimentoDaResposta(json) || consentimento;

		const meta = (json && json.meta) || {};
		let acabou;
		if (cursor || meta.nextCursor !== undefined) {
			cursor = meta.nextCursor ? String(meta.nextCursor) : '';
			acabou = !cursor;
		} else {
			const total = totalPaginas(json);
			acabou = lista.length < PAGINA || (total > 0 && pagina >= total);
		}
		if (acabou) return { transacoes: todas, consentimento };
		semNovidade = novas ? 0 : semNovidade + 1;
		if ((cursor && cursores.has(cursor)) || semNovidade >= PAGINAS_REPETIDAS) return { transacoes: todas, consentimento, truncado: true };
		if (cursor) cursores.add(cursor);
	}
}

/** Todas as páginas de transações da conta no período (provedor real). Gera o protocolo automaticamente antes da busca. */
async function transacoesReais(conta, cnpj, inicio, fim) {
	// 1ª Etapa: garante automaticamente a geração do protocolo (POST /statement/openfinance) para a conta vinculada
	const protocolo = await gerarProtocoloExtrato(conta.hash, cnpj, inicio, fim, { conta });
	// Banco ainda não liberou a conta: não adianta consultar as transações (o aviso de situação já foi para o sino)
	if (!protocolo.ok && protocolo.situacaoBanco) {
		const pendente = new ErroOpenFinance(409, protocolo.mensagem);
		pendente.situacaoBanco = protocolo.situacaoBanco;
		throw pendente;
	}
	// Protocolo recusado (ou conta em pausa): a consulta das transações seria recusada também; não chama
	if (!protocolo.ok) throw new ErroOpenFinance(protocolo.status || 502, protocolo.mensagem);

	// 2ª Etapa: consulta as transações replicadas no período
	const lido = await lerTransacoes(conta.hash, cnpj, inicio, fim);
	if (!lido.transacoes.length && protocolo.uniqueId) {
		const doProtocolo = await transacoesPorProtocolo(protocolo.uniqueId, cnpj);
		if (doProtocolo.transacoes.length) return doProtocolo;
	}
	return lido;
}

/** Provedor simulado (ambiente de demonstração): demo/open_finance_simulado.json, paginado como o real. */
function transacoesSimuladas(conta, inicio, fim) {
	const arquivo = bancoEmpresa.config('OPEN_FINANCE_ARQUIVO_SIMULADO') || path.join(__dirname, '..', '..', 'demo', 'open_finance_simulado.json');
	if (!fs.existsSync(arquivo)) throw new ErroOpenFinance(502, 'Provedor simulado do Open Finance sem arquivo de dados.');
	const dados = JSON.parse(fs.readFileSync(arquivo, 'utf8'))[conta.hash];
	if (!dados) throw new ErroOpenFinance(502, 'O provedor simulado não reconhece esta conta (consentimento não encontrado).');
	if (dados.erro) throw new ErroOpenFinance(502, `O provedor do Open Finance recusou a consulta: ${dados.erro}`);
	const noPeriodo = (t) => { const d = String(t.date || '').slice(0, 10); return d >= inicio && d <= fim; };
	const todas = [];
	const credit = (dados.data && dados.data.credit || []).filter(noPeriodo);
	const debit = (dados.data && dados.data.debit || []).filter(noPeriodo);
	// Páginas de PAGINA itens, como a rota real (credit e debit juntos)
	const juntas = [...credit.map((raw) => ({ raw, lado: 'credit' })), ...debit.map((raw) => ({ raw, lado: 'debit' }))];
	for (let i = 0; i < juntas.length; i += PAGINA) todas.push(...juntas.slice(i, i + PAGINA));
	return { transacoes: todas, consentimento: dados.consentimento_ate || null };
}

// ---------- sincronização ----------

async function lerConta(codigo) {
	const [c] = await b.consultar(`SELECT CODIGO AS codigo, TRIM(NOME) AS nome, BANCO AS banco, AGENCIA AS agencia, CONTA AS conta, FILIAL AS filial,
		IFNULL(OPEN_FINANCE, 0) AS open_finance, OPENFINANCE_HASH AS hash, DATE_FORMAT(OPENFINANCE_SINCRONIZADO_ATE, '%Y-%m-%d') AS sincronizado_ate,
		OPENFINANCE_USUARIO_ID AS usuario, DATE_FORMAT(OPENFINANCE_CONSENTIMENTO_ATE, '%Y-%m-%d') AS consentimento_ate, OPENFINANCE_SITUACAO AS situacao,
		DATE_FORMAT(OPENFINANCE_ULTIMA_SINC, '%Y-%m-%d %H:%i:%s') AS ultima_sinc, OPENFINANCE_MENSAGEM AS mensagem
		FROM ${b.FIN()}.ct_mvto WHERE CODIGO = :c`, { c: Number(codigo) || 0 });
	return c || null;
}

async function marcar(conta, campos) {
	const sets = Object.keys(campos).map((k) => `${k} = :${k}`).join(', ');
	await b.executar(`UPDATE ${b.FIN()}.ct_mvto SET ${sets} WHERE CODIGO = :codigo`, { ...campos, codigo: conta });
}

async function avisar(usuario, dados) {
	if (!(Number(usuario) > 0)) return;
	await notificacao.criar(usuario, { tipo: 'OPEN_FINANCE', link: 'financial/conciliations', registroTabela: 'ct_mvto', ...dados }).catch((e) => console.error('[Open Finance] aviso:', e.message));
}

/**
 * Sincroniza uma conta (já marcada por iniciar(), ou pela rotina agendada): lê do provedor desde a última data, grava as
 * linhas novas, recalcula as sugestões e atualiza a situação da conta. filiais: empresas para sugerir títulos
 * (null = todas; a rotina agendada usa a empresa da conta). Nunca lança: o resultado (ou o erro) vai para a conta e o sino.
 */
async function sincronizarConta(codigo, { usuario = null, filiais = null } = {}) {
	const conta = await lerConta(codigo);
	if (!conta) return { conta: codigo, situacao: 'E', mensagem: 'Conta não encontrada.' };
	const quem = Number(usuario) || Number(conta.usuario) || 0;
	const fim = hojeBr();
	const inicio = conta.sincronizado_ate ? somaDias(conta.sincronizado_ate, -DIAS_FOLGA) : somaDias(fim, -DIAS_PRIMEIRA);
	try {
		const cfg = configuracao();
		let lido;
		if (cfg.simulado) lido = transacoesSimuladas(conta, inicio, fim);
		else {
			const [e] = await b.consultar(`SELECT CNPJ AS cnpj FROM ${b.PRI()}.empresas WHERE FILIAL = :f`, { f: conta.filial });
			lido = await transacoesReais(conta, e ? e.cnpj : '', inicio, fim);
		}
		const transacoes = lido.transacoes.map((x) => normalizarTransacao(x.raw, x.lado)).filter(Boolean);
		// Ids repetidos na resposta (o provedor às vezes devolve a transação duplicada): mantém uma
		const vistas = new Set();
		const unicas = transacoes.filter((x) => (vistas.has(x.chave) ? false : vistas.add(x.chave)));
		const r = await b.emTransacao(null, async (t) => {
			const g = await extrato.gravar(t, { conta, origem: 'F', arquivo: `Open Finance ${b.dataBr(inicio)} a ${b.dataBr(fim)}`, transacoes: unicas, inicio, fim, usuario: quem });
			const retiradas = lido.truncado ? 0 : await retirarPendentesSumidas(t, conta.codigo, inicio, fim, unicas.map((x) => x.chave));
			const s = g.novas || g.promovidas ? await sugestao.recalcular(t, { conta: conta.codigo, inicio, fim, filiais: filiais === null ? [Number(conta.filial)] : filiais }) : { sugeridas: 0 };
			return { ...g, retiradas, sugeridas: s.sugeridas || 0 };
		});
		// Saldo do banco depois de gravar as transações (o movimento do dia já está no extrato)
		let textoSaldo = '';
		try {
			const sd = await lerSaldo(conta.codigo, { usuario: quem, contaLida: conta, provedor: true });
			textoSaldo = sd.lido ? ` Saldo do banco: R$ ${b.moeda(sd.ponto.saldo)}.` : '';
		} catch (e) {
			console.error(`[Open Finance] saldo da conta ${conta.codigo}:`, e.message || e);
			textoSaldo = ' Não foi possível ler o saldo do banco agora.';
		}
		const pend = unicas.filter((x) => x.pendente).length;
		const mensagem = (lido.vazio ? `Nenhuma transação no banco de ${b.dataBr(inicio)} a ${b.dataBr(fim)}.`
			: `${r.novas} ${r.novas === 1 ? 'transação nova' : 'transações novas'}${r.repetidas ? `, ${r.repetidas} já importada(s)` : ''}${r.novas ? `, ${r.sugeridas} com sugestão` : ''}${pend ? `, ${pend} pendente(s) no banco` : ''}${r.retiradas ? `, ${r.retiradas} pendente(s) que saíram do banco retirada(s)` : ''}${lido.truncado ? ' (leitura interrompida: a TecnoSpeed repetiu as páginas; o período será lido de novo no próximo horário)' : ''}.`) + textoSaldo;
		await marcar(conta.codigo, {
			OPENFINANCE_SITUACAO: 'O', OPENFINANCE_MENSAGEM: mensagem.slice(0, 255), OPENFINANCE_ULTIMA_SINC: `${b.agora().data} ${b.agora().hora}`,
			// Sem transação nenhuma a data não avança: consentimento novo pode ainda estar trazendo o histórico do banco
			...(lido.truncado || lido.vazio ? {} : { OPENFINANCE_SINCRONIZADO_ATE: fim }), ...(lido.consentimento ? { OPENFINANCE_CONSENTIMENTO_ATE: lido.consentimento } : {}),
		});
		if (usuario) await avisar(quem, { titulo: `Open Finance: ${conta.nome}`, mensagem: `Sincronização concluída: ${mensagem}`, registroId: conta.codigo });
		const venc = lido.consentimento || conta.consentimento_ate;
		if (venc && venc <= somaDias(fim, DIAS_AVISO_CONSENTIMENTO)) {
			await avisar(quem, {
				titulo: `Open Finance: consentimento ${venc < fim ? 'vencido' : 'vencendo'}`, registroId: conta.codigo,
				mensagem: `O consentimento do Open Finance da conta ${conta.nome} ${venc < fim ? 'venceu' : 'vence'} em ${b.dataBr(venc)}. Renove em Financeiro > Contas movimento > Open Finance para a sincronização continuar.`,
			});
		}
		return { conta: conta.codigo, situacao: 'O', mensagem, ...r };
	} catch (erro) {
		const mensagem = String(erro.message || erro).slice(0, 250);
		console.error(`[Open Finance] conta ${conta.codigo}:`, mensagem);
		await marcar(conta.codigo, { OPENFINANCE_SITUACAO: 'E', OPENFINANCE_MENSAGEM: mensagem, OPENFINANCE_ULTIMA_SINC: `${b.agora().data} ${b.agora().hora}` }).catch(() => {});
		// Conta aguardando o banco: a notificação de situação (sem repetição) já avisou; não é falha de sincronização
		if (erro.situacaoBanco) return { conta: conta.codigo, situacao: 'E', mensagem, situacaoBanco: erro.situacaoBanco };
		await avisar(quem, { titulo: `Open Finance: falha na conta ${conta.nome}`, mensagem: `A sincronização do extrato falhou: ${mensagem}`, registroId: conta.codigo, situacao: 'E' });
		return { conta: conta.codigo, situacao: 'E', mensagem };
	}
}

/**
 * Transações pendentes que não vieram mais na leitura do período (o banco desistiu ou lançou com outro id): saem do
 * extrato, com os pares desfeitos delas. Nunca uma linha conciliada.
 */
async function retirarPendentesSumidas(t, conta, inicio, fim, chaves) {
	// Compara aqui, e não num NOT IN com todas as chaves lidas (sem limite de páginas, a consulta ficaria enorme)
	const lidas = new Set((chaves || []).map((c) => String(c).slice(0, 120)));
	const pendentes = await b.consultar(`SELECT CODIGO AS codigo, CHAVE_BANCO AS chave FROM ${b.PUB()}.cad_extratobanco_linhas WHERE CT_MOVTO_ID = :conta AND ORIGEM_EXTRATO = 'F' AND SITUACAO_BANCO = 'P'
		AND IFNULL(CONCILIADO, 'N') <> 'S' AND DATA BETWEEN :inicio AND :fim`, { conta, inicio, fim }, t);
	const sumidas = pendentes.filter((x) => !lidas.size || (x.chave !== null && !lidas.has(String(x.chave))));
	if (!sumidas.length) return 0;
	const ids = sumidas.map((x) => x.codigo);
	await b.executar(`DELETE FROM ${b.PUB()}.cad_extratobanco_desvinculados WHERE LINHA_ID IN (:ids)`, { ids }, t);
	return b.executar(`DELETE FROM ${b.PUB()}.cad_extratobanco_linhas WHERE CODIGO IN (:ids)`, { ids }, t);
}

// ---------- saldo da conta ----------

const agoraSp = () => new Date().toLocaleString('sv-SE', { timeZone: 'America/Sao_Paulo' }).slice(0, 19);

/** Data e hora do provedor (ISO com fuso ou "AAAA-MM-DD HH:MM:SS") na hora de Brasília, "AAAA-MM-DD HH:MM:SS". */
function momentoLocal(texto) {
	const t = String(texto || '').trim();
	if (!t) return '';
	if (/([zZ]|[+-]\d{2}:?\d{2})$/.test(t) && !Number.isNaN(Date.parse(t))) return new Date(t).toLocaleString('sv-SE', { timeZone: 'America/Sao_Paulo' }).slice(0, 19);
	const m = t.match(/^(\d{4}-\d{2}-\d{2})(?:[T ](\d{2}:\d{2}(?::\d{2})?))?/);
	return m ? `${m[1]} ${m[2] ? (m[2].length === 5 ? `${m[2]}:00` : m[2]) : '00:00:00'}` : '';
}

/** Resposta de GET /balance/openfinance/realtime -> { saldo, momento, proxima }. */
function lerRespostaSaldo(json) {
	const d = json && json.data && !Array.isArray(json.data) ? json.data : json || {};
	const bruto = d.balance !== undefined ? d.balance : d.availableAmount !== undefined ? d.availableAmount : d.saldo;
	const saldo = bruto === undefined || bruto === null || bruto === '' ? NaN : Number(typeof bruto === 'object' ? bruto.amount : bruto);
	return { saldo, momento: momentoLocal(d.updateDateTime || d.updatedAt || d.dataHora) || agoraSp(), proxima: momentoLocal(d.nextUpdate) || null };
}

/** Provedor simulado: "saldo" da conta em demo/open_finance_simulado.json ({ balance, updateDateTime?, nextUpdate? }). */
function saldoSimulado(conta) {
	const arquivo = bancoEmpresa.config('OPEN_FINANCE_ARQUIVO_SIMULADO') || path.join(__dirname, '..', '..', 'demo', 'open_finance_simulado.json');
	const dados = fs.existsSync(arquivo) ? JSON.parse(fs.readFileSync(arquivo, 'utf8'))[conta.hash] : null;
	if (!dados || !dados.saldo) throw new ErroOpenFinance(502, 'O provedor simulado não tem o saldo desta conta.');
	const r = lerRespostaSaldo(dados.saldo);
	const seis = new Date(Date.now() + limites.INTERVALO_PROTOCOLO_MS).toLocaleString('sv-SE', { timeZone: 'America/Sao_Paulo' }).slice(0, 19);
	return { saldo: r.saldo, momento: dados.saldo.updateDateTime ? r.momento : agoraSp(), proxima: dados.saldo.nextUpdate ? r.proxima : seis };
}

/**
 * Lê o saldo disponível da conta no Open Finance e guarda no histórico (aba Saldos). Antes do nextUpdate da última
 * leitura não chama o provedor (o banco só atualiza a cada 6 horas) e devolve a última leitura com lido = false.
 * provedor = true só na sincronização automática: o "Buscar saldo agora" (provedor = false) devolve o saldo que a
 * automática guardou, sem chamar a TecnoSpeed (o provedor simulado não é chamada externa e responde sempre).
 */
async function lerSaldo(codigo, { usuario = null, contaLida = null, provedor = false } = {}) {
	const conta = contaLida || await lerConta(codigo);
	if (!conta) throw new ErroOpenFinance(404, `Conta ${codigo} não encontrada.`);
	if (!(Number(conta.open_finance) === 1 && conta.hash)) throw new ErroOpenFinance(422, `A conta ${conta.nome} não está habilitada no Open Finance (Financeiro > Contas movimento > Open Finance). Informe o saldo à mão ou importe o OFX.`);
	const cfg = configuracao();
	if (!cfg.configurado) cabecalhos();
	const ultimo = await saldos.ultimoOpenFinance(conta.codigo);
	if (!provedor && !cfg.simulado) {
		const proxima = `A próxima sincronização automática é ${limites.quandoTexto(limites.horarioAutomatico(Date.now(), { proximo: true }))}.`;
		if (!ultimo) throw new ErroOpenFinance(409, `A sincronização automática ainda não trouxe o saldo da conta ${conta.nome}. ${proxima}`);
		return {
			lido: false, ponto: ultimo, proxima: ultimo.proxima,
			mensagem: `Saldo trazido pela sincronização automática: R$ ${b.moeda(ultimo.saldo)} em ${b.dataBr(ultimo.momento)} ${String(ultimo.momento).slice(11, 16)}. O MaestriaTech busca o saldo no banco só nas sincronizações automáticas. ${proxima}`,
		};
	}
	if (ultimo && ultimo.proxima && ultimo.proxima > agoraSp()) {
		return {
			lido: false, ponto: ultimo, proxima: ultimo.proxima,
			mensagem: `O banco só atualiza o saldo a cada 6 horas. Último saldo: R$ ${b.moeda(ultimo.saldo)} em ${b.dataBr(ultimo.momento)} ${String(ultimo.momento).slice(11, 16)}; a próxima atualização fica disponível a partir de ${b.dataBr(ultimo.proxima)} ${String(ultimo.proxima).slice(11, 16)}.`,
		};
	}
	let r;
	if (cfg.simulado) r = saldoSimulado(conta);
	else {
		const [e] = await b.consultar(`SELECT CNPJ AS cnpj FROM ${b.PRI()}.empresas WHERE FILIAL = :f`, { f: conta.filial });
		r = lerRespostaSaldo(await chamar('GET', `/balance/openfinance/realtime?accountHash=${encodeURIComponent(conta.hash)}`, e ? e.cnpj : ''));
	}
	if (!Number.isFinite(r.saldo)) throw new ErroOpenFinance(502, 'O provedor do Open Finance não informou o saldo da conta.');
	const ponto = await saldos.registrarOpenFinance(null, { conta: conta.codigo, saldo: r.saldo, momento: r.momento, proxima: r.proxima, usuario });
	return { lido: true, ponto, proxima: r.proxima, mensagem: `Saldo disponível no banco: R$ ${b.moeda(r.saldo)} em ${b.dataBr(r.momento)} ${String(r.momento).slice(11, 16)}.` };
}

/** Rotina agendada (HORARIOS_AUTOMATICOS): todas as contas habilitadas da empresa, uma de cada vez. */
async function sincronizarTodas() {
	return sincronizarContasAutomaticas('');
}

/**
 * Ao subir a API: só as contas que a sincronização automática não atendeu desde o último horário (API fora do ar no
 * horário, conta vinculada depois dele). Conta já atendida, mesmo com erro, espera o próximo horário.
 */
async function sincronizarAtrasadas(agoraMs = Date.now()) {
	const desde = limites.isoBrasilia(limites.horarioAutomatico(agoraMs)).slice(0, 19).replace('T', ' ');
	return sincronizarContasAutomaticas(`AND (OPENFINANCE_ULTIMA_SINC IS NULL OR OPENFINANCE_ULTIMA_SINC < :desde)`, { desde });
}

async function sincronizarContasAutomaticas(filtro, valores = {}) {
	if (!configuracao().configurado) return { mensagem: 'Open Finance não configurado.', contas: [] };
	const contas = await b.consultar(`SELECT CODIGO AS codigo, OPENFINANCE_HASH AS hash, OPENFINANCE_SITUACAO AS situacao,
		DATE_FORMAT(OPENFINANCE_ULTIMA_SINC, '%Y-%m-%d %H:%i:%s') AS ultima_sinc
		FROM ${b.FIN()}.ct_mvto WHERE ATIVA = 'S' AND IFNULL(OPEN_FINANCE, 0) = 1 AND IFNULL(OPENFINANCE_HASH, '') <> '' ${filtro}`, valores);
	const resultados = [];
	for (const c of contas) {
		// Extrato do último protocolo já lido e o próximo ainda não liberado (6 horas): nada a buscar agora
		const sit = configuracao().simulado ? { liberada: true } : limites.situacaoSincronizacao(c);
		if (!sit.liberada) { resultados.push({ conta: c.codigo, situacao: 'aguardando', proxima: sit.proxima }); continue; }
		resultados.push(await sincronizarConta(c.codigo));
	}
	return { contas: resultados };
}

/**
 * Gera automaticamente o protocolo de busca de extrato (POST /statement/openfinance) para todas as contas ativas
 * já vinculadas ao Open Finance na empresa, sem exigir intervenção do usuário.
 */
async function gerarProtocolosContasVinculadas() {
	if (!configuracao().configurado) return { contas: [] };
	const contas = await b.consultar(
		`SELECT c.CODIGO AS codigo, TRIM(c.NOME) AS nome, c.OPENFINANCE_HASH AS hash, c.FILIAL AS filial,
		DATE_FORMAT(c.OPENFINANCE_SINCRONIZADO_ATE, '%Y-%m-%d') AS sincronizado_ate, e.CNPJ AS cnpj
		FROM ${b.FIN()}.ct_mvto c
		LEFT JOIN ${b.PRI()}.empresas e ON e.FILIAL = c.FILIAL
		WHERE c.ATIVA = 'S' AND IFNULL(c.OPEN_FINANCE, 0) = 1 AND IFNULL(c.OPENFINANCE_HASH, '') <> ''`
	);
	// Lista das empresas atendidas pelas rotinas agendadas (open_finance_empresas.js): sai quando não tem mais conta
	empresasOpenFinance.marcarEmpresaAtual(contas.length > 0);
	const fim = hojeBr();
	const resultados = [];
	for (const c of contas) {
		const inicio = c.sincronizado_ate ? somaDias(c.sincronizado_ate, -DIAS_FOLGA) : somaDias(fim, -DIAS_PRIMEIRA);
		const prot = await gerarProtocoloExtrato(c.hash, c.cnpj || '', inicio, fim, { conta: { codigo: c.codigo, nome: c.nome } });
		// Conta que nunca trouxe transação: sincroniza logo depois de um protocolo novo (no máximo um a cada 6 horas; com o
		// protocolo reaproveitado ou recusado não chama de novo, o que repetia a consulta a cada 30 minutos)
		if (prot.ok && !prot.jaAtivo && !c.sincronizado_ate) {
			await sincronizarConta(c.codigo).catch((e) => console.error(`[Open Finance] sincronização inicial conta ${c.codigo}:`, e.message || e));
		}
		resultados.push({ conta: c.codigo, hash: c.hash, ...prot });
	}
	return { contas: resultados };
}

/** Próxima sincronização automática: { iso, texto } (Brasília). */
function proximaAutomatica(agoraMs = Date.now()) {
	const ms = limites.horarioAutomatico(agoraMs, { proximo: true });
	return { iso: limites.isoBrasilia(ms), texto: limites.quandoTexto(ms, agoraMs) };
}

/**
 * Botão "Sincronizar" (sincronização manual): NÃO chama a TecnoSpeed. Traz para a tela o extrato que a sincronização
 * automática já gravou (refaz as sugestões no período da última importação do Open Finance) e informa a situação dela.
 * filiais: empresas para sugerir títulos (null = a da conta, como na rotina).
 */
async function atualizarPelaAutomatica(codigo, { filiais = null, usuario = null } = {}) {
	let conta = await lerConta(codigo);
	if (!conta) throw new ErroOpenFinance(404, `Conta ${codigo} não encontrada.`);
	if (!(Number(conta.open_finance) === 1 && conta.hash)) throw new ErroOpenFinance(422, `A conta ${conta.nome} não está habilitada no Open Finance (Financeiro > Contas movimento > Open Finance).`);
	if (!configuracao().configurado) cabecalhos();
	// Provedor simulado (ambiente demo): não é chamada externa; o botão faz a sincronização inteira
	if (configuracao().simulado) {
		await sincronizarConta(conta.codigo, { usuario, filiais });
		conta = await lerConta(codigo);
	}
	const proxima = proximaAutomatica();
	const [ultima] = await b.consultar(`SELECT DATE_FORMAT(DATA_INICIO, '%Y-%m-%d') AS inicio, DATE_FORMAT(DATA_FINAL, '%Y-%m-%d') AS fim
		FROM ${b.PUB()}.cad_extratobanco_tabela WHERE CT_MOVTO_ID = :c AND ORIGEM = 'F' ORDER BY CODIGO DESC LIMIT 1`, { c: conta.codigo });
	const falhou = conta.situacao === 'E' && conta.mensagem ? ` A última sincronização automática falhou: ${conta.mensagem}` : '';
	if (!ultima || !ultima.inicio) {
		throw new ErroOpenFinance(409, `A sincronização automática ainda não trouxe o extrato da conta ${conta.nome}. A próxima é ${proxima.texto}.${falhou}`);
	}
	const s = await b.emTransacao(null, (t) => sugestao.recalcular(t, { conta: conta.codigo, inicio: ultima.inicio, fim: ultima.fim, filiais: filiais === null ? [Number(conta.filial)] : filiais }));
	const quando = conta.ultima_sinc ? ` de ${b.dataBr(conta.ultima_sinc.slice(0, 10))} ${conta.ultima_sinc.slice(11, 16)}` : '';
	const mensagem = `Extrato da sincronização automática${quando} (${b.dataBr(ultima.inicio)} a ${b.dataBr(ultima.fim)})${s && s.sugeridas ? `, ${s.sugeridas} com sugestão` : ''}.${falhou} A próxima sincronização automática é ${proxima.texto}.`;
	return { mensagem, periodo: { inicio: ultima.inicio, fim: ultima.fim }, ultima_sinc: conta.ultima_sinc || null, situacao: conta.situacao || null, proxima_automatica: proxima.iso };
}

/** Põe ou tira a empresa atual da lista das rotinas agendadas, conforme tenha conta movimento ativa no Open Finance. */
async function conferirEmpresa() {
	const [r] = await b.consultar(`SELECT COUNT(*) AS n FROM ${b.FIN()}.ct_mvto WHERE ATIVA = 'S' AND IFNULL(OPEN_FINANCE, 0) = 1 AND IFNULL(OPENFINANCE_HASH, '') <> ''`);
	empresasOpenFinance.marcarEmpresaAtual(Number(r && r.n) > 0);
}

// Primeira vez que cada empresa é aberta (primeira requisição dela desde que a API subiu): entra na lista se tiver Open Finance
require('../../databases/fachada').aoAbrirEmpresa(() => {
	if (!bancoEmpresa.multiEmpresa()) return;
	conferirEmpresa().catch((e) => console.error('[Open Finance] conferência da empresa:', e.message || e));
});

module.exports = {
	conferirEmpresa, listarEmpresas: empresasOpenFinance.listar,
	configuracao, cabecalhos, urlBase, interpretarErroProvedor, normalizarTransacao, extrairTransacoes, ladoDaTransacao,
	gerarProtocoloExtrato, gerarProtocolosContasVinculadas, registrarSituacaoBanco, situacaoDaMensagem,
	sincronizarConta, sincronizarTodas, sincronizarAtrasadas, atualizarPelaAutomatica, proximaAutomatica,
	ErroOpenFinance, lerSaldo, lerRespostaSaldo, momentoLocal, retirarPendentesSumidas,
	situacaoSincronizacao: limites.situacaoSincronizacao,
	_interno: { chamar, lerTransacoes, transacoesPorProtocolo },
	// compatibilidade com a rotina agendada antiga
	sincronizarExtratosOpenFinance: sincronizarTodas,
};
