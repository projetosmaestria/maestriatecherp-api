const { QueryTypes } = require('sequelize');
const publico = require('../../databases/sq_publico');
const { catalogoPublico } = require('../../utils/filtro_avancado');
const bancoEmpresa = require('../../utils/banco_empresa');

/*
 * Filtro avançado e colunas da grid de Compras / Estoque > Custos e Preços > Tabelas de preços
 * (controllers/compra/tabela_preco_cadastro.js). A listagem é SQL próprio sobre publico.tab_precos com o apelido "t".
 * Mantenha CAMPOS e COLUNAS alinhados ao incluir campos no cadastro.
 */

const P = () => bancoEmpresa.prefixo();
const consultar = (sql, replacements) => publico.query(sql, { replacements, type: QueryTypes.SELECT });

const AJUSTES_CUSTO = { L: 'Lucro bruto', P: 'Preços de venda' };
const AJUSTES_DESC = { P: 'Percentual', V: 'Valor' };
const TIPOS_REAJUSTE = { PERCENTUAL: 'Percentual', VALOR: 'Valor' };

const casos = (coluna, mapa) => `CASE ${coluna} ${Object.entries(mapa).map(([v, t]) => `WHEN '${v}' THEN '${t}'`).join(' ')} ELSE NULL END`;

// Contagens da linha (pela tabela "t")
const SQL = {
	produtos: '(SELECT COUNT(*) FROM prod_tabprecos pt WHERE pt.TABELA = t.CODIGO AND pt.PRECO > 0)',
	sem_preco: '(SELECT COUNT(*) FROM prod_tabprecos pt WHERE pt.TABELA = t.CODIGO AND pt.PRECO <= 0)',
	promocao: "(SELECT COUNT(*) FROM prod_tabprecos pt WHERE pt.TABELA = t.CODIGO AND pt.PROMOCAO > 0 AND (pt.VALID_PROM IS NULL OR pt.VALID_PROM < '1900-01-01' OR pt.VALID_PROM >= CURDATE()))",
	clientes: '(SELECT COUNT(*) FROM tabprecos_cliente tc WHERE tc.COD_TABELA = t.CODIGO)',
	vendedores: '(SELECT COUNT(*) FROM tabprecos_vendedor tv WHERE tv.COD_TABELA = t.CODIGO)',
	dependentes: '(SELECT COUNT(*) FROM tab_precos d WHERE d.TABELA_BASE_ID = t.CODIGO)',
	base: '(SELECT TRIM(b.DESCRICAO) FROM tab_precos b WHERE b.CODIGO = t.TABELA_BASE_ID AND t.TABELA_BASE_ID > 0)',
	reajuste: "IF(t.TIPO_REAJUSTE_TABELA_BASE = 'VALOR', t.VALOR_REAJUSTE_TABELA_BASE, t.PERCENTUAL_REAJUSTE_TABELA_BASE)",
	get periodicidade() { return `(SELECT TRIM(pe.periodicidade) FROM ${P()}_principal.editora_periodicidade pe WHERE pe.id = t.PERIODICIDADE AND t.PERIODICIDADE > 0)`; },
};

