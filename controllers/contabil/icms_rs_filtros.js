const { catalogoPublico } = require('../../utils/filtro_avancado');
const competenciaFiltros = require('./competencia_filtros');
const { TIPOS, FORMAS } = require('../../services/contabil/icms_rs/regras');
const { UF_NOTA, PARTICIPANTE } = require('../../services/contabil/icms_rs/leitura');

/*
 * Filtro avançado e colunas da grid de Contábil e Escrita > SPED > Importação e antecipação (RS), uma linha por nota. A
 * listagem usa principal.sped_icms_rs com o apelido "a", a nota ("nf"), a empresa ("e"), a série ("s"), o fornecedor ("f"
 * ou "cl") e quem gravou ("u"). Mantenha CAMPOS e COLUNAS alinhados.
 */

const SITUACOES = { PENDENTE: 'Falta informar', COMPLETO: 'Completo' };
const SQL = {
	EMPRESA: "COALESCE(NULLIF(TRIM(e.NOME_FANTASIA), ''), NULLIF(TRIM(e.NOME_REDUZ), ''), NULLIF(TRIM(e.RAZAO_SOCIAL), ''))",
	// Falta a guia do imposto pago no desembaraço ou a autorização da compensação
	SITUACAO: "IF((a.FORMA_PAGAMENTO = 'PAGAMENTO_FATO_GERADOR' AND a.GUIA_PAGAMENTO IS NULL) OR (a.FORMA_PAGAMENTO = 'COMPENSACAO_SALDO' AND a.AUTORIZACAO IS NULL), 'PENDENTE', 'COMPLETO')",
};

/** Campos do filtro avançado. */
function campos() {
	return {
		tipo: { rotulo: 'Tipo', grupo: 'Lançamento', tipo: 'lista', valorTexto: true, sql: 'a.TIPO' },
		situacao: { rotulo: 'Situação', grupo: 'Lançamento', tipo: 'lista', valorTexto: true, sql: SQL.SITUACAO },
		filial: { rotulo: 'Empresa', grupo: 'Lançamento', tipo: 'lista', sql: 'a.FILIAL' },
		observacao: { rotulo: 'Observação', grupo: 'Lançamento', tipo: 'texto', sql: "TRIM(COALESCE(a.OBSERVACAO, ''))" },
		numero: { rotulo: 'Número da nota', grupo: 'Nota', tipo: 'numero', sql: 'nf.NUMERO_NF' },
		entrada: { rotulo: 'Data da entrada', grupo: 'Nota', tipo: 'data', sql: 'DATE(nf.DATA_SAIDA_ENTRADA)' },
		emissao: { rotulo: 'Data da emissão', grupo: 'Nota', tipo: 'data', sql: 'DATE(nf.DATA_EMISSAO)' },
		participante: { rotulo: 'Fornecedor', grupo: 'Nota', tipo: 'texto', sql: `COALESCE(${PARTICIPANTE}, '')` },
		uf: { rotulo: 'UF do fornecedor', grupo: 'Nota', tipo: 'texto', sql: UF_NOTA },
		mes_debito: { rotulo: 'Mês do débito (dia 1º)', grupo: 'Imposto', tipo: 'data', sql: 'a.COMPETENCIA_DEBITO' },
		mes_credito: { rotulo: 'Mês do crédito (dia 1º)', grupo: 'Imposto', tipo: 'data', sql: 'a.COMPETENCIA_CREDITO' },
		debito: { rotulo: 'Débito', grupo: 'Imposto', tipo: 'numero', sql: 'a.TOTAL_DEBITO' },
		credito: { rotulo: 'Crédito', grupo: 'Imposto', tipo: 'numero', sql: 'a.TOTAL_CREDITO' },
		forma: { rotulo: 'Forma de pagamento', grupo: 'Importação', tipo: 'lista', valorTexto: true, sql: "COALESCE(a.FORMA_PAGAMENTO, '')" },
		desembaraco: { rotulo: 'Data do desembaraço', grupo: 'Importação', tipo: 'data', sql: 'a.DATA_DESEMBARACO' },
		guia_numero: { rotulo: 'Número da guia', grupo: 'Importação', tipo: 'texto', sql: "COALESCE(a.GUIA_NUMERO, '')" },
		guia_pagamento: { rotulo: 'Pagamento da guia', grupo: 'Importação', tipo: 'data', sql: 'a.GUIA_PAGAMENTO' },
		guia_valor: { rotulo: 'Valor da guia', grupo: 'Importação', tipo: 'numero', sql: 'a.GUIA_VALOR' },
	};
}

