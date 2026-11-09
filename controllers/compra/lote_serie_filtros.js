const { catalogoPublico } = require('../../utils/filtro_avancado');
const bancoEmpresa = require('../../utils/banco_empresa');

/*
 * Filtro avançado e colunas da grid de Compras > Estoque > Lotes e séries (controllers/compra/lote_serie.js).
 * A listagem é SQL direto sobre publico.lotes_series ("ls"), com o produto (publico.cad_prod, "p"), o fornecedor
 * (publico.cad_forn, "f"), o saldo por lote dos setores das empresas liberadas ao usuário ("sal") e a divergência do
 * produto ("dv": setores em que o saldo do produto difere da soma dos lotes). Mantenha CAMPOS e COLUNAS alinhados.
 */

const VALIDADE = "IF(ls.DATA_VALID > '1900-01-01', ls.DATA_VALID, NULL)";
const FABRICACAO = "IF(ls.DATA_FABRIC > '1900-01-01', ls.DATA_FABRIC, NULL)";
const DIAS = `DATEDIFF(${VALIDADE}, CURDATE())`;
const SALDO = 'IFNULL(sal.saldo, 0)';
const FORNECEDOR = "NULLIF(TRIM(COALESCE(NULLIF(f.NOME_FANTASIA, ''), f.RAZAO_SOCIAL)), '')";
const DIVERGENCIA = "IF(IFNULL(dv.setores, 0) > 0, 'S', 'N')";
const SITUACOES = [
	{ valor: 'vencido', texto: 'Vencido' }, { valor: 'a_vencer', texto: 'Vence em até 30 dias' },
	{ valor: 'valido', texto: 'Dentro da validade' }, { valor: 'sem_validade', texto: 'Sem validade' },
];
const SITUACAO = `(CASE WHEN ${VALIDADE} IS NULL THEN 'sem_validade' WHEN ${DIAS} < 0 THEN 'vencido' WHEN ${DIAS} <= 30 THEN 'a_vencer' ELSE 'valido' END)`;

/** Campos do filtro avançado (inclusive os que não aparecem na grid). */
function campos() {
	return {
		// Lote / série
		codigo: { rotulo: 'Código do lote/série', grupo: 'Lote / série', tipo: 'numero', sql: 'ls.CODIGO' },
		lote: { rotulo: 'Lote', grupo: 'Lote / série', tipo: 'texto', sql: 'ls.LOTE' },
		serie: { rotulo: 'Série', grupo: 'Lote / série', tipo: 'texto', sql: 'ls.SERIE' },
		validade: { rotulo: 'Validade', grupo: 'Lote / série', tipo: 'data', sql: VALIDADE },
		dias_para_vencer: { rotulo: 'Dias para vencer', grupo: 'Lote / série', tipo: 'numero', sql: DIAS, ajuda: 'Negativo para lote vencido; vazio quando o lote não tem validade.' },
		situacao_validade: { rotulo: 'Situação da validade', grupo: 'Lote / série', tipo: 'lista', valorTexto: true, sql: SITUACAO },
		fabricacao: { rotulo: 'Fabricação', grupo: 'Lote / série', tipo: 'data', sql: FABRICACAO },
		ativo: { rotulo: 'Lote ativo', grupo: 'Lote / série', tipo: 'sn', sql: "IF(ls.ATIVO = 'N', 'N', 'S')" },
		fornecedor: { rotulo: 'Fornecedor', grupo: 'Lote / série', tipo: 'lista', sql: 'ls.FORNECEDOR', busca: { endpoint: '/fornecedor/', titulo: 'Selecionar fornecedor' } },
		fornecedor_nome: { rotulo: 'Nome do fornecedor', grupo: 'Lote / série', tipo: 'texto', sql: FORNECEDOR },

		// Saldo
		saldo: { rotulo: 'Saldo do lote', grupo: 'Saldo', tipo: 'numero', sql: SALDO, ajuda: 'Soma dos setores das empresas liberadas para você, na unidade do setor.' },
		divergencia: { rotulo: 'Divergência produto × lotes', grupo: 'Saldo', tipo: 'sn', sql: DIVERGENCIA, ajuda: 'O produto tem setor em que o saldo dele é diferente da soma dos lotes.' },

		// Produto
		produto: { rotulo: 'Produto', grupo: 'Produto', tipo: 'lista', sql: 'ls.PRODUTO', busca: { endpoint: '/produto/cadastro', titulo: 'Selecionar produto' } },
		produto_descricao: { rotulo: 'Descrição do produto', grupo: 'Produto', tipo: 'texto', sql: 'p.DESCRICAO' },
		produto_referencia: { rotulo: 'Referência do produto', grupo: 'Produto', tipo: 'texto', sql: 'p.NUM_ORIGINAL' },
		produto_ativo: { rotulo: 'Produto ativo', grupo: 'Produto', tipo: 'sn', sql: "IF(p.ATIVO = 'N', 'N', 'S')" },
		produto_controla: { rotulo: 'Produto controla lote/série', grupo: 'Produto', tipo: 'sn', sql: "IF(p.CONTR_LOTE_SERIE = 'S', 'S', 'N')", ajuda: 'Lote de produto que deixou de controlar lote/série continua cadastrado.' },
	};
}

