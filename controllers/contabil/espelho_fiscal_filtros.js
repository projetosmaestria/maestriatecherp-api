const { catalogoPublico } = require('../../utils/filtro_avancado');
const competenciaFiltros = require('./competencia_filtros');

/*
 * Filtro avançado e colunas da grid de Contábil e Escrita > Escrita fiscal > Espelho fiscal
 * (controllers/contabil/espelho_fiscal.js). A listagem usa as notas do espelho (principal.cad_nf_espelho, apelido "N"),
 * a série (principal.series, "S"), a transação (principal.transacoes, "T"), a empresa (principal.empresas, "emp") e o
 * participante (publico.cad_clie "C" ou publico.cad_forn "F", conforme CLI_FOR). Mantenha CAMPOS e COLUNAS alinhados.
 */

const { dataSql } = competenciaFiltros;
const ENT_SAI = { E: 'Entrada', S: 'Saída' };
const SITUACOES = { N: 'Normal', C: 'Cancelada' };
const FATURAMENTO = { I: 'Igual ao faturamento', D: 'Diferente do faturamento', X: 'Excluída do faturamento' };

const SQL = {
	EMPRESA: "COALESCE(NULLIF(TRIM(emp.NOME_FANTASIA), ''), NULLIF(TRIM(emp.NOME_REDUZ), ''), NULLIF(TRIM(emp.RAZAO_SOCIAL), ''))",
	PARTICIPANTE: "TRIM(IF(N.CLI_FOR = 'C', C.NOME, COALESCE(NULLIF(TRIM(F.RAZAO_SOCIAL), ''), F.NOME_FANTASIA)))",
	DOCUMENTO: "TRIM(IF(N.CLI_FOR = 'C', C.CPF, F.CNPJ))",
	SITUACAO: "IF(N.CANCELADA = 'S' OR N.SITUACAO_NFE = 'C', 'C', 'N')",
	ENT_SAI: "COALESCE(T.ENT_SAI, '')",
	// Comparação com o faturamento (cad_nf): X = a nota não existe mais; D = algum valor do cabeçalho mudou
	FATURAMENTO: `(CASE WHEN NOT EXISTS (SELECT 1 FROM cad_nf o WHERE o.CODIGO = N.CODIGO) THEN 'X'
		WHEN EXISTS (SELECT 1 FROM cad_nf o WHERE o.CODIGO = N.CODIGO AND (o.TOTAL_NF <> N.TOTAL_NF OR o.BASE_ICMS <> N.BASE_ICMS
			OR o.VALOR_ICMS <> N.VALOR_ICMS OR o.BASE_ICMS_SUB <> N.BASE_ICMS_SUB OR o.VALOR_ICMS_SUB <> N.VALOR_ICMS_SUB
			OR o.VALOR_IPI <> N.VALOR_IPI OR NOT (o.DATA_SAIDA_ENTRADA <=> N.DATA_SAIDA_ENTRADA) OR NOT (o.DATA_EMISSAO <=> N.DATA_EMISSAO)
			OR o.CANCELADA <> N.CANCELADA OR NOT (o.CHAVE_NFE <=> N.CHAVE_NFE) OR o.TRANSACAO <> N.TRANSACAO)) THEN 'D' ELSE 'I' END)`,
	ITENS: "(SELECT COUNT(*) FROM mvto_produtos_espelho ip WHERE ip.CHAVE_MVTO = N.CODIGO AND ip.TIPO = 'F')",
	SERVICOS: '(SELECT COUNT(*) FROM mvto_servicos_espelho isv WHERE isv.CHAVE_MVTO = N.CODIGO)',
};
const nomeDe = (mapa, expr) => `CASE ${expr} ${Object.entries(mapa).map(([v, t]) => `WHEN '${v}' THEN '${t}'`).join(' ')} ELSE '' END`;

