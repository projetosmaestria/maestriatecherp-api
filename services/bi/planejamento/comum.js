const { QueryTypes } = require('sequelize');
const principal = require('../../../databases/sq_principal');
const bancoEmpresa = require('../../../utils/banco_empresa');
const catalogo = require('./catalogo');

/*
 * BI > Planejamento estratégico: o que o painel, a configuração e a foto diária têm em comum — datas da competência,
 * o perfil da empresa, a regra da situação de cada indicador e a leitura do que a empresa configurou
 * (principal.pe_indicador, pe_meta e pe_influencia; scripts_banco/script_planejamento_estrategico.sql).
 */

const PRI = bancoEmpresa.banco('principal');
const PUB = bancoEmpresa.banco('publico');
const consultar = (sql, replacements = {}, transaction) => principal.query(sql, { replacements, type: QueryTypes.SELECT, transaction });
const executar = (sql, replacements = {}, transaction) => principal.query(sql, { replacements, transaction });

const NIVEIS = [
	{ chave: 'DIRETORIA', nome: 'Diretoria' },
	{ chave: 'GERENCIA', nome: 'Gerência' },
	{ chave: 'SUPERVISAO', nome: 'Supervisão' },
	{ chave: 'OPERACAO', nome: 'Operação' },
];
const PERSPECTIVAS = [
	{ chave: 'FINANCEIRA', nome: 'Financeira' },
	{ chave: 'CLIENTES', nome: 'Clientes e mercado' },
	{ chave: 'PROCESSOS', nome: 'Processos internos' },
	{ chave: 'PESSOAS', nome: 'Pessoas e aprendizado' },
];

/** Erro de validação: a resposta 422 leva a lista completa em `erros`. */
class ErroValidacao extends Error {
	constructor(problemas) {
		const lista = Array.isArray(problemas) ? problemas : [problemas];
		super(lista.join('; '));
		this.status = 422;
		this.erros = lista;
	}
}
/** Empresa que não existe ou não está liberada para o usuário (404). */
class ErroNaoEncontrado extends Error {
	constructor(mensagem = 'Empresa não encontrada ou não liberada para você.') {
		super(mensagem);
		this.status = 404;
	}
}

/* ------------------------------------------------------------------ datas */

const p2 = (x) => String(x).padStart(2, '0');
const iso = (d) => `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`;
/** Hoje, na data do servidor ('AAAA-MM-DD'). */
const hoje = () => iso(new Date());
const competenciaValida = (v) => typeof v === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(v) && Number(v.slice(0, 4)) >= 2000 && Number(v.slice(0, 4)) <= 2100;
const dataValida = (v) => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) && iso(new Date(`${v}T12:00:00`)) === v;
const primeiroDia = (competencia) => `${competencia}-01`;
function ultimoDia(competencia) {
	const [a, m] = competencia.split('-').map(Number);
	return `${competencia}-${p2(new Date(a, m, 0).getDate())}`;
}
/** Competência 'AAAA-MM' somada de meses (negativo volta). */
function somarCompetencia(competencia, meses) {
	const [a, m] = competencia.split('-').map(Number);
	const d = new Date(a, m - 1 + meses, 1);
	return `${d.getFullYear()}-${p2(d.getMonth() + 1)}`;
}
/** 'AAAA-MM' de uma data do banco (texto 'AAAA-MM-DD...' ou Date). */
const competenciaDe = (data) => (data instanceof Date ? iso(data) : String(data)).slice(0, 7);
/** '03/2026' para os textos da auditoria. */
const competenciaBR = (competencia) => `${competencia.slice(5, 7)}/${competencia.slice(0, 4)}`;

/* ------------------------------------------------------------------ situação */

const arredondar = (v, casas = 2) => Math.round(Number(v) * 10 ** casas) / 10 ** casas;
const numero = (v) => (v === null || v === undefined || v === '' || !Number.isFinite(Number(v)) ? null : Number(v));

/**
 * Atingimento da meta, em %, respeitando o sentido do indicador:
 *   MAIOR é melhor: valor ÷ meta; MENOR é melhor: meta ÷ valor.
 * Sem base para a divisão (meta zero ou negativa no MAIOR; valor ou meta zero ou negativo no MENOR), vale a comparação
 * direta: 100 quando a meta foi alcançada, 0 quando não foi. Sem valor ou sem meta, null.
 */
function atingimento(valor, meta, sentido) {
	const v = numero(valor);
	const m = numero(meta);
	if (v === null || m === null) return null;
	if (sentido === 'MENOR') return v > 0 && m > 0 ? arredondar((m / v) * 100) : (v <= m ? 100 : 0);
	return m > 0 ? arredondar((v / m) * 100) : (v >= m ? 100 : 0);
}

