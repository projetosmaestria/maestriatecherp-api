const { QueryTypes } = require('sequelize');
const publico = require('../../databases/sq_publico');
const { catalogoPublico } = require('../../utils/filtro_avancado');
const { vendedores, cidadesUsadas, UFS, NOME_VENDEDOR } = require('./regiao_filtros');

/*
 * Filtro avançado e colunas da grid da listagem de Cadastros > Clientes > Sub-regiões (controllers/geral/subregiao.js).
 * A listagem usa o Sequelize sobre subregioes (banco público, apelido "subregioes"); cidades em subregiao_cidades e
 * clientes em clientes_subregiao. Mantenha CAMPOS e COLUNAS alinhados ao incluir campos no cadastro.
 */

const consultar = (sql, replacements) => publico.query(sql, { type: QueryTypes.SELECT, replacements });

const DA_SUBREGIAO = 'subregioes.CODIGO';
const CIDADES = `subregiao_cidades sc WHERE sc.SUBREGIAO_ID = ${DA_SUBREGIAO}`;
const CLIENTES = `clientes_subregiao cs JOIN cad_clie c ON c.CODIGO = cs.CLIENTE WHERE cs.SUBREGIAO = ${DA_SUBREGIAO}`;

const QTD_CIDADES = `(SELECT COUNT(*) FROM ${CIDADES})`;
const QTD_CLIENTES = `(SELECT COUNT(*) FROM clientes_subregiao cs WHERE cs.SUBREGIAO = ${DA_SUBREGIAO})`;
const QTD_CLIENTES_ATIVOS = `(SELECT COUNT(*) FROM ${CLIENTES} AND c.ATIVO = 'S')`;
// Clientes cujo vendedor não é o da sub-região (só quando a sub-região tem vendedor)
const QTD_OUTRO_VENDEDOR = `(SELECT COUNT(*) FROM ${CLIENTES} AND COALESCE(subregioes.VENDEDOR_ID, 0) > 0 AND c.VENDEDOR <> subregioes.VENDEDOR_ID)`;
// Data como texto AAAA-MM-DD (sem fuso); data zerada do desktop = sem data
const ULTIMA_COMPRA = `(SELECT DATE_FORMAT(MAX(c.ULTIMA_COMPRA), '%Y-%m-%d') FROM ${CLIENTES} AND c.ULTIMA_COMPRA > '0000-00-00')`;

