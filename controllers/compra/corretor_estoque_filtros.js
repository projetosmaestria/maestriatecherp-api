const { QueryTypes } = require('sequelize');
const { catalogoPublico } = require('../../utils/filtro_avancado');
const helper = require('../../utils/helper.util');
const bancoEmpresa = require('../../utils/banco_empresa');
const principal = require('../../databases/sq_principal');

/*
 * Filtro avançado e colunas da grid de Compras > Estoque > Corretor de estoque (controllers/compra/corretor_estoque.js).
 * A listagem é SQL direto sobre principal.corretor_estoque ("c"), com o setor ("s"), o responsável (publico.cad_vend,
 * "v"), o grupo ("g"), o subgrupo ("sg"), a marca ("mc"), o produto do filtro ("pf") e o resumo das diferenças
 * ("dif": corretor_diferenca sem as linhas "X" de quantidade zero que o desktop gravava). Mantenha CAMPOS e COLUNAS
 * alinhados.
 */

const PRI = () => bancoEmpresa.banco('principal');
const PUB = () => bancoEmpresa.banco('publico');

const SITUACOES = { A: 'Em processamento', E: 'Encerrado', R: 'Não concluído' };
const TIPOS = { E: 'Considerar o estoque atual', M: 'Considerar a movimentação', B: 'Balanço', Z: 'Sem diferenças' };

const SQL = {
	DATA: "DATE_FORMAT(c.DATA_ABERT, '%Y-%m-%d')",
	DATA_ENCER: "IF(c.DATA_ENCER > '1900-01-01', DATE_FORMAT(c.DATA_ENCER, '%Y-%m-%d'), NULL)",
	SETOR: "COALESCE(NULLIF(TRIM(s.NOME), ''), IF(c.FILTRO_SETOR > 0, CONCAT('Setor ', c.FILTRO_SETOR), 'Todos os setores'))",
	RESPONSAVEL: "COALESCE(CONVERT(NULLIF(TRIM(v.APELIDO), '') USING utf8mb4), CONVERT(NULLIF(TRIM(v.NOME), '') USING utf8mb4), IF(c.RESPONSAVEL > 0, CONCAT('Usuário ', c.RESPONSAVEL), NULL))",
	PRODUTOS: 'IFNULL(dif.produtos, 0)',
	ENTRADAS: 'IFNULL(dif.entradas, 0)',
	SAIDAS: 'IFNULL(dif.saidas, 0)',
	GRUPO: "IF(c.FILTRO_GRUPO > 0, CONCAT(c.FILTRO_GRUPO, ' - ', COALESCE(TRIM(g.NOME), '')), NULL)",
	SUBGRUPO: "IF(c.FILTRO_SUBGRUPO > 0, CONCAT(c.FILTRO_SUBGRUPO, ' - ', COALESCE(TRIM(sg.DESCRICAO), '')), NULL)",
	MARCA: "IF(c.FILTRO_MARCA > 0, CONCAT(c.FILTRO_MARCA, ' - ', COALESCE(TRIM(mc.DESCRICAO), '')), NULL)",
	PRODUTO: "IF(c.FILTRO_PRODUTO > 0, CONCAT(c.FILTRO_PRODUTO, ' - ', COALESCE(TRIM(pf.DESCRICAO), '')), NULL)",
	PRODUTOS_FILTRO: () => `(SELECT COUNT(*) FROM ${PRI()}.corretor_produtos cp WHERE cp.LIG_ID_CORRETOR = c.CODIGO)`,
	MOVIMENTOS: () => `(SELECT COUNT(*) FROM ${PRI()}.mvto_produtos mc2 WHERE mc2.CHAVE_MVTO = c.CODIGO AND mc2.TIPO = 'C' AND mc2.ENT_SAI IN ('E', 'S'))`,
};

