const crypto = require('crypto');
const net = require('net');
const jwt = require('jsonwebtoken');
const b = require('./parametros_api/banco');
const bancoEmpresa = require('../../utils/banco_empresa');
const { temColuna } = require('../ppcp/roteiro');

/*
 * Tokens de integração (Parâmetros > Parâmetros da API, TIPO = 'INTEGRACAO'; script_token_api_usuario.sql).
 *
 * O token é ligado a um colaborador de integração (cad_vend.INTEGRACAO = 'S', sem acesso ao sistema). A integração:
 *   1. troca o token por um JWT de 1 hora em POST /auth/integracao (header token-api-sax ou corpo { token });
 *   2. chama a API com o JWT (x-access-token); vencido, pede outro com o token.
 * Até ACEITA_TOKEN_DIRETO_ATE o token também vale direto em toda chamada (header token-api-sax sem JWT), para as
 * integrações antigas terem tempo de mudar. Em cada requisição: token ativo, dentro da validade, colaborador de
 * integração ativo e não bloqueado, IP permitido (se houver lista) e limite de requisições por minuto. A partir
 * daí a requisição segue como a do colaborador: permissões, liberação de filial, restrições e auditoria dele.
 *
 * Bases sem o script continuam como antes (só tokens de aplicação, com o login do usuário).
 */

const LIMITE_PADRAO = 120;
const LIMITE_TROCA_IP = 10;
const VALIDADE_JWT_SEGUNDOS = 3600;
const DIAS_TOKEN_ANTERIOR = 7;
const DIAS_AVISO_VALIDADE = 15;
const CACHE_MS = 30000;

class ErroToken extends Error {
	constructor(status, codigo, mensagem, extra = {}) {
		super(mensagem);
		this.status = status;
		this.codigo = codigo;
		this.extra = extra;
	}
}

