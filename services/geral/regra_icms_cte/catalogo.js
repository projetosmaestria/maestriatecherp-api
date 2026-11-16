const bancoEmpresa = require('../../../utils/banco_empresa');
const t = require('./tabelas');

/*
 * Expressões SQL, filtro avançado e colunas da grid das regras de ICMS do CT-e. A listagem é SQL direto sobre
 * principal.regra_icms_cte (apelido "r"; no banco antigo, a tabela com as colunas que faltam). Mantenha CAMPOS e
 * COLUNAS alinhados.
 */

const PRI = () => bancoEmpresa.banco('principal');
const opcoes = (mapa) => Object.entries(mapa).map(([valor, texto]) => ({ valor, texto }));
const ufNaLista = (tabela, v) => `EXISTS (SELECT 1 FROM ${PRI()}.${tabela} u WHERE u.REGRA_ICMS_CTE_ID = r.ID AND u.UF IN (${v}))`;
const EM_USO = () => `(EXISTS (SELECT 1 FROM ${PRI()}.cad_cte c WHERE c.REGRA_ICMS_CTE_ID = r.ID))`;

function campos() {
	return {
		codigo: { rotulo: 'Código', grupo: 'Regra', tipo: 'numero', sql: 'r.ID' },
		descricao: { rotulo: 'Descrição', grupo: 'Regra', tipo: 'texto', sql: 'r.DESCRICAO' },
		empresa: { rotulo: 'Empresa', grupo: 'Regra', tipo: 'lista', sql: 'r.EMPRESA_ID', ajuda: 'Regras de todas as empresas ou da empresa escolhida.', emLista: (v) => `(r.EMPRESA_ID = 0 OR r.EMPRESA_ID IN (${v}))` },
		em_uso: { rotulo: 'Usada em conhecimentos', grupo: 'Regra', tipo: 'sn', sql: `IF(${EM_USO()}, 'S', 'N')` },
		cst: { rotulo: 'CST', grupo: 'ICMS', tipo: 'lista', valorTexto: true, sql: 'r.CST' },
		aliquota: { rotulo: 'Alíquota do ICMS', grupo: 'ICMS', tipo: 'numero', sql: 'r.ALIQUOTA_ICMS' },
		incidencia: { rotulo: 'Incidência do ICMS', grupo: 'ICMS', tipo: 'numero', sql: 'r.INCIDENCIA_ICMS' },
		beneficio: { rotulo: 'Código de benefício fiscal', grupo: 'ICMS', tipo: 'texto', sql: "COALESCE(r.CODIGO_BENEFICIO_FISCAL, '')" },
		uf_origem: { rotulo: 'UF de início da prestação', grupo: 'Prestação', tipo: 'lista', valorTexto: true, sql: 'r.ID', emLista: (v) => ufNaLista('regra_icms_cte_uf_origem', v) },
		uf_destino: { rotulo: 'UF de fim da prestação', grupo: 'Prestação', tipo: 'lista', valorTexto: true, sql: 'r.ID', emLista: (v) => ufNaLista('regra_icms_cte_uf_destino', v) },
		contribuinte: { rotulo: 'Destinatário contribuinte', grupo: 'Prestação', tipo: 'lista', valorTexto: true, sql: "COALESCE(r.DESTINATARIO_CONTRIBUINTE, 'INDIFERENTE')" },
		data_cadastro: { rotulo: 'Cadastro', grupo: 'Regra', tipo: 'data', sql: "IF(r.DATA_CADASTRO >= '1900-01-01', DATE(r.DATA_CADASTRO), NULL)" },
		data_recadastro: { rotulo: 'Última alteração', grupo: 'Regra', tipo: 'data', sql: "IF(r.DATA_RECADASTRO >= '1900-01-01', DATE(r.DATA_RECADASTRO), NULL)" },
	};
}

/** Opções das listas do filtro avançado. `empresas` = [{ valor, texto }] do banco. */
function opcoesFiltro(empresas = []) {
	const ufs = t.UFS.map((u) => ({ valor: u, texto: u === 'EX' ? 'EX (exterior)' : u }));
	return {
		empresa: empresas, cst: t.CSTS.map(([valor]) => ({ valor, texto: t.rotuloCst(valor) })), uf_origem: ufs, uf_destino: ufs, contribuinte: opcoes(t.CONTRIBUINTE),
	};
}

/* Colunas da grid: as padrão trazem as do desktop (código, descrição, alíquota, incidência, empresa e datas) com o CST, as UFs e o uso. */
function colunas() {
	return {
		codigo: { rotulo: 'Cód.', grupo: 'Regra', tipo: 'numero', padrao: true, dado: 'codigo', ordem: 'codigo' },
		descricao: { rotulo: 'Descrição', grupo: 'Regra', tipo: 'regra', padrao: true, fixa: true, dado: 'descricao', ordem: 'descricao' },
		icms: { rotulo: 'CST / ICMS', grupo: 'ICMS', tipo: 'icms', padrao: true, dado: 'icms', ordem: 'aliquota' },
		prestacao: { rotulo: 'Início → fim da prestação', grupo: 'Prestação', tipo: 'prestacao', padrao: true, dado: 'prestacao' },
		contribuinte: { rotulo: 'Destinatário contribuinte', grupo: 'Prestação', tipo: 'texto', padrao: true, dado: 'texto_contribuinte', ordem: 'contribuinte' },
		empresa: { rotulo: 'Empresa', grupo: 'Regra', tipo: 'texto', padrao: true, dado: 'texto_empresa', ordem: 'empresa' },
		uso: { rotulo: 'Conhecimentos', grupo: 'Regra', tipo: 'uso', padrao: true, dado: 'uso' },
		beneficio: { rotulo: 'Benefício fiscal', grupo: 'ICMS', tipo: 'texto', sql: "COALESCE(r.CODIGO_BENEFICIO_FISCAL, '')" },
		data_cadastro: { rotulo: 'Cadastro', grupo: 'Regra', tipo: 'data', sql: "IF(r.DATA_CADASTRO >= '1900-01-01', DATE(r.DATA_CADASTRO), NULL)" },
		data_recadastro: { rotulo: 'Última alteração', grupo: 'Regra', tipo: 'data', sql: "IF(r.DATA_RECADASTRO >= '1900-01-01', DATE(r.DATA_RECADASTRO), NULL)" },
	};
}

// Cada ordenação é a lista de expressões (a direção pedida vale para todas)
const ORDENACOES = () => ({
	codigo: ['r.ID'], descricao: ['r.DESCRICAO'], aliquota: ['r.ALIQUOTA_ICMS', 'r.INCIDENCIA_ICMS'], empresa: ['r.EMPRESA_ID'],
	contribuinte: ["COALESCE(r.DESTINATARIO_CONTRIBUINTE, 'INDIFERENTE')"],
});

const ATALHOS = [
	{ nome: 'Usadas em conhecimentos', definicao: { op: 'E', itens: [{ campo: 'em_uso', operador: 'sim' }] } },
	{ nome: 'Sem uso', definicao: { op: 'E', itens: [{ campo: 'em_uso', operador: 'nao' }] } },
	{ nome: 'Simples Nacional', definicao: { op: 'E', itens: [{ campo: 'cst', operador: 'em', valor: ['SIMPLES NACIONAL'] }] } },
	{ nome: 'Isentas ou não tributadas (CST 40/41)', definicao: { op: 'E', itens: [{ campo: 'cst', operador: 'em', valor: ['40', '41'] }] } },
];

module.exports = { PRI, EM_USO, campos, opcoesFiltro, colunas, ORDENACOES, ATALHOS };
