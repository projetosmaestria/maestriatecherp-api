const { catalogoPublico } = require('../../utils/filtro_avancado');
const bancoEmpresa = require('../../utils/banco_empresa');

/*
 * Filtro avançado e colunas da grid da listagem de Financeiro > Cadastros > Bancos
 * (controllers/financeiro/banco.js). A listagem usa o Sequelize sobre a tabela bancos (apelido "bancos").
 * Mantenha CAMPOS e COLUNAS alinhados ao incluir campos no cadastro.
 *
 * O código do banco fica gravado (sem chave estrangeira) em contas movimento, fornecedores, colaboradores,
 * cheques e extratos. Colaboradores (cad_vend) costumam ter só os 3 dígitos do COMPE (ex.: "341"), por isso
 * a comparação aceita o código completo ou os 3 primeiros dígitos.
 *
 * filialContas: condição de empresa das contas movimento (filiais.condicao(req, 'c.FILIAL')), para os números
 * de contas seguirem as empresas liberadas ao usuário. Sem ela (catálogos de grid_preferencia e filtro_salvo),
 * vale para todas.
 */

const P = () => bancoEmpresa.prefixo();
const sn = (expressao) => `IF(${expressao}, 'S', 'N')`;
const DATA = "NULLIF(bancos.DATA_CADASTRO, '0000-00-00')";

const CONTAS = () => `${P()}_financeiro.ct_mvto`;
const FORNECEDORES = () => `${P()}_publico.cad_forn`;
const COLABORADORES = () => `${P()}_publico.cad_vend`;

const qtdContas = (filialContas = '', ativas = false) =>
	`(SELECT COUNT(*) FROM ${CONTAS()} c WHERE c.BANCO = bancos.CODIGO${ativas ? " AND c.ATIVA <> 'N'" : ''}${filialContas})`;
const qtdFornecedores = () => `(SELECT COUNT(*) FROM ${FORNECEDORES()} f WHERE f.BANCO = bancos.CODIGO)`;
const qtdColaboradores = () => `(SELECT COUNT(*) FROM ${COLABORADORES()} v WHERE v.BANCO IN (bancos.CODIGO, LEFT(bancos.CODIGO, 3)))`;

/** Banco usado em algum cadastro ou movimento (não pode ser excluído, só inativado). Vale para todas as empresas. */
const EM_USO = () => `(EXISTS (SELECT 1 FROM ${CONTAS()} c WHERE c.BANCO = bancos.CODIGO)
	OR EXISTS (SELECT 1 FROM ${FORNECEDORES()} f WHERE f.BANCO = bancos.CODIGO)
	OR EXISTS (SELECT 1 FROM ${COLABORADORES()} v WHERE v.BANCO IN (bancos.CODIGO, LEFT(bancos.CODIGO, 3)))
	OR EXISTS (SELECT 1 FROM ${P()}_financeiro.cheques q WHERE q.BANCO = bancos.CODIGO)
	OR EXISTS (SELECT 1 FROM ${P()}_financeiro.cheques_temporarios t WHERE t.BANCO = bancos.CODIGO)
	OR EXISTS (SELECT 1 FROM ${P()}_financeiro.ent_desc d WHERE d.BANCO = bancos.CODIGO)
	OR EXISTS (SELECT 1 FROM ${P()}_principal.previsao_ct_cheques p WHERE p.BANCO = bancos.CODIGO)
	OR EXISTS (SELECT 1 FROM ${P()}_publico.cad_extratobanco_tabela e WHERE e.BANCO = bancos.CODIGO)
	OR EXISTS (SELECT 1 FROM ${P()}_publico.cad_extratobanco_texto x WHERE x.BANCO = bancos.CODIGO))`;