/** Joins da listagem (o resumo das diferenças fica numa subconsulta agrupada). */
const FROM = () => `FROM ${PRI()}.corretor_estoque c
	LEFT JOIN ${PRI()}.setores s ON s.CODIGO = c.FILTRO_SETOR
	LEFT JOIN ${PUB()}.cad_vend v ON v.CODIGO = c.RESPONSAVEL
	LEFT JOIN ${PUB()}.cad_pgru g ON g.CODIGO = c.FILTRO_GRUPO AND c.FILTRO_GRUPO > 0
	LEFT JOIN ${PUB()}.subgrupos sg ON sg.CODIGO = c.FILTRO_SUBGRUPO AND sg.COD_GRUPO = c.FILTRO_GRUPO AND c.FILTRO_SUBGRUPO > 0
	LEFT JOIN ${PUB()}.cad_pmar mc ON mc.CODIGO = c.FILTRO_MARCA AND c.FILTRO_MARCA > 0
	LEFT JOIN ${PUB()}.cad_prod pf ON pf.CODIGO = c.FILTRO_PRODUTO AND c.FILTRO_PRODUTO > 0
	LEFT JOIN (SELECT d.LIG_ID_CORRETOR id, COUNT(*) produtos, SUM(d.ENTSAI = 'E') entradas, SUM(d.ENTSAI = 'S') saidas
		FROM ${PRI()}.corretor_diferenca d WHERE d.ENTSAI IN ('E', 'S') GROUP BY d.LIG_ID_CORRETOR) dif ON dif.id = c.CODIGO`;

/** Campos do filtro avançado (inclusive os que não aparecem na grid). */
function campos() {
	return {
		codigo: { rotulo: 'Nº do corretor', grupo: 'Corretor', tipo: 'numero', sql: 'c.CODIGO' },
		data: { rotulo: 'Data da correção', grupo: 'Corretor', tipo: 'data', sql: 'c.DATA_ABERT' },
		data_encerramento: { rotulo: 'Data do encerramento', grupo: 'Corretor', tipo: 'data', sql: 'c.DATA_ENCER' },
		situacao: { rotulo: 'Situação', grupo: 'Corretor', tipo: 'lista', valorTexto: true, sql: 'c.SITUACAO' },
		tipo: { rotulo: 'Tipo de correção', grupo: 'Corretor', tipo: 'lista', valorTexto: true, sql: 'c.TIPO_CORRECAO' },
		setor: { rotulo: 'Setor', grupo: 'Corretor', tipo: 'lista', sql: 'c.FILTRO_SETOR' },
		empresa: { rotulo: 'Empresa do setor', grupo: 'Corretor', tipo: 'lista', sql: 's.FILIAL' },
		responsavel: { rotulo: 'Responsável', grupo: 'Corretor', tipo: 'lista', sql: 'c.RESPONSAVEL' },
		observacao: { rotulo: 'Observação', grupo: 'Corretor', tipo: 'texto', sql: 'c.OBSERVACAO' },
		balanco: { rotulo: 'Nº do balanço usado', grupo: 'Corretor', tipo: 'numero', sql: 'NULLIF(c.FILTRO_BALANCO, 0)' },
		balanco_ligado: { rotulo: 'Nº do balanço aberto com este corretor', grupo: 'Corretor', tipo: 'numero', sql: 'NULLIF(c.LIG_BALANCO, 0)' },

		grupo: { rotulo: 'Filtro: grupo', grupo: 'Filtros usados', tipo: 'lista', sql: 'c.FILTRO_GRUPO' },
		marca: { rotulo: 'Filtro: marca', grupo: 'Filtros usados', tipo: 'lista', sql: 'c.FILTRO_MARCA' },
		// Produto entre os corrigidos (corretor_diferenca), não só o do filtro
		produto: { rotulo: 'Produto corrigido', grupo: 'Resultado', tipo: 'lista', busca: { endpoint: '/produto/cadastro', titulo: 'Selecionar produto' },
			sql: 'c.FILTRO_PRODUTO', get semValor() { return `(NOT EXISTS (SELECT 1 FROM ${PRI()}.corretor_diferenca d WHERE d.LIG_ID_CORRETOR = c.CODIGO AND d.ENTSAI IN ('E', 'S')))`; },
			emLista: (valores) => `(EXISTS (SELECT 1 FROM ${PRI()}.corretor_diferenca d WHERE d.LIG_ID_CORRETOR = c.CODIGO AND d.ENTSAI IN ('E', 'S') AND d.PRODUTO IN (${valores})))` },

		produtos: { rotulo: 'Produtos com diferença', grupo: 'Resultado', tipo: 'numero', sql: SQL.PRODUTOS },
		entradas: { rotulo: 'Produtos corrigidos com entrada', grupo: 'Resultado', tipo: 'numero', sql: SQL.ENTRADAS },
		saidas: { rotulo: 'Produtos corrigidos com saída', grupo: 'Resultado', tipo: 'numero', sql: SQL.SAIDAS },
	};
}

