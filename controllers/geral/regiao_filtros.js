const { QueryTypes } = require('sequelize');
const publico = require('../../databases/sq_publico');
const { catalogoPublico } = require('../../utils/filtro_avancado');
const bancoEmpresa = require('../../utils/banco_empresa');

/*
 * Filtro avançado e colunas da grid da listagem de Cadastros > Clientes > Regiões (controllers/geral/regiao.js).
 * A listagem usa o Sequelize sobre regioes (banco público, apelido "regioes"). A região não tem situação nem
 * data de cadastro: os dados vêm das sub-regiões (subregioes.REGIAO), das cidades delas (subregiao_cidades) e
 * dos clientes delas (clientes_subregiao). Mantenha CAMPOS e COLUNAS alinhados ao incluir campos no cadastro.
 */

const PRINCIPAL = () => bancoEmpresa.banco('principal');
const consultar = (sql, replacements) => publico.query(sql, { type: QueryTypes.SELECT, replacements });

const UFS = ['AC', 'AL', 'AM', 'AP', 'BA', 'CE', 'DF', 'ES', 'GO', 'MA', 'MG', 'MS', 'MT', 'PA', 'PB', 'PE', 'PI', 'PR', 'RJ', 'RN', 'RO', 'RR', 'RS', 'SC', 'SE', 'SP', 'TO'];
// Sub-regiões da região (sem chave estrangeira: o desktop grava 0 para "sem região")
const DA_REGIAO = 's.REGIAO = regioes.CODIGO';
const SUBREGIOES = `subregioes s WHERE ${DA_REGIAO}`;
const CIDADES = `subregiao_cidades sc JOIN subregioes s ON s.CODIGO = sc.SUBREGIAO_ID WHERE ${DA_REGIAO}`;
const CLIENTES = `clientes_subregiao cs JOIN subregioes s ON s.CODIGO = cs.SUBREGIAO JOIN cad_clie c ON c.CODIGO = cs.CLIENTE WHERE ${DA_REGIAO}`;

const QTD_SUBREGIOES = `(SELECT COUNT(*) FROM ${SUBREGIOES})`;
const QTD_SEM_VENDEDOR = `(SELECT COUNT(*) FROM ${SUBREGIOES} AND COALESCE(s.VENDEDOR_ID, 0) = 0)`;
const QTD_CIDADES = `(SELECT COUNT(DISTINCT sc.IBGE) FROM ${CIDADES})`;
const QTD_CLIENTES = `(SELECT COUNT(DISTINCT cs.CLIENTE) FROM ${CLIENTES})`;
const QTD_CLIENTES_ATIVOS = `(SELECT COUNT(DISTINCT cs.CLIENTE) FROM ${CLIENTES} AND c.ATIVO = 'S')`;
// Data como texto AAAA-MM-DD (sem fuso); data zerada do desktop = sem data
const ULTIMA_COMPRA = `(SELECT DATE_FORMAT(MAX(c.ULTIMA_COMPRA), '%Y-%m-%d') FROM ${CLIENTES} AND c.ULTIMA_COMPRA > '0000-00-00')`;
const QTD_REGRAS = () => `(SELECT COUNT(*) FROM ${PRINCIPAL()}.regra_comis_marketplace_regiao m WHERE m.REGIAO_ID = regioes.CODIGO)`;
const NOME_VENDEDOR = "COALESCE(NULLIF(TRIM(v.APELIDO), ''), TRIM(v.NOME))";