/** Campos do filtro avançado. */
function campos(filialContas = '') {
	return {
		// Identificação
		codigo: { rotulo: 'Código (COMPE com dígito)', grupo: 'Identificação', tipo: 'texto', sql: 'bancos.CODIGO' },
		compe: { rotulo: 'Número COMPE (3 dígitos)', grupo: 'Identificação', tipo: 'texto', sql: 'LEFT(bancos.CODIGO, 3)' },
		nome: { rotulo: 'Nome do banco', grupo: 'Identificação', tipo: 'texto', sql: 'bancos.NOME' },
		ativo: { rotulo: 'Ativo', grupo: 'Identificação', tipo: 'sn', sql: sn("bancos.ATIVO <> 'N'") },
		data_cadastro: { rotulo: 'Data de cadastro', grupo: 'Identificação', tipo: 'data', sql: DATA },

		// Uso do banco
		get em_uso() {
			return {
				rotulo: 'Em uso (não pode ser excluído)', grupo: 'Uso', tipo: 'sn', sql: sn(EM_USO()),
				ajuda: 'Usado em contas movimento, fornecedores, colaboradores, cheques, desconto de títulos ou layouts e textos de extrato.',
			};
		},
		get contas() {
			return { rotulo: 'Contas movimento', grupo: 'Uso', tipo: 'numero', sql: qtdContas(filialContas) };
		},
		get contas_ativas() {
			return { rotulo: 'Contas movimento ativas', grupo: 'Uso', tipo: 'numero', sql: qtdContas(filialContas, true) };
		},
		get fornecedores() {
			return { rotulo: 'Fornecedores com conta no banco', grupo: 'Uso', tipo: 'numero', sql: qtdFornecedores() };
		},
		get colaboradores() {
			return { rotulo: 'Colaboradores com conta no banco', grupo: 'Uso', tipo: 'numero', sql: qtdColaboradores() };
		},
	};
}

/*
 * Colunas da grid: as padrão são as da listagem original (código, banco e situação). Tipos próprios da tela
 * (desenhados no front): banco e situacao.
 */
function colunas(filialContas = '') {
	return {
		codigo: { rotulo: 'Código', grupo: 'Identificação', tipo: 'texto', padrao: true, dado: 'codigo', ordem: 'codigo' },
		banco: { rotulo: 'Banco', grupo: 'Identificação', tipo: 'banco', fixa: true, padrao: true, dado: 'nome', ordem: 'nome' },
		ativo: { rotulo: 'Situação', grupo: 'Identificação', tipo: 'situacao', padrao: true, dado: 'ativo', ordem: 'ativo' },
		compe: { rotulo: 'Número COMPE', grupo: 'Identificação', tipo: 'texto', sql: 'LEFT(bancos.CODIGO, 3)' },
		data_cadastro: { rotulo: 'Cadastro', grupo: 'Identificação', tipo: 'data', sql: DATA },
		get contas() {
			return { rotulo: 'Contas movimento', grupo: 'Uso', tipo: 'numero', sql: `NULLIF(${qtdContas(filialContas)}, 0)` };
		},
		get nomes_contas() {
			return {
				rotulo: 'Nomes das contas movimento', grupo: 'Uso', tipo: 'texto',
				sql: `(SELECT GROUP_CONCAT(DISTINCT TRIM(c.NOME) ORDER BY c.NOME SEPARATOR ', ') FROM ${CONTAS()} c WHERE c.BANCO = bancos.CODIGO${filialContas})`,
			};
		},
		get fornecedores() {
			return { rotulo: 'Fornecedores', grupo: 'Uso', tipo: 'numero', sql: `NULLIF(${qtdFornecedores()}, 0)` };
		},
		get colaboradores() {
			return { rotulo: 'Colaboradores', grupo: 'Uso', tipo: 'numero', sql: `NULLIF(${qtdColaboradores()}, 0)` };
		},
		get em_uso() {
			return { rotulo: 'Em uso', grupo: 'Uso', tipo: 'sn', sql: sn(EM_USO()) };
		},
	};
}

// Filtros prontos
const ATALHOS = [
	{ nome: 'Com conta movimento', definicao: { op: 'E', itens: [{ campo: 'contas', operador: 'maior', valor: 0 }] } },
	{ nome: 'Em uso', definicao: { op: 'E', itens: [{ campo: 'em_uso', operador: 'sim' }] } },
	{ nome: 'Sem uso (podem ser excluídos)', definicao: { op: 'E', itens: [{ campo: 'em_uso', operador: 'nao' }] } },
	{ nome: 'Inativos em uso', definicao: { op: 'E', itens: [{ campo: 'ativo', operador: 'nao' }, { campo: 'em_uso', operador: 'sim' }] } },
];

/** Todos os campos valem para quem consulta a tela. */
async function permitido() {
	return () => true;
}

/** GET /banco/filtros — campos, operadores e filtros prontos. */
async function catalogo(req, res) {
	try {
		res.json({ campos: catalogoPublico(campos(), await permitido(req)), atalhos: ATALHOS });
	} catch (erro) {
		console.error('Erro ao montar o catálogo de filtros de bancos:', erro);
		res.status(500).json({ message: 'Erro ao carregar os filtros avançados.' });
	}
}

module.exports = { campos, colunas, permitido, catalogo };
