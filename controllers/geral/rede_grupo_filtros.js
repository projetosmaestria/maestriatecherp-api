const { QueryTypes } = require('sequelize');
const publico = require('../../databases/sq_publico');
const { catalogoPublico } = require('../../utils/filtro_avancado');
const bancoEmpresa = require('../../utils/banco_empresa');

/*
 * Filtro avançado e colunas da grid da listagem de Cadastros > Clientes > Redes e grupos
 * (controllers/geral/rede_grupo.js). A listagem usa o Sequelize sobre redes_grupos (banco público, apelido "redes_grupos").
 * Mantenha CAMPOS e COLUNAS alinhados ao incluir campos no cadastro.
 */

const PRINCIPAL = () => bancoEmpresa.banco('principal');
const consultar = (sql, replacements) => publico.query(sql, { type: QueryTypes.SELECT, replacements });

const UFS = ['AC', 'AL', 'AM', 'AP', 'BA', 'CE', 'DF', 'ES', 'GO', 'MA', 'MG', 'MS', 'MT', 'PA', 'PB', 'PE', 'PI', 'PR', 'RJ', 'RN', 'RO', 'RR', 'RS', 'SC', 'SE', 'SP', 'TO'];
// Cadastros que usam a rede (o desktop grava 0 para "sem rede")
const DA_REDE = 'c.REDE_GRUPO = redes_grupos.CODIGO';
const contar = (tabela, extra = '') => `(SELECT COUNT(*) FROM ${tabela} c WHERE ${DA_REDE}${extra})`;
// Data como texto AAAA-MM-DD (sem fuso); data zerada do desktop = sem data
const ULTIMA_COMPRA = `(SELECT DATE_FORMAT(MAX(c.ULTIMA_COMPRA), '%Y-%m-%d') FROM cad_clie c WHERE ${DA_REDE} AND c.ULTIMA_COMPRA > '0000-00-00')`;

/** Campos do filtro avançado. */
function campos() {
	return {
		// Identificação
		codigo: { rotulo: 'Código', grupo: 'Identificação', tipo: 'numero', sql: 'redes_grupos.CODIGO' },
		nome: { rotulo: 'Nome', grupo: 'Identificação', tipo: 'texto', sql: 'redes_grupos.NOME' },
		email: { rotulo: 'E-mail', grupo: 'Identificação', tipo: 'texto', sql: 'redes_grupos.EMAIL' },
		ativo: { rotulo: 'Ativa', grupo: 'Identificação', tipo: 'sn', sql: 'redes_grupos.ATIVO' },
		centro_custo: { rotulo: 'Centro de custo', grupo: 'Identificação', tipo: 'lista', sql: 'redes_grupos.CENTRO_CUSTO_ID', semValor: '(COALESCE(redes_grupos.CENTRO_CUSTO_ID, 0) = 0)' },
		data_cadastro: { rotulo: 'Data de cadastro', grupo: 'Identificação', tipo: 'data', sql: "IF(redes_grupos.DATA_CADASTRO > '0000-00-00', redes_grupos.DATA_CADASTRO, NULL)" },

		// Clientes da rede
		qtd_clientes: { rotulo: 'Quantidade de clientes', grupo: 'Clientes da rede', tipo: 'numero', sql: contar('cad_clie') },
		qtd_clientes_ativos: { rotulo: 'Quantidade de clientes ativos', grupo: 'Clientes da rede', tipo: 'numero', sql: contar('cad_clie', " AND c.ATIVO = 'S'") },
		cliente_uf: {
			rotulo: 'UF de algum cliente', grupo: 'Clientes da rede', tipo: 'lista', valorTexto: true, sql: 'redes_grupos.CODIGO',
			emLista: (valores) => `EXISTS (SELECT 1 FROM cad_clie c WHERE ${DA_REDE} AND c.ESTADO IN (${valores}))`,
			semValor: `NOT EXISTS (SELECT 1 FROM cad_clie c WHERE ${DA_REDE} AND TRIM(c.ESTADO) <> '')`,
		},
		cliente_vendedor: {
			rotulo: 'Vendedor de algum cliente', grupo: 'Clientes da rede', tipo: 'lista', sql: 'redes_grupos.CODIGO',
			emLista: (valores) => `EXISTS (SELECT 1 FROM cad_clie c WHERE ${DA_REDE} AND c.VENDEDOR IN (${valores}))`,
			semValor: `NOT EXISTS (SELECT 1 FROM cad_clie c WHERE ${DA_REDE} AND c.VENDEDOR > 0)`,
		},
		ultima_compra: { rotulo: 'Última compra de um cliente', grupo: 'Clientes da rede', tipo: 'data', sql: ULTIMA_COMPRA },

		// Outros cadastros
		qtd_prospects: { rotulo: 'Quantidade de prospects', grupo: 'Outros cadastros', tipo: 'numero', sql: contar('cad_clie_prospect') },
		qtd_fornecedores: { rotulo: 'Quantidade de fornecedores', grupo: 'Outros cadastros', tipo: 'numero', sql: contar('cad_forn') },
	};
}

/*
 * Colunas da grid: as padrão são as da listagem original. Tipos próprios da tela (desenhados no front): rede,
 * centro_custo e situacao.
 */
