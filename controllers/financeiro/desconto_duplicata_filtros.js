const { catalogoPublico } = require('../../utils/filtro_avancado');

/*
 * Filtro avançado e colunas da grid de Financeiro > Descontos de duplicatas
 * (services/financeiro/desconto_duplicata/consulta.js: SQL sobre desc_duplic "D" com ct_mvto "M", cad_forn "F" e empresas "E").
 * Mantenha CAMPOS e COLUNAS alinhados ao incluir campos.
 */

// Totais dos títulos do desconto (sai_duplic pelo índice COD_DESC)
const TOTAL_DUPLICATAS = (fin) => `(SELECT IFNULL(SUM(R.VALOR), 0) FROM ${fin}.sai_duplic S JOIN ${fin}.ct_receb R ON R.CODIGO = S.COD_DUPLIC WHERE S.COD_DESC = D.CODIGO)`;
const TOTAL_JUROS = (fin) => `(SELECT IFNULL(SUM(S.VALOR_JUROS), 0) FROM ${fin}.sai_duplic S WHERE S.COD_DESC = D.CODIGO)`;
const QTD_TITULOS = (fin) => `(SELECT COUNT(*) FROM ${fin}.sai_duplic S WHERE S.COD_DESC = D.CODIGO)`;
const QTD_CANCELADOS = (fin) => `(SELECT COUNT(*) FROM ${fin}.sai_duplic S WHERE S.COD_DESC = D.CODIGO AND S.DATA_CANCEL > '1900-01-01')`;

/** Campos do filtro avançado (fin = nome do banco financeiro). */
function campos(fin = '`financeiro`') {
	return {
		situacao: { rotulo: 'Situação', grupo: 'Desconto', tipo: 'lista', valorTexto: true, sql: 'D.SITUACAO' },
		data_cadastro: { rotulo: 'Data de cadastro', grupo: 'Desconto', tipo: 'data', sql: 'D.DATA_CADASTRO' },
		data_desconto: { rotulo: 'Data do desconto', grupo: 'Desconto', tipo: 'data', sql: 'D.DATA_DESCONTO' },
		data_efetivacao: { rotulo: 'Data da efetivação', grupo: 'Desconto', tipo: 'data', sql: 'D.DATA_EFETIVACAO' },
		historico: { rotulo: 'Histórico', grupo: 'Desconto', tipo: 'texto', sql: 'D.HISTORICO' },
		conta: { rotulo: 'Conta (código)', grupo: 'Conta', tipo: 'numero', sql: 'D.CONTA' },
		conta_nome: { rotulo: 'Nome da conta', grupo: 'Conta', tipo: 'texto', sql: 'M.NOME' },
		fornecedor: { rotulo: 'Fornecedor (código)', grupo: 'Fornecedor', tipo: 'numero', sql: 'D.FORNECEDOR' },
		fornecedor_nome: { rotulo: 'Fornecedor', grupo: 'Fornecedor', tipo: 'texto', sql: 'F.RAZAO_SOCIAL' },
		empresa: { rotulo: 'Empresa (código)', grupo: 'Desconto', tipo: 'numero', sql: 'D.FILIAL' },
		valor_duplicatas: { rotulo: 'Valor das duplicatas', grupo: 'Valores', tipo: 'numero', sql: TOTAL_DUPLICATAS(fin) },
		valor_juros: { rotulo: 'Valor dos juros', grupo: 'Valores', tipo: 'numero', sql: TOTAL_JUROS(fin) },
		valor_dinheiro: { rotulo: 'Valor em dinheiro', grupo: 'Valores', tipo: 'numero', sql: 'D.VALOR_DINHEIRO' },
		valor_iof: { rotulo: 'Valor de IOF', grupo: 'Valores', tipo: 'numero', sql: 'D.VALOR_IOF' },
		valor_contrato: { rotulo: 'Valor do contrato', grupo: 'Valores', tipo: 'numero', sql: 'D.VALOR_CONTRATO' },
		valor_documento: { rotulo: 'Valor do documento', grupo: 'Valores', tipo: 'numero', sql: 'D.VALOR_DOCUMENTO' },
		titulos: { rotulo: 'Quantidade de títulos', grupo: 'Títulos', tipo: 'numero', sql: QTD_TITULOS(fin) },
		cancelados: { rotulo: 'Títulos com o desconto cancelado', grupo: 'Títulos', tipo: 'numero', sql: QTD_CANCELADOS(fin) },
		codigo: { rotulo: 'Código', grupo: 'Desconto', tipo: 'numero', sql: 'D.CODIGO' },
	};
}

