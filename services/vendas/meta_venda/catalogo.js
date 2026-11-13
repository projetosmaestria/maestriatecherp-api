const bancoEmpresa = require('../../../utils/banco_empresa');

/*
 * Expressões SQL, filtro avançado e colunas da grid das metas de vendas. A listagem é SQL direto sobre
 * principal.metas (apelido "m"). Mantenha CAMPOS e COLUNAS alinhados.
 */

const PRI = () => bancoEmpresa.banco('principal');
const PUB = () => bancoEmpresa.banco('publico');
const TOTAL_VENDEDORES = () => `(SELECT COALESCE(SUM(v.VALOR_META), 0) FROM ${PRI()}.metas_vendedor v WHERE v.LIG_ID_META = m.ID_META)`;
const TOTAL_DEPARTAMENTOS = () => `(SELECT COALESCE(SUM(d.VALOR_META), 0) FROM ${PRI()}.metas_departamento d WHERE d.LIG_ID_META = m.ID_META)`;
const QTD = (tabela) => `(SELECT COUNT(*) FROM ${PRI()}.${tabela} x WHERE x.LIG_ID_META = m.ID_META)`;
// Período: 'A' atual (vigente hoje), 'F' futuro, 'E' encerrado
const SITUACAO_PERIODO = "(CASE WHEN m.DATA_FINAL < CURDATE() THEN 'E' WHEN m.DATA_INICIAL > CURDATE() THEN 'F' ELSE 'A' END)";

function campos() {
	return {
		codigo: { rotulo: 'Código', grupo: 'Meta', tipo: 'numero', sql: 'm.ID_META' },
		descricao: { rotulo: 'Descrição', grupo: 'Meta', tipo: 'texto', sql: 'm.DESCRICAO' },
		ativo: { rotulo: 'Ativa', grupo: 'Meta', tipo: 'sn', sql: "IF(m.ATIVO = 'N', 'N', 'S')" },
		periodo: { rotulo: 'Período', grupo: 'Período', tipo: 'lista', valorTexto: true, sql: SITUACAO_PERIODO, ajuda: 'Atual = vigente hoje.' },
		data_inicial: { rotulo: 'Data inicial', grupo: 'Período', tipo: 'data', sql: 'm.DATA_INICIAL' },
		data_final: { rotulo: 'Data final', grupo: 'Período', tipo: 'data', sql: 'm.DATA_FINAL' },
		filial: { rotulo: 'Empresa', grupo: 'Meta', tipo: 'lista', sql: 'm.LIG_ID_FILIAL', ajuda: 'Metas de todas as empresas ou da empresa escolhida.', emLista: (v) => `(m.LIG_ID_FILIAL = 0 OR m.LIG_ID_FILIAL IN (${v}))` },
		vendedor: {
			rotulo: 'Tem meta para o vendedor', grupo: 'Metas', tipo: 'lista', sql: 'm.ID_META', busca: { endpoint: '/colaborador/', titulo: 'Selecionar vendedor' },
			emLista: (v) => `EXISTS (SELECT 1 FROM ${PRI()}.metas_vendedor v WHERE v.LIG_ID_META = m.ID_META AND v.LIG_ID_VENDEDOR IN (${v}))`,
		},
		total_vendedores: { rotulo: 'Total dos vendedores (R$)', grupo: 'Metas', tipo: 'numero', sql: TOTAL_VENDEDORES() },
		total_departamentos: { rotulo: 'Total dos departamentos (R$)', grupo: 'Metas', tipo: 'numero', sql: TOTAL_DEPARTAMENTOS() },
		com_transacoes: { rotulo: 'Só transações escolhidas', grupo: 'Metas', tipo: 'sn', sql: `IF(${QTD('metas_transacao')} > 0, 'S', 'N')`, ajuda: 'Não = conta todas as transações.' },
		considerar_impostos: { rotulo: 'Considera impostos', grupo: 'Cálculo', tipo: 'sn', sql: "IF(m.CONSIDERAR_IMPOSTOS = 'N', 'N', 'S')" },
		considerar_devolucoes: { rotulo: 'Considera devoluções', grupo: 'Cálculo', tipo: 'sn', sql: "IF(m.CONSIDERAR_DEVOLUCOES = 'N', 'N', 'S')" },
		considerar_fretes: { rotulo: 'Considera fretes', grupo: 'Cálculo', tipo: 'sn', sql: "IF(m.CONSIDERAR_FRETES = 'S', 'S', 'N')" },
	};
}

