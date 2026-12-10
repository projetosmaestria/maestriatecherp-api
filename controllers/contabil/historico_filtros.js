const bancoEmpresa = require('../../utils/banco_empresa');
const { catalogoPublico } = require('../../utils/filtro_avancado');

/*
 * Filtro avançado e colunas da grid de Contábil > Histórico contábil (controllers/contabil/historico.js).
 * A listagem usa principal.contabil_historico com o apelido "h". O histórico é usado em:
 *   - lançamentos contábeis (contabil_lote_mvto.LIG_ID_HISTORICO) e lotes (contabil_lote.LIG_ID_HISTORICO), que são
 *     de uma empresa: as contagens seguem as empresas liberadas ao usuário (marcador FILIAIS_LOTE, trocado pela
 *     condição de filiais_usuario em services/contabil/historico.js);
 *   - contas movimento (financeiro.ct_mvto: LIG_ID_HISTORICO no recebimento e LIG_ID_HISTORICO_PAGAR no pagamento);
 *   - parâmetros da integração contábil (contabil_parametros, 13 colunas ID_HISTO_*, uma linha por empresa);
 *   - históricos por serviço da integração da imobiliária (contabil_param_imobiliaria_historico).
 * Mantenha CAMPOS e COLUNAS alinhados ao incluir campos no cadastro.
 */

const F = () => bancoEmpresa.banco('financeiro');
const FILIAIS_LOTE = '__FILIAIS_LOTE__';

// Parâmetros da integração contábil (contabil_parametros) que guardam um histórico, com o nome da tela do desktop
const PARAMETROS = {
	ID_HISTO_RESULTADO_EXERCICIO: 'Resultado do exercício',
	ID_HISTO_LUCRO_PREJUIZO_EXERCICIO: 'Lucro ou prejuízo do exercício',
	ID_HISTO_JUROS_PAGOS: 'Juros pagos',
	ID_HISTO_MULTAS_PAGOS: 'Multas pagas',
	ID_HISTO_DESCONTOS_RECEBIDOS: 'Descontos recebidos',
	ID_HISTO_JUROS_RECEBIDOS: 'Juros recebidos',
	ID_HISTO_MULTAS_RECEBIDOS: 'Multas recebidas',
	ID_HISTO_ACRESCIMOS_RECEBIDOS: 'Acréscimos recebidos',
	ID_HISTO_DESCONTOS_CONCEDIDOS: 'Descontos concedidos',
	ID_HISTO_NFSE_IRRF: 'IRRF da NFS-e',
	ID_HISTO_NFSE_PIS: 'PIS da NFS-e',
	ID_HISTO_NFSE_COFINS: 'COFINS da NFS-e',
	ID_HISTO_NFSE_CSLL: 'CSLL da NFS-e',
};

const dataSql = (expr) => `IF(${expr} > '1900-01-01', DATE_FORMAT(${expr}, '%Y-%m-%d'), NULL)`;
// Código relacional vazio: o desktop grava '0' (padrão da coluna)
const RELACIONAL = "NULLIF(NULLIF(TRIM(h.COD_RELACIONAL), ''), '0')";

const SQL = {
	RELACIONAL,
	LANCAMENTOS: `(SELECT COUNT(*) FROM contabil_lote_mvto m JOIN contabil_lote l ON l.ID_LOTE = m.LIG_ID_LOTE
		WHERE m.LIG_ID_HISTORICO = h.ID_HISTORICO${FILIAIS_LOTE})`,
	LOTES: `(SELECT COUNT(*) FROM contabil_lote l WHERE l.LIG_ID_HISTORICO = h.ID_HISTORICO${FILIAIS_LOTE})`,
	CONTAS: () => `(SELECT COUNT(*) FROM ${F()}.ct_mvto c WHERE c.LIG_ID_HISTORICO = h.ID_HISTORICO OR c.LIG_ID_HISTORICO_PAGAR = h.ID_HISTORICO)`,
	PARAMETROS: `EXISTS (SELECT 1 FROM contabil_parametros p WHERE h.ID_HISTORICO IN (${Object.keys(PARAMETROS).map((c) => `p.${c}`).join(', ')}))`,
	IMOBILIARIA: 'EXISTS (SELECT 1 FROM contabil_param_imobiliaria_historico i WHERE i.LIG_ID_HISTORICO = h.ID_HISTORICO)',
	RELACIONAL_REPETIDO: `IF(${RELACIONAL} IS NOT NULL AND EXISTS (SELECT 1 FROM contabil_historico h2
		WHERE h2.ID_HISTORICO <> h.ID_HISTORICO AND TRIM(h2.COD_RELACIONAL) = TRIM(h.COD_RELACIONAL)), 'S', 'N')`,
};
SQL.EM_USO = () => `IF(EXISTS (SELECT 1 FROM contabil_lote_mvto m WHERE m.LIG_ID_HISTORICO = h.ID_HISTORICO)
	OR EXISTS (SELECT 1 FROM contabil_lote l WHERE l.LIG_ID_HISTORICO = h.ID_HISTORICO)
	OR ${SQL.CONTAS()} > 0 OR ${SQL.PARAMETROS} OR ${SQL.IMOBILIARIA}, 'S', 'N')`;

