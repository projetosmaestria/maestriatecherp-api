const { catalogoPublico } = require('../../utils/filtro_avancado');
const helper = require('../../utils/helper.util');
const bancoEmpresa = require('../../utils/banco_empresa');
const { QueryTypes } = require('sequelize');
const principal = require('../../databases/sq_principal');

/*
 * Filtro avançado e colunas da grid de Compra e Estoque > Estoque > Balanços (controllers/compra/balanco.js).
 * A listagem é SQL direto sobre principal.balancos ("b") com o setor ("s"), o grupo ("g"), o subgrupo ("sg"), a marca
 * ("mm") e os totais dos itens ("t": itens, contados, recontados, divergentes e valores pela foto). Mantenha CAMPOS e
 * COLUNAS alinhados.
 */

// Cadastros > Colaboradores > Configurar Permissões > 009 - Cadastro de produtos > Visualizar custos
const PERMISSAO_CUSTOS = '009.11';

const PRI = () => bancoEmpresa.banco('principal');
const PUB = () => bancoEmpresa.banco('publico');

const SITUACOES = { A: 'Aberto', E: 'Encerrado', R: 'Falha no encerramento' };

const SQL = {
	ABERTURA: "CONCAT(DATE_FORMAT(b.DATA_ABERT, '%Y-%m-%d'), ' ', TIME_FORMAT(b.HORA_ABERT, '%H:%i'))",
	ENCERRAMENTO: "IF(b.DATA_ENCER > '1900-01-01', CONCAT(DATE_FORMAT(b.DATA_ENCER, '%Y-%m-%d'), ' ', TIME_FORMAT(b.HORA_ENCER, '%H:%i')), NULL)",
	PREVISAO: "IF(b.DATA_PREVISTA_ENCERRAMENTO > '1900-01-01', CONCAT(DATE_FORMAT(b.DATA_PREVISTA_ENCERRAMENTO, '%Y-%m-%d'), ' ', TIME_FORMAT(b.HORA_PREVISTA_ENCERRAMENTO, '%H:%i')), NULL)",
	SETOR: "COALESCE(NULLIF(TRIM(s.NOME), ''), IF(b.SETOR > 0, CONCAT('Setor ', b.SETOR), 'Todos os setores'))",
	ALCANCE: "CONCAT_WS(' · ', IF(g.CODIGO IS NULL, NULL, CONCAT('Grupo ', TRIM(g.NOME))), IF(sg.CODIGO IS NULL, NULL, CONCAT('Subgrupo ', TRIM(sg.DESCRICAO))), IF(mm.CODIGO IS NULL, NULL, CONCAT('Marca ', TRIM(mm.DESCRICAO))), IF(t.lista > 0, 'Produtos escolhidos', NULL))",
	PERCENTUAL: 'IF(IFNULL(t.itens, 0) = 0, 0, ROUND(t.contados * 100 / t.itens, 1))',
	COLABORADORES: () => `(SELECT GROUP_CONCAT(COALESCE(NULLIF(TRIM(v.APELIDO), ''), TRIM(v.NOME)) ORDER BY v.NOME SEPARATOR ', ') FROM ${PRI()}.balanco_colaboradores bc
		JOIN ${PUB()}.cad_vend v ON v.CODIGO = bc.COLABORADOR_ID WHERE bc.BALANCO_ID = b.CODIGO)`,
};

/** Totais dos itens por balanço (subconsulta da listagem). */
const TOTAIS = () => `(SELECT i.BALANCO, COUNT(*) itens, SUM(i.DIGIT <> 0 OR i.REDIGIT <> 0) contados, SUM(i.REDIGIT <> 0) recontados,
		SUM(i.REDIGIT <> 0 AND i.DIGIT <> i.REDIGIT) divergentes, SUM(i.ESTOQUE * i.CUSTO) valor_foto,
		SUM(IF(i.REDIGIT <> 0, i.REDIGIT, i.DIGIT) * i.CUSTO) valor_contado,
		(SELECT COUNT(*) FROM ${PRI()}.corretor_produtos cp WHERE cp.LIG_ID_CORRETOR = MAX(bb.LIG_ID_CORRETOR)) lista
	FROM ${PRI()}.itens_balanco i JOIN ${PRI()}.balancos bb ON bb.CODIGO = i.BALANCO GROUP BY i.BALANCO)`;

