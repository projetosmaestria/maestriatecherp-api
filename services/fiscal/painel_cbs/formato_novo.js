const b = require('../dfe/banco');
const bancoEmpresa = require('../../../utils/banco_empresa');
const notificacao = require('../../../utils/notificacao');
const { PRI, existe } = require('./estrutura');

/*
 * Formato novo da Receita (decisão 10): campo, origem ou situação que o SAX não conhece não impede o processamento; o
 * caso é registrado em cbs_formato_novo e os supervisores recebem um aviso, uma vez por API e caminho (ou valor).
 *
 * CONHECIDOS: os campos de cada arquivo (documentação v1.5 de 11/12/2026). Um objeto descreve os filhos; '[]' descreve
 * os itens de uma lista; true é um campo simples. VALORES: os valores conhecidos dos campos enumerados.
 */

const T = true;
const CONHECIDOS = {
	CREDITOS: {
		tiqueteSolicitacao: T, ni: T, niConsumidor: T, geradoEm: T,
		apuracao: { '[]': { pa: T, creditos: { '[]': {
			chave: T, documento: T, emissao: T, origem: T, registro: T, atualizacao: T,
			cbs: { excedente: T, apurado: T, apropriacao: { inapropriavel: T, suspenso: T, prescrito: T, aApropriar: T, apropriado: T, utilizacao: { inutilizavel: T, utilizado: T, restabelecido: T, naoUtilizado: { saldoCredor: T, pedidoRessarcimento: T } } } },
		} } } },
	},
	DEBITOS: {
		tiqueteSolicitacao: T, ni: T, niConsumidor: T, geradoEm: T,
		apuracao: { '[]': { pa: T, debitos: { '[]': {
			chave: T, documento: T, emissao: T, origem: T, registro: T, atualizacao: T,
			cbs: { excedente: T, apurado: T, inexigivel: T, suspenso: T, pgtoAntecipado: T, extinto: T, saldoDevedor: T },
		} } } },
	},
};
CONHECIDOS.PAGAMENTOS = {
	tiqueteSolicitacao: T, ni: T, niConsumidor: T, geradoEm: T,
	apuracao: { '[]': { dataArrecadacao: T, pagamentos: { '[]': {
		numeroDARF: T, tipo: T, niAdquirente: T, niContribuinte: T,
		composicao: { '[]': { sequencial: T, pa: T, vencimento: T, niContribuinte: T, niFornecedor: T, chaveDFE: T, principal: T, multa: T, juros: T, total: T } },
	} } } },
};
CONHECIDOS.RECOLHIMENTOS = CONHECIDOS.PAGAMENTOS;

const ORIGENS_DEBITO = Object.keys(require('../debito_cbs/regras').ORIGENS).map(Number);
// Origens dos créditos: as do catálogo da tela e as que a documentação lista para o adquirente
const ORIGENS_CREDITO = [...new Set([...Object.keys(require('../credito_ibscbs/catalogo').ORIGENS_CBS).map(Number), ...ORIGENS_DEBITO])];
const VALORES = {
	CREDITOS: { 'apuracao[].creditos[].origem': (v) => ORIGENS_CREDITO.includes(Number(v)) },
	DEBITOS: { 'apuracao[].debitos[].origem': (v) => ORIGENS_DEBITO.includes(Number(v)) },
	PAGAMENTOS: { 'apuracao[].pagamentos[].tipo': (v) => [1, 2].includes(Number(v)) },
	RECOLHIMENTOS: { 'apuracao[].pagamentos[].tipo': (v) => [1, 2].includes(Number(v)) },
};
const SITUACOES_TIQUETE = ['PENDENTE', 'EM_PROCESSAMENTO', 'CONCLUIDA', 'ERRO', 'EXPIRADA'];
const LIMITE = 20;

const exemplo = (v) => {
	if (v === null || v === undefined) return null;
	const s = typeof v === 'object' ? JSON.stringify(v) : String(v);
	return s.slice(0, 100);
};

/**
 * Novidades do arquivo (função pura): [{ caminho, exemplo }], sem repetir o caminho e no máximo 20. Campo desconhecido:
 * o caminho (ex.: apuracao[].creditos[].cbs.novoCampo); valor desconhecido: caminho=valor.
 */
function detectar(api, json) {
	const esquema = CONHECIDOS[api];
	if (!esquema || !json || typeof json !== 'object') return [];
	const achados = new Map();
	const valores = VALORES[api] || {};
	const visitar = (v, def, caminho) => {
		if (achados.size >= LIMITE || v === null || v === undefined) return;
		if (Array.isArray(v)) {
			if (def && typeof def === 'object' && def['[]']) v.forEach((x) => visitar(x, def['[]'], `${caminho}[]`));
			return;
		}
		if (typeof v !== 'object' || def === T) {
			const conhece = valores[caminho];
			if (conhece && !conhece(v)) {
				const chave = `${caminho}=${String(v).slice(0, 40)}`;
				if (!achados.has(chave)) achados.set(chave, { caminho: chave, exemplo: exemplo(v) });
			}
			return;
		}
		for (const [k, filho] of Object.entries(v)) {
			const c = caminho ? `${caminho}.${k}` : k;
			if (!def || !Object.prototype.hasOwnProperty.call(def, k)) {
				if (!achados.has(c)) achados.set(c, { caminho: c, exemplo: exemplo(filho) });
				continue;
			}
			visitar(filho, def[k], c);
		}
	};
	visitar(json, esquema, '');
	return [...achados.values()].slice(0, LIMITE);
}