/* Colunas da grid. Tipos próprios (desenhados no front): situacao, fornecedor e conta. */
function colunas(fin = '`financeiro`') {
	return {
		codigo: { rotulo: 'Cód.', grupo: 'Desconto', tipo: 'codigo', padrao: true, dado: 'codigo', ordem: 'codigo' },
		situacao: { rotulo: 'Situação', grupo: 'Desconto', tipo: 'situacao', fixa: true, padrao: true, dado: 'situacao_descricao', ordem: 'situacao' },
		data_desconto: { rotulo: 'Desconto', grupo: 'Desconto', tipo: 'data', padrao: true, dado: 'data_desconto', ordem: 'data_desconto' },
		data_efetivacao: { rotulo: 'Efetivação', grupo: 'Desconto', tipo: 'data', padrao: true, dado: 'data_efetivacao', ordem: 'data_efetivacao' },
		conta: { rotulo: 'Conta', grupo: 'Conta', tipo: 'conta', padrao: true, dado: 'conta_nome', ordem: 'conta' },
		fornecedor: { rotulo: 'Fornecedor', grupo: 'Fornecedor', tipo: 'fornecedor', padrao: true, dado: 'fornecedor_nome', ordem: 'fornecedor' },
		valor_duplicatas: { rotulo: 'Duplicatas', grupo: 'Valores', tipo: 'moeda', padrao: true, dado: 'valor_duplicatas', ordem: 'valor_duplicatas' },
		encargos: { rotulo: 'Juros e encargos', grupo: 'Valores', tipo: 'moeda', padrao: true, dado: 'encargos', ordem: 'encargos' },
		valor_dinheiro: { rotulo: 'Dinheiro', grupo: 'Valores', tipo: 'moeda', padrao: true, dado: 'valor_dinheiro', ordem: 'valor_dinheiro' },
		titulos: { rotulo: 'Títulos', grupo: 'Títulos', tipo: 'numero', dado: 'titulos', ordem: 'titulos' },
		data_cadastro: { rotulo: 'Cadastro', grupo: 'Desconto', tipo: 'data', dado: 'data_cadastro', ordem: 'data_cadastro' },
		empresa: { rotulo: 'Empresa', grupo: 'Desconto', tipo: 'texto', dado: 'empresa_nome', ordem: 'empresa' },
		historico: { rotulo: 'Histórico', grupo: 'Desconto', tipo: 'texto', dado: 'historico', ordem: 'historico' },
		valor_juros: { rotulo: 'Juros', grupo: 'Valores', tipo: 'moeda', dado: 'valor_juros' },
		valor_iof: { rotulo: 'IOF', grupo: 'Valores', tipo: 'moeda', dado: 'valor_iof' },
		valor_contrato: { rotulo: 'Contrato', grupo: 'Valores', tipo: 'moeda', dado: 'valor_contrato' },
		valor_documento: { rotulo: 'Documento', grupo: 'Valores', tipo: 'moeda', dado: 'valor_documento' },
		cancelados: { rotulo: 'Cancelados', grupo: 'Títulos', tipo: 'numero', sql: QTD_CANCELADOS(fin) },
	};
}

const ATALHOS = [
	{ nome: 'Abertos (ainda não efetuados)', definicao: { op: 'E', itens: [{ campo: 'situacao', operador: 'em', valor: ['A'] }] } },
	{ nome: 'Com títulos de desconto cancelado', definicao: { op: 'E', itens: [{ campo: 'cancelados', operador: 'maior', valor: 0 }] } },
	{ nome: 'Efetuados nos últimos 30 dias', definicao: { op: 'E', itens: [{ campo: 'data_efetivacao', operador: 'ultimos_dias', valor: 30 }] } },
];

async function permitido() {
	return () => true;
}

/** GET /desconto_duplicata/filtros */
async function catalogo(req, res) {
	try {
		const opcoes = { situacao: [{ valor: 'A', texto: 'Aberto' }, { valor: 'D', texto: 'Descontado' }] };
		const lista = catalogoPublico(campos(), await permitido(req)).map((c) => (opcoes[c.campo] ? { ...c, opcoes: opcoes[c.campo] } : c));
		res.json({ campos: lista, atalhos: ATALHOS });
	} catch (erro) {
		console.error('Erro ao montar o catálogo de filtros de descontos de duplicatas:', erro);
		res.status(500).json({ message: 'Erro ao carregar os filtros avançados.' });
	}
}

module.exports = { TOTAL_DUPLICATAS, TOTAL_JUROS, QTD_TITULOS, QTD_CANCELADOS, campos, colunas, permitido, catalogo };
