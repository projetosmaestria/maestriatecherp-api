const bancoEmpresa = require('../../utils/banco_empresa');
const { catalogoPublico } = require('../../utils/filtro_avancado');
const competenciaFiltros = require('./competencia_filtros');

/*
 * Filtro avançado e colunas da grid de Contábil e Escrita > SPED > Créditos de ICMS, ICMS ST e IPI
 * (controllers/contabil/sped_creditos.js). A listagem usa principal.sped_fiscal_creditos com o apelido "c", a empresa
 * (principal.empresas "e"), a transação de entrada da empresa (principal.transacoes "t", pela FILIAL e o CODIGO) e a
 * série (principal.series "s"). A descrição do CFOP vem de publico.regras_cfop (pelos três últimos algarismos).
 * Mantenha CAMPOS e COLUNAS alinhados ao incluir campos no cadastro.
 */

const PUB = () => bancoEmpresa.banco('publico');
const CFOP_SUFIXO = 'SUBSTRING(c.CFOP, 3, 3)';
const TIPOS_CFOP = { 1: 'Dentro do estado', 2: 'De outro estado', 3: 'Do exterior' };

const SQL = {
	EMPRESA: "COALESCE(NULLIF(TRIM(e.NOME_FANTASIA), ''), NULLIF(TRIM(e.NOME_REDUZ), ''), NULLIF(TRIM(e.RAZAO_SOCIAL), ''))",
	TRANSACAO: "TRIM(COALESCE(t.NOME, ''))",
	SERIE: "TRIM(CONCAT(COALESCE(TRIM(s.NOME), ''), ' ', COALESCE(TRIM(s.SERIE), '')))",
	MODELO: "IFNULL(NULLIF(TRIM(s.MOD_SINTEGRA), ''), s.MODELO)",
	// Descrição: a da regra de CFOP da própria transação; sem ela, a primeira regra de entrada com o mesmo final
	CFOP_DESCRICAO: () => `(SELECT TRIM(r.DESCRICAO) FROM ${PUB()}.regras_cfop r WHERE r.CFOP = ${CFOP_SUFIXO}
		ORDER BY r.CODIGO IN (t.CFOP01, t.CFOP02, t.CFOP03, t.CFOP04, t.CFOP05, t.CFOP06, t.CFOP07, t.CFOP08) DESC, r.ENT_SAI = 'E' DESC, r.CODIGO LIMIT 1)`,
	// O desktop só oferece as séries e os CFOPs da transação; a transação pode ter mudado depois
	SERIE_NA_TRANSACAO: "IF(c.ID_SERIE IN (t.SERIE1, t.SERIE2, t.SERIE3, t.SERIE4, t.SERIE5), 'S', 'N')",
	CFOP_NA_TRANSACAO: () => `IF(EXISTS (SELECT 1 FROM ${PUB()}.regras_cfop r WHERE r.CODIGO IN (t.CFOP01, t.CFOP02, t.CFOP03, t.CFOP04, t.CFOP05, t.CFOP06, t.CFOP07, t.CFOP08)
		AND r.CFOP = ${CFOP_SUFIXO}), 'S', 'N')`,
	// Notas de entrada do espelho fiscal (todas as datas) com a mesma transação, série e um item com o CFOP da regra
	NOTAS_ESPELHO: `(SELECT COUNT(DISTINCT E.CODIGO) FROM cad_nf_espelho E JOIN mvto_produtos_espelho P ON P.CHAVE_MVTO = E.CODIGO
		WHERE E.FILIAL = c.FILIAL AND E.TRANSACAO = c.ID_TRANSACAO AND E.SERIE = c.ID_SERIE AND P.CFOP = c.CFOP)`,
};
SQL.FORA_DA_TRANSACAO = () => `IF(${SQL.SERIE_NA_TRANSACAO} = 'N' OR ${SQL.CFOP_NA_TRANSACAO()} = 'N', 'S', 'N')`;