/* Colunas da grid. Tipos próprios da tela (desenhados no front): data_hora, situacao_corretor, tipo_corretor, filtros_corretor. */
function colunas() {
	return {
		codigo: { rotulo: 'Nº', grupo: 'Corretor', tipo: 'numero', fixa: true, padrao: true, dado: 'codigo', ordem: 'codigo' },
		data: { rotulo: 'Data', grupo: 'Corretor', tipo: 'data_hora', padrao: true, dado: 'data', ordem: 'data' },
		tipo: { rotulo: 'Tipo de correção', grupo: 'Corretor', tipo: 'tipo_corretor', fixa: true, padrao: true, dado: 'tipo', ordem: 'tipo' },
		setor: { rotulo: 'Setor', grupo: 'Corretor', tipo: 'texto', padrao: true, dado: 'setor_nome', ordem: 'setor' },
		filtros: { rotulo: 'Filtros', grupo: 'Corretor', tipo: 'filtros_corretor', padrao: true, dado: 'filtros_texto' },
		produtos: { rotulo: 'Produtos corrigidos', grupo: 'Resultado', tipo: 'numero', padrao: true, dado: 'produtos', ordem: 'produtos' },
		responsavel: { rotulo: 'Responsável', grupo: 'Corretor', tipo: 'texto', padrao: true, dado: 'responsavel_nome', ordem: 'responsavel' },
		situacao: { rotulo: 'Situação', grupo: 'Corretor', tipo: 'situacao_corretor', padrao: true, dado: 'situacao', ordem: 'situacao' },

		entradas: { rotulo: 'Com entrada', grupo: 'Resultado', tipo: 'numero', dado: 'entradas', ordem: 'entradas' },
		saidas: { rotulo: 'Com saída', grupo: 'Resultado', tipo: 'numero', dado: 'saidas', ordem: 'saidas' },
		movimentos: { rotulo: 'Movimentos gerados', grupo: 'Resultado', tipo: 'numero', get sql() { return SQL.MOVIMENTOS(); } },
		data_encerramento: { rotulo: 'Encerramento', grupo: 'Corretor', tipo: 'data', dado: 'data_encerramento', ordem: 'data_encerramento' },
		observacao: { rotulo: 'Observação', grupo: 'Corretor', tipo: 'texto', dado: 'observacao' },
		balanco: { rotulo: 'Balanço usado', grupo: 'Corretor', tipo: 'numero', sql: 'NULLIF(c.FILTRO_BALANCO, 0)' },
		balanco_ligado: { rotulo: 'Balanço aberto com ele', grupo: 'Corretor', tipo: 'numero', sql: 'NULLIF(c.LIG_BALANCO, 0)' },
		empresa: { rotulo: 'Empresa', grupo: 'Corretor', tipo: 'numero', dado: 'filial', ordem: 'empresa' },
		grupo: { rotulo: 'Grupo', grupo: 'Filtros usados', tipo: 'texto', sql: SQL.GRUPO },
		subgrupo: { rotulo: 'Subgrupo', grupo: 'Filtros usados', tipo: 'texto', sql: SQL.SUBGRUPO },
		marca: { rotulo: 'Marca', grupo: 'Filtros usados', tipo: 'texto', sql: SQL.MARCA },
		produtos_filtro: { rotulo: 'Produtos escolhidos', grupo: 'Filtros usados', tipo: 'numero', get sql() { return SQL.PRODUTOS_FILTRO(); } },
	};
}