/** Campos do filtro avançado. */
function campos() {
	return {
		// Identificação
		codigo: { rotulo: 'Código', grupo: 'Identificação', tipo: 'numero', sql: 'subregioes.CODIGO' },
		nome: { rotulo: 'Nome', grupo: 'Identificação', tipo: 'texto', sql: 'subregioes.NOME' },
		regiao: { rotulo: 'Região', grupo: 'Identificação', tipo: 'lista', sql: 'subregioes.REGIAO', semValor: '(subregioes.REGIAO = 0)' },
		vendedor: { rotulo: 'Vendedor da sub-região', grupo: 'Identificação', tipo: 'lista', sql: 'COALESCE(subregioes.VENDEDOR_ID, 0)', semValor: '(COALESCE(subregioes.VENDEDOR_ID, 0) = 0)' },

		// Cidades
		qtd_cidades: { rotulo: 'Quantidade de cidades', grupo: 'Cidades', tipo: 'numero', sql: QTD_CIDADES },
		cidade_uf: {
			rotulo: 'UF de alguma cidade', grupo: 'Cidades', tipo: 'lista', valorTexto: true, sql: DA_SUBREGIAO,
			emLista: (valores) => `EXISTS (SELECT 1 FROM ${CIDADES} AND sc.UF IN (${valores}))`,
			semValor: `NOT EXISTS (SELECT 1 FROM ${CIDADES})`,
		},
		cidade: {
			rotulo: 'Cidade', grupo: 'Cidades', tipo: 'lista', sql: DA_SUBREGIAO,
			emLista: (valores) => `EXISTS (SELECT 1 FROM ${CIDADES} AND sc.IBGE IN (${valores}))`,
			semValor: `NOT EXISTS (SELECT 1 FROM ${CIDADES})`,
		},

		// Clientes
		qtd_clientes: { rotulo: 'Quantidade de clientes', grupo: 'Clientes da sub-região', tipo: 'numero', sql: QTD_CLIENTES },
		qtd_clientes_ativos: { rotulo: 'Quantidade de clientes ativos', grupo: 'Clientes da sub-região', tipo: 'numero', sql: QTD_CLIENTES_ATIVOS },
		qtd_clientes_outro_vendedor: {
			rotulo: 'Clientes com outro vendedor', grupo: 'Clientes da sub-região', tipo: 'numero', sql: QTD_OUTRO_VENDEDOR,
			ajuda: 'Clientes cujo vendedor no cadastro não é o vendedor da sub-região (só conta quando a sub-região tem vendedor).',
		},
		cliente_vendedor: {
			rotulo: 'Vendedor de algum cliente', grupo: 'Clientes da sub-região', tipo: 'lista', sql: DA_SUBREGIAO,
			emLista: (valores) => `EXISTS (SELECT 1 FROM ${CLIENTES} AND c.VENDEDOR IN (${valores}))`,
			semValor: `NOT EXISTS (SELECT 1 FROM ${CLIENTES} AND c.VENDEDOR > 0)`,
		},
		cliente_uf: {
			rotulo: 'UF de algum cliente', grupo: 'Clientes da sub-região', tipo: 'lista', valorTexto: true, sql: DA_SUBREGIAO,
			emLista: (valores) => `EXISTS (SELECT 1 FROM ${CLIENTES} AND c.ESTADO IN (${valores}))`,
			semValor: `NOT EXISTS (SELECT 1 FROM ${CLIENTES} AND TRIM(c.ESTADO) <> '')`,
		},
		ultima_compra: { rotulo: 'Última compra de um cliente', grupo: 'Clientes da sub-região', tipo: 'data', sql: ULTIMA_COMPRA },
	};
}

/*
 * Colunas da grid: as padrão são as da listagem original. Tipo próprio da tela (desenhado no front): subregiao.
 * Região e vendedor usam os nomes que a listagem já devolve (regiao_nome, vendedor_nome).
 */
function colunas() {
	return {
		codigo: { rotulo: 'Cód.', tipo: 'numero', padrao: true, dado: 'codigo', ordem: 'codigo' },
		subregiao: { rotulo: 'Sub-região', grupo: 'Identificação', tipo: 'subregiao', fixa: true, padrao: true, dado: 'nome', ordem: 'nome' },
		regiao: { rotulo: 'Região', grupo: 'Identificação', tipo: 'texto', padrao: true, dado: 'regiao_nome', ordem: 'regiao_nome' },
		vendedor: { rotulo: 'Vendedor', grupo: 'Identificação', tipo: 'texto', padrao: true, dado: 'vendedor_nome', ordem: 'vendedor_nome' },
		qtd_cidades: { rotulo: 'Cidades', grupo: 'Cidades', tipo: 'numero', padrao: true, dado: 'qtd_cidades', ordem: 'qtd_cidades' },
		qtd_clientes: { rotulo: 'Clientes', grupo: 'Clientes da sub-região', tipo: 'numero', padrao: true, dado: 'qtd_clientes', ordem: 'qtd_clientes' },

		cidades: { rotulo: 'Nomes das cidades', grupo: 'Cidades', tipo: 'texto', sql: `(SELECT GROUP_CONCAT(CONCAT(TRIM(sc.CIDADE), '/', sc.UF) ORDER BY sc.CIDADE SEPARATOR ', ') FROM ${CIDADES})` },
		ufs: { rotulo: 'UFs das cidades', grupo: 'Cidades', tipo: 'texto', sql: `(SELECT GROUP_CONCAT(DISTINCT sc.UF ORDER BY sc.UF SEPARATOR ', ') FROM ${CIDADES})` },
		qtd_clientes_ativos: { rotulo: 'Clientes ativos', grupo: 'Clientes da sub-região', tipo: 'numero', sql: QTD_CLIENTES_ATIVOS },
		qtd_clientes_outro_vendedor: { rotulo: 'Clientes com outro vendedor', grupo: 'Clientes da sub-região', tipo: 'numero', sql: QTD_OUTRO_VENDEDOR },
		vendedores_clientes: {
			rotulo: 'Vendedores dos clientes', grupo: 'Clientes da sub-região', tipo: 'texto',
			sql: `(SELECT GROUP_CONCAT(DISTINCT ${NOME_VENDEDOR} ORDER BY 1 SEPARATOR ', ') FROM clientes_subregiao cs JOIN cad_clie c ON c.CODIGO = cs.CLIENTE JOIN cad_vend v ON v.CODIGO = c.VENDEDOR WHERE cs.SUBREGIAO = ${DA_SUBREGIAO})`,
		},
		ultima_compra: { rotulo: 'Última compra', grupo: 'Clientes da sub-região', tipo: 'data', sql: ULTIMA_COMPRA },
	};
}