/** Campos do filtro avançado. */
function campos() {
	return {
		// Identificação
		codigo: { rotulo: 'Código', grupo: 'Identificação', tipo: 'numero', sql: 't.CODIGO' },
		descricao: { rotulo: 'Descrição', grupo: 'Identificação', tipo: 'texto', sql: 't.DESCRICAO' },
		codigo_externo: { rotulo: 'Código externo', grupo: 'Identificação', tipo: 'texto', sql: "COALESCE(t.CODIGO_EXTERNO, '')" },
		ativo: { rotulo: 'Ativa', grupo: 'Identificação', tipo: 'sn', sql: 't.ATIVO' },
		padrao: { rotulo: 'Tabela padrão', grupo: 'Identificação', tipo: 'sn', sql: 't.PADRAO' },
		consulta1: { rotulo: 'Tabela de consulta 1', grupo: 'Identificação', tipo: 'sn', sql: 't.CONSULTA1' },
		consulta2: { rotulo: 'Tabela de consulta 2', grupo: 'Identificação', tipo: 'sn', sql: 't.CONSULTA2' },
		site: { rotulo: 'Usada no site', grupo: 'Identificação', tipo: 'sn', sql: "COALESCE(t.SITE, 'N')" },
		data_cadastro: { rotulo: 'Data de cadastro', grupo: 'Identificação', tipo: 'data', sql: 't.DATA_CADASTRO' },

		// Regras de cálculo
		ajuste_custo: { rotulo: 'Ajuste pelo custo', grupo: 'Regras de cálculo', tipo: 'lista', valorTexto: true, sql: 't.AJUSTE_CUSTO' },
		ajuste_desc: { rotulo: 'Desconto máximo em', grupo: 'Regras de cálculo', tipo: 'lista', valorTexto: true, sql: 't.AJUSTE_DESC' },
		tabela_base: { rotulo: 'Tabela base', grupo: 'Regras de cálculo', tipo: 'lista', sql: 't.TABELA_BASE_ID', semValor: '(COALESCE(t.TABELA_BASE_ID, 0) = 0)' },
		tipo_reajuste: { rotulo: 'Tipo do reajuste sobre a base', grupo: 'Regras de cálculo', tipo: 'lista', valorTexto: true, sql: "IF(COALESCE(t.TABELA_BASE_ID, 0) > 0, t.TIPO_REAJUSTE_TABELA_BASE, NULL)" },
		reajuste: { rotulo: 'Reajuste sobre a base', grupo: 'Regras de cálculo', tipo: 'numero', sql: `IF(COALESCE(t.TABELA_BASE_ID, 0) > 0, ${SQL.reajuste}, NULL)` },
		dependentes: { rotulo: 'Tabelas que usam esta como base', grupo: 'Regras de cálculo', tipo: 'numero', sql: SQL.dependentes },
		periodicidade: { rotulo: 'Periodicidade (Editora)', grupo: 'Regras de cálculo', tipo: 'lista', sql: 'COALESCE(t.PERIODICIDADE, 0)', semValor: '(COALESCE(t.PERIODICIDADE, 0) = 0)' },

		// Produtos e uso
		produtos: { rotulo: 'Produtos com preço', grupo: 'Produtos e uso', tipo: 'numero', sql: SQL.produtos },
		sem_preco: { rotulo: 'Produtos sem preço', grupo: 'Produtos e uso', tipo: 'numero', sql: SQL.sem_preco },
		promocao: { rotulo: 'Produtos em promoção', grupo: 'Produtos e uso', tipo: 'numero', sql: SQL.promocao },
		clientes: { rotulo: 'Clientes vinculados', grupo: 'Produtos e uso', tipo: 'numero', sql: SQL.clientes },
		vendedores: { rotulo: 'Colaboradores vinculados', grupo: 'Produtos e uso', tipo: 'numero', sql: SQL.vendedores },
		vendedor: {
			rotulo: 'Liberada ao colaborador', grupo: 'Produtos e uso', tipo: 'lista',
			sql: '(SELECT MIN(tv.VENDEDOR) FROM tabprecos_vendedor tv WHERE tv.COD_TABELA = t.CODIGO)',
			emLista: (valores) => `EXISTS (SELECT 1 FROM tabprecos_vendedor tv WHERE tv.COD_TABELA = t.CODIGO AND tv.VENDEDOR IN (${valores}))`,
			semValor: 'NOT EXISTS (SELECT 1 FROM tabprecos_vendedor tv WHERE tv.COD_TABELA = t.CODIGO)',
		},
	};
}

/*
 * Colunas da grid. Tipos próprios da tela (desenhados no front): tabela (descrição com os selos Padrão, Consulta 1,
 * Consulta 2 e Inativa) e base (tabela base com o reajuste).
 */
function colunas() {
	return {
		descricao: { rotulo: 'Tabela de preços', grupo: 'Identificação', tipo: 'tabela', fixa: true, padrao: true, dado: 'descricao', ordem: 'descricao' },
		tabela_base: { rotulo: 'Tabela base', grupo: 'Regras de cálculo', tipo: 'base', padrao: true, dado: 'tabela_base', ordem: 'tabela_base' },
		produtos: { rotulo: 'Produtos com preço', grupo: 'Produtos e uso', tipo: 'quantidade', padrao: true, dado: 'produtos', ordem: 'produtos' },
		clientes: { rotulo: 'Clientes', grupo: 'Produtos e uso', tipo: 'quantidade', padrao: true, dado: 'clientes', ordem: 'clientes' },
		vendedores: { rotulo: 'Colaboradores', grupo: 'Produtos e uso', tipo: 'quantidade', padrao: true, dado: 'vendedores', ordem: 'vendedores' },
		data_cadastro: { rotulo: 'Cadastro', grupo: 'Identificação', tipo: 'data', padrao: true, dado: 'data_cadastro', ordem: 'data_cadastro' },

		codigo: { rotulo: 'Código', grupo: 'Identificação', tipo: 'numero', dado: 'codigo', ordem: 'codigo' },
		codigo_externo: { rotulo: 'Código externo', grupo: 'Identificação', tipo: 'texto', dado: 'codigo_externo', ordem: 'codigo_externo' },
		site: { rotulo: 'Usada no site', grupo: 'Identificação', tipo: 'sn', dado: 'site', ordem: 'site' },
		ajuste_custo: { rotulo: 'Ajuste pelo custo', grupo: 'Regras de cálculo', tipo: 'texto', sql: casos('t.AJUSTE_CUSTO', AJUSTES_CUSTO) },
		ajuste_desc: { rotulo: 'Desconto máximo em', grupo: 'Regras de cálculo', tipo: 'texto', sql: casos('t.AJUSTE_DESC', AJUSTES_DESC) },
		dependentes: { rotulo: 'Tabelas dependentes', grupo: 'Regras de cálculo', tipo: 'quantidade', dado: 'dependentes', ordem: 'dependentes' },
		get periodicidade() { return { rotulo: 'Periodicidade', grupo: 'Regras de cálculo', tipo: 'texto', sql: SQL.periodicidade }; },
		sem_preco: { rotulo: 'Produtos sem preço', grupo: 'Produtos e uso', tipo: 'quantidade', sql: SQL.sem_preco },
		promocao: { rotulo: 'Em promoção', grupo: 'Produtos e uso', tipo: 'quantidade', sql: SQL.promocao },
	};
}

