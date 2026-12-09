const { catalogoPublico } = require('../../utils/filtro_avancado');
const competenciaFiltros = require('./competencia_filtros');

/*
 * Filtro avançado e colunas da grid de Contábil e Escrita > Inventário > Inventários (controllers/contabil/inventario.js).
 * A listagem usa principal.inventarios com o apelido "i", a empresa em principal.empresas ("e") e os itens em
 * itens_inventario (subconsultas por inventário: os itens se ligam pelo número do inventário, que é o CODIGO ou, no
 * inventário com erro na geração (CODIGO 0), o ID, sempre com a empresa, porque nos inventários antigos o código se
 * repete em cada empresa). Mantenha CAMPOS e COLUNAS alinhados ao incluir campos no cadastro.
 */

const { dataSql } = competenciaFiltros;
const SITUACOES = { A: 'Aberto', E: 'Encerrado', X: 'Com erro' };
const TIPOS_CUSTO = { M: 'Custo médio', U: 'Último custo' };

const NUMERO = 'IF(i.CODIGO > 0, i.CODIGO, i.ID)';
const ITENS = `FROM itens_inventario it WHERE it.FILIAL = i.FILIAL AND it.INVENTARIO = ${NUMERO}`;
const SQL = {
	EMPRESA: competenciaFiltros.SQL.EMPRESA,
	NUMERO,
	ITENS: `(SELECT COUNT(*) ${ITENS})`,
	VALOR_TOTAL: `(SELECT COALESCE(SUM(it.QUANTIDADE * it.CUSTO_DIGIT), 0) ${ITENS})`,
	NEGATIVOS: `(SELECT COUNT(*) ${ITENS} AND it.QUANTIDADE < 0)`,
	ZERADOS: `(SELECT COUNT(*) ${ITENS} AND it.QUANTIDADE = 0)`,
	QUANTIDADE_TOTAL: `(SELECT COALESCE(SUM(it.QUANTIDADE), 0) ${ITENS})`,
	// Diferenças do bloco K280: movimentos TIPO I com o número do inventário (mvto_produtos não tem a empresa)
	DIFERENCAS_K280: `(SELECT COUNT(*) FROM mvto_produtos mk WHERE mk.TIPO = 'I' AND mk.CHAVE_MVTO = ${NUMERO})`,
	DIAS: "IF(i.DATA_INICIAL > '1900-01-01' AND i.DATA_FINAL > '1900-01-01', DATEDIFF(i.DATA_FINAL, i.DATA_INICIAL) + 1, NULL)",
	SITUACAO_NOME: `CASE i.SITUACAO ${Object.entries(SITUACOES).map(([v, t]) => `WHEN '${v}' THEN '${t}'`).join(' ')} ELSE '' END`,
};

/** Produto entre os itens do inventário. */
const comProduto = (condicao) => (valores) => `EXISTS (SELECT 1 ${ITENS} AND it.PRODUTO IN (${valores})${condicao})`;

/** Campos do filtro avançado. */
function campos() {
	return {
		codigo: { rotulo: 'Número do inventário', grupo: 'Identificação', tipo: 'numero', sql: NUMERO },
		filial: { rotulo: 'Empresa', grupo: 'Identificação', tipo: 'lista', sql: 'i.FILIAL' },
		situacao: { rotulo: 'Situação', grupo: 'Situação', tipo: 'lista', valorTexto: true, sql: 'i.SITUACAO' },
		tipo_custo: { rotulo: 'Custo base', grupo: 'Situação', tipo: 'lista', valorTexto: true, sql: "IF(i.TIPO_CUSTO_BASE = 'U', 'U', 'M')" },
		com_k280: { rotulo: 'Com diferenças do bloco K280 gravadas', grupo: 'Situação', tipo: 'sn', sql: `IF(${SQL.DIFERENCAS_K280} > 0, 'S', 'N')` },
		data_cadastro: { rotulo: 'Data de cadastro', grupo: 'Período', tipo: 'data', sql: 'i.DATA_CADASTRO' },
		data_inicial: { rotulo: 'Data inicial', grupo: 'Período', tipo: 'data', sql: 'i.DATA_INICIAL' },
		data_final: { rotulo: 'Data final', grupo: 'Período', tipo: 'data', sql: 'i.DATA_FINAL' },
		dias: { rotulo: 'Dias do período', grupo: 'Período', tipo: 'numero', sql: SQL.DIAS },
		itens: { rotulo: 'Quantidade de itens', grupo: 'Itens', tipo: 'numero', sql: SQL.ITENS },
		negativos: { rotulo: 'Itens com quantidade negativa', grupo: 'Itens', tipo: 'numero', sql: SQL.NEGATIVOS },
		zerados: { rotulo: 'Itens com quantidade zero', grupo: 'Itens', tipo: 'numero', sql: SQL.ZERADOS },
		valor_total: { rotulo: 'Valor total do inventário', grupo: 'Itens', tipo: 'numero', sql: SQL.VALOR_TOTAL },
		quantidade_total: { rotulo: 'Soma das quantidades', grupo: 'Itens', tipo: 'numero', sql: SQL.QUANTIDADE_TOTAL },
		diferencas_k280: { rotulo: 'Diferenças do bloco K280', grupo: 'Itens', tipo: 'numero', sql: SQL.DIFERENCAS_K280 },
		produto: {
			rotulo: 'Produto no inventário', grupo: 'Produtos', tipo: 'lista', sql: 'i.ID', emLista: comProduto(''),
			busca: { endpoint: '/produto/cadastro', titulo: 'Selecionar produto' },
		},
		produto_negativo: {
			rotulo: 'Produto com quantidade negativa', grupo: 'Produtos', tipo: 'lista', sql: 'i.ID', emLista: comProduto(' AND it.QUANTIDADE < 0'),
			busca: { endpoint: '/produto/cadastro', titulo: 'Selecionar produto' },
		},
	};
}

