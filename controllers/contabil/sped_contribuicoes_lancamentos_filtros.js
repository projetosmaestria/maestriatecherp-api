const bancoEmpresa = require('../../utils/banco_empresa');
const { catalogoPublico } = require('../../utils/filtro_avancado');
const competenciaFiltros = require('./competencia_filtros');
const { TIPOS } = require('../../services/sped_contribuicoes/cadastro');
const { NATUREZAS_CREDITO } = require('../../services/sped_contribuicoes/tabelas');

/*
 * Filtro avançado e colunas da grid de Lançamentos do SPED PIS/COFINS (blocos F, M e 1 digitados). A listagem
 * (services/sped_contribuicoes/consulta.js) usa principal.sped_contrib_lancamento com o apelido "l", a empresa ("e"), o cliente
 * ("cl") ou fornecedor ("f"), a conta ("p") e quem gravou ("u"). Mantenha CAMPOS e COLUNAS alinhados.
 */

const SQL = {
	EMPRESA: "COALESCE(NULLIF(TRIM(e.NOME_FANTASIA), ''), NULLIF(TRIM(e.NOME_REDUZ), ''), NULLIF(TRIM(e.RAZAO_SOCIAL), ''))",
	PARTICIPANTE: "IF(l.PARTICIPANTE_TIPO = 'CLIENTE', TRIM(cl.NOME), COALESCE(NULLIF(TRIM(f.NOME_FANTASIA), ''), TRIM(f.RAZAO_SOCIAL)))",
	JUNCOES: () => `LEFT JOIN ${bancoEmpresa.banco('principal')}.empresas e ON e.FILIAL = l.FILIAL
	LEFT JOIN ${bancoEmpresa.banco('publico')}.cad_clie cl ON l.PARTICIPANTE_TIPO = 'CLIENTE' AND cl.CODIGO = l.PARTICIPANTE
	LEFT JOIN ${bancoEmpresa.banco('publico')}.cad_forn f ON l.PARTICIPANTE_TIPO = 'FORNECEDOR' AND f.CODIGO = l.PARTICIPANTE
	LEFT JOIN ${bancoEmpresa.banco('principal')}.plano_contabil p ON p.CODIGO = l.CONTA
	LEFT JOIN ${bancoEmpresa.banco('publico')}.cad_vend u ON u.CODIGO = l.ID_USUARIO`,
};

/** Campos do filtro avançado. */
function campos() {
	return {
		tipo: { rotulo: 'Tipo', grupo: 'Lançamento', tipo: 'lista', valorTexto: true, sql: 'l.TIPO' },
		descricao: { rotulo: 'Descrição', grupo: 'Lançamento', tipo: 'texto', sql: 'l.DESCRICAO' },
		documento: { rotulo: 'Documento', grupo: 'Lançamento', tipo: 'texto', sql: "COALESCE(l.DOCUMENTO, '')" },
		filial: { rotulo: 'Empresa', grupo: 'Lançamento', tipo: 'lista', sql: 'l.FILIAL' },
		competencia: { rotulo: 'Mês (dia 1º)', grupo: 'Período', tipo: 'data', sql: 'l.COMPETENCIA' },
		competencia_fim: { rotulo: 'Repete até (dia 1º)', grupo: 'Período', tipo: 'data', sql: 'l.COMPETENCIA_FIM' },
		repete: { rotulo: 'Repete em vários meses', grupo: 'Período', tipo: 'sn', sql: "IF(l.COMPETENCIA_FIM IS NULL, 'N', 'S')" },
		participante: { rotulo: 'Cliente ou fornecedor', grupo: 'Lançamento', tipo: 'texto', sql: `COALESCE(${SQL.PARTICIPANTE}, '')` },
		cnpj: { rotulo: 'CNPJ', grupo: 'Lançamento', tipo: 'texto', sql: "COALESCE(l.CNPJ, '')" },
		valor: { rotulo: 'Valor', grupo: 'Valores', tipo: 'numero', sql: 'l.VALOR' },
		pis: { rotulo: 'PIS', grupo: 'Valores', tipo: 'numero', sql: 'l.VALOR_PIS' },
		cofins: { rotulo: 'COFINS', grupo: 'Valores', tipo: 'numero', sql: 'l.VALOR_COFINS' },
		cst: { rotulo: 'CST', grupo: 'Imposto', tipo: 'texto', sql: "COALESCE(l.CST, '')" },
		natureza_credito: { rotulo: 'Natureza do crédito', grupo: 'Imposto', tipo: 'lista', valorTexto: true, sql: "COALESCE(l.NATUREZA_CREDITO, '')" },
		codigo_apuracao: { rotulo: 'Código do crédito ou da contribuição', grupo: 'Imposto', tipo: 'texto', sql: "COALESCE(l.CODIGO_APURACAO, '')" },
		conta: { rotulo: 'Conta contábil', grupo: 'Lançamento', tipo: 'texto', sql: "TRIM(CONCAT(COALESCE(p.COD_CONTABIL, ''), ' ', COALESCE(p.NOME, '')))" },
		codigo: { rotulo: 'Código', grupo: 'Lançamento', tipo: 'numero', sql: 'l.ID' },
	};
}

