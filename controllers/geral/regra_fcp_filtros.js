const { catalogoPublico } = require('../../utils/filtro_avancado');
const t = require('../../services/geral/regra_fcp_tabelas');

/*
 * Filtro avançado e colunas da grid da listagem de Tributações > Regras de FCP (controllers/geral/regra_fcp.js).
 * A listagem consulta publico.regras_fcp com o apelido "r". Mantenha CAMPOS e COLUNAS alinhados ao incluir campos no cadastro.
 */

const ITENS = "(SELECT COUNT(*) FROM itens_regra_fcp i WHERE i.REGRA = r.CODIGO AND i.TIPO = 'P')";
const PRODUTOS = `(CASE r.APLIC_PROD WHEN 'E' THEN CONCAT('Específica: ', ${t.casos('r.SUBAPLIC_PROD', t.TIPOS_ITEM)}, ' (', CAST(${ITENS} AS CHAR), ')')
	WHEN 'C' THEN 'Condicional' ELSE 'Geral' END)`;
const CONDICAO_PRODUTO = `IF(r.APLIC_PROD = 'C', CONCAT_WS(' · ',
	IF(r.GRUPO > 0, CONCAT('Grupo ', IFNULL((SELECT g.NOME FROM cad_pgru g WHERE g.CODIGO = r.GRUPO), r.GRUPO)), NULL),
	IF(r.SUBGRUPO > 0, CONCAT('Subgrupo ', IFNULL((SELECT s.DESCRICAO FROM subgrupos s WHERE s.COD_GRUPO = r.GRUPO AND s.CODIGO = r.SUBGRUPO), r.SUBGRUPO)), NULL),
	IF(r.MARCA > 0, CONCAT('Marca ', IFNULL((SELECT m.DESCRICAO FROM cad_pmar m WHERE m.CODIGO = r.MARCA), r.MARCA)), NULL),
	IF(r.CLASS_FISCAL > 0, CONCAT('NCM ', IFNULL((SELECT TRIM(c.NCM) FROM class_fiscal c WHERE c.CODIGO = r.CLASS_FISCAL), r.CLASS_FISCAL)), NULL)), NULL)`;

/** Campos do filtro avançado. */
function campos() {
	return {
		descricao: { rotulo: 'Descrição', grupo: 'Identificação', tipo: 'texto', sql: 'r.DESCRICAO' },
		codigo: { rotulo: 'Código', grupo: 'Identificação', tipo: 'numero', sql: 'r.CODIGO' },
		tipo_trans: { rotulo: 'Tipo de transação', grupo: 'Condições', tipo: 'lista', valorTexto: true, sql: 'r.TIPO_TRANS' },
		uf_dest: { rotulo: 'UF do destinatário', grupo: 'Destinatário', tipo: 'texto', sql: 'r.UF_DEST' },
		contribuinte: { rotulo: 'Contribuinte', grupo: 'Destinatário', tipo: 'lista', valorTexto: true, sql: 'r.CONTRIBUINTE' },
		consumidor_final: { rotulo: 'Consumidor final', grupo: 'Destinatário', tipo: 'lista', valorTexto: true, sql: "IF(r.CONSUMIDOR_FINAL IN ('N', 'S'), r.CONSUMIDOR_FINAL, '*')" },
		atividade_empresa: { rotulo: 'Tipo de empresa', grupo: 'Destinatário', tipo: 'lista', valorTexto: true, sql: 'r.ATIVIDADE_EMPRESA' },
		aplic_prod: { rotulo: 'Aplicação nos produtos', grupo: 'Produtos', tipo: 'lista', valorTexto: true, sql: 'r.APLIC_PROD' },
		aliquota: { rotulo: 'Alíquota do FCP (%)', grupo: 'Aplicação', tipo: 'numero', sql: 'r.ALIQUOTA' },
		base_aliquota: { rotulo: 'Base da alíquota', grupo: 'Aplicação', tipo: 'lista', valorTexto: true, sql: "IFNULL(r.BASE_ALIQUOTA, 'BASE_ICMS')" },
		somar_total_nota: { rotulo: 'Somar no total da nota', grupo: 'Aplicação', tipo: 'sn', sql: 'r.SOMAR_TOTAL_NOTA' },
		data_regra: { rotulo: 'Última alteração', grupo: 'Datas', tipo: 'data', sql: 'r.DATA_REGRA' },
	};
}

