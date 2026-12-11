const { catalogoPublico } = require('../../utils/filtro_avancado');
const loteFiltros = require('./lote_filtros');

/*
 * Filtro avançado e colunas da grid de Contábil > Lançamentos contábeis (controllers/contabil/lancamento.js), a consulta
 * por lançamento (SAX desktop: CONTABIL/forms_consulta/u_consultaMvtoContabil.pas).
 * A listagem usa principal.contabil_lote_mvto com o apelido "m" (um lançamento: conta a débito e a crédito na mesma
 * linha, valor, histórico padrão, complemento e, nos lotes da integração, o título do pagar/receber, a baixa e o
 * documento), o lote em contabil_lote ("lo") e a empresa em principal.empresas ("e"). Mantenha CAMPOS e COLUNAS
 * alinhados ao incluir campos no cadastro.
 */

const { MESES, ORIGENS, dataSql } = loteFiltros;
const SITUACOES = { A: 'Aberto', E: 'Encerrado' };
// TIPO_LANCAMENTO do lançamento (o desktop grava D nos digitados e E no encerramento da competência)
const TIPOS = { D: 'Manual', P: 'Pagar', R: 'Receber', A: 'Administração', L: 'Locação', F: 'Faturamento', E: 'Encerramento' };

const SQL = {
	EMPRESA: loteFiltros.SQL.EMPRESA,
	// Encerrado: o lançamento, o lote ou algum lançamento do lote (o lote inteiro fica bloqueado, como no Lote de lançamentos)
	SITUACAO: "IF(m.STATUS = 'E' OR lo.STATUS = 'E', 'E', 'A')",
	ORIGEM: loteFiltros.SQL.ORIGEM,
	// Competência encerrada da empresa: a do lançamento ou a do lote (podem ser diferentes nos lotes antigos)
	COMPETENCIA_ENCERRADA: `IF(EXISTS (SELECT 1 FROM contabil_competencia cc WHERE cc.FILIAL = lo.FILIAL AND cc.STATUS = 'E'
		AND ((cc.EXERCICIO = m.EXERCICIO AND cc.COMPETENCIA = m.COMPETENCIA) OR (cc.EXERCICIO = lo.EXERCICIO AND cc.COMPETENCIA = lo.COMPETENCIA))), 'S', 'N')`,
	EXPORTADO: "IF(m.LOTE_EXPORTACAO > 0, 'S', 'N')",
	TOTAL_LOTE: '(SELECT COALESCE(SUM(x.VALOR), 0) FROM contabil_lote_mvto x WHERE x.LIG_ID_LOTE = lo.ID_LOTE)',
	LANCAMENTOS_LOTE: '(SELECT COUNT(*) FROM contabil_lote_mvto x WHERE x.LIG_ID_LOTE = lo.ID_LOTE)',
	TEM_DOCUMENTO: "IF(TRIM(m.DOCUMENTO) <> '', 'S', 'N')",
};

const BUSCA_CONTA = { endpoint: '/plano_financeiro/', titulo: 'Selecionar conta' };