/* Colunas da grid. Tipos próprios (desenhados no front): lancamento (descrição e tipo) e mes. */
function colunas() {
	return {
		descricao: { rotulo: 'Lançamento', grupo: 'Lançamento', tipo: 'lancamento', fixa: true, padrao: true, dado: 'descricao', ordem: 'descricao' },
		competencia: { rotulo: 'Mês', grupo: 'Período', tipo: 'mes', padrao: true, dado: 'competencia', ordem: 'competencia' },
		empresa: { rotulo: 'Empresa', grupo: 'Lançamento', tipo: 'texto', padrao: true, dado: 'empresa', ordem: 'empresa' },
		valor: { rotulo: 'Valor', grupo: 'Valores', tipo: 'moeda', padrao: true, dado: 'valor', ordem: 'valor' },
		pis: { rotulo: 'PIS', grupo: 'Valores', tipo: 'moeda', padrao: true, dado: 'valor_pis', ordem: 'pis' },
		cofins: { rotulo: 'COFINS', grupo: 'Valores', tipo: 'moeda', padrao: true, dado: 'valor_cofins', ordem: 'cofins' },
		competencia_fim: { rotulo: 'Repete até', grupo: 'Período', tipo: 'mes', dado: 'competencia_fim', ordem: 'competencia_fim' },
		tipo: { rotulo: 'Tipo', grupo: 'Lançamento', tipo: 'texto', dado: 'tipo_nome', ordem: 'tipo' },
		participante: { rotulo: 'Cliente ou fornecedor', grupo: 'Lançamento', tipo: 'texto', dado: 'participante_nome', ordem: 'participante' },
		documento: { rotulo: 'Documento', grupo: 'Lançamento', tipo: 'texto', dado: 'documento', ordem: 'documento' },
		cst: { rotulo: 'CST', grupo: 'Imposto', tipo: 'texto', dado: 'cst', ordem: 'cst' },
		natureza_credito: { rotulo: 'Natureza do crédito', grupo: 'Imposto', tipo: 'texto', dado: 'natureza_credito_nome', ordem: 'natureza_credito' },
		conta: { rotulo: 'Conta contábil', grupo: 'Lançamento', tipo: 'texto', dado: 'conta_nome', ordem: 'conta' },
		codigo: { rotulo: 'Cód.', grupo: 'Lançamento', tipo: 'codigo', dado: 'codigo', ordem: 'codigo' },
	};
}

const ATALHOS = [
	{ nome: 'Retenções na fonte', definicao: { op: 'E', itens: [{ campo: 'tipo', operador: 'em', valor: ['RETENCAO'] }] } },
	{ nome: 'Imobilizado e depreciação', definicao: { op: 'E', itens: [{ campo: 'tipo', operador: 'em', valor: ['DEPRECIACAO', 'AQUISICAO_IMOBILIZADO'] }] } },
	{ nome: 'Os que se repetem', definicao: { op: 'E', itens: [{ campo: 'repete', operador: 'sim' }] } },
];

async function permitido() {
	return () => true;
}

const lista = (mapa) => Object.entries(mapa).map(([valor, texto]) => ({ valor, texto }));

/** GET /contabil_sped_contribuicoes/lancamentos/filtros. */
async function catalogo(req) {
	const naturezas = Object.keys(NATUREZAS_CREDITO).sort().map((c) => ({ valor: c, texto: `${c} - ${NATUREZAS_CREDITO[c]}` }));
	const opcoes = { filial: await competenciaFiltros.empresas(req), tipo: lista(TIPOS), natureza_credito: naturezas };
	return { campos: catalogoPublico(campos(), await permitido(req)).map((c) => (opcoes[c.campo] ? { ...c, opcoes: opcoes[c.campo] } : c)), atalhos: ATALHOS };
}

module.exports = { SQL, campos, colunas, permitido, catalogo, ATALHOS };