/** Campos do filtro avançado. */
function campos() {
	return {
		// Identificação
		codigo: { rotulo: 'Código', grupo: 'Identificação', tipo: 'numero', sql: 'regioes.CODIGO' },
		nome: { rotulo: 'Nome', grupo: 'Identificação', tipo: 'texto', sql: 'regioes.NOME' },

		// Sub-regiões da região
		qtd_subregioes: { rotulo: 'Quantidade de sub-regiões', grupo: 'Sub-regiões', tipo: 'numero', sql: QTD_SUBREGIOES },
		qtd_subregioes_sem_vendedor: { rotulo: 'Sub-regiões sem vendedor', grupo: 'Sub-regiões', tipo: 'numero', sql: QTD_SEM_VENDEDOR },
		subregiao_vendedor: {
			rotulo: 'Vendedor de alguma sub-região', grupo: 'Sub-regiões', tipo: 'lista', sql: 'regioes.CODIGO',
			emLista: (valores) => `EXISTS (SELECT 1 FROM ${SUBREGIOES} AND s.VENDEDOR_ID IN (${valores}))`,
			semValor: `NOT EXISTS (SELECT 1 FROM ${SUBREGIOES} AND s.VENDEDOR_ID > 0)`,
		},
		qtd_cidades: { rotulo: 'Quantidade de cidades', grupo: 'Cidades das sub-regiões', tipo: 'numero', sql: QTD_CIDADES },
		cidade_uf: {
			rotulo: 'UF de alguma cidade', grupo: 'Cidades das sub-regiões', tipo: 'lista', valorTexto: true, sql: 'regioes.CODIGO',
			emLista: (valores) => `EXISTS (SELECT 1 FROM ${CIDADES} AND sc.UF IN (${valores}))`,
			semValor: `NOT EXISTS (SELECT 1 FROM ${CIDADES})`,
		},
		cidade: {
			rotulo: 'Cidade', grupo: 'Cidades das sub-regiões', tipo: 'lista', sql: 'regioes.CODIGO',
			emLista: (valores) => `EXISTS (SELECT 1 FROM ${CIDADES} AND sc.IBGE IN (${valores}))`,
			semValor: `NOT EXISTS (SELECT 1 FROM ${CIDADES})`,
		},

		// Clientes das sub-regiões
		qtd_clientes: { rotulo: 'Quantidade de clientes', grupo: 'Clientes das sub-regiões', tipo: 'numero', sql: QTD_CLIENTES },
		qtd_clientes_ativos: { rotulo: 'Quantidade de clientes ativos', grupo: 'Clientes das sub-regiões', tipo: 'numero', sql: QTD_CLIENTES_ATIVOS },
		cliente_vendedor: {
			rotulo: 'Vendedor de algum cliente', grupo: 'Clientes das sub-regiões', tipo: 'lista', sql: 'regioes.CODIGO',
			emLista: (valores) => `EXISTS (SELECT 1 FROM ${CLIENTES} AND c.VENDEDOR IN (${valores}))`,
			semValor: `NOT EXISTS (SELECT 1 FROM ${CLIENTES} AND c.VENDEDOR > 0)`,
		},
		ultima_compra: { rotulo: 'Última compra de um cliente', grupo: 'Clientes das sub-regiões', tipo: 'data', sql: ULTIMA_COMPRA },

		// Outros cadastros
		qtd_regras_comissao: { rotulo: 'Regras de comissão de marketplace', grupo: 'Outros cadastros', tipo: 'numero', sql: QTD_REGRAS() },
	};
}

/* Colunas da grid: as padrão são as da listagem original. Tipo próprio da tela (desenhado no front): regiao. */
function colunas() {
	return {
		codigo: { rotulo: 'Cód.', tipo: 'numero', padrao: true, dado: 'codigo', ordem: 'codigo' },
		regiao: { rotulo: 'Região', grupo: 'Identificação', tipo: 'regiao', fixa: true, padrao: true, dado: 'nome', ordem: 'nome' },
		qtd_subregioes: { rotulo: 'Sub-regiões', grupo: 'Sub-regiões', tipo: 'numero', padrao: true, dado: 'qtd_subregioes', ordem: 'qtd_subregioes' },

		subregioes: { rotulo: 'Nomes das sub-regiões', grupo: 'Sub-regiões', tipo: 'texto', sql: `(SELECT GROUP_CONCAT(s.NOME ORDER BY s.NOME SEPARATOR ', ') FROM ${SUBREGIOES})` },
		vendedores_subregioes: {
			rotulo: 'Vendedores das sub-regiões', grupo: 'Sub-regiões', tipo: 'texto',
			sql: `(SELECT GROUP_CONCAT(DISTINCT ${NOME_VENDEDOR} ORDER BY 1 SEPARATOR ', ') FROM subregioes s JOIN cad_vend v ON v.CODIGO = s.VENDEDOR_ID WHERE ${DA_REGIAO})`,
		},
		qtd_subregioes_sem_vendedor: { rotulo: 'Sub-regiões sem vendedor', grupo: 'Sub-regiões', tipo: 'numero', sql: QTD_SEM_VENDEDOR },
		qtd_cidades: { rotulo: 'Cidades', grupo: 'Cidades das sub-regiões', tipo: 'numero', sql: QTD_CIDADES },
		ufs: { rotulo: 'UFs das cidades', grupo: 'Cidades das sub-regiões', tipo: 'texto', sql: `(SELECT GROUP_CONCAT(DISTINCT sc.UF ORDER BY sc.UF SEPARATOR ', ') FROM ${CIDADES})` },
		qtd_clientes: { rotulo: 'Clientes', grupo: 'Clientes das sub-regiões', tipo: 'numero', sql: QTD_CLIENTES },
		qtd_clientes_ativos: { rotulo: 'Clientes ativos', grupo: 'Clientes das sub-regiões', tipo: 'numero', sql: QTD_CLIENTES_ATIVOS },
		vendedores_clientes: {
			rotulo: 'Vendedores dos clientes', grupo: 'Clientes das sub-regiões', tipo: 'texto',
			sql: `(SELECT GROUP_CONCAT(DISTINCT ${NOME_VENDEDOR} ORDER BY 1 SEPARATOR ', ') FROM ${CLIENTES.replace(' WHERE ', ' JOIN cad_vend v ON v.CODIGO = c.VENDEDOR WHERE ')})`,
		},
		ultima_compra: { rotulo: 'Última compra', grupo: 'Clientes das sub-regiões', tipo: 'data', sql: ULTIMA_COMPRA },
		qtd_regras_comissao: { rotulo: 'Regras de comissão', grupo: 'Outros cadastros', tipo: 'numero', sql: QTD_REGRAS() },
	};
}