function campos() {
	return {
		codigo: { rotulo: 'Nº do balanço', grupo: 'Balanço', tipo: 'numero', sql: 'b.CODIGO' },
		situacao: { rotulo: 'Situação', grupo: 'Balanço', tipo: 'lista', valorTexto: true, sql: 'b.SITUACAO' },
		data_abertura: { rotulo: 'Data de abertura', grupo: 'Balanço', tipo: 'data', sql: 'b.DATA_ABERT' },
		data_encerramento: { rotulo: 'Data de encerramento', grupo: 'Balanço', tipo: 'data', sql: "IF(b.DATA_ENCER > '1900-01-01', b.DATA_ENCER, NULL)" },
		data_prevista: { rotulo: 'Previsão de encerramento', grupo: 'Balanço', tipo: 'data', sql: "IF(b.DATA_PREVISTA_ENCERRAMENTO > '1900-01-01', b.DATA_PREVISTA_ENCERRAMENTO, NULL)" },
		setor: { rotulo: 'Setor', grupo: 'Balanço', tipo: 'lista', sql: 'b.SETOR' },
		empresa: { rotulo: 'Empresa do setor', grupo: 'Balanço', tipo: 'lista', sql: 's.FILIAL' },
		grupo: { rotulo: 'Grupo', grupo: 'Balanço', tipo: 'lista', sql: 'IFNULL(b.GRUPO, 0)' },
		marca: { rotulo: 'Marca', grupo: 'Balanço', tipo: 'lista', sql: 'IFNULL(b.MARCA, 0)' },
		todos_produtos: { rotulo: 'Balanço do setor inteiro', grupo: 'Balanço', tipo: 'sn', sql: "IF(b.GRUPO IS NULL AND b.SUBGRUPO IS NULL AND b.MARCA IS NULL AND IFNULL(t.lista, 0) = 0, 'S', 'N')", ajuda: 'Sem grupo, subgrupo, marca nem lista de produtos.' },
		colaboradores: { rotulo: 'Colaboradores da contagem', grupo: 'Balanço', tipo: 'texto', get sql() { return SQL.COLABORADORES(); } },
		itens: { rotulo: 'Quantidade de itens', grupo: 'Itens', tipo: 'numero', sql: 'IFNULL(t.itens, 0)' },
		contados: { rotulo: 'Itens contados', grupo: 'Itens', tipo: 'numero', sql: 'IFNULL(t.contados, 0)' },
		percentual: { rotulo: '% contado', grupo: 'Itens', tipo: 'numero', sql: SQL.PERCENTUAL },
		divergentes: { rotulo: 'Divergências (contagem × recontagem)', grupo: 'Itens', tipo: 'numero', sql: 'IFNULL(t.divergentes, 0)' },
		valor_foto: { rotulo: 'Valor do estoque (foto)', grupo: 'Itens', tipo: 'numero', unidade: 'R$', sql: 'IFNULL(t.valor_foto, 0)', permissao: PERMISSAO_CUSTOS },
		valor_contado: { rotulo: 'Valor contado', grupo: 'Itens', tipo: 'numero', unidade: 'R$', sql: 'IFNULL(t.valor_contado, 0)', permissao: PERMISSAO_CUSTOS },
	};
}

/* Colunas da grid. Tipos próprios: balanco (nº + setor), situacao_balanco, progresso (contados / itens). */
function colunas() {
	return {
		codigo: { rotulo: 'Balanço', grupo: 'Balanço', tipo: 'numero', fixa: true, padrao: true, dado: 'codigo', ordem: 'codigo' },
		setor: { rotulo: 'Setor', grupo: 'Balanço', tipo: 'balanco', fixa: true, padrao: true, dado: 'setor_nome', ordem: 'setor' },
		abertura: { rotulo: 'Abertura', grupo: 'Balanço', tipo: 'texto', padrao: true, dado: 'abertura', ordem: 'abertura' },
		encerramento: { rotulo: 'Encerramento', grupo: 'Balanço', tipo: 'texto', padrao: true, dado: 'encerramento', ordem: 'encerramento' },
		progresso: { rotulo: 'Contagem', grupo: 'Itens', tipo: 'progresso', padrao: true, dado: 'contados', ordem: 'percentual' },
		divergentes: { rotulo: 'Divergências', grupo: 'Itens', tipo: 'numero', padrao: true, dado: 'divergentes', ordem: 'divergentes' },
		situacao: { rotulo: 'Situação', grupo: 'Balanço', tipo: 'situacao_balanco', fixa: true, padrao: true, dado: 'situacao', ordem: 'situacao' },

		previsao: { rotulo: 'Previsão de encerramento', grupo: 'Balanço', tipo: 'texto', dado: 'previsao', ordem: 'previsao' },
		alcance: { rotulo: 'Grupo, subgrupo e marca', grupo: 'Balanço', tipo: 'texto', dado: 'alcance' },
		empresa: { rotulo: 'Empresa', grupo: 'Balanço', tipo: 'numero', dado: 'filial', ordem: 'empresa' },
		itens: { rotulo: 'Itens', grupo: 'Itens', tipo: 'numero', dado: 'itens', ordem: 'itens' },
		contados: { rotulo: 'Contados', grupo: 'Itens', tipo: 'numero', dado: 'contados' },
		recontados: { rotulo: 'Recontados', grupo: 'Itens', tipo: 'numero', dado: 'recontados' },
		percentual: { rotulo: '% contado', grupo: 'Itens', tipo: 'numero', dado: 'percentual', ordem: 'percentual' },
		colaboradores: { rotulo: 'Colaboradores', grupo: 'Balanço', tipo: 'texto', get sql() { return SQL.COLABORADORES(); } },
		corretor: { rotulo: 'Corretor ligado', grupo: 'Balanço', tipo: 'numero', sql: 'NULLIF(b.LIG_ID_CORRETOR, 0)' },
		valor_foto: { rotulo: 'Valor do estoque (foto)', grupo: 'Itens', tipo: 'moeda', sql: 'IFNULL(t.valor_foto, 0)', permissao: PERMISSAO_CUSTOS },
		valor_contado: { rotulo: 'Valor contado', grupo: 'Itens', tipo: 'moeda', sql: 'IFNULL(t.valor_contado, 0)', permissao: PERMISSAO_CUSTOS },
	};
}

