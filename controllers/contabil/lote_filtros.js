const { catalogoPublico } = require('../../utils/filtro_avancado');
const competenciaFiltros = require('./competencia_filtros');

/*
 * Filtro avançado e colunas da grid de Contábil > Lote de lançamentos (controllers/contabil/lote.js).
 * A listagem usa principal.contabil_lote com o apelido "lo", a empresa em principal.empresas ("e") e os lançamentos em
 * contabil_lote_mvto (subconsultas por lote: cada lançamento tem conta a débito e a crédito, valor, histórico padrão,
 * complemento e, nos lotes da integração, o título do pagar/receber e o documento). Mantenha CAMPOS e COLUNAS
 * alinhados ao incluir campos no cadastro.
 */

const { MESES, dataSql } = competenciaFiltros;
const SITUACOES = { A: 'Aberto', E: 'Encerrado' };
// MODULO do lote (enum do banco: P, R, I, M); D (direto) aparece em rotinas antigas do desktop e vale como manual
const ORIGENS = { M: 'Manual', P: 'Pagar', R: 'Receber', I: 'Imobiliária (arquivo retorno)' };

const MVTO = 'FROM contabil_lote_mvto m WHERE m.LIG_ID_LOTE = lo.ID_LOTE';
const SQL = {
	EMPRESA: competenciaFiltros.SQL.EMPRESA,
	TOTAL: `(SELECT COALESCE(SUM(m.VALOR), 0) ${MVTO})`,
	LANCAMENTOS: `(SELECT COUNT(*) ${MVTO})`,
	MAIOR: `(SELECT MAX(m.VALOR) ${MVTO})`,
	MENOR: `(SELECT MIN(m.VALOR) ${MVTO})`,
	EXPORTADOS: `(SELECT COUNT(*) ${MVTO} AND m.LOTE_EXPORTACAO > 0)`,
	// Competência do lote encerrada: a da mesma empresa, ano e mês (LIG_ID_COMPETENCIA fica 0 nos lotes da integração)
	COMPETENCIA_ENCERRADA: "IF(EXISTS (SELECT 1 FROM contabil_competencia cc WHERE cc.FILIAL = lo.FILIAL AND cc.EXERCICIO = lo.EXERCICIO AND cc.COMPETENCIA = lo.COMPETENCIA AND cc.STATUS = 'E'), 'S', 'N')",
	TEM_DOCUMENTO: `IF(EXISTS (SELECT 1 ${MVTO} AND TRIM(m.DOCUMENTO) <> ''), 'S', 'N')`,
	RECALCULADO: "IF(lo.DATA_RECALCULO > '1900-01-01', 'S', 'N')",
	ORIGEM: "IF(lo.MODULO IN ('P', 'R', 'I'), lo.MODULO, 'M')",
};

/** Lista de contas (débito ou crédito) dos lançamentos. */
const contaEm = (coluna) => (valores) => `EXISTS (SELECT 1 ${MVTO} AND m.${coluna} IN (${valores}))`;

