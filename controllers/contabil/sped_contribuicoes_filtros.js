const bancoEmpresa = require('../../utils/banco_empresa');
const { catalogoPublico } = require('../../utils/filtro_avancado');
const competenciaFiltros = require('./competencia_filtros');
const { SITUACOES, FINALIDADES, REGIMES } = require('../../services/sped_contribuicoes/geracao');

/*
 * Filtro avançado e colunas da grid de Contábil e Escrita > SPED > Gerar SPED PIS/COFINS (histórico das gerações). A listagem
 * (services/sped_contribuicoes/consulta.js) usa principal.sped_contrib_geracao com o apelido "g" e a matriz ("e").
 * Mantenha CAMPOS e COLUNAS alinhados.
 */

const PRI = bancoEmpresa.banco('principal');
const SQL = {
	EMPRESA: "COALESCE(NULLIF(TRIM(e.NOME_FANTASIA), ''), NULLIF(TRIM(e.NOME_REDUZ), ''), NULLIF(TRIM(e.RAZAO_SOCIAL), ''))",
	USUARIO: () => `(SELECT COALESCE(NULLIF(TRIM(v.APELIDO), ''), TRIM(v.NOME)) FROM ${bancoEmpresa.banco('publico')}.cad_vend v WHERE v.CODIGO = g.ID_USUARIO LIMIT 1)`,
	PERIODO: "CONCAT(LPAD(g.MES, 2, '0'), '/', g.ANO)",
	ULTIMA: () => `IF(g.SITUACAO IN ('CONCLUIDA', 'TRANSMITIDA') AND NOT EXISTS (SELECT 1 FROM ${PRI}.sped_contrib_geracao x WHERE x.RAIZ_CNPJ = g.RAIZ_CNPJ AND x.ANO = g.ANO AND x.MES = g.MES
		AND x.SITUACAO IN ('CONCLUIDA', 'TRANSMITIDA') AND x.ID > g.ID), 'S', 'N')`,
};

/** Campos do filtro avançado (inclusive os que não aparecem na grid). */
function campos() {
	return {
		filial: { rotulo: 'Empresa (matriz)', grupo: 'Arquivo', tipo: 'lista', sql: 'g.FILIAL' },
		ano: { rotulo: 'Ano', grupo: 'Período', tipo: 'numero', sql: 'g.ANO' },
		mes: { rotulo: 'Mês', grupo: 'Período', tipo: 'lista', sql: 'g.MES' },
		data_inicial: { rotulo: 'Início do período', grupo: 'Período', tipo: 'data', sql: 'g.DT_INI' },
		finalidade: { rotulo: 'Finalidade', grupo: 'Arquivo', tipo: 'lista', valorTexto: true, sql: 'g.FINALIDADE' },
		situacao: { rotulo: 'Situação', grupo: 'Arquivo', tipo: 'lista', valorTexto: true, sql: 'g.SITUACAO' },
		regime: { rotulo: 'Regime', grupo: 'Apuração', tipo: 'lista', valorTexto: true, sql: "COALESCE(g.REGIME, '')" },
		pis: { rotulo: 'PIS a pagar', grupo: 'Apuração', tipo: 'numero', sql: 'g.VALOR_PIS' },
		cofins: { rotulo: 'COFINS a pagar', grupo: 'Apuração', tipo: 'numero', sql: 'g.VALOR_COFINS' },
		versao_leiaute: { rotulo: 'Versão do leiaute', grupo: 'Arquivo', tipo: 'texto', sql: 'g.COD_VER' },
		nome_arquivo: { rotulo: 'Nome do arquivo', grupo: 'Arquivo', tipo: 'texto', sql: "COALESCE(g.NOME_ARQUIVO, '')" },
		linhas: { rotulo: 'Linhas do arquivo', grupo: 'Arquivo', tipo: 'numero', sql: 'g.QTD_LINHAS' },
		tamanho: { rotulo: 'Tamanho do arquivo (bytes)', grupo: 'Arquivo', tipo: 'numero', sql: 'g.TAMANHO_ARQUIVO' },
		ultima_do_periodo: { rotulo: 'Último arquivo do mês', grupo: 'Arquivo', tipo: 'sn', sql: SQL.ULTIMA() },
		usuario: { rotulo: 'Gerado por', grupo: 'Geração', tipo: 'texto', sql: SQL.USUARIO() },
		data_inicio: { rotulo: 'Data da geração', grupo: 'Geração', tipo: 'data', sql: 'g.DATA_INICIO' },
		data_transmissao: { rotulo: 'Data da transmissão', grupo: 'Transmissão', tipo: 'data', sql: 'g.DATA_TRANSMISSAO' },
		recibo: { rotulo: 'Recibo da transmissão', grupo: 'Transmissão', tipo: 'texto', sql: "COALESCE(g.RECIBO, '')" },
		codigo: { rotulo: 'Código da geração', grupo: 'Geração', tipo: 'numero', sql: 'g.ID' },
	};
}