/** Campos do filtro avançado. */
function campos() {
	return {
		codigo: { rotulo: 'Número do lançamento', grupo: 'Identificação', tipo: 'numero', sql: 'm.ID_MVTO' },
		lote: { rotulo: 'Número do lote', grupo: 'Identificação', tipo: 'numero', sql: 'm.LIG_ID_LOTE' },
		complemento: { rotulo: 'Histórico do lançamento (complemento)', grupo: 'Identificação', tipo: 'texto', sql: 'm.HISTORICO' },
		lote_historico: { rotulo: 'Histórico do lote', grupo: 'Identificação', tipo: 'texto', sql: 'lo.HISTORICO' },
		filial: { rotulo: 'Empresa', grupo: 'Identificação', tipo: 'lista', sql: 'lo.FILIAL' },
		situacao: { rotulo: 'Situação', grupo: 'Situação', tipo: 'lista', valorTexto: true, sql: SQL.SITUACAO },
		competencia_encerrada: { rotulo: 'Competência encerrada', grupo: 'Situação', tipo: 'sn', sql: SQL.COMPETENCIA_ENCERRADA },
		origem: { rotulo: 'Origem do lote', grupo: 'Situação', tipo: 'lista', valorTexto: true, sql: SQL.ORIGEM },
		tipo: { rotulo: 'Tipo do lançamento', grupo: 'Situação', tipo: 'lista', valorTexto: true, sql: "IFNULL(m.TIPO_LANCAMENTO, 'D')" },
		exercicio: { rotulo: 'Ano da competência', grupo: 'Período', tipo: 'numero', sql: 'm.EXERCICIO' },
		mes: { rotulo: 'Mês da competência', grupo: 'Período', tipo: 'lista', sql: 'm.COMPETENCIA' },
		data_lancamento: { rotulo: 'Data do lançamento', grupo: 'Período', tipo: 'data', sql: 'lo.DATA_LANCAMENTO' },
		data_alteracao: { rotulo: 'Data da última alteração do lote', grupo: 'Período', tipo: 'data', sql: 'lo.DATA_ALTERACAO' },
		valor: { rotulo: 'Valor', grupo: 'Valores', tipo: 'numero', sql: 'm.VALOR' },
		total_lote: { rotulo: 'Total do lote', grupo: 'Valores', tipo: 'numero', sql: SQL.TOTAL_LOTE },
		conta: {
			rotulo: 'Conta (a débito ou a crédito)', grupo: 'Contas', tipo: 'lista', sql: 'm.LIG_ID_DEBITO',
			emLista: (valores) => `(m.LIG_ID_DEBITO IN (${valores}) OR m.LIG_ID_CREDITO IN (${valores}))`,
			semValor: '(IFNULL(m.LIG_ID_DEBITO, 0) = 0 OR IFNULL(m.LIG_ID_CREDITO, 0) = 0)',
			busca: BUSCA_CONTA,
		},
		conta_debito: { rotulo: 'Conta a débito', grupo: 'Contas', tipo: 'lista', sql: 'm.LIG_ID_DEBITO', busca: BUSCA_CONTA },
		conta_credito: { rotulo: 'Conta a crédito', grupo: 'Contas', tipo: 'lista', sql: 'm.LIG_ID_CREDITO', busca: BUSCA_CONTA },
		historico_padrao: {
			rotulo: 'Histórico padrão', grupo: 'Contas', tipo: 'lista', sql: 'm.LIG_ID_HISTORICO',
			busca: { endpoint: '/contas_movimento/busca/historico_contabil', titulo: 'Selecionar histórico' },
		},
		titulo: {
			rotulo: 'Título (código no contas a pagar ou a receber)', grupo: 'Integração', tipo: 'numero', sql: 'm.CHAVE_MVTO',
			ajuda: 'Use junto com o tipo do lançamento (Pagar ou Receber): o mesmo código pode existir nos dois.',
		},
		cod_baixa: { rotulo: 'Código da baixa', grupo: 'Integração', tipo: 'numero', sql: 'm.COD_BAIXA' },
		documento: { rotulo: 'Documento do título', grupo: 'Integração', tipo: 'texto', sql: 'm.DOCUMENTO' },
		tem_documento: { rotulo: 'Com documento do título', grupo: 'Integração', tipo: 'sn', sql: SQL.TEM_DOCUMENTO },
		servico: { rotulo: 'Serviço (código)', grupo: 'Integração', tipo: 'numero', sql: 'm.LIG_ID_SERVICO' },
		exportado: { rotulo: 'Exportado para a contabilidade', grupo: 'Integração', tipo: 'sn', sql: SQL.EXPORTADO },
		lote_exportacao: { rotulo: 'Lote de exportação', grupo: 'Integração', tipo: 'numero', sql: 'm.LOTE_EXPORTACAO' },
	};
}

/*
 * Colunas da grid. Tipos próprios da tela (desenhados no front): lancamento (histórico em destaque e o número),
 * periodo (competência mês/ano), empresa, conta (código contábil e nome), lote (número e origem), titulo (título do
 * pagar/receber) e situacao (selo do lançamento e da competência). Os demais usam o desenho padrão do tipo.
 */