/** Opções das listas do filtro avançado. `empresas` = [{ valor, texto }] do banco. */
function opcoes(empresas = []) {
	return {
		periodo: [{ valor: 'A', texto: 'Atual (vigente hoje)' }, { valor: 'F', texto: 'Futuro' }, { valor: 'E', texto: 'Encerrado' }],
		filial: empresas,
	};
}

/*
 * Colunas da grid: as padrão reproduzem a grid do desktop (código, descrição, período, empresa, ativa) mais o total
 * das metas e o que entra no cálculo. Tipos próprios: meta, periodo, metas, calculo.
 */
function colunas() {
	return {
		codigo: { rotulo: 'Cód.', grupo: 'Meta', tipo: 'numero', padrao: true, dado: 'codigo', ordem: 'codigo' },
		descricao: { rotulo: 'Descrição', grupo: 'Meta', tipo: 'meta', padrao: true, fixa: true, dado: 'descricao', ordem: 'descricao' },
		periodo: { rotulo: 'Período', grupo: 'Período', tipo: 'periodo', padrao: true, dado: 'periodo', ordem: 'periodo' },
		empresa: { rotulo: 'Empresa', grupo: 'Meta', tipo: 'texto', padrao: true, dado: 'texto_empresa', ordem: 'empresa' },
		metas: { rotulo: 'Metas', grupo: 'Metas', tipo: 'metas', padrao: true, dado: 'metas', ordem: 'total' },
		calculo: { rotulo: 'Considera', grupo: 'Cálculo', tipo: 'calculo', padrao: true, dado: 'calculo' },
		transacoes: { rotulo: 'Transações', grupo: 'Metas', tipo: 'numero', sql: QTD('metas_transacao') },
		data_cadastro: { rotulo: 'Cadastro', grupo: 'Meta', tipo: 'data', sql: "IF(m.DATA_CADASTRO > '1900-01-01', m.DATA_CADASTRO, NULL)" },
	};
}

// Cada ordenação é a lista de expressões (a direção pedida vale para todas). Padrão: as mais recentes primeiro, como no desktop
const ORDEM_PADRAO = 'm.ID_META DESC';
const ORDENACOES = () => ({
	codigo: ['m.ID_META'], descricao: ['m.DESCRICAO'], periodo: ['m.DATA_INICIAL', 'm.DATA_FINAL'], empresa: ['m.LIG_ID_FILIAL'],
	total: [`${TOTAL_VENDEDORES()} + ${TOTAL_DEPARTAMENTOS()}`],
});

const ATALHOS = [
	{ nome: 'Vigentes hoje', definicao: { op: 'E', itens: [{ campo: 'periodo', operador: 'em', valor: ['A'] }] } },
	{ nome: 'Futuras', definicao: { op: 'E', itens: [{ campo: 'periodo', operador: 'em', valor: ['F'] }] } },
	{ nome: 'Encerradas', definicao: { op: 'E', itens: [{ campo: 'periodo', operador: 'em', valor: ['E'] }] } },
	{ nome: 'Só com transações escolhidas', definicao: { op: 'E', itens: [{ campo: 'com_transacoes', operador: 'sim' }] } },
];

module.exports = { PRI, PUB, TOTAL_VENDEDORES, TOTAL_DEPARTAMENTOS, QTD, SITUACAO_PERIODO, campos, opcoes, colunas, ORDEM_PADRAO, ORDENACOES, ATALHOS };