/** Campos do filtro avançado. */
function campos() {
	return {
		codigo: { rotulo: 'Número do lote', grupo: 'Identificação', tipo: 'numero', sql: 'lo.ID_LOTE' },
		historico: { rotulo: 'Histórico do lote', grupo: 'Identificação', tipo: 'texto', sql: 'lo.HISTORICO' },
		filial: { rotulo: 'Empresa', grupo: 'Identificação', tipo: 'lista', sql: 'lo.FILIAL' },
		situacao: { rotulo: 'Situação do lote', grupo: 'Situação', tipo: 'lista', valorTexto: true, sql: 'lo.STATUS' },
		competencia_encerrada: { rotulo: 'Competência encerrada', grupo: 'Situação', tipo: 'sn', sql: SQL.COMPETENCIA_ENCERRADA },
		origem: { rotulo: 'Origem', grupo: 'Situação', tipo: 'lista', valorTexto: true, sql: SQL.ORIGEM },
		recalculado: { rotulo: 'Recalculado', grupo: 'Situação', tipo: 'sn', sql: SQL.RECALCULADO },
		exercicio: { rotulo: 'Ano da competência', grupo: 'Período', tipo: 'numero', sql: 'lo.EXERCICIO' },
		mes: { rotulo: 'Mês da competência', grupo: 'Período', tipo: 'lista', sql: 'lo.COMPETENCIA' },
		data_lancamento: { rotulo: 'Data do lançamento', grupo: 'Período', tipo: 'data', sql: 'lo.DATA_LANCAMENTO' },
		data_cadastro: { rotulo: 'Data de cadastro', grupo: 'Período', tipo: 'data', sql: 'lo.DATA_CADASTRO' },
		data_alteracao: { rotulo: 'Data da última alteração', grupo: 'Período', tipo: 'data', sql: 'lo.DATA_ALTERACAO' },
		data_recalculo: { rotulo: 'Data do recálculo', grupo: 'Período', tipo: 'data', sql: 'lo.DATA_RECALCULO' },
		total: { rotulo: 'Total do lote', grupo: 'Valores', tipo: 'numero', sql: SQL.TOTAL },
		maior_valor: { rotulo: 'Maior lançamento', grupo: 'Valores', tipo: 'numero', sql: SQL.MAIOR },
		menor_valor: { rotulo: 'Menor lançamento', grupo: 'Valores', tipo: 'numero', sql: SQL.MENOR },
		lancamentos: { rotulo: 'Quantidade de lançamentos', grupo: 'Lançamentos', tipo: 'numero', sql: SQL.LANCAMENTOS },
		conta: {
			rotulo: 'Conta (a débito ou a crédito)', grupo: 'Lançamentos', tipo: 'lista', sql: 'lo.ID_LOTE',
			emLista: (valores) => `EXISTS (SELECT 1 ${MVTO} AND (m.LIG_ID_DEBITO IN (${valores}) OR m.LIG_ID_CREDITO IN (${valores})))`,
			busca: { endpoint: '/plano_financeiro/', titulo: 'Selecionar conta' },
		},
		conta_debito: { rotulo: 'Conta a débito', grupo: 'Lançamentos', tipo: 'lista', sql: 'lo.ID_LOTE', emLista: contaEm('LIG_ID_DEBITO'), busca: { endpoint: '/plano_financeiro/', titulo: 'Selecionar conta' } },
		conta_credito: { rotulo: 'Conta a crédito', grupo: 'Lançamentos', tipo: 'lista', sql: 'lo.ID_LOTE', emLista: contaEm('LIG_ID_CREDITO'), busca: { endpoint: '/plano_financeiro/', titulo: 'Selecionar conta' } },
		historico_padrao: {
			rotulo: 'Histórico padrão', grupo: 'Lançamentos', tipo: 'lista', sql: 'lo.ID_LOTE', emLista: contaEm('LIG_ID_HISTORICO'),
			busca: { endpoint: '/contas_movimento/busca/historico_contabil', titulo: 'Selecionar histórico' },
		},
		titulo: {
			rotulo: 'Título (código no contas a pagar ou a receber)', grupo: 'Integração', tipo: 'numero',
			sql: 'lo.LIG_ID_CHAVE', ajuda: 'O título principal do lote; na baixa de vários títulos, a busca rápida também acha os demais.',
		},
		cod_baixa: { rotulo: 'Código da baixa', grupo: 'Integração', tipo: 'numero', sql: 'lo.LIG_ID_CODBAIXA' },
		baixa_multipla: { rotulo: 'Baixa de vários títulos', grupo: 'Integração', tipo: 'sn', sql: "IF(lo.BAIXA_MULTIPLA = 'S', 'S', 'N')" },
		tem_documento: { rotulo: 'Com documento do título', grupo: 'Integração', tipo: 'sn', sql: SQL.TEM_DOCUMENTO },
		exportados: { rotulo: 'Lançamentos já exportados', grupo: 'Integração', tipo: 'numero', sql: SQL.EXPORTADOS },
	};
}

/*
 * Colunas da grid. Tipos próprios da tela (desenhados no front): lote (histórico em destaque e número), periodo
 * (competência mês/ano), empresa, contas (débito e crédito do lote ou "Diversos"), origem (manual ou integração com o
 * título) e situacao (selo do lote e da competência). Os demais usam o desenho padrão do tipo.
 */
