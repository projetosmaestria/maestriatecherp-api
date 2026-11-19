const { QueryTypes } = require('sequelize');
const principal = require('../../databases/sq_principal');
const helper = require('../../utils/helper.util');
const { catalogoPublico } = require('../../utils/filtro_avancado');
const bancoEmpresa = require('../../utils/banco_empresa');
const filiais = require('../../utils/filiais_usuario');

/*
 * Filtro avançado e colunas da grid de Compras > Cadastros > Setores de estoque (controllers/compra/setor.js).
 * A listagem usa o Sequelize sobre principal.setores (apelido "setores"). As marcações seguem o SAX desktop
 * (CADSETORES.pas): estoque atual e "padrão" gravam X/vazio; as demais, S/N. Mantenha CAMPOS e COLUNAS alinhados.
 * O valor do estoque (custo médio) só para quem tem "Visualizar custos" (009.11).
 */

const PERMISSAO_CUSTOS = '009.11';
const PRI = () => bancoEmpresa.banco('principal');
const PUB = () => bancoEmpresa.banco('publico');

/*
 * Marcações que o desktop criou depois (algumas bases ainda não têm DROPSHIP ou GERAR_BI): a API confere quais
 * existem (cache por empresa, 10 min) e, sem a coluna, a marcação vale o padrão "Não" e não é gravada.
 */
const OPCIONAIS = ['GERAR_LOTEPRODUCAO', 'SITE', 'DROPSHIP', 'GERAR_BI'];
let cacheColunas = null;
const cache = () => {
	if (!cacheColunas) cacheColunas = bancoEmpresa.porEmpresa(() => ({ em: 0, existentes: null }));
	return cacheColunas();
};
/** Colunas opcionais que existem em principal.setores (Set). */
async function colunasOpcionais() {
	const c = cache();
	if (c.existentes && Date.now() - c.em < 10 * 60 * 1000) return c.existentes;
	const linhas = await principal.query(`SELECT COLUMN_NAME c FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = :banco AND TABLE_NAME = 'setores' AND COLUMN_NAME IN (:colunas)`,
		{ replacements: { banco: `${bancoEmpresa.prefixo()}_principal`, colunas: OPCIONAIS }, type: QueryTypes.SELECT }).catch(() => null);
	if (!linhas) return new Set(OPCIONAIS);
	Object.assign(c, { em: Date.now(), existentes: new Set(linhas.map((l) => String(l.c).toUpperCase())) });
	return c.existentes;
}
function existe(coluna) {
	if (!OPCIONAIS.includes(coluna)) return true;
	try {
		const c = cache();
		return !c.existentes || c.existentes.has(coluna);
	} catch (erro) {
		return true; // fora de uma requisição (sem empresa): monta como se a coluna existisse
	}
}

const dataSql = (expr) => `IF(${expr} > '1900-01-01', DATE_FORMAT(${expr}, '%Y-%m-%d'), NULL)`;
const marcaX = (coluna) => `IF(setores.${coluna} = 'X', 'S', 'N')`;
const marcaSN = (coluna, padrao) => (existe(coluna) ? `COALESCE(NULLIF(setores.${coluna}, ''), '${padrao}')` : `'${padrao}'`);

const SQL = {
	produtos_estoque: () => `(SELECT COUNT(*) FROM ${PRI()}.prod_setor ps WHERE ps.SETOR = setores.CODIGO AND ps.ESTOQUE <> 0)`,
	// Índice IDX_MVTO_PRODUTOS_SETOR (scripts_banco/script_setores_classificacoes.sql) deixa esta contagem leve
	movimentos: () => `(SELECT COUNT(*) FROM ${PRI()}.mvto_produtos mv WHERE mv.SETOR = setores.CODIGO)`,
	colaboradores: () => `(SELECT COUNT(DISTINCT sv.VENDEDOR) FROM ${PUB()}.setores_vendedor sv WHERE sv.COD_SETOR = setores.CODIGO)`,
	// Saldo na unidade base (estoque × fator da unidade do setor) × custo médio do produto (por unidade base)
	valor_estoque: () => `(SELECT COALESCE(SUM(ps.ESTOQUE * IF(ps.FATOR_QTDE > 0, ps.FATOR_QTDE, 1) * COALESCE(p.CUSTO_MEDIO, 0)), 0)
		FROM ${PRI()}.prod_setor ps JOIN ${PUB()}.cad_prod p ON p.CODIGO = ps.PRODUTO WHERE ps.SETOR = setores.CODIGO AND ps.LIG_COD_REFERENCIA = 0 AND ps.ESTOQUE <> 0)`,
	estoque_atual: () => `(SELECT COALESCE(SUM(ps.ESTOQUE * IF(ps.FATOR_QTDE > 0, ps.FATOR_QTDE, 1)), 0) FROM ${PRI()}.prod_setor ps WHERE ps.SETOR = setores.CODIGO AND ps.LIG_COD_REFERENCIA = 0)`,
};