function colunas() {
	return {
		lancamento: { rotulo: 'Lançamento', grupo: 'Identificação', tipo: 'lancamento', fixa: true, padrao: true, dado: 'complemento', ordem: 'codigo' },
		data_lancamento: { rotulo: 'Data', grupo: 'Período', tipo: 'data', padrao: true, dado: 'data_lancamento', ordem: 'data_lancamento' },
		periodo: { rotulo: 'Competência', grupo: 'Período', tipo: 'periodo', padrao: true, dado: 'competencia', ordem: 'periodo' },
		empresa: { rotulo: 'Empresa', grupo: 'Identificação', tipo: 'empresa', padrao: true, dado: 'empresa_nome', ordem: 'empresa' },
		debito: { rotulo: 'Débito', grupo: 'Contas', tipo: 'conta', padrao: true, dado: 'conta_debito', ordem: 'debito' },
		credito: { rotulo: 'Crédito', grupo: 'Contas', tipo: 'conta', padrao: true, dado: 'conta_credito', ordem: 'credito' },
		valor: { rotulo: 'Valor', grupo: 'Valores', tipo: 'moeda', padrao: true, dado: 'valor', ordem: 'valor' },
		lote: { rotulo: 'Lote', grupo: 'Identificação', tipo: 'lote', padrao: true, dado: 'lote', ordem: 'lote' },
		situacao: { rotulo: 'Situação', grupo: 'Situação', tipo: 'situacao', padrao: true, dado: 'situacao', ordem: 'situacao' },
		historico_padrao: { rotulo: 'Histórico padrão', grupo: 'Contas', tipo: 'texto', dado: 'historico_nome' },
		titulo: { rotulo: 'Título (pagar/receber)', grupo: 'Integração', tipo: 'titulo', dado: 'titulo', ordem: 'titulo' },
		documento: { rotulo: 'Documento', grupo: 'Integração', tipo: 'texto', dado: 'documento' },
		cod_baixa: { rotulo: 'Código da baixa', grupo: 'Integração', tipo: 'codigo', dado: 'cod_baixa' },
		tipo: { rotulo: 'Tipo do lançamento', grupo: 'Situação', tipo: 'texto', dado: 'tipo_nome' },
		origem: { rotulo: 'Origem do lote', grupo: 'Situação', tipo: 'texto', dado: 'origem_nome', ordem: 'origem' },
		codigo: { rotulo: 'Nº do lançamento', grupo: 'Identificação', tipo: 'codigo', dado: 'codigo', ordem: 'codigo' },
		lote_historico: { rotulo: 'Histórico do lote', grupo: 'Identificação', tipo: 'texto', dado: 'lote_historico' },
		total_lote: { rotulo: 'Total do lote', grupo: 'Valores', tipo: 'moeda', sql: SQL.TOTAL_LOTE },
		lancamentos_lote: { rotulo: 'Lançamentos no lote', grupo: 'Valores', tipo: 'contagem', sql: SQL.LANCAMENTOS_LOTE },
		servico: { rotulo: 'Serviço', grupo: 'Integração', tipo: 'codigo', dado: 'servico' },
		exportado: { rotulo: 'Exportado', grupo: 'Integração', tipo: 'sn', dado: 'exportado' },
		lote_exportacao: { rotulo: 'Lote de exportação', grupo: 'Integração', tipo: 'codigo', dado: 'lote_exportacao' },
	};
}

// Filtros prontos
const ATALHOS = [
	{ nome: 'Lançamentos de lotes manuais', definicao: { op: 'E', itens: [{ campo: 'origem', operador: 'em', valor: ['M'] }] } },
	{ nome: 'Lançamentos da integração (pagar, receber e arquivo retorno)', definicao: { op: 'E', itens: [{ campo: 'origem', operador: 'nao_em', valor: ['M'] }] } },
	{ nome: 'Abertos em competência aberta', definicao: { op: 'E', itens: [{ campo: 'situacao', operador: 'em', valor: ['A'] }, { campo: 'competencia_encerrada', operador: 'nao' }] } },
	{ nome: 'Pendentes de exportação', definicao: { op: 'E', itens: [{ campo: 'exportado', operador: 'nao' }] } },
	{ nome: 'Sem histórico padrão', definicao: { op: 'E', itens: [{ campo: 'historico_padrao', operador: 'vazio' }] } },
];

/** Todos os campos valem para quem consulta a tela. */
async function permitido() {
	return () => true;
}

/** GET /contabil_lancamento/filtros — campos, operadores, opções das listas e filtros prontos. */
async function catalogo(req, res) {
	try {
		const opcoes = {
			filial: await loteFiltros.empresas(req),
			mes: MESES.map((texto, i) => ({ valor: i + 1, texto })),
			situacao: Object.entries(SITUACOES).map(([valor, texto]) => ({ valor, texto })),
			origem: Object.entries(ORIGENS).map(([valor, texto]) => ({ valor, texto })),
			tipo: Object.entries(TIPOS).map(([valor, texto]) => ({ valor, texto })),
		};
		const lista = catalogoPublico(campos(), await permitido(req))
			.map((c) => (opcoes[c.campo] ? { ...c, opcoes: opcoes[c.campo] } : c));
		res.json({ campos: lista, atalhos: ATALHOS });
	} catch (erro) {
		console.error('Erro ao montar o catálogo de filtros dos lançamentos contábeis:', erro);
		res.status(500).json({ message: 'Erro ao carregar os filtros avançados.' });
	}
}

module.exports = { MESES, SITUACOES, ORIGENS, TIPOS, SQL, campos, colunas, permitido, catalogo, empresas: loteFiltros.empresas, dataSql };
