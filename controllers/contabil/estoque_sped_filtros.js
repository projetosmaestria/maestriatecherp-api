const bancoEmpresa = require('../../utils/banco_empresa');
const { catalogoPublico } = require('../../utils/filtro_avancado');
const competenciaFiltros = require('./competencia_filtros');

/*
 * Filtro avançado e colunas da grid de Contábil e Escrita > SPED > Estoque do bloco K (uma linha por empresa e mês). A
 * listagem usa principal.sped_estoque_apuracao com o apelido "a", a empresa ("e"), quem apurou ("ua") e quem fechou
 * ("uf"). Mantenha CAMPOS e COLUNAS alinhados.
 */

const PRI = () => bancoEmpresa.banco('principal');
const SITUACOES = { ABERTA: 'Aberta', FECHADA: 'Fechada' };
const ORIGENS = { MOVIMENTOS: 'Estoque com todos os movimentos', INVENTARIO: 'Inventário encerrado' };
const LEIAUTES = { SALDOS: 'Só os saldos de estoque', SIMPLIFICADO: 'Simplificado', COMPLETO: 'Completo' };

const SQL = {
	EMPRESA: "COALESCE(NULLIF(TRIM(e.NOME_FANTASIA), ''), NULLIF(TRIM(e.NOME_REDUZ), ''), NULLIF(TRIM(e.RAZAO_SOCIAL), ''))",
	PERIODO: '(a.ANO * 100 + a.MES)',
	INCLUIDAS: () => `(SELECT COUNT(*) FROM ${PRI()}.sped_estoque_correcao c WHERE c.ID_APURACAO = a.ID AND c.INCLUIR = 'S')`,
};

/** Campos do filtro avançado. */
function campos() {
	return {
		ano: { rotulo: 'Ano', grupo: 'Período', tipo: 'numero', sql: 'a.ANO' },
		mes: { rotulo: 'Mês', grupo: 'Período', tipo: 'lista', sql: 'a.MES' },
		filial: { rotulo: 'Empresa', grupo: 'Período', tipo: 'lista', sql: 'a.FILIAL' },
		situacao: { rotulo: 'Situação', grupo: 'Situação', tipo: 'lista', valorTexto: true, sql: 'a.SITUACAO' },
		origem: { rotulo: 'Origem do saldo', grupo: 'Situação', tipo: 'lista', valorTexto: true, sql: 'a.ORIGEM' },
		leiaute: { rotulo: 'Leiaute', grupo: 'Situação', tipo: 'lista', valorTexto: true, sql: 'a.LEIAUTE' },
		itens: { rotulo: 'Saldos no arquivo', grupo: 'Saldos', tipo: 'numero', sql: 'a.ITENS' },
		negativos: { rotulo: 'Saldos negativos', grupo: 'Saldos', tipo: 'numero', sql: 'a.NEGATIVOS' },
		terceiros: { rotulo: 'Saldos com terceiros', grupo: 'Saldos', tipo: 'numero', sql: 'a.TERCEIROS' },
		correcoes: { rotulo: 'Diferenças em meses transmitidos', grupo: 'Saldos', tipo: 'numero', sql: 'a.CORRECOES' },
		incluidas: { rotulo: 'Correções no arquivo', grupo: 'Saldos', tipo: 'numero', sql: SQL.INCLUIDAS() },
		producoes: { rotulo: 'Ordens no arquivo', grupo: 'Produção', tipo: 'numero', sql: 'a.PRODUCOES' },
		producoes_fora: { rotulo: 'Ordens fora do arquivo', grupo: 'Produção', tipo: 'numero', sql: 'a.PRODUCOES_FORA' },
		data_apuracao: { rotulo: 'Data da apuração', grupo: 'Datas', tipo: 'data', sql: 'DATE(a.DATA_APURACAO)' },
		data_fechamento: { rotulo: 'Data do fechamento', grupo: 'Datas', tipo: 'data', sql: 'DATE(a.DATA_FECHAMENTO)' },
		apurado_por: { rotulo: 'Quem apurou', grupo: 'Datas', tipo: 'texto', sql: "TRIM(COALESCE(ua.NOME, ''))" },
		fechado_por: { rotulo: 'Quem fechou', grupo: 'Datas', tipo: 'texto', sql: "TRIM(COALESCE(uf.NOME, ''))" },
	};
}