/** Supervisores ativos (recebem o aviso do formato novo). */
async function supervisores() {
	const { PUB } = require('./estrutura');
	const linhas = await b.consultar(`SELECT CODIGO u FROM ${PUB}.cad_vend WHERE SUPERVISOR = 'S' AND ATIVO = 'S' AND IFNULL(BLOQUEADO, 'N') <> 'S'`).catch(() => []);
	return linhas.map((l) => Number(l.u)).filter((n) => n > 0);
}

/** Grava as novidades (uma linha por API e caminho, com as vezes) e avisa os supervisores das ainda não avisadas. */
async function registrar(api, novidades) {
	if (!novidades.length || !(await existe())) return 0;
	const novas = [];
	for (const n of novidades) {
		const caminho = String(n.caminho).slice(0, 255);
		await b.executar(`INSERT INTO ${PRI}.cbs_formato_novo (API, CAMINHO, EXEMPLO, PRIMEIRA_VEZ, ULTIMA_VEZ, VEZES) VALUES (:api, :caminho, :exemplo, NOW(), NOW(), 1)
			ON DUPLICATE KEY UPDATE ULTIMA_VEZ = NOW(), VEZES = VEZES + 1`, { api, caminho, exemplo: n.exemplo });
		if (await b.executar(`UPDATE ${PRI}.cbs_formato_novo SET AVISADO_EM = NOW() WHERE API = :api AND CAMINHO = :caminho AND AVISADO_EM IS NULL`, { api, caminho })) novas.push(caminho);
	}
	if (!novas.length) return 0;
	const nome = { CREDITOS: 'O arquivo de créditos', DEBITOS: 'O arquivo de débitos', PAGAMENTOS: 'O arquivo de pagamentos', RECOLHIMENTOS: 'O arquivo de recolhimentos', SITUACAO: 'O arquivo de situação das buscas', TOKEN: 'A resposta da chave de acesso (token)' }[api];
	const aviso = {
		tipo: 'AVISO', titulo: 'CBS: a Receita mandou um formato novo', situacao: 'P', link: 'accounting/cbs_panel', registroTabela: 'cbs_formato_novo',
		mensagem: `${nome} da Receita trouxe o que o MaestriaTech ainda não conhece: ${novas.slice(0, 5).join('; ')}${novas.length > 5 ? ` e mais ${novas.length - 5}` : ''}. `
			+ `O processamento continuou com o que o MaestriaTech conhece. Avise o suporte da MaestriaTech (empresa ${bancoEmpresa.prefixo()}) para conferir se a documentação da Receita mudou.`,
	};
	for (const u of await supervisores()) await notificacao.criar(u, aviso).catch(() => {});
	return novas.length;
}

/** Confere o arquivo (texto JSON ou objeto) e registra o que for novo. Nunca lança: só vai para o console. */
async function conferir(api, conteudo) {
	try {
		const json = typeof conteudo === 'string' || Buffer.isBuffer(conteudo) ? JSON.parse(String(conteudo).replace(/^\uFEFF/, '')) : conteudo;
		return await registrar(api, detectar(api, json));
	} catch (e) {
		console.error('[painel CBS] formato novo:', e.message);
		return 0;
	}
}

/** Situação do tíquete que o SAX não conhece (a busca segue como falha; o caso é registrado). */
function conferirSituacao(situacao) {
	if (situacao === undefined || situacao === null || SITUACOES_TIQUETE.includes(situacao)) return Promise.resolve(0);
	return registrar('SITUACAO', [{ caminho: `situacao=${String(situacao).slice(0, 40)}`, exemplo: exemplo(situacao) }]).catch(() => 0);
}

// A coluna API aceita TOKEN? (script_credencial_cbs_2; sem ele, a recusa desconhecida só vai para o console)
const comToken = bancoEmpresa.porEmpresa(() => ({ valor: null }));
async function aceitaToken() {
	const g = comToken();
	if (g.valor) return true;
	const [l] = await b.consultar(`SELECT COUNT(*) n FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = :pri AND TABLE_NAME = 'cbs_formato_novo' AND COLUMN_NAME = 'API'
		AND COLUMN_TYPE LIKE '%''TOKEN''%'`, { pri: `${bancoEmpresa.prefixo()}_principal` });
	g.valor = Number(l && l.n) > 0;
	return g.valor;
}

/**
 * Recusa do token num formato que o SAX não conhece (credito_ibscbs/recusa_token.js): { caminho recusa:<status>:<error>,
 * exemplo sem segredo }. Nunca lança.
 */
async function conferirToken(formato) {
	try {
		if (!formato || !formato.caminho) return 0;
		if (!(await aceitaToken())) { console.error(`[painel CBS] recusa do token em formato novo (${formato.caminho}): aplique o script_credencial_cbs_2 para registrar.`); return 0; }
		return await registrar('TOKEN', [{ caminho: formato.caminho, exemplo: formato.exemplo || null }]);
	} catch (e) {
		console.error('[painel CBS] formato novo do token:', e.message);
		return 0;
	}
}

module.exports = { detectar, registrar, conferir, conferirSituacao, conferirToken, supervisores, CONHECIDOS, SITUACOES_TIQUETE };
