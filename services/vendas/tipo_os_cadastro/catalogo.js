const bancoEmpresa = require('../../../utils/banco_empresa');

/*
 * Expressões SQL, filtro avançado e colunas da grid dos tipos de OS. A listagem é SQL direto sobre publico.tipos_os
 * (apelido "t"); as OS ficam em principal.cad_orca (TIPO_OS).
 */

const PUB = () => bancoEmpresa.banco('publico');
const PRI = () => bancoEmpresa.banco('principal');
const QTD_OS = () => `(SELECT COUNT(*) FROM ${PRI()}.cad_orca o WHERE o.TIPO_OS = t.CODIGO)`;
const QTD_STATUS = () => `(SELECT COUNT(*) FROM ${PUB()}.status_tipo_os s WHERE s.TIPO_OS = t.CODIGO)`;

function campos() {
	return {
		codigo: { rotulo: 'Código', grupo: 'Tipo de OS', tipo: 'numero', sql: 't.CODIGO' },
		descricao: { rotulo: 'Descrição', grupo: 'Tipo de OS', tipo: 'texto', sql: 't.DESCRICAO' },
		exigir_laudo: { rotulo: 'Exige laudo', grupo: 'Tipo de OS', tipo: 'sn', sql: "IF(t.EXIGIR_LAUDO = 'S', 'S', 'N')" },
		exigir_status: { rotulo: 'Exige status', grupo: 'Tipo de OS', tipo: 'sn', sql: "IF(t.EXIGIR_STATUS = 'S', 'S', 'N')" },
		qtd_os: { rotulo: 'Quantidade de OS', grupo: 'Uso', tipo: 'numero', sql: QTD_OS() },
		em_uso: { rotulo: 'Usado em OS', grupo: 'Uso', tipo: 'sn', sql: `IF(EXISTS (SELECT 1 FROM ${PRI()}.cad_orca o WHERE o.TIPO_OS = t.CODIGO), 'S', 'N')` },
		status: {
			rotulo: 'Tem o status na lista', grupo: 'Status', tipo: 'lista', sql: 't.CODIGO', busca: { endpoint: '/tipo_os_cadastro/status', titulo: 'Selecionar status' },
			emLista: (v) => `EXISTS (SELECT 1 FROM ${PUB()}.status_tipo_os s WHERE s.TIPO_OS = t.CODIGO AND s.STATUS IN (${v}))`,
		},
	};
}

function colunas() {
	return {
		codigo: { rotulo: 'Cód.', grupo: 'Tipo de OS', tipo: 'numero', padrao: true, dado: 'codigo', ordem: 'codigo' },
		descricao: { rotulo: 'Descrição', grupo: 'Tipo de OS', tipo: 'tipo_os', padrao: true, fixa: true, dado: 'descricao', ordem: 'descricao' },
		exigencias: { rotulo: 'Exige', grupo: 'Tipo de OS', tipo: 'exigencias', padrao: true, dado: 'exigencias' },
		qtd_status: { rotulo: 'Status na lista', grupo: 'Status', tipo: 'numero', sql: QTD_STATUS() },
		qtd_os: { rotulo: 'OS', grupo: 'Uso', tipo: 'numero', padrao: true, sql: QTD_OS(), ordem: 'qtd_os' },
	};
}

const ORDENACOES = () => ({ codigo: 't.CODIGO', descricao: 't.DESCRICAO', qtd_os: QTD_OS() });

const ATALHOS = [
	{ nome: 'Sem OS', definicao: { op: 'E', itens: [{ campo: 'em_uso', operador: 'nao' }] } },
	{ nome: 'Exigem laudo ou status', definicao: { op: 'OU', itens: [{ campo: 'exigir_laudo', operador: 'sim' }, { campo: 'exigir_status', operador: 'sim' }] } },
];

module.exports = { PUB, PRI, QTD_OS, QTD_STATUS, campos, colunas, ORDENACOES, ATALHOS };