function colunas() {
	return {
		lote: { rotulo: 'Lote', grupo: 'Identificação', tipo: 'lote', fixa: true, padrao: true, dado: 'historico', ordem: 'codigo' },
		periodo: { rotulo: 'Competência', grupo: 'Período', tipo: 'periodo', padrao: true, dado: 'competencia', ordem: 'periodo' },
		data_lancamento: { rotulo: 'Lançamento', grupo: 'Período', tipo: 'data', padrao: true, dado: 'data_lancamento', ordem: 'data_lancamento' },
		empresa: { rotulo: 'Empresa', grupo: 'Identificação', tipo: 'empresa', padrao: true, dado: 'empresa_nome', ordem: 'empresa' },
		contas: { rotulo: 'Contas (débito / crédito)', grupo: 'Lançamentos', tipo: 'contas', padrao: true, dado: 'conta_debito' },
		total: { rotulo: 'Total', grupo: 'Valores', tipo: 'moeda', padrao: true, dado: 'total', ordem: 'total' },
		origem: { rotulo: 'Origem', grupo: 'Situação', tipo: 'origem', padrao: true, dado: 'origem', ordem: 'origem' },
		situacao: { rotulo: 'Situação', grupo: 'Situação', tipo: 'situacao', padrao: true, dado: 'situacao', ordem: 'situacao' },
		lancamentos: { rotulo: 'Lançamentos', grupo: 'Lançamentos', tipo: 'contagem', sql: SQL.LANCAMENTOS },
		codigo: { rotulo: 'Nº do lote', grupo: 'Identificação', tipo: 'codigo', dado: 'codigo', ordem: 'codigo' },
		titulo: { rotulo: 'Título', grupo: 'Integração', tipo: 'codigo', dado: 'titulo', ordem: 'titulo' },
		cod_baixa: { rotulo: 'Código da baixa', grupo: 'Integração', tipo: 'codigo', dado: 'cod_baixa' },
		total_informado: { rotulo: 'Total informado no lote', grupo: 'Valores', tipo: 'moeda', dado: 'total_informado' },
		exportados: { rotulo: 'Exportados', grupo: 'Integração', tipo: 'contagem', sql: SQL.EXPORTADOS },
		data_cadastro: { rotulo: 'Cadastro', grupo: 'Período', tipo: 'data', dado: 'data_cadastro', ordem: 'data_cadastro' },
		data_alteracao: { rotulo: 'Última alteração', grupo: 'Período', tipo: 'data', dado: 'data_alteracao' },
		data_recalculo: { rotulo: 'Recálculo', grupo: 'Período', tipo: 'data', dado: 'data_recalculo' },
	};
}

// Filtros prontos
const ATALHOS = [
	{ nome: 'Lotes manuais', definicao: { op: 'E', itens: [{ campo: 'origem', operador: 'em', valor: ['M'] }] } },
	{ nome: 'Lotes da integração (pagar, receber e arquivo retorno)', definicao: { op: 'E', itens: [{ campo: 'origem', operador: 'nao_em', valor: ['M'] }] } },
	{ nome: 'Abertos em competência aberta', definicao: { op: 'E', itens: [{ campo: 'situacao', operador: 'em', valor: ['A'] }, { campo: 'competencia_encerrada', operador: 'nao' }] } },
	{ nome: 'Sem lançamentos', definicao: { op: 'E', itens: [{ campo: 'lancamentos', operador: 'igual', valor: 0 }] } },
	{ nome: 'Recalculados', definicao: { op: 'E', itens: [{ campo: 'recalculado', operador: 'sim' }] } },
];

/** Todos os campos valem para quem consulta a tela. */
async function permitido() {
	return () => true;
}

/** GET /contabil_lote/filtros — campos, operadores, opções das listas e filtros prontos. */
async function catalogo(req, res) {
	try {
		const opcoes = {
			filial: await competenciaFiltros.empresas(req),
			mes: MESES.map((texto, i) => ({ valor: i + 1, texto })),
			situacao: Object.entries(SITUACOES).map(([valor, texto]) => ({ valor, texto })),
			origem: Object.entries(ORIGENS).map(([valor, texto]) => ({ valor, texto })),
		};
		const lista = catalogoPublico(campos(), await permitido(req))
			.map((c) => (opcoes[c.campo] ? { ...c, opcoes: opcoes[c.campo] } : c));
		res.json({ campos: lista, atalhos: ATALHOS });
	} catch (erro) {
		console.error('Erro ao montar o catálogo de filtros dos lotes contábeis:', erro);
		res.status(500).json({ message: 'Erro ao carregar os filtros avançados.' });
	}
}

module.exports = { MESES, SITUACOES, ORIGENS, SQL, campos, colunas, permitido, catalogo, empresas: competenciaFiltros.empresas, dataSql };
