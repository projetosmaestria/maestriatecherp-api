const { catalogoPublico } = require('../../utils/filtro_avancado');

/*
 * Filtro avançado e colunas da grid de Contábil e Escrita > Plano contábil (controllers/contabil/plano_contabil.js).
 * A listagem usa principal.plano_contabil com o apelido "pc", o titular gravado em "tit" (ID_CONTA_TITULAR) e a
 * conta superior pelo código em "sup" (01.01.001 → 01.01). O plano contábil é um cadastro compartilhado (sem
 * empresa): o movimento (lançamentos dos lotes) só aparece na prévia, com as empresas liberadas ao usuário.
 * Mantenha CAMPOS e COLUNAS alinhados ao incluir campos no cadastro.
 */

const TIPOS_CONTA = { A: 'Ativo', P: 'Passivo', R: 'Resultado', L: 'Patrimônio líquido', C: 'Compensação' };
const ANA_SIN = { A: 'Analítica', S: 'Sintética' };
const NATUREZAS = { D: 'Devedora', C: 'Credora', N: 'Não informada' };
// Relatórios contábeis em que a conta sai (T = sim, F = não)
const RELATORIOS = {
	rel_balancete: { coluna: 'REL_BALANCETE', rotulo: 'Balancete' },
	rel_razao: { coluna: 'REL_RAZAO', rotulo: 'Razão' },
	rel_diario: { coluna: 'REL_DIARIO', rotulo: 'Diário' },
	rel_demonstrativo: { coluna: 'REL_DEMONSTRATIVO', rotulo: 'Demonstrativo' },
	rel_patrimonio: { coluna: 'REL_PATRIMONIO', rotulo: 'Balanço patrimonial' },
};

const COD = 'TRIM(pc.COD_CONTABIL)';
// Código da conta superior: o código sem o último grupo (NULL no primeiro nível)
const PAI = `IF(LOCATE('.', ${COD}) > 0, LEFT(${COD}, LENGTH(${COD}) - LENGTH(SUBSTRING_INDEX(${COD}, '.', -1)) - 1), NULL)`;
const dataSql = (expr) => `IF(${expr} > '1900-01-01', DATE_FORMAT(${expr}, '%Y-%m-%d'), NULL)`;
const SQL = {
	COD,
	PAI,
	// Nível para o usuário: quantidade de grupos do código (01 = 1, 01.01 = 2...)
	NIVEL: `(LENGTH(${COD}) - LENGTH(REPLACE(${COD}, '.', '')) + 1)`,
	// Subcontas pelo começo do código (os códigos só têm números e pontos)
	SUBCONTAS: `(SELECT COUNT(*) FROM plano_contabil f WHERE f.COD_CONTABIL LIKE CONCAT(${COD}, '.%'))`,
	TEM_SUBCONTAS: `IF(EXISTS (SELECT 1 FROM plano_contabil f WHERE f.COD_CONTABIL LIKE CONCAT(${COD}, '.%')), 'S', 'N')`,
	FINANCEIRO: `(SELECT GROUP_CONCAT(CONCAT(TRIM(pf.COD_CONTABIL), ' ', TRIM(pf.NOME)) ORDER BY pf.COD_CONTABIL SEPARATOR '; ')
		FROM plano_financeiro pf WHERE pf.ID_CODIGO_CONTABIL = pc.CODIGO AND pc.CODIGO > 0)`,
	LIGADA_FINANCEIRO: "IF(EXISTS (SELECT 1 FROM plano_financeiro pf WHERE pf.ID_CODIGO_CONTABIL = pc.CODIGO AND pc.CODIGO > 0), 'S', 'N')",
	// Titular gravado diferente da conta superior pelo código (corrigido pelo "Atualizar titular das contas")
	TITULAR_DESATUALIZADO: "IF(COALESCE(TRIM(tit.COD_CONTABIL), '') <> COALESCE(TRIM(sup.COD_CONTABIL), ''), 'S', 'N')",
	// Código com conta superior que não está cadastrada (ex.: 01.09.001 sem a 01.09)
	SEM_SUPERIOR: `IF(${PAI} IS NOT NULL AND sup.CODIGO IS NULL, 'S', 'N')`,
};