const ATALHOS = [
	{ nome: 'Balanços abertos', definicao: { op: 'E', itens: [{ campo: 'situacao', operador: 'em', valor: ['A'] }] } },
	{ nome: 'Com divergências', definicao: { op: 'E', itens: [{ campo: 'divergentes', operador: 'maior', valor: 0 }] } },
	{ nome: 'Encerrados nos últimos 90 dias', definicao: { op: 'E', itens: [{ campo: 'data_encerramento', operador: 'ultimos_dias', valor: 90 }] } },
	{ nome: 'Setor inteiro', definicao: { op: 'E', itens: [{ campo: 'todos_produtos', operador: 'sim' }] } },
];

async function permitido(req) {
	const custos = !!(req && await helper.verificarPermissao(PERMISSAO_CUSTOS, req.userId));
	return (chave, campo) => !campo.permissao || (campo.permissao === PERMISSAO_CUSTOS && custos);
}

const consultar = (sql) => principal.query(sql, { type: QueryTypes.SELECT });
const doMapa = (m) => Object.entries(m).map(([valor, texto]) => ({ valor, texto }));

/** GET /balanco/filtros — campos, operadores, opções das listas e filtros prontos. */
async function catalogo(req, res) {
	try {
		if (!(await helper.verificarPermissao('088.01', req.userId))) return res.status(403).json({ message: 'Sem permissão para consultar os balanços (088.01).' });
		const [setores, empresas, grupos, marcas] = await Promise.all([
			consultar(`SELECT CODIGO valor, CONCAT(CODIGO, ' - ', TRIM(NOME), ' (empresa ', FILIAL, ')') texto FROM ${PRI()}.setores ORDER BY NOME`).catch(() => []),
			consultar(`SELECT FILIAL valor, CONCAT(FILIAL, ' - ', COALESCE(NULLIF(TRIM(NOME_FANTASIA), ''), NOME_REDUZ)) texto FROM ${PRI()}.empresas ORDER BY FILIAL`).catch(() => []),
			consultar(`SELECT CODIGO valor, TRIM(NOME) texto FROM ${PUB()}.cad_pgru ORDER BY NOME`).catch(() => []),
			consultar(`SELECT CODIGO valor, TRIM(DESCRICAO) texto FROM ${PUB()}.cad_pmar ORDER BY DESCRICAO`).catch(() => []),
		]);
		const opcoes = { situacao: doMapa(SITUACOES), setor: setores, empresa: empresas, grupo: grupos, marca: marcas };
		const lista = catalogoPublico(campos(), await permitido(req))
			.map((c) => (opcoes[c.campo] ? { ...c, opcoes: opcoes[c.campo] } : c))
			.filter((c) => c.tipo !== 'lista' || c.busca || (c.opcoes && c.opcoes.length));
		res.json({ campos: lista, atalhos: ATALHOS });
	} catch (erro) {
		console.error('Erro ao montar o catálogo de filtros de balanços:', erro);
		res.status(500).json({ message: 'Erro ao carregar os filtros avançados.' });
	}
}

module.exports = { campos, colunas, permitido, catalogo, SQL, TOTAIS, SITUACOES, PERMISSAO_CUSTOS };