/*
 * Colunas da grid. Tipos próprios da tela (desenhados no front): produto, lote, validade, setores e divergencia.
 */
function colunas() {
	return {
		produto: { rotulo: 'Produto', grupo: 'Produto', tipo: 'produto', fixa: true, padrao: true, dado: 'produto_descricao', ordem: 'produto' },
		lote: { rotulo: 'Lote / série', grupo: 'Lote / série', tipo: 'lote', fixa: true, padrao: true, dado: 'lote', ordem: 'lote' },
		validade: { rotulo: 'Validade', grupo: 'Lote / série', tipo: 'validade', padrao: true, dado: 'validade', ordem: 'validade' },
		saldo: { rotulo: 'Saldo', grupo: 'Saldo', tipo: 'quantidade', padrao: true, dado: 'saldo', ordem: 'saldo' },
		setores: { rotulo: 'Saldo por setor', grupo: 'Saldo', tipo: 'setores', padrao: true, dado: 'setores' },
		fornecedor: { rotulo: 'Fornecedor', grupo: 'Lote / série', tipo: 'texto', padrao: true, dado: 'fornecedor_nome', ordem: 'fornecedor' },
		divergencia: { rotulo: 'Divergência', grupo: 'Saldo', tipo: 'divergencia', padrao: true, dado: 'divergencia', ordem: 'divergencia' },

		fabricacao: { rotulo: 'Fabricação', grupo: 'Lote / série', tipo: 'data', dado: 'fabricacao', ordem: 'fabricacao' },
		codigo: { rotulo: 'Cód. lote', grupo: 'Lote / série', tipo: 'numero', dado: 'codigo', ordem: 'codigo' },
		ativo: { rotulo: 'Ativo', grupo: 'Lote / série', tipo: 'sn', dado: 'ativo' },
		produto_referencia: { rotulo: 'Referência', grupo: 'Produto', tipo: 'texto', sql: "NULLIF(TRIM(p.NUM_ORIGINAL), '')" },
		unidade: { rotulo: 'Unidade', grupo: 'Produto', tipo: 'texto', sql: `(SELECT TRIM(u.SIGLA) FROM ${bancoEmpresa.banco('publico')}.unid_prod u WHERE u.PRODUTO = ls.PRODUTO ORDER BY (u.PADR_ENT = 'S') DESC, u.ITEM LIMIT 1)` },
	};
}

// Filtros prontos
const ATALHOS = [
	{ nome: 'Vencidos com saldo', definicao: { op: 'E', itens: [{ campo: 'situacao_validade', operador: 'em', valor: ['vencido'] }, { campo: 'saldo', operador: 'maior', valor: 0 }] } },
	{ nome: 'Vencem em até 30 dias', definicao: { op: 'E', itens: [{ campo: 'situacao_validade', operador: 'em', valor: ['a_vencer'] }, { campo: 'saldo', operador: 'maior', valor: 0 }] } },
	{ nome: 'Sem validade', definicao: { op: 'E', itens: [{ campo: 'situacao_validade', operador: 'em', valor: ['sem_validade'] }] } },
	{ nome: 'Com divergência produto × lotes', definicao: { op: 'E', itens: [{ campo: 'divergencia', operador: 'sim' }] } },
];

/** Todos os campos valem para quem consulta a tela. */
async function permitido() {
	return () => true;
}

/** GET /lotes_series/filtros — campos, operadores, opções das listas e filtros prontos. */
async function catalogo(req, res) {
	try {
		const opcoes = { situacao_validade: SITUACOES };
		const lista = catalogoPublico(campos(), await permitido(req)).map((c) => (opcoes[c.campo] ? { ...c, opcoes: opcoes[c.campo] } : c));
		res.json({ campos: lista, atalhos: ATALHOS });
	} catch (erro) {
		console.error('Erro ao montar o catálogo de filtros de lotes e séries:', erro);
		res.status(500).json({ message: 'Erro ao carregar os filtros avançados.' });
	}
}

module.exports = { campos, colunas, permitido, catalogo, VALIDADE, FABRICACAO, DIAS, SALDO, FORNECEDOR, DIVERGENCIA, SITUACAO, SITUACOES };