// Marcações do cadastro: [chave, coluna, rótulo, X/vazio?, padrão quando vazio]
const MARCACOES = [
	['est_atual', 'EST_ATUAL', 'Compõe o estoque atual', true],
	['estoque_real_vendas', 'ESTOQUE_REAL_VENDAS', 'Estoque real nas vendas', false, 'S'],
	['considerar_necessidade_compra', 'CONSIDERAR_NECESSIDADE_COMPRA', 'Considerar na necessidade de compra', false, 'S'],
	['padrao_venda', 'PADRAO_VENDA', 'Setor padrão de vendas', true],
	['padrao_compra', 'PADRAO_COMPRA', 'Setor padrão de compras', true],
	['padrao_producao', 'PADRAO_PRODUCAO', 'Setor padrão de produção', true],
	['gerar_loteproducao', 'GERAR_LOTEPRODUCAO', 'Gerar lote de produção', false, 'N'],
	['site', 'SITE', 'Site', false, 'N'],
	['dropship', 'DROPSHIP', 'Dropship', false, 'N'],
	['gerar_bi', 'GERAR_BI', 'Gerar BI', false, 'N'],
];
const sqlMarcacao = ([, coluna, , x, padrao]) => (x ? marcaX(coluna) : marcaSN(coluna, padrao));

/** Campos do filtro avançado. */
function campos() {
	const c = {
		nome: { rotulo: 'Nome', grupo: 'Identificação', tipo: 'texto', sql: 'setores.NOME' },
		codigo: { rotulo: 'Código', grupo: 'Identificação', tipo: 'numero', sql: 'setores.CODIGO' },
		empresa: { rotulo: 'Empresa', grupo: 'Identificação', tipo: 'lista', sql: 'setores.FILIAL', semValor: '(setores.FILIAL = 0)' },
		ativo: { rotulo: 'Ativo', grupo: 'Identificação', tipo: 'sn', sql: "COALESCE(setores.ATIVO, 'S')" },
		data_cadastro: { rotulo: 'Data de cadastro', grupo: 'Identificação', tipo: 'data', sql: dataSql('setores.DATA_CADASTRO') },
	};
	for (const m of MARCACOES) c[m[0]] = { rotulo: m[2], grupo: 'Marcações', tipo: 'sn', sql: sqlMarcacao(m) };
	Object.assign(c, {
		produtos_estoque: { rotulo: 'Produtos com estoque', grupo: 'Uso', tipo: 'numero', get sql() { return SQL.produtos_estoque(); } },
		movimentos: { rotulo: 'Movimentos de estoque', grupo: 'Uso', tipo: 'numero', get sql() { return SQL.movimentos(); } },
		colaboradores: { rotulo: 'Colaboradores com acesso', grupo: 'Uso', tipo: 'numero', ajuda: 'Colaboradores com o setor liberado em Colaboradores > Setores.', get sql() { return SQL.colaboradores(); } },
	});
	return c;
}

/*
 * Colunas da grid: as padrão são as da listagem original. Tipos próprios da tela (desenhados no front):
 * setor, empresa, contagem ("Nenhum" quando zero), marcacoes (resumo em selos) e situacao.
 */
