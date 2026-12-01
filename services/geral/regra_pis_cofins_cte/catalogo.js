const bancoEmpresa = require('../../../utils/banco_empresa');
const t = require('./tabelas');

/*
 * Expressões SQL, filtro avançado e colunas da grid das regras de PIS/COFINS do CT-e. A listagem é SQL direto sobre
 * principal.regra_pis_cofins_cte (apelido "r"). Mantenha CAMPOS e COLUNAS alinhados.
 */

const PRI = () => bancoEmpresa.banco('principal');
const opcoes = (mapa) => Object.entries(mapa).map(([valor, texto]) => ({ valor, texto }));
const EM_USO = () => `(EXISTS (SELECT 1 FROM ${PRI()}.cad_cte c WHERE c.REGRA_PIS_COFINS_ID = r.ID))`;
const CHAVE = (c) => `${c.parte === 'emitente' ? 'emit' : 'dest'}_${c.campo}`;

function campos() {
	return {
		codigo: { rotulo: 'Código', grupo: 'Regra', tipo: 'numero', sql: 'r.ID' },
		descricao: { rotulo: 'Descrição', grupo: 'Regra', tipo: 'texto', sql: 'r.DESCRICAO' },
		empresa: { rotulo: 'Empresa', grupo: 'Regra', tipo: 'lista', sql: 'r.EMPRESA_EMITENTE_ID', ajuda: 'Regras de todas as empresas ou da empresa escolhida.', emLista: (v) => `(r.EMPRESA_EMITENTE_ID = 0 OR r.EMPRESA_EMITENTE_ID IN (${v}))` },
		em_uso: { rotulo: 'Usada em conhecimentos', grupo: 'Regra', tipo: 'sn', sql: `IF(${EM_USO()}, 'S', 'N')` },
		aliquota_pis: { rotulo: 'Alíquota do PIS', grupo: 'Alíquotas', tipo: 'numero', sql: 'r.ALIQUOTA_PIS' },
		aliquota_cofins: { rotulo: 'Alíquota da COFINS', grupo: 'Alíquotas', tipo: 'numero', sql: 'r.ALIQUOTA_COFINS' },
		uf_destino: {
			rotulo: 'UF de fim da prestação', grupo: 'Destinatário', tipo: 'lista', valorTexto: true, sql: 'r.ID',
			emLista: (v) => `EXISTS (SELECT 1 FROM ${PRI()}.regra_pis_cofins_cte_uf_destino u WHERE u.REGRA_PIS_COFINS_CTE_ID = r.ID AND u.UF IN (${v}))`,
		},
		...Object.fromEntries(t.CONDICOES.map((c) => [CHAVE(c), { rotulo: c.rotulo, grupo: c.parte === 'emitente' ? 'Emitente' : 'Destinatário', tipo: 'lista', valorTexto: true, sql: `r.${c.coluna}` }])),
	};
}

/** Opções das listas do filtro avançado. `empresas` = [{ valor, texto }] do banco. */
function opcoesFiltro(empresas = []) {
	return {
		empresa: empresas, uf_destino: t.UFS.map((u) => ({ valor: u, texto: u === 'EX' ? 'EX (exterior)' : u })),
		...Object.fromEntries(t.CONDICOES.map((c) => [CHAVE(c), opcoes(c.dominio)])),
	};
}

/* Colunas da grid: as padrão trazem as do desktop (código, descrição e alíquotas) com as condições, as UFs, a empresa e o uso. */
function colunas() {
	return {
		codigo: { rotulo: 'Cód.', grupo: 'Regra', tipo: 'numero', padrao: true, dado: 'codigo', ordem: 'codigo' },
		descricao: { rotulo: 'Descrição', grupo: 'Regra', tipo: 'regra', padrao: true, fixa: true, dado: 'descricao', ordem: 'descricao' },
		aliquotas: { rotulo: 'PIS / COFINS', grupo: 'Alíquotas', tipo: 'aliquotas', padrao: true, dado: 'aliquotas', ordem: 'aliquota_pis' },
		condicoes: { rotulo: 'Condições', grupo: 'Regra', tipo: 'condicoes', padrao: true, dado: 'condicoes' },
		ufs: { rotulo: 'UF de fim', grupo: 'Destinatário', tipo: 'texto', padrao: true, dado: 'texto_ufs' },
		empresa: { rotulo: 'Empresa', grupo: 'Regra', tipo: 'texto', padrao: true, dado: 'texto_empresa', ordem: 'empresa' },
		uso: { rotulo: 'Conhecimentos', grupo: 'Regra', tipo: 'uso', padrao: true, dado: 'uso' },
		emitente: { rotulo: 'Emitente', grupo: 'Emitente', tipo: 'texto', dado: 'texto_emitente' },
		destinatario: { rotulo: 'Destinatário', grupo: 'Destinatário', tipo: 'texto', dado: 'texto_destinatario' },
	};
}

// Cada ordenação é a lista de expressões (a direção pedida vale para todas)
const ORDENACOES = () => ({
	codigo: ['r.ID'], descricao: ['r.DESCRICAO'], aliquota_pis: ['r.ALIQUOTA_PIS', 'r.ALIQUOTA_COFINS'], empresa: ['r.EMPRESA_EMITENTE_ID'],
});

const ATALHOS = [
	{ nome: 'Usadas em conhecimentos', definicao: { op: 'E', itens: [{ campo: 'em_uso', operador: 'sim' }] } },
	{ nome: 'Sem uso', definicao: { op: 'E', itens: [{ campo: 'em_uso', operador: 'nao' }] } },
	{ nome: 'Destinatário pessoa física', definicao: { op: 'E', itens: [{ campo: 'dest_pessoa', operador: 'em', valor: ['FISICA'] }] } },
	{ nome: 'Emitente do Simples Nacional', definicao: { op: 'E', itens: [{ campo: 'emit_regime', operador: 'em', valor: ['SIMPLES_NACIONAL', 'SIMPLES'] }] } },
];

module.exports = { PRI, EM_USO, CHAVE, campos, opcoesFiltro, colunas, ORDENACOES, ATALHOS };