const ATALHOS = [
	{ nome: 'Correções com diferença', definicao: { op: 'E', itens: [{ campo: 'produtos', operador: 'maior', valor: 0 }] } },
	{ nome: 'Últimos 90 dias', definicao: { op: 'E', itens: [{ campo: 'data', operador: 'ultimos_dias', valor: 90 }] } },
	{ nome: 'Pelo balanço', definicao: { op: 'E', itens: [{ campo: 'tipo', operador: 'em', valor: ['B'] }] } },
	{ nome: 'Não concluídos', definicao: { op: 'E', itens: [{ campo: 'situacao', operador: 'em', valor: ['R'] }] } },
];

/** Nenhum campo restrito além da permissão da tela. */
async function permitido() {
	return () => true;
}

const consultar = (sql) => principal.query(sql, { type: QueryTypes.SELECT });
const doMapa = (m) => Object.entries(m).map(([valor, texto]) => ({ valor, texto }));

/** GET /corretor_estoque/filtros — campos, operadores, opções das listas e filtros prontos. */
async function catalogo(req, res) {
	try {
		if (!(await helper.verificarPermissao('379.01', req.userId))) return res.status(403).json({ message: 'Sem permissão para consultar o corretor de estoque (379.01).' });
		const [setores, empresas, responsaveis, grupos, marcas] = await Promise.all([
			consultar(`SELECT CODIGO valor, CONCAT(CODIGO, ' - ', TRIM(NOME), ' (empresa ', FILIAL, ')') texto FROM ${PRI()}.setores ORDER BY NOME`).catch(() => []),
			consultar(`SELECT FILIAL valor, CONCAT(FILIAL, ' - ', COALESCE(NULLIF(TRIM(NOME_FANTASIA), ''), NOME_REDUZ)) texto FROM ${PRI()}.empresas ORDER BY FILIAL`).catch(() => []),
			consultar(`SELECT DISTINCT v.CODIGO valor, COALESCE(NULLIF(TRIM(v.APELIDO), ''), TRIM(v.NOME)) texto FROM ${PRI()}.corretor_estoque c
				JOIN ${PUB()}.cad_vend v ON v.CODIGO = c.RESPONSAVEL ORDER BY 2`).catch(() => []),
			consultar(`SELECT CODIGO valor, TRIM(NOME) texto FROM ${PUB()}.cad_pgru ORDER BY NOME`).catch(() => []),
			consultar(`SELECT CODIGO valor, TRIM(DESCRICAO) texto FROM ${PUB()}.cad_pmar ORDER BY DESCRICAO`).catch(() => []),
		]);
		const opcoes = { situacao: doMapa(SITUACOES), tipo: doMapa(TIPOS), setor: setores, empresa: empresas, responsavel: responsaveis, grupo: grupos, marca: marcas };
		const lista = catalogoPublico(campos(), await permitido(req))
			.map((c) => (opcoes[c.campo] ? { ...c, opcoes: opcoes[c.campo] } : c))
			.filter((c) => c.tipo !== 'lista' || c.busca || (c.opcoes && c.opcoes.length));
		res.json({ campos: lista, atalhos: ATALHOS });
	} catch (erro) {
		console.error('Erro ao montar o catálogo de filtros do corretor de estoque:', erro);
		res.status(500).json({ message: 'Erro ao carregar os filtros avançados.' });
	}
}

module.exports = { campos, colunas, permitido, catalogo, SQL, FROM, SITUACOES, TIPOS };
