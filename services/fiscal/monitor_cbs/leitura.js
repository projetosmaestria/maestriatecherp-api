const b = require('../dfe/banco');
const configuracao = require('../credito_ibscbs/configuracao');
const painelEstrutura = require('../painel_cbs/estrutura');
const painelConsulta = require('../painel_cbs/consulta');
const credencialEstrutura = require('../credencial_cbs/estrutura');
const validacao = require('../credencial_cbs/validacao');
const regras = require('./regras');

/*
 * Leitura técnica da CBS da empresa atual (contexto da empresa já aberto por quem chama): só o que diz se a integração
 * está funcionando (decisão 5). Nunca valores em R$, chaves de nota nem dados de cliente ou fornecedor; a credencial
 * cifrada é lida só para saber se existe (nunca sai daqui). Só leitura: nenhum aviso, nenhuma gravação.
 *
 * Reaproveita as consultas que já existem: credito_ibscbs/configuracao.listar(null) (todas as raízes, sem filtro de
 * filial), painel_cbs/consulta.estadoBuscas (buscas por API) e consulta.montar (o semáforo, do qual só os totais saem),
 * credencial_cbs/validacao.resumos (última validação).
 */

const FMT = "'%Y-%m-%d %H:%i:%s'";
const corte = (t, n = 200) => String(t || '').replace(/\s+/g, ' ').trim().slice(0, n);
const data = (v) => {
	const iso = configuracao.iso(v);
	return iso ? String(iso).slice(0, 10) : null;
};
const diasDesde = (v, hoje) => {
	const d = data(v);
	if (!d) return null;
	return Math.floor((Date.parse(`${hoje}T12:00:00Z`) - Date.parse(`${d}T12:00:00Z`)) / 86400000);
};

/** Situação da credencial da raiz: SEM, RECUSADA (pela Receita numa busca), ou o resultado do último teste (NAO_TESTADA sem teste). */
function credencialDa(l) {
	if (!l || !l.CLIENT_ID || !l.CLIENT_SECRET) return 'SEM';
	if (l.CREDENCIAL_RECUSADA_EM) return 'RECUSADA';
	if (l.CREDENCIAL_TESTE && regras.CREDENCIAIS[l.CREDENCIAL_TESTE]) return l.CREDENCIAL_TESTE;
	return 'NAO_TESTADA';
}

/** Scripts da CBS aplicados no banco: { creditos, debitos, darf, pagamentos, painel, credencial, faltando: [nomes] }. */
async function scripts() {
	const e = await painelEstrutura.estrutura();
	const s = { creditos: !!e.creditos, debitos: !!e.debitos, darf: !!e.darf, pagamentos: !!e.pagamentos, painel: !!e.tabelas, credencial: !!(await credencialEstrutura.existe()) };
	return { script: { ...s, faltando: Object.keys(regras.SCRIPTS).filter((k) => !s[k]).map((k) => regras.SCRIPTS[k]) }, estrutura: e };
}

async function formatosNovos() {
	const linhas = await b.consultar(`SELECT API api, CAMINHO caminho, DATE_FORMAT(PRIMEIRA_VEZ, ${FMT}) primeira_vez, DATE_FORMAT(ULTIMA_VEZ, ${FMT}) ultima_vez
		FROM ${painelEstrutura.PRI}.cbs_formato_novo ORDER BY ULTIMA_VEZ DESC LIMIT 100`);
	return linhas.map((l) => ({ api: l.api, caminho: l.caminho, primeira_vez: l.primeira_vez || null, ultima_vez: l.ultima_vez || null }));
}

/** Totais do semáforo do Painel da CBS (todas as filiais), sem valores. Falha: null (o resto da leitura vale). */
async function semaforo(agora) {
	try {
		const p = await painelConsulta.montar({ req: null, pode: async () => true, agora });
		return { criticos: Number(p.resumo.criticos) || 0, atencao: Number(p.resumo.atencao) || 0, em_dia: Number(p.resumo.em_dia) || 0 };
	} catch (e) {
		console.error('[Monitor CBS] semáforo:', e.message);
		return null;
	}
}

/**
 * Lê a empresa atual. agora: { data, hora, completo } (painel_cbs/consulta.agoraLocal). Devolve
 * { script, raizes, formatos_novos, semaforo } (liberado e a situação são de quem chama).
 */
async function ler({ agora = painelConsulta.agoraLocal() } = {}) {
	const { script, estrutura } = await scripts();
	if (!script.creditos) return { script, raizes: [], formatos_novos: [], semaforo: null };
	const hoje = agora.data;
	const lista = await configuracao.listar(null);
	const bases = lista.map((c) => c.base);
	const [buscas, validacoes, formatos] = await Promise.all([
		bases.length ? painelConsulta.estadoBuscas(bases, estrutura) : new Map(),
		bases.length ? validacao.resumos(bases) : new Map(),
		script.painel ? formatosNovos() : [],
	]);
	const raizes = lista.map((c) => {
		const l = c.linha || {};
		const estado = buscas.get(c.base) || {};
		const v = validacoes.get(c.base);
		return {
			base: c.base,
			credencial: credencialDa(c.linha),
			testada_em: configuracao.iso(l.CREDENCIAL_TESTADA_EM) || null,
			validade: data(l.CREDENCIAL_VALIDADE),
			credencial_dias: diasDesde(l.CREDENCIAL_EM, hoje),
			ambiente: l.AMBIENTE || 'PRODUCAO_RESTRITA',
			producao_confirmada_em: configuracao.iso(l.PRODUCAO_CONFIRMADA_EM) || null,
			agendado: l.AGENDADO === 'S',
			apis: Object.keys(regras.APIS).map((api) => {
				const s = estado[api];
				return {
					api,
					ultima_concluida: s ? s.ultima : null,
					dias_sem_busca: s && s.dias !== null && s.dias !== undefined ? Number(s.dias) : null,
					ultima_falha: s && s.falha ? { em: s.falha.em, mensagem: corte(s.falha.mensagem) } : null,
					falhas_hoje: s ? Number(s.falhasHoje) || 0 : 0,
					usadas_hoje: s ? Number(s.usadas) || 0 : 0,
				};
			}),
			validacao: v ? { situacao: v.situacao, concluida_em: v.concluida_em || null } : null,
		};
	});
	const sem = script.painel ? await semaforo(agora) : null;
	return { script, raizes, formatos_novos: formatos, semaforo: sem };
}

module.exports = { ler, credencialDa, scripts };
