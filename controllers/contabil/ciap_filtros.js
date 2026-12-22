const bancoEmpresa = require('../../utils/banco_empresa');
const { catalogoPublico } = require('../../utils/filtro_avancado');
const competenciaFiltros = require('./competencia_filtros');
const { LIGACAO, USADA, COD_BEM } = require('../../services/sped_fiscal/blocoG');

/*
 * Filtro avançado e colunas da grid de Contábil e Escrita > SPED > CIAP (controllers/contabil/ciap.js). A listagem usa
 * sped_efd.prod_ciap com o apelido "b", a empresa (principal.empresas "e"), o produto (publico.cad_prod "p"), o
 * fornecedor (publico.cad_forn "f"), o plano financeiro ("pf"), o centro de custo ("cc") e a série ("s").
 * Mantenha CAMPOS e COLUNAS alinhados ao incluir campos no cadastro.
 */

const SPED = () => bancoEmpresa.banco('sped_efd');
const { dataSql } = competenciaFiltros;
const SITUACOES = { N: 'Sem crédito', P: 'Sem parcelas', A: 'Apropriando', E: 'Encerrado', B: 'Baixado' };

const parcela = (expr, cond = '') => `(SELECT ${expr} FROM ${SPED()}.mvto_ciap m WHERE ${LIGACAO} AND m.TIPO_MOV NOT IN ('BA', 'AT', 'PE', 'OT')${cond})`;
const BAIXA = () => `${SPED()}.mvto_ciap m WHERE ${LIGACAO} AND m.TIPO_MOV IN ('AT', 'PE', 'OT')`;
const SQL = {
	EMPRESA: "COALESCE(NULLIF(TRIM(e.NOME_FANTASIA), ''), NULLIF(TRIM(e.NOME_REDUZ), ''), NULLIF(TRIM(e.RAZAO_SOCIAL), ''))",
	PRODUTO: "TRIM(COALESCE(p.DESCRICAO, ''))",
	FORNECEDOR: "TRIM(COALESCE(f.RAZAO_SOCIAL, ''))",
	TOTAL: '(b.VALOR_ICMS_TOTAL + b.VALOR_DIFAL)',
	COD_BEM,
	GERADAS: () => parcela('COUNT(*)'),
	USADAS: () => parcela('COUNT(*)', ` AND ${USADA}`),
	APROPRIADO: () => parcela('COALESCE(SUM(m.VALOR_PARC_ICMS + m.VALOR_DIFAL), 0)', ` AND ${USADA}`),
	SITUACAO: () => `(CASE WHEN EXISTS (SELECT 1 FROM ${BAIXA()}) THEN 'B' WHEN b.CREDITAR_ICMS <> 'S' THEN 'N'
		WHEN ${parcela('COUNT(*)')} = 0 THEN 'P' WHEN ${parcela('MAX(m.DT_MOV)')} < DATE_FORMAT(CURDATE(), '%Y-%m-01') THEN 'E' ELSE 'A' END)`,
	DATA_BAIXA: () => `(SELECT ${dataSql('MAX(m.DT_MOV)')} FROM ${BAIXA()})`,
	ENTRADA: 'COALESCE(b.DATA_ENTRADA, b.DATA_EMISSAO)',
};
// Bem baixado: o crédito das parcelas retiradas se perde; o saldo é só o das parcelas que ficaram e ainda não foram entregues
SQL.A_USAR = () => parcela('COALESCE(SUM(m.VALOR_PARC_ICMS + m.VALOR_DIFAL), 0)', ` AND NOT (${USADA})`);
SQL.SALDO = () => `(CASE WHEN EXISTS (SELECT 1 FROM ${BAIXA()}) THEN ${SQL.A_USAR()} ELSE ${SQL.TOTAL} - ${SQL.APROPRIADO()} END)`;