function colunas() {
	return {
		codigo: { rotulo: 'Cód.', tipo: 'numero', padrao: true, dado: 'codigo', ordem: 'codigo' },
		rede: { rotulo: 'Rede/grupo', grupo: 'Identificação', tipo: 'rede', fixa: true, padrao: true, dado: 'nome', ordem: 'nome' },
		centro_custo: { rotulo: 'Centro de custo', grupo: 'Identificação', tipo: 'centro_custo', padrao: true, dado: 'centro_custo_nome', ordem: false },
		qtd_clientes: { rotulo: 'Clientes', grupo: 'Clientes da rede', tipo: 'numero', padrao: true, dado: 'qtd_clientes', ordem: 'qtd_clientes' },
		ativo: { rotulo: 'Situação', grupo: 'Identificação', tipo: 'situacao', padrao: true, dado: 'ativo', ordem: 'ativo' },

		email: { rotulo: 'E-mail', grupo: 'Identificação', tipo: 'texto', dado: 'email', ordem: 'email' },
		qtd_clientes_ativos: { rotulo: 'Clientes ativos', grupo: 'Clientes da rede', tipo: 'numero', sql: contar('cad_clie', " AND c.ATIVO = 'S'") },
		ufs: { rotulo: 'UFs dos clientes', grupo: 'Clientes da rede', tipo: 'texto', sql: `(SELECT GROUP_CONCAT(DISTINCT c.ESTADO ORDER BY c.ESTADO SEPARATOR ', ') FROM cad_clie c WHERE ${DA_REDE} AND TRIM(c.ESTADO) <> '')` },
		vendedores: {
			rotulo: 'Vendedores dos clientes', grupo: 'Clientes da rede', tipo: 'texto',
			sql: `(SELECT GROUP_CONCAT(DISTINCT COALESCE(NULLIF(TRIM(v.APELIDO), ''), TRIM(v.NOME)) ORDER BY 1 SEPARATOR ', ') FROM cad_clie c JOIN cad_vend v ON v.CODIGO = c.VENDEDOR WHERE ${DA_REDE})`,
		},
		ultima_compra: { rotulo: 'Última compra', grupo: 'Clientes da rede', tipo: 'data', sql: ULTIMA_COMPRA },
		qtd_prospects: { rotulo: 'Prospects', grupo: 'Outros cadastros', tipo: 'numero', sql: contar('cad_clie_prospect') },
		qtd_fornecedores: { rotulo: 'Fornecedores', grupo: 'Outros cadastros', tipo: 'numero', sql: contar('cad_forn') },
		data_cadastro: { rotulo: 'Cadastro', grupo: 'Identificação', tipo: 'data', dado: 'data_cadastro', ordem: 'data_cadastro' },
	};
}

// Filtros prontos
const ATALHOS = [
	{ nome: 'Sem clientes', definicao: { op: 'E', itens: [{ campo: 'qtd_clientes', operador: 'igual', valor: 0 }] } },
	{ nome: 'Sem centro de custo', definicao: { op: 'E', itens: [{ campo: 'centro_custo', operador: 'vazio' }] } },
	{ nome: 'Sem compra há mais de 180 dias', definicao: { op: 'E', itens: [{ campo: 'ultima_compra', operador: 'mais_de_dias', valor: 180 }] } },
	{ nome: 'Inativas com clientes ativos', definicao: { op: 'E', itens: [{ campo: 'ativo', operador: 'nao' }, { campo: 'qtd_clientes_ativos', operador: 'maior', valor: 0 }] } },
];

/** Todos os campos valem para quem consulta a tela. */
async function permitido() {
	return () => true;
}

/** GET /rede_grupo/filtros — campos, operadores, opções das listas e filtros prontos. */
async function catalogo(req, res) {
	try {
		const [centros, vendedores] = await Promise.all([
			consultar(`SELECT CODIGO valor, CONCAT(CODIGO, ' - ', TRIM(NOME)) texto FROM ${PRINCIPAL()}.centro_custo WHERE TRIM(NOME) <> '' ORDER BY NOME`).catch(() => []),
			consultar(`SELECT CODIGO valor, IF(ATIVO = 'N', CONCAT(COALESCE(NULLIF(TRIM(APELIDO), ''), TRIM(NOME)), ' (inativo)'), COALESCE(NULLIF(TRIM(APELIDO), ''), TRIM(NOME))) texto
				FROM cad_vend WHERE COALESCE(NULLIF(TRIM(NOME), ''), TRIM(APELIDO)) <> '' ORDER BY ATIVO = 'N', 2`).catch(() => []),
		]);
		const opcoes = { centro_custo: centros, cliente_vendedor: vendedores, cliente_uf: UFS.map((uf) => ({ valor: uf, texto: uf })) };
		const lista = catalogoPublico(campos(), await permitido(req))
			.map((c) => (opcoes[c.campo] ? { ...c, opcoes: opcoes[c.campo] } : c))
			.filter((c) => c.tipo !== 'lista' || c.busca || (c.opcoes && c.opcoes.length));
		res.json({ campos: lista, atalhos: ATALHOS });
	} catch (erro) {
		console.error('Erro ao montar o catálogo de filtros de redes/grupos:', erro);
		res.status(500).json({ message: 'Erro ao carregar os filtros avançados.' });
	}
}

module.exports = { campos, colunas, permitido, catalogo };
