const { catalogoPublico } = require('../../utils/filtro_avancado');
const tabelas = require('../../services/vendas/serie_tabelas');

/*
 * Filtro avançado e colunas da grid da listagem de Cadastros > Séries (controllers/vendas/serie.js).
 * A listagem consulta principal.series com o apelido "s" (empresas com o apelido "e").
 * Mantenha CAMPOS e COLUNAS alinhados ao incluir campos no cadastro.
 */

const casos = (coluna, mapa) => `(CASE ${coluna} ${Object.entries(mapa).map(([v, t]) => `WHEN '${v}' THEN '${t.replace(/'/g, "''")}'`).join(' ')} ELSE ${coluna} END)`;

// Nome da impressora como no desktop: cupom fiscal e personalizada mostram a impressora configurada
const IMPRESSORA = `(CASE s.TIPO_IMPR
	WHEN 'CF' THEN COALESCE((SELECT ie.TITULO FROM impressoras_ecf ie WHERE ie.CODIGO = s.COD_IMPRESSORA_ECF), 'Impressora de cupom fiscal')
	WHEN 'PE' THEN COALESCE((SELECT i.NOME FROM impressoras i WHERE i.CODIGO = s.IMPRESSORA), 'Personalizada')
	ELSE ${casos('s.TIPO_IMPR', tabelas.IMPRESSOES)} END)`;
const EMPRESA = "CONCAT(LPAD(s.FILIAL, 3, '0'), ' - ', COALESCE(NULLIF(TRIM(e.NOME_REDUZ), ''), TRIM(e.RAZAO_SOCIAL), ''))";
const CFOPS_CONVENIO = '(SELECT COUNT(*) FROM series_cfops_convenio_93 c WHERE c.SERIE_ID = s.CODIGO)';
const INUTILIZACOES = '(SELECT COUNT(*) FROM num_inut_serie n WHERE n.SERIE = s.CODIGO)';

/** Campos do filtro avançado. */
function campos() {
	return {
		nome: { rotulo: 'Nome (sigla)', grupo: 'Identificação', tipo: 'texto', sql: 's.NOME' },
		codigo: { rotulo: 'Código', grupo: 'Identificação', tipo: 'numero', sql: 's.CODIGO' },
		filial: { rotulo: 'Empresa', grupo: 'Identificação', tipo: 'lista', sql: 's.FILIAL' },
		serie: { rotulo: 'Série', grupo: 'Documento', tipo: 'texto', sql: 's.SERIE' },
		mod_sintegra: { rotulo: 'Modelo do documento', grupo: 'Documento', tipo: 'lista', valorTexto: true, sql: 's.MOD_SINTEGRA' },
		modelo: { rotulo: 'Modelo', grupo: 'Documento', tipo: 'texto', sql: 's.MODELO' },
		origem: { rotulo: 'Origem da N.F.', grupo: 'Documento', tipo: 'lista', valorTexto: true, sql: 's.ORIGEM' },
		emissao_nfe: { rotulo: 'Transmissão (NF-e)', grupo: 'Documento', tipo: 'lista', sql: 's.EMISSAO_NFE' },
		gerar: { rotulo: 'Gerar', grupo: 'Numeração', tipo: 'sn', sql: 's.GERAR' },
		num_auto: { rotulo: 'Tipo de numeração', grupo: 'Numeração', tipo: 'lista', valorTexto: true, sql: 's.NUM_AUTO' },
		repetir: { rotulo: 'Permite número repetido', grupo: 'Numeração', tipo: 'lista', valorTexto: true, sql: "IFNULL(s.REPETIR, 'NAO')" },
		prim_nf: { rotulo: 'Primeiro número', grupo: 'Numeração', tipo: 'numero', sql: 's.PRIM_NF' },
		ult_nf: { rotulo: 'Último número', grupo: 'Numeração', tipo: 'numero', sql: 's.ULT_NF' },
		tipo_impr: { rotulo: 'Tipo de impressão', grupo: 'Impressão', tipo: 'lista', valorTexto: true, sql: 's.TIPO_IMPR' },
		imprimir_convenio: { rotulo: 'Imprime Convênio 93/2015', grupo: 'Impressão', tipo: 'sn', sql: "IFNULL(s.IMPRIMIR_CONVENIO_93_2015, 'N')" },
		inutilizacoes: { rotulo: 'Faixas inutilizadas', grupo: 'Numeração', tipo: 'numero', sql: INUTILIZACOES },
	};
}

/*
 * Colunas da grid. Tipos próprios da tela (desenhados no front): codigo, serie (nome + série) e modelo.
 */