/** Campos do filtro avançado (inclusive os que não aparecem na grid). */
function campos() {
	return {
		filial: { rotulo: 'Empresa', grupo: 'Bem', tipo: 'lista', sql: 'b.FILIAL' },
		produto: { rotulo: 'Código do produto', grupo: 'Bem', tipo: 'numero', sql: 'b.ID_PRODUTO' },
		produto_nome: { rotulo: 'Descrição do produto', grupo: 'Bem', tipo: 'texto', sql: SQL.PRODUTO },
		codigo_bem: { rotulo: 'Código do bem no SPED', grupo: 'Bem', tipo: 'texto', sql: SQL.COD_BEM },
		quantidade: { rotulo: 'Quantidade', grupo: 'Bem', tipo: 'numero', sql: 'b.QUANTIDADE' },
		plano: { rotulo: 'Plano financeiro', grupo: 'Bem', tipo: 'texto', sql: "TRIM(COALESCE(pf.NOME, ''))" },
		centro: { rotulo: 'Centro de custo', grupo: 'Bem', tipo: 'texto', sql: "TRIM(COALESCE(cc.NOME, ''))" },
		numero_nf: { rotulo: 'Número da nota', grupo: 'Nota de compra', tipo: 'numero', sql: 'b.NUMERO_NF' },
		chave: { rotulo: 'Chave de acesso', grupo: 'Nota de compra', tipo: 'texto', sql: 'b.CHAVE_NFE' },
		fornecedor: { rotulo: 'Fornecedor', grupo: 'Nota de compra', tipo: 'texto', sql: SQL.FORNECEDOR },
		data_emissao: { rotulo: 'Data de emissão', grupo: 'Nota de compra', tipo: 'data', sql: 'b.DATA_EMISSAO' },
		data_entrada: { rotulo: 'Data de entrada', grupo: 'Nota de compra', tipo: 'data', sql: SQL.ENTRADA },
		creditar: { rotulo: 'Credita o ICMS', grupo: 'Crédito', tipo: 'sn', sql: 'b.CREDITAR_ICMS' },
		situacao: { rotulo: 'Situação', grupo: 'Crédito', tipo: 'lista', valorTexto: true, sql: SQL.SITUACAO() },
		valor_icms: { rotulo: 'ICMS da nota', grupo: 'Crédito', tipo: 'numero', sql: 'b.VALOR_ICMS_TOTAL' },
		valor_difal: { rotulo: 'Diferencial de alíquota', grupo: 'Crédito', tipo: 'numero', sql: 'b.VALOR_DIFAL' },
		total_parcelas: { rotulo: 'Número de parcelas', grupo: 'Crédito', tipo: 'numero', sql: 'b.TOTAL_PARCELAS' },
		usadas: { rotulo: 'Parcelas já usadas em SPED', grupo: 'Crédito', tipo: 'numero', sql: SQL.USADAS() },
		saldo: { rotulo: 'Saldo a apropriar', grupo: 'Crédito', tipo: 'numero', sql: SQL.SALDO() },
		data_baixa: { rotulo: 'Data da baixa', grupo: 'Crédito', tipo: 'data', sql: `(SELECT MAX(m.DT_MOV) FROM ${BAIXA()})` },
		data_cadastro: { rotulo: 'Data do cadastro', grupo: 'Identificação', tipo: 'data', sql: 'b.DATA_CADASTRO' },
		codigo: { rotulo: 'Código', grupo: 'Identificação', tipo: 'numero', sql: 'b.ID' },
	};
}