const sn = (coluna) => `IF(c.${coluna} = 'S', 'S', 'N')`;

/** Campos do filtro avançado (inclusive os que não aparecem na grid). */
function campos() {
	return {
		filial: { rotulo: 'Empresa', grupo: 'Regra', tipo: 'lista', sql: 'c.FILIAL' },
		transacao: { rotulo: 'Código da transação', grupo: 'Regra', tipo: 'numero', sql: 'c.ID_TRANSACAO' },
		transacao_nome: { rotulo: 'Nome da transação', grupo: 'Regra', tipo: 'texto', sql: SQL.TRANSACAO },
		natureza: { rotulo: 'Natureza da operação da transação', grupo: 'Regra', tipo: 'texto', sql: "TRIM(COALESCE(t.NATUREZA, ''))" },
		serie: { rotulo: 'Série', grupo: 'Regra', tipo: 'texto', sql: SQL.SERIE },
		modelo: { rotulo: 'Modelo da série', grupo: 'Regra', tipo: 'texto', sql: SQL.MODELO },
		cfop: { rotulo: 'CFOP', grupo: 'Regra', tipo: 'texto', normalizar: 'digitos', sql: 'c.CFOP' },
		cfop_tipo: { rotulo: 'Origem da entrada (CFOP)', grupo: 'Regra', tipo: 'lista', valorTexto: true, sql: 'LEFT(c.CFOP, 1)' },
		cfop_descricao: { rotulo: 'Descrição do CFOP', grupo: 'Regra', tipo: 'texto', sql: SQL.CFOP_DESCRICAO() },
		creditar_icms: { rotulo: 'Creditar ICMS', grupo: 'Créditos', tipo: 'sn', sql: sn('CREDITAR_ICMS') },
		creditar_icmsst: { rotulo: 'Creditar ICMS ST', grupo: 'Créditos', tipo: 'sn', sql: sn('CREDITAR_ICMSST') },
		creditar_ipi: { rotulo: 'Creditar IPI', grupo: 'Créditos', tipo: 'sn', sql: sn('CREDITAR_IPI') },
		icmsst_outras_despesas: { rotulo: 'ICMS ST sem crédito em outras despesas', grupo: 'Créditos', tipo: 'sn', sql: sn('CREDITAR_ICMSST_OUTRAS_DESPESAS') },
		ipi_outras_despesas: { rotulo: 'IPI sem crédito em outras despesas', grupo: 'Créditos', tipo: 'sn', sql: sn('CREDITAR_IPI_OUTRAS_DESPESAS') },
		serie_na_transacao: { rotulo: 'Série está na transação', grupo: 'Conferência', tipo: 'sn', sql: SQL.SERIE_NA_TRANSACAO },
		cfop_na_transacao: { rotulo: 'CFOP está na transação', grupo: 'Conferência', tipo: 'sn', sql: SQL.CFOP_NA_TRANSACAO() },
		notas_espelho: { rotulo: 'Notas no espelho fiscal com a regra', grupo: 'Conferência', tipo: 'numero', sql: SQL.NOTAS_ESPELHO },
		codigo: { rotulo: 'Código da regra', grupo: 'Identificação', tipo: 'numero', sql: 'c.ID' },
	};
}

/*
 * Colunas da grid. Tipos próprios da tela (desenhados no front): transacao (nome com o código), serie (nome, série e
 * modelo), cfop (CFOP com a descrição) e conferencia (selo quando a série ou o CFOP não estão mais na transação).
 */