/* Colunas da grid. Tipos próprios da tela (desenhados no front): nota, mes e situacao. */
function colunas() {
	return {
		nota: { rotulo: 'Nota', grupo: 'Nota', tipo: 'nota', fixa: true, padrao: true, dado: 'numero', ordem: 'nota' },
		tipo: { rotulo: 'Tipo', grupo: 'Lançamento', tipo: 'texto', padrao: true, dado: 'tipo_nome', ordem: 'tipo' },
		entrada: { rotulo: 'Entrada', grupo: 'Nota', tipo: 'data', padrao: true, dado: 'entrada', ordem: 'entrada' },
		mes_debito: { rotulo: 'Mês do débito', grupo: 'Imposto', tipo: 'mes', padrao: true, dado: 'mes_debito', ordem: 'mes_debito' },
		debito: { rotulo: 'Débito', grupo: 'Imposto', tipo: 'moeda', padrao: true, dado: 'debito', ordem: 'debito' },
		mes_credito: { rotulo: 'Mês do crédito', grupo: 'Imposto', tipo: 'mes', padrao: true, dado: 'mes_credito', ordem: 'mes_credito' },
		credito: { rotulo: 'Crédito', grupo: 'Imposto', tipo: 'moeda', padrao: true, dado: 'credito', ordem: 'credito' },
		situacao: { rotulo: 'Situação', grupo: 'Lançamento', tipo: 'situacao', padrao: true, dado: 'situacao', ordem: 'situacao' },
		empresa: { rotulo: 'Empresa', grupo: 'Lançamento', tipo: 'texto', dado: 'empresa', ordem: 'empresa' },
		uf: { rotulo: 'UF', grupo: 'Nota', tipo: 'texto', dado: 'uf', ordem: 'uf' },
		emissao: { rotulo: 'Emissão', grupo: 'Nota', tipo: 'data', dado: 'emissao', ordem: 'emissao' },
		forma: { rotulo: 'Forma de pagamento', grupo: 'Importação', tipo: 'texto', dado: 'forma_nome', ordem: 'forma' },
		desembaraco: { rotulo: 'Desembaraço', grupo: 'Importação', tipo: 'data', dado: 'desembaraco', ordem: 'desembaraco' },
		guia_numero: { rotulo: 'Número da guia', grupo: 'Importação', tipo: 'texto', dado: 'guia_numero', ordem: 'guia_numero' },
		guia_pagamento: { rotulo: 'Guia paga em', grupo: 'Importação', tipo: 'data', dado: 'guia_pagamento', ordem: 'guia_pagamento' },
		guia_valor: { rotulo: 'Valor da guia', grupo: 'Importação', tipo: 'moeda', dado: 'guia_valor', ordem: 'guia_valor' },
		observacao: { rotulo: 'Observação', grupo: 'Lançamento', tipo: 'texto', dado: 'observacao', ordem: 'observacao' },
	};
}

const ATALHOS = [
	{ nome: 'Importações sem a guia ou a autorização', definicao: { op: 'E', itens: [{ campo: 'situacao', operador: 'em', valor: ['PENDENTE'] }] } },
	{ nome: 'Só antecipação', definicao: { op: 'E', itens: [{ campo: 'tipo', operador: 'em', valor: ['ANTECIPACAO'] }] } },
	{ nome: 'Só importação', definicao: { op: 'E', itens: [{ campo: 'tipo', operador: 'em', valor: ['IMPORTACAO'] }] } },
];

/** Todos os campos valem para quem consulta a tela. */
async function permitido() {
	return () => true;
}

const lista = (mapa) => Object.entries(mapa).map(([valor, texto]) => ({ valor, texto }));

/** GET /contabil_icms_rs/filtros: campos, operadores, opções das listas e filtros prontos. */
async function catalogo(req) {
	const opcoes = { filial: await competenciaFiltros.empresas(req), tipo: lista(TIPOS), situacao: lista(SITUACOES), forma: lista(FORMAS) };
	return { campos: catalogoPublico(campos(), await permitido(req)).map((c) => (opcoes[c.campo] ? { ...c, opcoes: opcoes[c.campo] } : c)), atalhos: ATALHOS };
}

module.exports = { SQL, SITUACOES, campos, colunas, permitido, catalogo, ATALHOS };