/** Campos do filtro avançado (inclusive os que não aparecem na grid). */
function campos() {
	return {
		codigo: { rotulo: 'Código da nota', grupo: 'Nota', tipo: 'numero', sql: 'N.CODIGO' },
		numero: { rotulo: 'Número', grupo: 'Nota', tipo: 'numero', sql: 'N.NUMERO_NF' },
		modelo: { rotulo: 'Modelo', grupo: 'Nota', tipo: 'texto', sql: "TRIM(COALESCE(S.MODELO, ''))" },
		serie: { rotulo: 'Série', grupo: 'Nota', tipo: 'texto', sql: "TRIM(COALESCE(S.SERIE, ''))" },
		chave: { rotulo: 'Chave de acesso', grupo: 'Nota', tipo: 'texto', sql: "TRIM(COALESCE(N.CHAVE_NFE, ''))" },
		data_emissao: { rotulo: 'Data de emissão', grupo: 'Nota', tipo: 'data', sql: 'N.DATA_EMISSAO' },
		data_saida_entrada: { rotulo: 'Data de entrada/saída', grupo: 'Nota', tipo: 'data', sql: 'N.DATA_SAIDA_ENTRADA' },
		situacao: { rotulo: 'Situação', grupo: 'Nota', tipo: 'lista', valorTexto: true, sql: SQL.SITUACAO },
		faturamento: { rotulo: 'Comparação com o faturamento', grupo: 'Nota', tipo: 'lista', valorTexto: true, sql: SQL.FATURAMENTO },
		filial: { rotulo: 'Empresa', grupo: 'Nota', tipo: 'lista', sql: 'N.FILIAL' },
		ent_sai: { rotulo: 'Entrada/Saída', grupo: 'Transação', tipo: 'lista', valorTexto: true, sql: SQL.ENT_SAI },
		transacao: { rotulo: 'Código da transação', grupo: 'Transação', tipo: 'numero', sql: 'N.TRANSACAO' },
		natureza: { rotulo: 'Natureza da operação', grupo: 'Transação', tipo: 'texto', sql: "TRIM(COALESCE(T.NATUREZA, ''))" },
		participante: { rotulo: 'Cliente/fornecedor', grupo: 'Participante', tipo: 'texto', sql: SQL.PARTICIPANTE },
		documento: { rotulo: 'CNPJ/CPF do participante', grupo: 'Participante', tipo: 'texto', sql: SQL.DOCUMENTO },
		uf: { rotulo: 'UF do participante', grupo: 'Participante', tipo: 'texto', sql: "TRIM(COALESCE(N.ESTADO_CLI_FOR, ''))" },
		total_nf: { rotulo: 'Total da nota', grupo: 'Valores', tipo: 'numero', sql: 'N.TOTAL_NF' },
		total_produtos: { rotulo: 'Total dos produtos', grupo: 'Valores', tipo: 'numero', sql: 'N.TOTAL_PRODUTOS' },
		total_servicos: { rotulo: 'Total dos serviços', grupo: 'Valores', tipo: 'numero', sql: 'N.TOTAL_SERVICOS' },
		base_icms: { rotulo: 'Base do ICMS', grupo: 'Valores', tipo: 'numero', sql: 'N.BASE_ICMS' },
		valor_icms: { rotulo: 'Valor do ICMS', grupo: 'Valores', tipo: 'numero', sql: 'N.VALOR_ICMS' },
		base_icms_st: { rotulo: 'Base do ICMS ST', grupo: 'Valores', tipo: 'numero', sql: 'N.BASE_ICMS_SUB' },
		valor_icms_st: { rotulo: 'Valor do ICMS ST', grupo: 'Valores', tipo: 'numero', sql: 'N.VALOR_ICMS_SUB' },
		valor_ipi: { rotulo: 'Valor do IPI', grupo: 'Valores', tipo: 'numero', sql: 'N.VALOR_IPI' },
		itens: { rotulo: 'Quantidade de itens', grupo: 'Itens', tipo: 'numero', sql: SQL.ITENS },
		servicos: { rotulo: 'Quantidade de serviços', grupo: 'Itens', tipo: 'numero', sql: SQL.SERVICOS },
	};
}

/*
 * Colunas da grid. Tipos próprios (desenhados no front): nota (número com série e modelo), participante (nome com o
 * documento), ent_sai e situacao (selos) e faturamento (selo da comparação com o faturamento).
 */