const hash = (token) => crypto.createHash('sha256').update(String(token)).digest('hex');
const sim = (v) => String(v ?? '').trim().toUpperCase() === 'S';
const hoje = () => {
	const d = new Date();
	return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
const dataTexto = (v) => {
	if (!v) return null;
	if (v instanceof Date) return `${v.getFullYear()}-${String(v.getMonth() + 1).padStart(2, '0')}-${String(v.getDate()).padStart(2, '0')}`;
	return String(v).slice(0, 10);
};

/** Base com o script aplicado? (guardado por 5 minutos em temColuna) */
const disponivel = () => temColuna(`${b.PRI()}.parametro_api_sax`, 'TIPO');

const chaveEmpresa = () => {
	try { return bancoEmpresa.prefixo(); } catch (e) { return ''; }
};

/* ------------------------------------------------------------------ leitura (com cache curto) */

const cache = new Map();

const SQL = () => `SELECT p.ID, p.DESCRICAO, p.ATIVO, p.TIPO, p.COLABORADOR_ID, p.TOKEN_HASH, p.TOKEN_ANTERIOR_HASH,
	p.TOKEN_ANTERIOR_ATE, p.VALIDADE, p.AVISO_VALIDADE_EM, p.LIMITE_MINUTO, p.IPS_PERMITIDOS, p.ACEITA_TOKEN_DIRETO_ATE,
	v.CODIGO AS V_CODIGO, v.ATIVO AS V_ATIVO, v.BLOQUEADO AS V_BLOQUEADO, v.INTEGRACAO AS V_INTEGRACAO, v.SUPERVISOR AS V_SUPERVISOR,
	TRIM(COALESCE(NULLIF(TRIM(v.NOME), ''), v.APELIDO)) AS V_NOME
	FROM ${b.PRI()}.parametro_api_sax p
	LEFT JOIN ${b.PUB()}.cad_vend v ON v.CODIGO = p.COLABORADOR_ID`;

async function lerCache(chave, carregar) {
	const k = `${chaveEmpresa()}:${chave}`;
	const g = cache.get(k);
	if (g && Date.now() - g.em < CACHE_MS) return g.valor;
	const valor = await carregar();
	cache.set(k, { valor, em: Date.now() });
	if (cache.size > 5000) cache.clear();
	return valor;
}

/** Esquece o que está guardado (depois de gravar um token na tela). */
const limparCache = () => cache.clear();

/** Token pelo texto: o atual (hash) ou o anterior ainda dentro do prazo de troca. { reg, anterior } ou null. */
async function porTexto(texto) {
	const t = String(texto || '').trim();
	if (!t || t.length > 200) return null;
	const h = hash(t);
	return lerCache(`h:${h}`, async () => {
		const [reg] = await b.consultar(`${SQL()} WHERE p.TOKEN_HASH = :h OR (p.TOKEN_ANTERIOR_HASH = :h AND p.TOKEN_ANTERIOR_ATE >= NOW()) LIMIT 1`, { h });
		return reg ? { reg, anterior: reg.TOKEN_HASH !== h } : null;
	});
}

async function porId(id) {
	const n = Number(id) || 0;
	if (!n) return null;
	return lerCache(`i:${n}`, async () => (await b.consultar(`${SQL()} WHERE p.ID = :n`, { n }))[0] || null);
}

/* ------------------------------------------------------------------ IP */

const normalizarIp = (ip) => String(ip || '').trim().replace(/^::ffff:/i, '');

function ipv4ParaNumero(ip) {
	const p = ip.split('.').map(Number);
	if (p.length !== 4 || p.some((x) => !Number.isInteger(x) || x < 0 || x > 255)) return null;
	return ((p[0] << 24) >>> 0) + (p[1] << 16) + (p[2] << 8) + p[3];
}

/** Lista "200.1.2.3, 10.0.0.0/24, 2804::1" → itens válidos; inválidos em `invalidos`. */
function lerListaIps(texto) {
	const itens = [];
	const invalidos = [];
	for (const bruto of String(texto || '').split(/[\s,;]+/).map((x) => x.trim()).filter(Boolean)) {
		const [ip, bits] = bruto.split('/');
		if (net.isIPv4(ip) && (bits === undefined || (/^\d+$/.test(bits) && Number(bits) <= 32))) itens.push(bruto);
		else if (net.isIPv6(ip) && bits === undefined) itens.push(bruto.toLowerCase());
		else invalidos.push(bruto);
	}
	return { itens: [...new Set(itens)], invalidos };
}

function ipPermitido(lista, ipRequisicao) {
	const { itens } = lerListaIps(lista);
	if (!itens.length) return true;
	const ip = normalizarIp(ipRequisicao);
	const n = net.isIPv4(ip) ? ipv4ParaNumero(ip) : null;
	return itens.some((item) => {
		const [base, bits] = item.split('/');
		if (net.isIPv6(base)) return base === ip.toLowerCase();
		if (n === null) return false;
		const b4 = ipv4ParaNumero(base);
		const tam = bits === undefined ? 32 : Number(bits);
		const mascara = tam === 0 ? 0 : (0xFFFFFFFF << (32 - tam)) >>> 0;
		return ((n & mascara) >>> 0) === ((b4 & mascara) >>> 0);
	});
}

/* ------------------------------------------------------------------ limite de requisições (janela de 1 minuto) */

const janelas = new Map();

/** Conta a chamada; acima do limite devolve os segundos para tentar de novo, senão 0. */
function contar(chave, limite) {
	const agora = Date.now();
	let j = janelas.get(chave);
	if (!j || agora - j.inicio >= 60000) {
		j = { inicio: agora, n: 0 };
		janelas.set(chave, j);
	}
	j.n += 1;
	if (janelas.size > 20000) {
		for (const [k, v] of janelas) if (agora - v.inicio >= 60000) janelas.delete(k);
	}
	return j.n > limite ? Math.max(1, Math.ceil((j.inicio + 60000 - agora) / 1000)) : 0;
}

function limitar(reg) {
	const limite = Number(reg.LIMITE_MINUTO) > 0 ? Number(reg.LIMITE_MINUTO) : LIMITE_PADRAO;
	const espera = contar(`t:${chaveEmpresa()}:${reg.ID}`, limite);
	if (espera) {
		throw new ErroToken(429, 'limite_requisicoes', `Limite de ${limite} requisições por minuto deste token atingido. Tente de novo em ${espera} s.`, { retryAfter: espera });
	}
}

/** Limite da troca do token por JWT, por IP (contra tentativas de adivinhar o token). */
function limitarTroca(ip) {
	const espera = contar(`troca:${normalizarIp(ip)}`, LIMITE_TROCA_IP);
	if (espera) throw new ErroToken(429, 'limite_requisicoes', `Muitas tentativas. Tente de novo em ${espera} s.`, { retryAfter: espera });
}

/* ------------------------------------------------------------------ conferência */

/**
 * Confere se o token de integração pode ser usado agora. forma: 'JWT' | 'DIRETO' | 'TROCA'.
 * Lança ErroToken (401/403) com a mensagem para a integração.
 */
function conferir(reg, { ip, forma }) {
	if (!reg || String(reg.ATIVO || 'S') === 'N') throw new ErroToken(401, 'aplicacao_nao_autorizada', 'Token inexistente ou inativo.');
	if (reg.TIPO !== 'INTEGRACAO') {
		throw new ErroToken(401, 'aplicacao_nao_autorizada', 'Este token é de aplicação: ele só vale junto com o login de um usuário. Para uma integração, use um token de integração (Parâmetros > Parâmetros da API).');
	}
	const validade = dataTexto(reg.VALIDADE);
	if (validade && validade < hoje()) throw new ErroToken(401, 'token_vencido', `Token vencido em ${validade.split('-').reverse().join('/')}. Gere um novo em Parâmetros > Parâmetros da API.`);
	if (!reg.V_CODIGO || !sim(reg.V_INTEGRACAO) || !sim(reg.V_ATIVO) || sim(reg.V_BLOQUEADO)) {
		throw new ErroToken(401, 'aplicacao_nao_autorizada', 'O usuário de integração deste token está inativo, bloqueado ou não é mais um usuário de integração.');
	}
	if (!ipPermitido(reg.IPS_PERMITIDOS, ip)) throw new ErroToken(403, 'ip_nao_permitido', `O IP ${normalizarIp(ip)} não está liberado para este token.`);
	if (forma === 'DIRETO') {
		const ate = dataTexto(reg.ACEITA_TOKEN_DIRETO_ATE);
		if (!ate || ate < hoje()) {
			throw new ErroToken(401, 'troca_obrigatoria', 'Este token não é mais aceito direto em cada chamada. Troque-o por um acesso de 1 hora em POST /auth/integracao e envie o JWT recebido no header x-access-token.');
		}
	}
}

/* ------------------------------------------------------------------ JWT */

function emitir(reg, empresa) {
	const dados = { tipo: 'integracao', token_id: reg.ID, codigo: reg.COLABORADOR_ID, nome: reg.V_NOME || '' };
	if (empresa) dados.empresa = { cnpj: empresa.cnpj, prefixo: empresa.prefixo, ip: empresa.ip };
	return jwt.sign(dados, process.env.SECRET, { expiresIn: VALIDADE_JWT_SEGUNDOS });
}

/* ------------------------------------------------------------------ uso e aviso de validade */

const usos = new Map();

/** Grava o último uso (no máximo uma vez por minuto por token) e, perto do vencimento, avisa os supervisores. */
function registrarUso(reg, ip, forma) {
	const k = `${chaveEmpresa()}:${reg.ID}:${forma}`;
	const ultimo = usos.get(k) || 0;
	if (Date.now() - ultimo < 60000) return;
	usos.set(k, Date.now());
	b.executar(`UPDATE ${b.PRI()}.parametro_api_sax SET ULTIMO_USO = NOW(), ULTIMO_IP = :ip, ULTIMA_FORMA = :forma WHERE ID = :id`,
		{ ip: normalizarIp(ip).slice(0, 45), forma, id: reg.ID })
		.catch((e) => console.error('[Token de integração] Falha ao gravar o último uso:', e.message));
	avisarValidade(reg).catch((e) => console.error('[Token de integração] Falha no aviso de validade:', e.message));
}

async function avisarValidade(reg) {
	const validade = dataTexto(reg.VALIDADE);
	if (!validade) return;
	const dias = Math.round((new Date(`${validade}T00:00:00`) - new Date(`${hoje()}T00:00:00`)) / 86400000);
	if (dias < 0 || dias > DIAS_AVISO_VALIDADE) return;
	const avisado = dataTexto(reg.AVISO_VALIDADE_EM);
	if (avisado && avisado >= dataTexto(new Date(new Date(`${validade}T00:00:00`) - DIAS_AVISO_VALIDADE * 86400000))) return;
	const gravou = await b.executar(`UPDATE ${b.PRI()}.parametro_api_sax SET AVISO_VALIDADE_EM = CURDATE()
		WHERE ID = :id AND (AVISO_VALIDADE_EM IS NULL OR AVISO_VALIDADE_EM < DATE_SUB(VALIDADE, INTERVAL ${DIAS_AVISO_VALIDADE} DAY))`, { id: reg.ID });
	if (!gravou) return;
	limparCache();
	const quando = dias === 0 ? 'vence hoje' : `vence em ${dias} ${dias === 1 ? 'dia' : 'dias'} (${validade.split('-').reverse().join('/')})`;
	await avisarSupervisores(reg.ID, 'Token da API perto de vencer',
		`O token de integração "${reg.DESCRICAO || reg.ID}" ${quando}. Gere um novo token e atualize a integração antes do vencimento.`);
}

/** Aviso no sino de todos os supervisores ativos, com o link do token. */
async function avisarSupervisores(id, titulo, mensagem) {
	const notificacao = require('../../utils/notificacao');
	const supervisores = await b.consultar(`SELECT CODIGO FROM ${b.PUB()}.cad_vend WHERE SUPERVISOR = 'S' AND ATIVO = 'S' AND IFNULL(INTEGRACAO, 'N') <> 'S'`);
	for (const s of supervisores) {
		await notificacao.criar(s.CODIGO, { tipo: 'TOKEN_API', titulo, mensagem, link: `param/api_parameters/view/${id}`, registroTabela: 'parametro_api_sax', registroId: id });
	}
}

module.exports = {
	ErroToken, LIMITE_PADRAO, LIMITE_TROCA_IP, VALIDADE_JWT_SEGUNDOS, DIAS_TOKEN_ANTERIOR, DIAS_AVISO_VALIDADE,
	hash, disponivel, porTexto, porId, limparCache, lerListaIps, ipPermitido, normalizarIp, limitar, limitarTroca, conferir, emitir, registrarUso, avisarSupervisores,
};
