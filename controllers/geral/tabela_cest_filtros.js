const { catalogoPublico } = require('../../utils/filtro_avancado');

/*
 * Filtro avançado e colunas da grid da listagem de Tributações > Tabela CEST (controllers/geral/tabela_cest.js).
 * A listagem consulta publico.cad_cest com o apelido "c". Cada linha é um par CEST + NCM (o mesmo CEST aparece em
 * várias linhas, uma por NCM). Mantenha CAMPOS e COLUNAS alinhados ao incluir campos no cadastro.
 */

// Produtos que usam o CEST (o produto guarda o código CEST; índice em scripts_banco/script_tabela_cest_indices.sql)
const PRODUTOS = '(SELECT COUNT(*) FROM cad_prod p WHERE p.CEST = c.CEST)';
// Outras linhas com o mesmo par CEST + NCM (carga repetida)
const REPETIDOS = "(SELECT COUNT(*) FROM cad_cest o WHERE o.CEST = c.CEST AND IFNULL(o.NCM, '') = IFNULL(c.NCM, '') AND o.CODIGO <> c.CODIGO)";
// Classificação fiscal com a NCM completa (vínculo gravado ou a mesma NCM sem pontos)
const CLASSIFICACAO = `(SELECT CONCAT(TRIM(f.NCM), ' - ', TRIM(f.DESCRICAO)) FROM class_fiscal f
	WHERE f.CODIGO = c.ID_CLASSFISCAL OR (c.ID_CLASSFISCAL = 0 AND LENGTH(c.NCM) = 8 AND REPLACE(REPLACE(f.NCM, '.', ''), '-', '') = c.NCM) LIMIT 1)`;

/** Campos do filtro avançado. */
function campos() {
	return {
		cest: { rotulo: 'CEST', grupo: 'Identificação', tipo: 'texto', sql: 'c.CEST' },
		ncm: { rotulo: 'NCM', grupo: 'Identificação', tipo: 'texto', sql: "IFNULL(c.NCM, '')" },
		descricao: { rotulo: 'Descrição', grupo: 'Identificação', tipo: 'texto', sql: 'c.DESCRICAO' },
		tamanho_ncm: { rotulo: 'Dígitos da NCM', grupo: 'Identificação', tipo: 'numero', sql: "LENGTH(IFNULL(c.NCM, ''))" },
		produtos: { rotulo: 'Produtos com o CEST', grupo: 'Uso', tipo: 'numero', sql: PRODUTOS },
		repetidos: { rotulo: 'Outras linhas com o mesmo CEST e NCM', grupo: 'Uso', tipo: 'numero', sql: REPETIDOS },
		codigo: { rotulo: 'Código interno', grupo: 'Identificação', tipo: 'numero', sql: 'c.CODIGO' },
		// CEST que valem para a classificação fiscal: vínculo gravado ou NCM da linha (completa ou parcial) que começa a
		// NCM da classificação (Classificações fiscais > Mais ações > CEST deste NCM abre esta tela com este filtro)
		classificacao: {
			rotulo: 'Vale para a classificação fiscal', grupo: 'Identificação', tipo: 'lista', sql: 'c.CODIGO',
			ajuda: 'Linhas ligadas à classificação ou com a NCM (inteira ou o início dela) da classificação.',
			emLista: (valores) => `EXISTS (SELECT 1 FROM class_fiscal cf WHERE cf.CODIGO IN (${valores}) AND (c.ID_CLASSFISCAL = cf.CODIGO
				OR (LENGTH(IFNULL(c.NCM, '')) >= 2 AND LEFT(REPLACE(REPLACE(cf.NCM, '.', ''), '-', ''), LENGTH(c.NCM)) = c.NCM)))`,
			semValor: '(c.ID_CLASSFISCAL = 0)',
			busca: { endpoint: '/class_fiscal/', titulo: 'Selecionar classificação fiscal' },
		},
	};
}

/* Colunas da grid. Tipos próprios da tela (desenhados no front): cest, item (descrição) e contagem. */
function colunas() {
	return {
		cest: { rotulo: 'CEST', grupo: 'Identificação', tipo: 'cest', padrao: true, dado: 'cest', ordem: 'cest' },
		ncm: { rotulo: 'NCM', grupo: 'Identificação', tipo: 'texto', padrao: true, dado: 'ncm', ordem: 'ncm' },
		descricao: { rotulo: 'Descrição', grupo: 'Identificação', tipo: 'item', fixa: true, padrao: true, dado: 'descricao', ordem: 'descricao' },
		produtos: { rotulo: 'Produtos', grupo: 'Uso', tipo: 'contagem', padrao: true, sql: PRODUTOS },
		classificacao: { rotulo: 'Classificação fiscal', grupo: 'Identificação', tipo: 'texto', sql: CLASSIFICACAO, ordem: false },
		repetidos: { rotulo: 'Repetições', grupo: 'Uso', tipo: 'contagem', sql: REPETIDOS },
		codigo: { rotulo: 'Cód.', grupo: 'Identificação', tipo: 'numero', dado: 'codigo', ordem: 'codigo' },
	};
}

// Filtros prontos
const ATALHOS = [
	{ nome: 'Usados em produtos', definicao: { op: 'E', itens: [{ campo: 'produtos', operador: 'maior', valor: '0' }] } },
	{ nome: 'Sem NCM', definicao: { op: 'E', itens: [{ campo: 'tamanho_ncm', operador: 'igual', valor: '0' }] } },
	{ nome: 'NCM parcial', definicao: { op: 'E', itens: [{ campo: 'tamanho_ncm', operador: 'entre', valor: ['1', '7'] }] } },
	{ nome: 'Pares repetidos', definicao: { op: 'E', itens: [{ campo: 'repetidos', operador: 'maior', valor: '0' }] } },
];

/** Todos os campos valem para quem consulta a tela. */
async function permitido() {
	return () => true;
}

/** GET /tabela_cest/filtros — campos, operadores e filtros prontos. */
async function catalogo(req, res) {
	try {
		res.json({ campos: catalogoPublico(campos(), await permitido(req)), atalhos: ATALHOS });
	} catch (erro) {
		console.error('Erro ao montar o catálogo de filtros da tabela CEST:', erro);
		res.status(500).json({ message: 'Erro ao carregar os filtros avançados.' });
	}
}

module.exports = { campos, colunas, permitido, catalogo, PRODUTOS };