/** Campos do filtro avançado. */
function campos() {
	const rel = Object.fromEntries(Object.entries(RELATORIOS).map(([chave, r]) => [chave,
		{ rotulo: `Sai no ${r.rotulo === 'Balanço patrimonial' ? 'balanço patrimonial' : r.rotulo.toLowerCase()}`, grupo: 'Relatórios', tipo: 'sn', sql: `IF(pc.${r.coluna} = 'F', 'N', 'S')` }]));
	return {
		cod_contabil: { rotulo: 'Código contábil', grupo: 'Identificação', tipo: 'texto', sql: COD },
		nome: { rotulo: 'Nome da conta', grupo: 'Identificação', tipo: 'texto', sql: 'pc.NOME' },
		codigo: { rotulo: 'Código reduzido', grupo: 'Identificação', tipo: 'numero', sql: 'pc.CODIGO' },
		cod_relacional: { rotulo: 'Código relacional', grupo: 'Identificação', tipo: 'texto', sql: "NULLIF(TRIM(pc.COD_RELACIONAL), '0')" },
		tipo_conta: { rotulo: 'Tipo de conta', grupo: 'Classificação', tipo: 'lista', valorTexto: true, sql: 'pc.TIPO_CONTA' },
		ana_sin: { rotulo: 'Sintética ou analítica', grupo: 'Classificação', tipo: 'lista', valorTexto: true, sql: 'pc.ANA_SIN' },
		deb_cre: { rotulo: 'Natureza (devedora/credora)', grupo: 'Classificação', tipo: 'lista', valorTexto: true, sql: "COALESCE(NULLIF(pc.DEB_CRE, ''), 'N')" },
		ativa: { rotulo: 'Ativa', grupo: 'Classificação', tipo: 'sn', sql: "IF(pc.ATIVA = 'N', 'N', 'S')" },
		nivel: { rotulo: 'Nível (1 = grupo)', grupo: 'Estrutura', tipo: 'numero', sql: SQL.NIVEL },
		superior: { rotulo: 'Código da conta superior', grupo: 'Estrutura', tipo: 'texto', sql: PAI },
		tem_subcontas: { rotulo: 'Tem subcontas', grupo: 'Estrutura', tipo: 'sn', sql: SQL.TEM_SUBCONTAS },
		titular_desatualizado: { rotulo: 'Titular gravado diferente da conta superior', grupo: 'Estrutura', tipo: 'sn', sql: SQL.TITULAR_DESATUALIZADO },
		sem_superior: { rotulo: 'Conta superior não cadastrada', grupo: 'Estrutura', tipo: 'sn', sql: SQL.SEM_SUPERIOR },
		ligada_financeiro: { rotulo: 'Ligada a conta do plano financeiro', grupo: 'Plano financeiro', tipo: 'sn', sql: SQL.LIGADA_FINANCEIRO },
		...rel,
		data_cadastro: { rotulo: 'Data de cadastro', grupo: 'Datas', tipo: 'data', sql: 'pc.DATA_CADASTRO' },
		data_alteracao: { rotulo: 'Data da última alteração', grupo: 'Datas', tipo: 'data', sql: 'pc.DATA_ALTERACAO' },
	};
}

/*
 * Colunas da grid. Tipos próprios da tela (desenhados no front): conta (código e nome com o recuo do nível, sintética
 * em destaque), tipo_conta, ana_sin e situacao (selos) e natureza. Subcontas e plano financeiro ligado só são
 * calculados quando a coluna é escolhida (sql).
 */