/** Situação do indicador no painel. `item` é a definição do catálogo (com `calculo` e `sentido`). */
function situacao(item, valor, meta) {
	if (typeof item.calculo !== 'function') return 'PENDENTE';
	if (numero(valor) === null) return 'SEM_DADOS';
	if (numero(meta) === null) return 'SEM_META';
	const a = atingimento(valor, meta, item.sentido);
	if (a >= 100) return 'NA_META';
	return a >= 90 ? 'ATENCAO' : 'FORA_DA_META';
}

/* ------------------------------------------------------------------ empresa e perfil */

/** Código da empresa da requisição: inteiro positivo, senão 422. */
function lerFilial(valor) {
	const filial = Number(valor);
	if (valor === null || valor === undefined || valor === '' || !Number.isInteger(filial) || filial <= 0) throw new ErroValidacao('Informe a empresa (filial).');
	return filial;
}

/** A empresa existe e está liberada para o usuário (Liberação de filial e token)? Senão 404. */
async function conferirEmpresa(req, filial) {
	if (!(await require('../../parametro/empresa').liberada(req, filial))) throw new ErroNaoEncontrado();
	const [linha] = await consultar(`SELECT FILIAL FROM ${PRI}.empresas WHERE FILIAL = :filial`, { filial });
	if (!linha) throw new ErroNaoEncontrado();
}

/**
 * Perfil de negócio da empresa e o modelo de indicadores dele:
 *   { perfil: { chave, nome } | null, disponivel, modelo: [definição + nivel + influencia] }
 * Sem tipo de sistema escolhido, perfil é null; perfil que ainda não tem modelo vem com disponivel false.
 */
async function perfilDaEmpresa(filial) {
	const perfis = require('../../parametro/perfil_negocio');
	const chave = await perfis.daEmpresa(filial);
	if (!chave) return { perfil: null, disponivel: false, modelo: [] };
	const disponivel = catalogo.PERFIS_DISPONIVEIS.includes(chave);
	return { perfil: { chave, nome: perfis.PERFIS[chave] || chave }, disponivel, modelo: disponivel ? catalogo.doPerfil(chave) : [] };
}

/* ------------------------------------------------------------------ o que a empresa configurou */

/** Map chave -> { id, ativo, responsavel: { id, nome } | null } (só os indicadores que a empresa já alterou). */
async function lerIndicadores(filial, transaction) {
	const linhas = await consultar(`
		SELECT i.ID id, i.INDICADOR chave, i.ATIVO ativo, i.RESPONSAVEL_ID responsavel_id, v.NOME nome, v.APELIDO apelido
		  FROM ${PRI}.pe_indicador i
		  LEFT JOIN ${PUB}.cad_vend v ON v.CODIGO = i.RESPONSAVEL_ID
		 WHERE i.FILIAL = :filial`, { filial }, transaction);
	return new Map(linhas.map((l) => [l.chave, {
		id: l.id,
		ativo: l.ativo === 'N' ? 'N' : 'S',
		responsavel: Number(l.responsavel_id) > 0 ? { id: Number(l.responsavel_id), nome: String(l.nome || l.apelido || '').trim() || `Colaborador ${l.responsavel_id}` } : null,
	}]));
}

/** Metas da empresa entre duas competências: Map chave -> { 'AAAA-MM': valor }. */
async function lerMetas(filial, de, ate, transaction) {
	const linhas = await consultar(`
		SELECT INDICADOR chave, DATE_FORMAT(COMPETENCIA, '%Y-%m') competencia, VALOR valor
		  FROM ${PRI}.pe_meta
		 WHERE FILIAL = :filial AND COMPETENCIA BETWEEN :de AND :ate`, { filial, de: primeiroDia(de), ate: primeiroDia(ate) }, transaction);
	const mapa = new Map();
	for (const l of linhas) {
		if (!mapa.has(l.chave)) mapa.set(l.chave, {});
		mapa.get(l.chave)[l.competencia] = Number(l.valor);
	}
	return mapa;
}

/** Pesos alterados pela empresa: Map 'origem>destino' -> peso. */
async function lerPesos(filial, transaction) {
	const linhas = await consultar(`SELECT INDICADOR_ORIGEM origem, INDICADOR_DESTINO destino, PESO peso FROM ${PRI}.pe_influencia WHERE FILIAL = :filial`, { filial }, transaction);
	return new Map(linhas.map((l) => [`${l.origem}>${l.destino}`, Number(l.peso)]));
}

module.exports = {
	PRI, PUB, consultar, executar, NIVEIS, PERSPECTIVAS, ErroValidacao, ErroNaoEncontrado,
	hoje, competenciaValida, dataValida, primeiroDia, ultimoDia, somarCompetencia, competenciaDe, competenciaBR,
	arredondar, numero, atingimento, situacao, lerFilial, conferirEmpresa, perfilDaEmpresa, lerIndicadores, lerMetas, lerPesos,
};