// Filtros prontos
const ATALHOS = [
	{ nome: 'Ativas', definicao: { op: 'E', itens: [{ campo: 'ativo', operador: 'sim' }] } },
	{ nome: 'Inativas', definicao: { op: 'E', itens: [{ campo: 'ativo', operador: 'nao' }] } },
	{ nome: 'Com tabela base', definicao: { op: 'E', itens: [{ campo: 'tabela_base', operador: 'preenchido' }] } },
	{ nome: 'Usadas no site', definicao: { op: 'E', itens: [{ campo: 'site', operador: 'sim' }] } },
	{ nome: 'Sem nenhum produto com preço', definicao: { op: 'E', itens: [{ campo: 'produtos', operador: 'igual', valor: 0 }] } },
];

/** Todos os campos valem para quem consulta a tela. */
async function permitido() {
	return () => true;
}

const doMapa = (mapa) => Object.entries(mapa).map(([valor, texto]) => ({ valor, texto }));

/** GET /tabela_preco_cadastro/filtros — campos, operadores, opções das listas e filtros prontos. */
async function catalogo(req, res) {
	try {
		const [tabelas, vendedores, periodicidades] = await Promise.all([
			consultar(`SELECT CODIGO valor, IF(ATIVO = 'N', CONCAT(TRIM(DESCRICAO), ' (inativa)'), TRIM(DESCRICAO)) texto FROM tab_precos
				WHERE TRIM(DESCRICAO) <> '' AND COALESCE(TABELA_BASE_ID, 0) = 0 ORDER BY ATIVO = 'N', DESCRICAO`).catch(() => []),
			consultar(`SELECT DISTINCT v.CODIGO valor, IF(v.ATIVO = 'N', CONCAT(COALESCE(NULLIF(TRIM(v.APELIDO), ''), TRIM(v.NOME)), ' (inativo)'), COALESCE(NULLIF(TRIM(v.APELIDO), ''), TRIM(v.NOME))) texto
				FROM cad_vend v JOIN tabprecos_vendedor tv ON tv.VENDEDOR = v.CODIGO ORDER BY v.ATIVO = 'N', 2`).catch(() => []),
			consultar(`SELECT id valor, TRIM(periodicidade) texto FROM ${P()}_principal.editora_periodicidade ORDER BY id`).catch(() => []),
		]);
		const opcoes = {
			ajuste_custo: doMapa(AJUSTES_CUSTO), ajuste_desc: doMapa(AJUSTES_DESC), tipo_reajuste: doMapa(TIPOS_REAJUSTE),
			tabela_base: tabelas, vendedor: vendedores, periodicidade: periodicidades,
		};
		const lista = catalogoPublico(campos(), await permitido(req))
			.map((c) => (opcoes[c.campo] ? { ...c, opcoes: opcoes[c.campo] } : c))
			.filter((c) => c.tipo !== 'lista' || (c.opcoes && c.opcoes.length));
		res.json({ campos: lista, atalhos: ATALHOS });
	} catch (erro) {
		console.error('Erro ao montar o catálogo de filtros de tabelas de preços:', erro);
		res.status(500).json({ message: 'Erro ao carregar os filtros avançados.' });
	}
}

module.exports = { campos, colunas, permitido, catalogo, SQL, AJUSTES_CUSTO, AJUSTES_DESC, TIPOS_REAJUSTE };