function colunas() {
	return {
		transacao: { rotulo: 'Transação', grupo: 'Regra', tipo: 'transacao', fixa: true, padrao: true, dado: 'transacao_nome', ordem: 'transacao' },
		empresa: { rotulo: 'Empresa', grupo: 'Regra', tipo: 'texto', padrao: true, dado: 'empresa', ordem: 'empresa' },
		serie: { rotulo: 'Série', grupo: 'Regra', tipo: 'serie', padrao: true, dado: 'serie_nome', ordem: 'serie' },
		cfop: { rotulo: 'CFOP', grupo: 'Regra', tipo: 'cfop', padrao: true, dado: 'cfop', ordem: 'cfop' },
		creditar_icms: { rotulo: 'ICMS', grupo: 'Créditos', tipo: 'sn', padrao: true, dado: 'creditar_icms', ordem: 'creditar_icms' },
		creditar_icmsst: { rotulo: 'ICMS ST', grupo: 'Créditos', tipo: 'sn', padrao: true, dado: 'creditar_icmsst', ordem: 'creditar_icmsst' },
		creditar_ipi: { rotulo: 'IPI', grupo: 'Créditos', tipo: 'sn', padrao: true, dado: 'creditar_ipi', ordem: 'creditar_ipi' },
		icmsst_outras_despesas: { rotulo: 'ST em outras despesas', grupo: 'Créditos', tipo: 'sn', dado: 'icmsst_outras_despesas', ordem: 'icmsst_outras_despesas' },
		ipi_outras_despesas: { rotulo: 'IPI em outras despesas', grupo: 'Créditos', tipo: 'sn', dado: 'ipi_outras_despesas', ordem: 'ipi_outras_despesas' },
		conferencia: { rotulo: 'Conferência com a transação', grupo: 'Conferência', tipo: 'conferencia', padrao: true, dado: 'fora_da_transacao', ordem: 'conferencia' },
		natureza: { rotulo: 'Natureza da operação', grupo: 'Regra', tipo: 'texto', sql: "TRIM(COALESCE(t.NATUREZA, ''))" },
		notas_espelho: { rotulo: 'Notas no espelho', grupo: 'Conferência', tipo: 'contagem', sql: SQL.NOTAS_ESPELHO },
		codigo: { rotulo: 'Cód.', grupo: 'Identificação', tipo: 'codigo', dado: 'numero', ordem: 'codigo' },
	};
}

// Filtros prontos
const ATALHOS = [
	{ nome: 'Não creditam o ICMS', definicao: { op: 'E', itens: [{ campo: 'creditar_icms', operador: 'nao' }] } },
	{ nome: 'Creditam o ICMS (mas não a ST ou o IPI)', definicao: { op: 'E', itens: [{ campo: 'creditar_icms', operador: 'sim' }] } },
	{ nome: 'Série ou CFOP fora da transação', definicao: { op: 'OU', itens: [{ campo: 'serie_na_transacao', operador: 'nao' }, { campo: 'cfop_na_transacao', operador: 'nao' }] } },
	{ nome: 'Entradas de outro estado', definicao: { op: 'E', itens: [{ campo: 'cfop_tipo', operador: 'em', valor: ['2'] }] } },
];

/** Todos os campos valem para quem consulta a tela. */
async function permitido() {
	return () => true;
}

/** GET /contabil_sped_creditos/filtros — campos, operadores, opções das listas e filtros prontos. */
async function catalogo(req, res) {
	try {
		const opcoes = {
			filial: await competenciaFiltros.empresas(req),
			cfop_tipo: Object.entries(TIPOS_CFOP).map(([valor, texto]) => ({ valor, texto })),
		};
		const lista = catalogoPublico(campos(), await permitido(req))
			.map((c) => (opcoes[c.campo] ? { ...c, opcoes: opcoes[c.campo] } : c));
		res.json({ campos: lista, atalhos: ATALHOS });
	} catch (erro) {
		console.error('Erro ao montar o catálogo de filtros dos créditos do SPED Fiscal:', erro);
		res.status(500).json({ message: 'Erro ao carregar os filtros avançados.' });
	}
}

/** Empresas liberadas ao usuário (Colaboradores > Liberação de filial): [{ valor, texto }]. */
const empresasLiberadas = (req) => competenciaFiltros.empresas(req);

module.exports = { SQL, TIPOS_CFOP, PUB, campos, colunas, permitido, catalogo, empresasLiberadas, ATALHOS };