/* Colunas da grid. Tipos próprios da tela (desenhados no front): periodo, situacao e contagem. */
function colunas() {
	return {
		periodo: { rotulo: 'Mês', grupo: 'Período', tipo: 'periodo', fixa: true, padrao: true, dado: 'periodo', ordem: 'periodo' },
		empresa: { rotulo: 'Empresa', grupo: 'Período', tipo: 'texto', padrao: true, dado: 'empresa', ordem: 'empresa' },
		origem: { rotulo: 'Origem do saldo', grupo: 'Situação', tipo: 'texto', padrao: true, dado: 'origem_nome', ordem: 'origem' },
		itens: { rotulo: 'Saldos no arquivo', grupo: 'Saldos', tipo: 'contagem', padrao: true, dado: 'itens', ordem: 'itens' },
		negativos: { rotulo: 'Negativos', grupo: 'Saldos', tipo: 'contagem', padrao: true, dado: 'negativos', ordem: 'negativos' },
		correcoes: { rotulo: 'Diferenças', grupo: 'Saldos', tipo: 'contagem', padrao: true, dado: 'correcoes', ordem: 'correcoes' },
		situacao: { rotulo: 'Situação', grupo: 'Situação', tipo: 'situacao', padrao: true, dado: 'situacao', ordem: 'situacao' },
		terceiros: { rotulo: 'Com terceiros', grupo: 'Saldos', tipo: 'contagem', dado: 'terceiros', ordem: 'terceiros' },
		incluidas: { rotulo: 'Correções no arquivo', grupo: 'Saldos', tipo: 'contagem', sql: SQL.INCLUIDAS() },
		leiaute: { rotulo: 'Leiaute', grupo: 'Situação', tipo: 'texto', dado: 'leiaute_nome', ordem: 'leiaute' },
		producoes: { rotulo: 'Ordens no arquivo', grupo: 'Produção', tipo: 'contagem', dado: 'producoes', ordem: 'producoes' },
		producoes_fora: { rotulo: 'Ordens fora', grupo: 'Produção', tipo: 'contagem', dado: 'producoes_fora', ordem: 'producoes_fora' },
		data_apuracao: { rotulo: 'Apurada em', grupo: 'Datas', tipo: 'data', dado: 'data_apuracao', ordem: 'data_apuracao' },
		apurado_por: { rotulo: 'Apurada por', grupo: 'Datas', tipo: 'texto', dado: 'apurado_por', ordem: 'apurado_por' },
		data_fechamento: { rotulo: 'Fechada em', grupo: 'Datas', tipo: 'data', dado: 'data_fechamento', ordem: 'data_fechamento' },
		fechado_por: { rotulo: 'Fechada por', grupo: 'Datas', tipo: 'texto', dado: 'fechado_por', ordem: 'fechado_por' },
	};
}

const ATALHOS = [
	{ nome: 'Abertas', definicao: { op: 'E', itens: [{ campo: 'situacao', operador: 'em', valor: ['ABERTA'] }] } },
	{ nome: 'Com saldo negativo', definicao: { op: 'E', itens: [{ campo: 'negativos', operador: 'maior', valor: 0 }] } },
	{ nome: 'Com ordens fora do arquivo', definicao: { op: 'E', itens: [{ campo: 'producoes_fora', operador: 'maior', valor: 0 }] } },
	{ nome: 'Com diferenças em meses transmitidos', definicao: { op: 'E', itens: [{ campo: 'correcoes', operador: 'maior', valor: 0 }] } },
];

/** Todos os campos valem para quem consulta a tela. */
async function permitido() {
	return () => true;
}

const lista = (mapa) => Object.entries(mapa).map(([valor, texto]) => ({ valor, texto }));

/** GET /contabil_estoque_sped/filtros: campos, operadores, opções das listas e filtros prontos. */
async function catalogo(req) {
	const meses = Array.from({ length: 12 }, (_, i) => ({ valor: String(i + 1), texto: String(i + 1).padStart(2, '0') }));
	const opcoes = { filial: await competenciaFiltros.empresas(req), mes: meses, situacao: lista(SITUACOES), origem: lista(ORIGENS), leiaute: lista(LEIAUTES) };
	return { campos: catalogoPublico(campos(), await permitido(req)).map((c) => (opcoes[c.campo] ? { ...c, opcoes: opcoes[c.campo] } : c)), atalhos: ATALHOS };
}

module.exports = { SQL, SITUACOES, ORIGENS, LEIAUTES, campos, colunas, permitido, catalogo, ATALHOS };