/* Colunas da grid. Tipos próprios da tela (desenhados no front): codigo, regra (descrição e prioridade) e contagem. */
function colunas() {
	return {
		codigo: { rotulo: 'Cód.', grupo: 'Identificação', tipo: 'codigo', padrao: true, dado: 'codigo', ordem: 'codigo' },
		descricao: { rotulo: 'Regra', grupo: 'Identificação', tipo: 'regra', fixa: true, padrao: true, dado: 'descricao', ordem: 'descricao' },
		tipo_trans: { rotulo: 'Transação', grupo: 'Condições', tipo: 'texto', padrao: true, sql: t.casos('r.TIPO_TRANS', t.TRANSACOES) },
		uf_dest: { rotulo: 'UF dest.', grupo: 'Destinatário', tipo: 'texto', padrao: true, sql: "IF(r.UF_DEST = '*', '(Indiferente)', r.UF_DEST)" },
		produtos: { rotulo: 'Produtos', grupo: 'Produtos', tipo: 'texto', padrao: true, sql: PRODUTOS },
		aliquota: { rotulo: 'Alíquota (%)', grupo: 'Aplicação', tipo: 'numero', padrao: true, dado: 'aliquota', ordem: 'aliquota' },
		base_aliquota: { rotulo: 'Base', grupo: 'Aplicação', tipo: 'texto', padrao: true, sql: t.casos("IFNULL(r.BASE_ALIQUOTA, 'BASE_ICMS')", t.BASES) },

		contribuinte: { rotulo: 'Contribuinte', grupo: 'Destinatário', tipo: 'texto', sql: t.casos('r.CONTRIBUINTE', t.SIM_NAO) },
		consumidor_final: { rotulo: 'Consumidor final', grupo: 'Destinatário', tipo: 'texto', sql: t.casos('r.CONSUMIDOR_FINAL', t.SIM_NAO, "'(Indiferente)'") },
		atividade_empresa: { rotulo: 'Tipo de empresa', grupo: 'Destinatário', tipo: 'texto', sql: t.casos('r.ATIVIDADE_EMPRESA', t.ATIVIDADES) },
		condicao_produto: { rotulo: 'Condições do produto', grupo: 'Produtos', tipo: 'texto', sql: CONDICAO_PRODUTO, ordem: false },
		itens: { rotulo: 'Itens específicos', grupo: 'Produtos', tipo: 'contagem', sql: ITENS },
		somar_total_nota: { rotulo: 'Soma no total da nota', grupo: 'Aplicação', tipo: 'sn', sql: 'r.SOMAR_TOTAL_NOTA' },
		data_regra: { rotulo: 'Última alteração', grupo: 'Datas', tipo: 'data', sql: "IF(r.DATA_REGRA > '1900-01-01', DATE_FORMAT(r.DATA_REGRA, '%Y-%m-%d'), NULL)" },
	};
}

// Filtros prontos
const ATALHOS = [
	{ nome: 'Específicas (prioridade 1)', definicao: { op: 'E', itens: [{ campo: 'aplic_prod', operador: 'em', valor: ['E'] }] } },
	{ nome: 'Condicionais (prioridade 2)', definicao: { op: 'E', itens: [{ campo: 'aplic_prod', operador: 'em', valor: ['C'] }] } },
	{ nome: 'Somam no total da nota', definicao: { op: 'E', itens: [{ campo: 'somar_total_nota', operador: 'sim' }] } },
];

/** Todos os campos valem para quem consulta a tela. */
async function permitido() {
	return () => true;
}

/** GET /regra_fcp/filtros — campos, operadores, opções das listas e filtros prontos. */
async function catalogo(req, res) {
	try {
		const opcoes = {
			tipo_trans: t.opcoes(t.TRANSACOES), contribuinte: t.opcoes(t.SIM_NAO), consumidor_final: t.opcoes(t.SIM_NAO),
			atividade_empresa: t.opcoes(t.ATIVIDADES), aplic_prod: t.opcoes({ G: 'Geral', C: 'Condicional', E: 'Específica' }), base_aliquota: t.opcoes(t.BASES),
		};
		const lista = catalogoPublico(campos(), await permitido(req)).map((c) => (opcoes[c.campo] ? { ...c, opcoes: opcoes[c.campo] } : c));
		res.json({ campos: lista, atalhos: ATALHOS });
	} catch (erro) {
		console.error('Erro ao montar o catálogo de filtros de regras de FCP:', erro);
		res.status(500).json({ message: 'Erro ao carregar os filtros avançados.' });
	}
}

module.exports = { campos, colunas, permitido, catalogo };