/* Colunas da grid. Tipos próprios da tela (desenhados no front): bem, nota, situacao e parcelas. */
function colunas() {
	return {
		bem: { rotulo: 'Bem', grupo: 'Bem', tipo: 'bem', fixa: true, padrao: true, dado: 'produto_nome', ordem: 'bem' },
		empresa: { rotulo: 'Empresa', grupo: 'Bem', tipo: 'texto', padrao: true, dado: 'empresa', ordem: 'empresa' },
		nota: { rotulo: 'Nota de compra', grupo: 'Nota de compra', tipo: 'nota', padrao: true, dado: 'numero_nf', ordem: 'nota' },
		data_entrada: { rotulo: 'Entrada', grupo: 'Nota de compra', tipo: 'data', padrao: true, dado: 'data_entrada', ordem: 'data_entrada' },
		valor_total: { rotulo: 'ICMS a creditar', grupo: 'Crédito', tipo: 'moeda', padrao: true, dado: 'valor_total', ordem: 'valor_total' },
		parcelas: { rotulo: 'Parcelas usadas', grupo: 'Crédito', tipo: 'parcelas', padrao: true, dado: 'usadas', ordem: 'usadas' },
		saldo: { rotulo: 'Saldo a apropriar', grupo: 'Crédito', tipo: 'moeda', padrao: true, dado: 'saldo', ordem: 'saldo' },
		situacao: { rotulo: 'Situação', grupo: 'Crédito', tipo: 'situacao', padrao: true, dado: 'situacao', ordem: 'situacao' },
		creditar: { rotulo: 'Credita', grupo: 'Crédito', tipo: 'sn', dado: 'creditar', ordem: 'creditar' },
		valor_icms: { rotulo: 'ICMS da nota', grupo: 'Crédito', tipo: 'moeda', dado: 'valor_icms', ordem: 'valor_icms' },
		valor_difal: { rotulo: 'DIFAL', grupo: 'Crédito', tipo: 'moeda', dado: 'valor_difal', ordem: 'valor_difal' },
		codigo_bem: { rotulo: 'Código no SPED', grupo: 'Bem', tipo: 'texto', dado: 'codigo_bem', ordem: 'codigo_bem' },
		fornecedor: { rotulo: 'Fornecedor', grupo: 'Nota de compra', tipo: 'texto', dado: 'fornecedor_nome', ordem: 'fornecedor' },
		data_emissao: { rotulo: 'Emissão', grupo: 'Nota de compra', tipo: 'data', dado: 'data_emissao', ordem: 'data_emissao' },
		chave: { rotulo: 'Chave de acesso', grupo: 'Nota de compra', tipo: 'texto', dado: 'chave', ordem: false },
		quantidade: { rotulo: 'Quantidade', grupo: 'Bem', tipo: 'quantidade', dado: 'quantidade', ordem: 'quantidade' },
		plano: { rotulo: 'Plano financeiro', grupo: 'Bem', tipo: 'texto', dado: 'plano_nome', ordem: 'plano' },
		centro: { rotulo: 'Centro de custo', grupo: 'Bem', tipo: 'texto', dado: 'centro_nome', ordem: 'centro' },
		data_baixa: { rotulo: 'Baixa', grupo: 'Crédito', tipo: 'data', sql: SQL.DATA_BAIXA() },
		codigo: { rotulo: 'Cód.', grupo: 'Identificação', tipo: 'codigo', dado: 'numero', ordem: 'codigo' },
	};
}

const ATALHOS = [
	{ nome: 'Aguardando a ativação do crédito', definicao: { op: 'E', itens: [{ campo: 'situacao', operador: 'em', valor: ['N'] }] } },
	{ nome: 'Ativos sem parcelas geradas', definicao: { op: 'E', itens: [{ campo: 'situacao', operador: 'em', valor: ['P'] }] } },
	{ nome: 'Com saldo a apropriar', definicao: { op: 'E', itens: [{ campo: 'situacao', operador: 'em', valor: ['A'] }] } },
	{ nome: 'Baixados', definicao: { op: 'E', itens: [{ campo: 'situacao', operador: 'em', valor: ['B'] }] } },
];

/** Todos os campos valem para quem consulta a tela. */
async function permitido() {
	return () => true;
}

/** GET /contabil_ciap/filtros — campos, operadores, opções das listas e filtros prontos. */
async function catalogo(req, res) {
	try {
		const opcoes = { filial: await competenciaFiltros.empresas(req), situacao: Object.entries(SITUACOES).map(([valor, texto]) => ({ valor, texto })) };
		const lista = catalogoPublico(campos(), await permitido(req)).map((c) => (opcoes[c.campo] ? { ...c, opcoes: opcoes[c.campo] } : c));
		res.json({ campos: lista, atalhos: ATALHOS });
	} catch (erro) {
		console.error('Erro ao montar o catálogo de filtros do CIAP:', erro);
		res.status(500).json({ message: 'Erro ao carregar os filtros avançados.' });
	}
}

module.exports = { SQL, SITUACOES, campos, colunas, permitido, catalogo, ATALHOS, dataSql };