function colunas() {
	return {
		nota: { rotulo: 'Nota', grupo: 'Nota', tipo: 'nota', fixa: true, padrao: true, dado: 'numero', ordem: 'numero' },
		participante: { rotulo: 'Cliente/fornecedor', grupo: 'Participante', tipo: 'participante', padrao: true, dado: 'participante', ordem: 'participante' },
		data_saida_entrada: { rotulo: 'Entrada/saída', grupo: 'Nota', tipo: 'data', padrao: true, dado: 'data_saida_entrada', ordem: 'data_saida_entrada' },
		ent_sai: { rotulo: 'Tipo', grupo: 'Transação', tipo: 'ent_sai', padrao: true, dado: 'ent_sai', ordem: 'ent_sai' },
		total_nf: { rotulo: 'Total', grupo: 'Valores', tipo: 'moeda', padrao: true, dado: 'total_nf', ordem: 'total_nf' },
		valor_icms: { rotulo: 'ICMS', grupo: 'Valores', tipo: 'moeda', padrao: true, dado: 'valor_icms', ordem: 'valor_icms' },
		situacao: { rotulo: 'Situação', grupo: 'Nota', tipo: 'situacao', padrao: true, dado: 'situacao', ordem: 'situacao' },
		faturamento: { rotulo: 'Faturamento', grupo: 'Nota', tipo: 'faturamento', padrao: true, dado: 'faturamento', ordem: 'faturamento' },
		data_emissao: { rotulo: 'Emissão', grupo: 'Nota', tipo: 'data', dado: 'data_emissao', ordem: 'data_emissao' },
		empresa: { rotulo: 'Empresa', grupo: 'Nota', tipo: 'texto', dado: 'empresa_texto', ordem: 'filial' },
		codigo: { rotulo: 'Código', grupo: 'Nota', tipo: 'numero', dado: 'codigo', ordem: 'codigo' },
		chave: { rotulo: 'Chave de acesso', grupo: 'Nota', tipo: 'texto', dado: 'chave', ordem: 'chave' },
		natureza: { rotulo: 'Natureza da operação', grupo: 'Transação', tipo: 'texto', dado: 'natureza', ordem: 'natureza' },
		base_icms: { rotulo: 'Base do ICMS', grupo: 'Valores', tipo: 'moeda', dado: 'base_icms', ordem: 'base_icms' },
		base_icms_st: { rotulo: 'Base do ICMS ST', grupo: 'Valores', tipo: 'moeda', dado: 'base_icms_st', ordem: 'base_icms_st' },
		valor_icms_st: { rotulo: 'ICMS ST', grupo: 'Valores', tipo: 'moeda', dado: 'valor_icms_st', ordem: 'valor_icms_st' },
		valor_ipi: { rotulo: 'IPI', grupo: 'Valores', tipo: 'moeda', dado: 'valor_ipi', ordem: 'valor_ipi' },
		total_produtos: { rotulo: 'Total dos produtos', grupo: 'Valores', tipo: 'moeda', sql: 'N.TOTAL_PRODUTOS' },
		total_servicos: { rotulo: 'Total dos serviços', grupo: 'Valores', tipo: 'moeda', sql: 'N.TOTAL_SERVICOS' },
		uf: { rotulo: 'UF', grupo: 'Participante', tipo: 'texto', sql: "TRIM(COALESCE(N.ESTADO_CLI_FOR, ''))" },
		itens: { rotulo: 'Itens', grupo: 'Itens', tipo: 'numero', sql: SQL.ITENS },
		servicos: { rotulo: 'Serviços', grupo: 'Itens', tipo: 'numero', sql: SQL.SERVICOS },
	};
}

// Filtros prontos
const ATALHOS = [
	{ nome: 'Diferentes do faturamento', definicao: { op: 'E', itens: [{ campo: 'faturamento', operador: 'em', valor: ['D', 'X'] }] } },
	{ nome: 'Entradas', definicao: { op: 'E', itens: [{ campo: 'ent_sai', operador: 'em', valor: ['E'] }] } },
	{ nome: 'Saídas', definicao: { op: 'E', itens: [{ campo: 'ent_sai', operador: 'em', valor: ['S'] }] } },
	{ nome: 'Canceladas', definicao: { op: 'E', itens: [{ campo: 'situacao', operador: 'em', valor: ['C'] }] } },
	{ nome: 'Notas sem itens', definicao: { op: 'E', itens: [{ campo: 'itens', operador: 'igual', valor: 0 }, { campo: 'servicos', operador: 'igual', valor: 0 }] } },
];

/** Todos os campos valem para quem consulta a tela. */
async function permitido() {
	return () => true;
}

/** GET /contabil_espelho_fiscal/filtros — campos, operadores, opções das listas e filtros prontos. */
async function catalogo(req, res) {
	try {
		const lista = (mapa) => Object.entries(mapa).map(([valor, texto]) => ({ valor, texto }));
		const opcoes = {
			filial: await competenciaFiltros.empresas(req),
			ent_sai: lista(ENT_SAI),
			situacao: lista(SITUACOES),
			faturamento: lista(FATURAMENTO),
		};
		const lista_ = catalogoPublico(campos(), await permitido(req))
			.map((c) => (opcoes[c.campo] ? { ...c, opcoes: opcoes[c.campo] } : c));
		res.json({ campos: lista_, atalhos: ATALHOS });
	} catch (erro) {
		console.error('Erro ao montar o catálogo de filtros do espelho fiscal:', erro);
		res.status(500).json({ message: 'Erro ao carregar os filtros avançados.' });
	}
}

module.exports = {
	ENT_SAI, SITUACOES, FATURAMENTO, SQL, nomeDe, campos, colunas, permitido, catalogo, empresas: competenciaFiltros.empresas, dataSql,
};