function colunas() {
	return {
		conta: { rotulo: 'Conta', grupo: 'Identificação', tipo: 'conta', fixa: true, padrao: true, dado: 'cod_contabil', ordem: 'cod_contabil' },
		codigo: { rotulo: 'Reduzido', grupo: 'Identificação', tipo: 'codigo', padrao: true, dado: 'codigo', ordem: 'codigo' },
		tipo_conta: { rotulo: 'Tipo de conta', grupo: 'Classificação', tipo: 'tipo_conta', padrao: true, dado: 'tipo_conta', ordem: 'tipo_conta' },
		ana_sin: { rotulo: 'Sintética/analítica', grupo: 'Classificação', tipo: 'ana_sin', padrao: true, dado: 'ana_sin', ordem: 'ana_sin' },
		deb_cre: { rotulo: 'Natureza', grupo: 'Classificação', tipo: 'natureza', padrao: true, dado: 'deb_cre', ordem: 'deb_cre' },
		situacao: { rotulo: 'Situação', grupo: 'Classificação', tipo: 'situacao', padrao: true, dado: 'ativa', ordem: 'ativa' },
		superior: { rotulo: 'Conta superior', grupo: 'Estrutura', tipo: 'texto', dado: 'superior_texto', ordem: 'superior' },
		nivel: { rotulo: 'Nível', grupo: 'Estrutura', tipo: 'numero', dado: 'nivel', ordem: 'nivel' },
		subcontas: { rotulo: 'Subcontas', grupo: 'Estrutura', tipo: 'contagem', sql: SQL.SUBCONTAS },
		cod_relacional: { rotulo: 'Código relacional', grupo: 'Identificação', tipo: 'texto', dado: 'cod_relacional', ordem: 'cod_relacional' },
		relatorios: { rotulo: 'Sai nos relatórios', grupo: 'Relatórios', tipo: 'texto', dado: 'relatorios_texto' },
		plano_financeiro: { rotulo: 'Plano financeiro ligado', grupo: 'Plano financeiro', tipo: 'texto', sql: SQL.FINANCEIRO },
		data_cadastro: { rotulo: 'Cadastro', grupo: 'Datas', tipo: 'data', dado: 'data_cadastro', ordem: 'data_cadastro' },
		data_alteracao: { rotulo: 'Última alteração', grupo: 'Datas', tipo: 'data', dado: 'data_alteracao', ordem: 'data_alteracao' },
	};
}

// Filtros prontos
const ATALHOS = [
	{ nome: 'Contas analíticas ativas', definicao: { op: 'E', itens: [{ campo: 'ana_sin', operador: 'em', valor: ['A'] }, { campo: 'ativa', operador: 'sim' }] } },
	{ nome: 'Contas sintéticas (grupos)', definicao: { op: 'E', itens: [{ campo: 'ana_sin', operador: 'em', valor: ['S'] }] } },
	{ nome: 'Inativas', definicao: { op: 'E', itens: [{ campo: 'ativa', operador: 'nao' }] } },
	{ nome: 'Titular desatualizado', definicao: { op: 'E', itens: [{ campo: 'titular_desatualizado', operador: 'sim' }] } },
	{ nome: 'Conta superior não cadastrada', definicao: { op: 'E', itens: [{ campo: 'sem_superior', operador: 'sim' }] } },
	{ nome: 'Sem ligação com o plano financeiro', definicao: { op: 'E', itens: [{ campo: 'ligada_financeiro', operador: 'nao' }] } },
];

/** Todos os campos valem para quem consulta a tela. */
async function permitido() {
	return () => true;
}

/** GET /plano_contabil/filtros — campos, operadores, opções das listas e filtros prontos. */
async function catalogo(req, res) {
	try {
		const lista = (mapa) => Object.entries(mapa).map(([valor, texto]) => ({ valor, texto }));
		const opcoes = { tipo_conta: lista(TIPOS_CONTA), ana_sin: lista(ANA_SIN), deb_cre: lista(NATUREZAS) };
		const campos_ = catalogoPublico(campos(), await permitido(req))
			.map((c) => (opcoes[c.campo] ? { ...c, opcoes: opcoes[c.campo] } : c));
		res.json({ campos: campos_, atalhos: ATALHOS });
	} catch (erro) {
		console.error('Erro ao montar o catálogo de filtros do plano contábil:', erro);
		res.status(500).json({ message: 'Erro ao carregar os filtros avançados.' });
	}
}

module.exports = { TIPOS_CONTA, ANA_SIN, NATUREZAS, RELATORIOS, SQL, campos, colunas, permitido, catalogo, dataSql };