function colunas() {
	const c = {
		setor: { rotulo: 'Setor', grupo: 'Identificação', tipo: 'setor', fixa: true, padrao: true, dado: 'nome', ordem: 'nome' },
		empresa: { rotulo: 'Empresa', grupo: 'Identificação', tipo: 'empresa', padrao: true, dado: 'empresa_nome', ordem: 'filial' },
		produtos_estoque: { rotulo: 'Produtos c/ estoque', grupo: 'Uso', tipo: 'contagem', padrao: true, dado: 'qtd_produtos_estoque', ordem: 'qtd_produtos_estoque' },
		marcacoes: { rotulo: 'Marcações', grupo: 'Marcações', tipo: 'marcacoes', padrao: true, dado: 'est_atual', ordem: false },
		ativo: { rotulo: 'Situação', grupo: 'Identificação', tipo: 'situacao', padrao: true, dado: 'ativo', ordem: 'ativo' },
		codigo: { rotulo: 'Código', grupo: 'Identificação', tipo: 'codigo', dado: 'codigo', ordem: 'codigo' },
		data_cadastro: { rotulo: 'Cadastro', grupo: 'Identificação', tipo: 'data', sql: dataSql('setores.DATA_CADASTRO') },
	};
	for (const m of MARCACOES) c[m[0]] = { rotulo: m[2], grupo: 'Marcações', tipo: 'sn', sql: sqlMarcacao(m) };
	Object.assign(c, {
		movimentos: { rotulo: 'Movimentos', grupo: 'Uso', tipo: 'contagem', get sql() { return SQL.movimentos(); } },
		colaboradores: { rotulo: 'Colaboradores com acesso', grupo: 'Uso', tipo: 'contagem', get sql() { return SQL.colaboradores(); } },
		estoque_total: { rotulo: 'Estoque (unid. base)', grupo: 'Uso', tipo: 'quantidade', get sql() { return SQL.estoque_atual(); } },
		valor_estoque: { rotulo: 'Valor do estoque (custo médio)', grupo: 'Uso', tipo: 'moeda', permissao: PERMISSAO_CUSTOS, get sql() { return SQL.valor_estoque(); } },
	});
	return c;
}

// Filtros prontos
const ATALHOS = [
	{ nome: 'Com estoque', definicao: { op: 'E', itens: [{ campo: 'produtos_estoque', operador: 'maior', valor: '0' }] } },
	{ nome: 'Sem uso (sem estoque nem movimentos)', definicao: { op: 'E', itens: [{ campo: 'produtos_estoque', operador: 'igual', valor: '0' }, { campo: 'movimentos', operador: 'igual', valor: '0' }] } },
	{ nome: 'Fora da necessidade de compra', definicao: { op: 'E', itens: [{ campo: 'considerar_necessidade_compra', operador: 'nao' }] } },
];

/** (chave, campo) => o usuário pode usar o campo ou a coluna (valor do estoque só com 009.11). */
async function permitido(req) {
	const custos = req ? await helper.verificarPermissao(PERMISSAO_CUSTOS, req.userId) : false;
	return (chave, campo) => !campo.permissao || (campo.permissao === PERMISSAO_CUSTOS && custos);
}

/*
 * Nome da empresa nas listas pelo parâmetro do sistema EXIBIR_NOME_FILIAL (R razão social, F nome fantasia,
 * Z ou vazio nome reduzido), como a consulta de setores do desktop (SETORES.pas). Nome vazio cai no fantasia e na razão.
 */
async function colunaNomeEmpresa() {
	try {
		const [p] = await principal.query(`SELECT EXIBIR_NOME_FILIAL e FROM ${PRI()}.parametros LIMIT 1`, { type: QueryTypes.SELECT });
		const e = String((p && p.e) || '').trim().toUpperCase();
		return { R: 'RAZAO_SOCIAL', F: 'NOME_FANTASIA' }[e] || 'NOME_REDUZ';
	} catch (erro) {
		return 'NOME_REDUZ';
	}
}

/** Empresas liberadas ao usuário (todas para supervisor e acesso restrito), com o nome pelo parâmetro. */
async function empresas(req) {
	const coluna = await colunaNomeEmpresa();
	const filtro = await filiais.condicao(req, 'FILIAL');
	return principal.query(`SELECT FILIAL codigo, TRIM(COALESCE(NULLIF(TRIM(${coluna}), ''), NULLIF(TRIM(NOME_FANTASIA), ''), RAZAO_SOCIAL)) nome,
		COALESCE(ATIVO, 'S') ativo FROM ${PRI()}.empresas WHERE 1 = 1${filtro} ORDER BY FILIAL`, { type: QueryTypes.SELECT });
}

/** GET /setor/filtros — campos, operadores, opções das listas e filtros prontos. */
async function catalogo(req, res) {
	try {
		const lista = (await empresas(req)).map((e) => ({ valor: Number(e.codigo), texto: `${e.codigo} - ${e.nome}${e.ativo === 'N' ? ' (inativa)' : ''}` }));
		const campos_ = catalogoPublico(campos(), await permitido(req)).map((c) => (c.campo === 'empresa' ? { ...c, opcoes: lista } : c));
		res.json({ campos: campos_, atalhos: ATALHOS });
	} catch (erro) {
		console.error('Erro ao montar o catálogo de filtros de setores:', erro);
		res.status(500).json({ message: 'Erro ao carregar os filtros avançados.' });
	}
}

module.exports = { campos, colunas, permitido, catalogo, empresas, colunaNomeEmpresa, colunasOpcionais, ATALHOS, MARCACOES, OPCIONAIS, SQL, PERMISSAO_CUSTOS };