// Filtros prontos
const ATALHOS = [
	{ nome: 'Sem região', definicao: { op: 'E', itens: [{ campo: 'regiao', operador: 'vazio' }] } },
	{ nome: 'Sem vendedor', definicao: { op: 'E', itens: [{ campo: 'vendedor', operador: 'vazio' }] } },
	{ nome: 'Sem cidades', definicao: { op: 'E', itens: [{ campo: 'qtd_cidades', operador: 'igual', valor: 0 }] } },
	{ nome: 'Sem clientes', definicao: { op: 'E', itens: [{ campo: 'qtd_clientes', operador: 'igual', valor: 0 }] } },
	{ nome: 'Com clientes de outro vendedor', definicao: { op: 'E', itens: [{ campo: 'qtd_clientes_outro_vendedor', operador: 'maior', valor: 0 }] } },
	{ nome: 'Sem compra há mais de 180 dias', definicao: { op: 'E', itens: [{ campo: 'ultima_compra', operador: 'mais_de_dias', valor: 180 }] } },
];

/** Todos os campos valem para quem consulta a tela. */
async function permitido() {
	return () => true;
}

/** GET /subregiao/filtros — campos, operadores, opções das listas e filtros prontos. */
async function catalogo(req, res) {
	try {
		const [regioes, listaVendedores, cidades] = await Promise.all([
			consultar("SELECT CODIGO valor, CONCAT(CODIGO, ' - ', TRIM(NOME)) texto FROM regioes WHERE TRIM(NOME) <> '' ORDER BY NOME").catch(() => []),
			vendedores(),
			cidadesUsadas(),
		]);
		const ufs = UFS.map((uf) => ({ valor: uf, texto: uf }));
		const opcoes = { regiao: regioes, vendedor: listaVendedores, cliente_vendedor: listaVendedores, cidade: cidades, cidade_uf: ufs, cliente_uf: ufs };
		const lista = catalogoPublico(campos(), await permitido(req))
			.map((c) => (opcoes[c.campo] ? { ...c, opcoes: opcoes[c.campo] } : c))
			.filter((c) => c.tipo !== 'lista' || c.busca || (c.opcoes && c.opcoes.length));
		res.json({ campos: lista, atalhos: ATALHOS });
	} catch (erro) {
		console.error('Erro ao montar o catálogo de filtros de sub-regiões:', erro);
		res.status(500).json({ message: 'Erro ao carregar os filtros avançados.' });
	}
}

module.exports = { campos, colunas, permitido, catalogo };