/** Campos do filtro avançado. */
function campos() {
	return {
		descricao: { rotulo: 'Descrição', grupo: 'Identificação', tipo: 'texto', sql: 'h.DESCRICAO' },
		codigo: { rotulo: 'Código', grupo: 'Identificação', tipo: 'numero', sql: 'h.ID_HISTORICO' },
		cod_relacional: { rotulo: 'Código relacional', grupo: 'Identificação', tipo: 'texto', sql: RELACIONAL },
		relacional_repetido: { rotulo: 'Código relacional repetido em outro histórico', grupo: 'Identificação', tipo: 'sn', sql: SQL.RELACIONAL_REPETIDO },
		imprimir_descricao: { rotulo: 'Imprimir descrição antes do complemento', grupo: 'Impressão', tipo: 'sn', sql: "IF(h.IMPRIMIR_DESCRICAO = 'S', 'S', 'N')" },
		em_uso: { rotulo: 'Em uso (lançamentos, lotes, contas ou parâmetros)', grupo: 'Uso', tipo: 'sn', sql: SQL.EM_USO() },
		lancamentos: { rotulo: 'Quantidade de lançamentos contábeis', grupo: 'Uso', tipo: 'numero', sql: SQL.LANCAMENTOS },
		lotes: { rotulo: 'Quantidade de lotes contábeis', grupo: 'Uso', tipo: 'numero', sql: SQL.LOTES },
		contas_movimento: { rotulo: 'Usado em contas movimento', grupo: 'Uso', tipo: 'sn', sql: `IF(${SQL.CONTAS()} > 0, 'S', 'N')` },
		parametros: { rotulo: 'Usado nos parâmetros da integração contábil', grupo: 'Uso', tipo: 'sn', sql: `IF(${SQL.PARAMETROS}, 'S', 'N')` },
		imobiliaria: { rotulo: 'Usado nos históricos por serviço da imobiliária', grupo: 'Uso', tipo: 'sn', sql: `IF(${SQL.IMOBILIARIA}, 'S', 'N')` },
		data_cadastro: { rotulo: 'Data de cadastro', grupo: 'Datas', tipo: 'data', sql: 'h.DATA_CADASTRO' },
		data_alteracao: { rotulo: 'Data da última alteração', grupo: 'Datas', tipo: 'data', sql: 'h.DATA_ALTERACAO' },
	};
}

/*
 * Colunas da grid. Tipos próprios da tela (desenhados no front): historico (descrição em destaque) e relacional
 * (com o aviso de código repetido). As contagens de uso só entram quando a coluna é escolhida (sql).
 */
function colunas() {
	return {
		descricao: { rotulo: 'Histórico', grupo: 'Identificação', tipo: 'historico', fixa: true, padrao: true, dado: 'descricao', ordem: 'descricao' },
		cod_relacional: { rotulo: 'Código relacional', grupo: 'Identificação', tipo: 'relacional', padrao: true, dado: 'cod_relacional', ordem: 'cod_relacional' },
		imprimir_descricao: { rotulo: 'Imprime a descrição', grupo: 'Impressão', tipo: 'sn', padrao: true, dado: 'imprimir_descricao', ordem: 'imprimir_descricao' },
		lancamentos: { rotulo: 'Lançamentos', grupo: 'Uso', tipo: 'contagem', padrao: true, sql: SQL.LANCAMENTOS },
		data_cadastro: { rotulo: 'Cadastro', grupo: 'Datas', tipo: 'data', padrao: true, dado: 'data_cadastro', ordem: 'data_cadastro' },
		data_alteracao: { rotulo: 'Alteração', grupo: 'Datas', tipo: 'data', dado: 'data_alteracao', ordem: 'data_alteracao' },
		codigo: { rotulo: 'Cód.', grupo: 'Identificação', tipo: 'codigo', padrao: true, dado: 'numero', ordem: 'codigo' },
		lotes: { rotulo: 'Lotes', grupo: 'Uso', tipo: 'contagem', sql: SQL.LOTES },
		contas_movimento: { rotulo: 'Contas movimento', grupo: 'Uso', tipo: 'contagem', sql: SQL.CONTAS() },
	};
}

// Filtros prontos
const ATALHOS = [
	{ nome: 'Sem uso', definicao: { op: 'E', itens: [{ campo: 'em_uso', operador: 'nao' }] } },
	{ nome: 'Código relacional repetido', definicao: { op: 'E', itens: [{ campo: 'relacional_repetido', operador: 'sim' }] } },
	{ nome: 'Sem código relacional', definicao: { op: 'E', itens: [{ campo: 'cod_relacional', operador: 'vazio' }] } },
	{ nome: 'Imprimem a descrição antes do complemento', definicao: { op: 'E', itens: [{ campo: 'imprimir_descricao', operador: 'sim' }] } },
];

/** Todos os campos valem para quem consulta a tela. */
async function permitido() {
	return () => true;
}

/** GET /contabil_historico/filtros — campos, operadores e filtros prontos. */
async function catalogo(req, res) {
	try {
		res.json({ campos: catalogoPublico(campos(), await permitido(req)), atalhos: ATALHOS });
	} catch (erro) {
		console.error('Erro ao montar o catálogo de filtros do histórico contábil:', erro);
		res.status(500).json({ message: 'Erro ao carregar os filtros avançados.' });
	}
}

module.exports = { PARAMETROS, SQL, FILIAIS_LOTE, F, campos, colunas, permitido, catalogo, dataSql };