function colunas() {
	return {
		codigo: { rotulo: 'Cód.', grupo: 'Identificação', tipo: 'codigo', padrao: true, dado: 'codigo', ordem: 'codigo' },
		nome: { rotulo: 'Série', grupo: 'Identificação', tipo: 'serie', fixa: true, padrao: true, dado: 'nome', ordem: 'nome' },
		empresa: { rotulo: 'Empresa', grupo: 'Identificação', tipo: 'texto', padrao: true, dado: 'empresa', ordem: 'empresa' },
		modelo: { rotulo: 'Modelo', grupo: 'Documento', tipo: 'modelo', padrao: true, dado: 'mod_sintegra', ordem: 'mod_sintegra' },
		gerar: { rotulo: 'Gerar', grupo: 'Numeração', tipo: 'sn', padrao: true, dado: 'gerar', ordem: 'gerar' },
		ult_nf: { rotulo: 'Último número', grupo: 'Numeração', tipo: 'numero', padrao: true, dado: 'ult_nf', ordem: 'ult_nf' },
		impressora: { rotulo: 'Impressão', grupo: 'Impressão', tipo: 'texto', padrao: true, dado: 'impressora', ordem: 'impressora' },

		prim_nf: { rotulo: 'Primeiro número', grupo: 'Numeração', tipo: 'numero', dado: 'prim_nf', ordem: 'prim_nf' },
		num_auto: { rotulo: 'Tipo de numeração', grupo: 'Numeração', tipo: 'texto', sql: casos('s.NUM_AUTO', tabelas.NUMERACOES) },
		repetir: { rotulo: 'Número repetido', grupo: 'Numeração', tipo: 'texto', sql: casos("IFNULL(s.REPETIR, 'NAO')", tabelas.REPETICOES) },
		origem: { rotulo: 'Origem', grupo: 'Documento', tipo: 'texto', sql: casos('s.ORIGEM', tabelas.ORIGENS) },
		emissao_nfe: { rotulo: 'Transmissão', grupo: 'Documento', tipo: 'texto', sql: `IF(s.MOD_SINTEGRA = '55', ${casos('s.EMISSAO_NFE', tabelas.TRANSMISSOES)}, NULL)` },
		num_ecf: { rotulo: 'N.º da ECF', grupo: 'Documento', tipo: 'numero', sql: "IF(s.MOD_SINTEGRA = '33', s.NUM_ECF, NULL)" },
		imprimir_convenio: { rotulo: 'Convênio 93/2015', grupo: 'Impressão', tipo: 'sn', sql: "IFNULL(s.IMPRIMIR_CONVENIO_93_2015, 'N')" },
		cfops_convenio: { rotulo: 'CFOPs do Convênio', grupo: 'Impressão', tipo: 'numero', sql: CFOPS_CONVENIO },
		inutilizacoes: { rotulo: 'Faixas inutilizadas', grupo: 'Numeração', tipo: 'numero', sql: INUTILIZACOES },
	};
}

// Filtros prontos
const ATALHOS = [
	{ nome: 'NF-e (modelo 55)', definicao: { op: 'E', itens: [{ campo: 'mod_sintegra', operador: 'em', valor: ['55'] }] } },
	{ nome: 'NFS-e (modelo 99)', definicao: { op: 'E', itens: [{ campo: 'mod_sintegra', operador: 'em', valor: ['99'] }] } },
	{ nome: 'Geram numeração', definicao: { op: 'E', itens: [{ campo: 'gerar', operador: 'sim' }] } },
	{ nome: 'De terceiros', definicao: { op: 'E', itens: [{ campo: 'origem', operador: 'em', valor: ['T'] }] } },
];

/** Todos os campos valem para quem consulta a tela. */
async function permitido() {
	return () => true;
}

/** GET /serie/filtros — campos, operadores, opções das listas e filtros prontos. */
async function catalogo(req, res, empresas) {
	try {
		const opcoes = {
			filial: empresas,
			mod_sintegra: tabelas.opcoes(tabelas.MODELOS).sort((a, b) => a.valor.localeCompare(b.valor)).map((o) => ({ ...o, texto: `${o.valor} - ${o.texto}` })),
			origem: tabelas.opcoes(tabelas.ORIGENS),
			emissao_nfe: tabelas.opcoes(tabelas.TRANSMISSOES),
			num_auto: tabelas.opcoes(tabelas.NUMERACOES),
			repetir: tabelas.opcoes(tabelas.REPETICOES),
			tipo_impr: tabelas.opcoes(tabelas.IMPRESSOES),
		};
		const lista = catalogoPublico(campos(), await permitido(req))
			.map((c) => (opcoes[c.campo] ? { ...c, opcoes: opcoes[c.campo] } : c));
		res.json({ campos: lista, atalhos: ATALHOS });
	} catch (erro) {
		console.error('Erro ao montar o catálogo de filtros de séries:', erro);
		res.status(500).json({ message: 'Erro ao carregar os filtros avançados.' });
	}
}

module.exports = { campos, colunas, permitido, catalogo, IMPRESSORA, EMPRESA };