/* Colunas da grid. Tipos próprios (desenhados no front): periodo, finalidade, situacao, data_hora e tamanho. */
function colunas() {
	return {
		periodo: { rotulo: 'Período', grupo: 'Período', tipo: 'periodo', fixa: true, padrao: true, dado: 'periodo', ordem: 'periodo' },
		empresa: { rotulo: 'Empresa', grupo: 'Arquivo', tipo: 'texto', padrao: true, dado: 'empresa', ordem: 'empresa' },
		finalidade: { rotulo: 'Finalidade', grupo: 'Arquivo', tipo: 'finalidade', padrao: true, dado: 'finalidade_nome', ordem: 'finalidade' },
		situacao: { rotulo: 'Situação', grupo: 'Arquivo', tipo: 'situacao', padrao: true, dado: 'situacao', ordem: 'situacao' },
		pis: { rotulo: 'PIS a pagar', grupo: 'Apuração', tipo: 'moeda', padrao: true, dado: 'pis', ordem: 'pis' },
		cofins: { rotulo: 'COFINS a pagar', grupo: 'Apuração', tipo: 'moeda', padrao: true, dado: 'cofins', ordem: 'cofins' },
		data_inicio: { rotulo: 'Gerado em', grupo: 'Geração', tipo: 'data_hora', padrao: true, dado: 'data_inicio', ordem: 'data_inicio' },
		data_transmissao: { rotulo: 'Transmitido em', grupo: 'Transmissão', tipo: 'data', padrao: true, dado: 'data_transmissao', ordem: 'data_transmissao' },
		usuario: { rotulo: 'Gerado por', grupo: 'Geração', tipo: 'texto', dado: 'usuario_nome', ordem: 'usuario' },
		regime: { rotulo: 'Regime', grupo: 'Apuração', tipo: 'texto', dado: 'regime_nome', ordem: 'regime' },
		recibo: { rotulo: 'Recibo', grupo: 'Transmissão', tipo: 'texto', dado: 'recibo', ordem: 'recibo' },
		versao_leiaute: { rotulo: 'Leiaute', grupo: 'Arquivo', tipo: 'texto', dado: 'versao_leiaute', ordem: 'versao_leiaute' },
		linhas: { rotulo: 'Linhas', grupo: 'Arquivo', tipo: 'quantidade', dado: 'linhas', ordem: 'linhas' },
		tamanho: { rotulo: 'Tamanho', grupo: 'Arquivo', tipo: 'tamanho', dado: 'tamanho', ordem: 'tamanho' },
		nome_arquivo: { rotulo: 'Arquivo', grupo: 'Arquivo', tipo: 'texto', dado: 'nome_arquivo', ordem: 'nome_arquivo' },
		data_fim: { rotulo: 'Concluído em', grupo: 'Geração', tipo: 'data_hora', dado: 'data_fim', ordem: 'data_fim' },
		codigo: { rotulo: 'Cód.', grupo: 'Geração', tipo: 'codigo', dado: 'id', ordem: 'codigo' },
	};
}

const atalho = (nome, campo, operador, valor) => ({ nome, definicao: { op: 'E', itens: [{ campo, operador, ...(valor ? { valor } : {}) }] } });
const ATALHOS = [
	atalho('Concluídos e ainda não transmitidos', 'situacao', 'em', ['CONCLUIDA']),
	atalho('Transmitidos', 'situacao', 'em', ['TRANSMITIDA']),
	atalho('Com erro', 'situacao', 'em', ['ERRO']),
	atalho('Retificadoras', 'finalidade', 'em', ['RETIFICADORA']),
	atalho('Último arquivo de cada mês', 'ultima_do_periodo', 'sim'),
];

async function permitido() {
	return () => true;
}

const lista = (mapa) => Object.entries(mapa).map(([valor, texto]) => ({ valor, texto }));

/** GET /contabil_sped_contribuicoes/filtros: campos, operadores, opções das listas e filtros prontos. */
async function catalogo(req) {
	const opcoes = { filial: await competenciaFiltros.empresas(req), mes: competenciaFiltros.MESES.map((texto, i) => ({ valor: i + 1, texto })), finalidade: lista(FINALIDADES), situacao: lista(SITUACOES), regime: lista(REGIMES) };
	return { campos: catalogoPublico(campos(), await permitido(req)).map((c) => (opcoes[c.campo] ? { ...c, opcoes: opcoes[c.campo] } : c)), atalhos: ATALHOS };
}

module.exports = { SQL, campos, colunas, permitido, catalogo, ATALHOS };