// Filtros prontos
const ATALHOS = [
	{ nome: 'Sem sub-regiões', definicao: { op: 'E', itens: [{ campo: 'qtd_subregioes', operador: 'igual', valor: 0 }] } },
	{ nome: 'Com sub-região sem vendedor', definicao: { op: 'E', itens: [{ campo: 'qtd_subregioes_sem_vendedor', operador: 'maior', valor: 0 }] } },
	{ nome: 'Sem cidades nas sub-regiões', definicao: { op: 'E', itens: [{ campo: 'qtd_subregioes', operador: 'maior', valor: 0 }, { campo: 'qtd_cidades', operador: 'igual', valor: 0 }] } },
	{ nome: 'Sem clientes', definicao: { op: 'E', itens: [{ campo: 'qtd_clientes', operador: 'igual', valor: 0 }] } },
	{ nome: 'Sem compra há mais de 180 dias', definicao: { op: 'E', itens: [{ campo: 'ultima_compra', operador: 'mais_de_dias', valor: 180 }] } },
];

/** Todos os campos valem para quem consulta a tela. */
async function permitido() {
	return () => true;
}

/** Vendedores (ativos primeiro) para as listas do filtro. */
function vendedores() {
	return consultar(`SELECT v.CODIGO valor, IF(v.ATIVO = 'N', CONCAT(${NOME_VENDEDOR}, ' (inativo)'), ${NOME_VENDEDOR}) texto
		FROM cad_vend v WHERE ${NOME_VENDEDOR} <> '' ORDER BY v.ATIVO = 'N', 2`).catch(() => []);
}

/** Cidades já usadas em alguma sub-região (a lista de municípios inteira seria grande demais para escolher). */
function cidadesUsadas() {
	return consultar(`SELECT DISTINCT IBGE valor, CONCAT(TRIM(CIDADE), '/', UF) texto FROM subregiao_cidades ORDER BY 2`).catch(() => []);
}

/** GET /regiao/filtros — campos, operadores, opções das listas e filtros prontos. */
async function catalogo(req, res) {
	try {
		const [listaVendedores, cidades] = await Promise.all([vendedores(), cidadesUsadas()]);
		const opcoes = {
			subregiao_vendedor: listaVendedores, cliente_vendedor: listaVendedores, cidade: cidades,
			cidade_uf: UFS.map((uf) => ({ valor: uf, texto: uf })),
		};
		const lista = catalogoPublico(campos(), await permitido(req))
			.map((c) => (opcoes[c.campo] ? { ...c, opcoes: opcoes[c.campo] } : c))
			.filter((c) => c.tipo !== 'lista' || c.busca || (c.opcoes && c.opcoes.length));
		res.json({ campos: lista, atalhos: ATALHOS });
	} catch (erro) {
		console.error('Erro ao montar o catálogo de filtros de regiões:', erro);
		res.status(500).json({ message: 'Erro ao carregar os filtros avançados.' });
	}
}

module.exports = { campos, colunas, permitido, catalogo, vendedores, cidadesUsadas, UFS, NOME_VENDEDOR };