/*
 * Colunas da grid. Tipos próprios da tela (desenhados no front): inventario (número em destaque e o custo base),
 * empresa, periodo (data inicial a data final) e situacao (selo). Os demais usam o desenho padrão do tipo.
 */
function colunas() {
	return {
		inventario: { rotulo: 'Inventário', grupo: 'Identificação', tipo: 'inventario', fixa: true, padrao: true, dado: 'codigo', ordem: 'codigo' },
		empresa: { rotulo: 'Empresa', grupo: 'Identificação', tipo: 'empresa', padrao: true, dado: 'empresa', ordem: 'empresa' },
		periodo: { rotulo: 'Período', grupo: 'Período', tipo: 'periodo', padrao: true, dado: 'data_final', ordem: 'data_final' },
		data_cadastro: { rotulo: 'Cadastro', grupo: 'Período', tipo: 'data', padrao: true, dado: 'data_cadastro', ordem: 'data_cadastro' },
		tipo_custo: { rotulo: 'Custo base', grupo: 'Situação', tipo: 'texto', padrao: true, dado: 'tipo_custo_nome', ordem: 'tipo_custo' },
		itens: { rotulo: 'Itens', grupo: 'Itens', tipo: 'numero', padrao: true, dado: 'itens', ordem: 'itens' },
		valor_total: { rotulo: 'Valor total', grupo: 'Itens', tipo: 'moeda', padrao: true, dado: 'valor_total', ordem: 'valor_total' },
		situacao: { rotulo: 'Situação', grupo: 'Situação', tipo: 'situacao', padrao: true, dado: 'situacao', ordem: 'situacao' },
		negativos: { rotulo: 'Negativos', grupo: 'Itens', tipo: 'numero', dado: 'negativos', ordem: 'negativos' },
		data_inicial: { rotulo: 'Data inicial', grupo: 'Período', tipo: 'data', dado: 'data_inicial', ordem: 'data_inicial' },
		data_final: { rotulo: 'Data final', grupo: 'Período', tipo: 'data', dado: 'data_final', ordem: 'data_final' },
		dias: { rotulo: 'Dias do período', grupo: 'Período', tipo: 'numero', sql: SQL.DIAS },
		zerados: { rotulo: 'Itens zerados', grupo: 'Itens', tipo: 'numero', sql: SQL.ZERADOS },
		quantidade_total: { rotulo: 'Soma das quantidades', grupo: 'Itens', tipo: 'quantidade', sql: SQL.QUANTIDADE_TOTAL },
		diferencas_k280: { rotulo: 'Diferenças K280', grupo: 'Itens', tipo: 'numero', sql: SQL.DIFERENCAS_K280 },
	};
}

// Filtros prontos
const ATALHOS = [
	{ nome: 'Abertos', definicao: { op: 'E', itens: [{ campo: 'situacao', operador: 'em', valor: ['A'] }] } },
	{ nome: 'Com itens negativos', definicao: { op: 'E', itens: [{ campo: 'negativos', operador: 'maior', valor: 0 }] } },
	{ nome: 'Com erro na geração', definicao: { op: 'E', itens: [{ campo: 'situacao', operador: 'em', valor: ['X'] }] } },
	{ nome: 'Encerrados sem diferenças do bloco K280', definicao: { op: 'E', itens: [{ campo: 'situacao', operador: 'em', valor: ['E'] }, { campo: 'com_k280', operador: 'nao' }] } },
];

/** Todos os campos valem para quem consulta a tela. */
async function permitido() {
	return () => true;
}

/** GET /contabil_inventario/filtros — campos, operadores, opções das listas e filtros prontos. */
async function catalogo(req, res) {
	try {
		const opcoes = {
			filial: await competenciaFiltros.empresas(req),
			situacao: Object.entries(SITUACOES).map(([valor, texto]) => ({ valor, texto })),
			tipo_custo: Object.entries(TIPOS_CUSTO).map(([valor, texto]) => ({ valor, texto })),
		};
		const lista = catalogoPublico(campos(), await permitido(req))
			.map((c) => (opcoes[c.campo] ? { ...c, opcoes: opcoes[c.campo] } : c));
		res.json({ campos: lista, atalhos: ATALHOS });
	} catch (erro) {
		console.error('Erro ao montar o catálogo de filtros dos inventários:', erro);
		res.status(500).json({ message: 'Erro ao carregar os filtros avançados.' });
	}
}

module.exports = { SITUACOES, TIPOS_CUSTO, SQL, campos, colunas, permitido, catalogo, empresas: competenciaFiltros.empresas, dataSql };
