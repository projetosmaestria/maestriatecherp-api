const { QueryTypes } = require('sequelize');
const publico = require('../../databases/sq_publico');
const { catalogoPublico } = require('../../utils/filtro_avancado');
const bancoEmpresa = require('../../utils/banco_empresa');

/*
 * Filtro avançado e colunas da grid de Cadastros > Classificações fiscais (controllers/geral/class_fiscal.js).
 * A listagem é SQL direto sobre publico.class_fiscal com o apelido "c". O desktop grava 01/01/1981 no fim da
 * vigência para "sem fim": vigente = sem fim ou fim a partir de hoje. Mantenha CAMPOS e COLUNAS alinhados.
 */

const PUB = () => bancoEmpresa.banco('publico');
const SEM_FIM = '1981-01-01';

// cad_cest falta em algumas bases antigas: conferida no banco público (cache por empresa, 10 min)
let cacheTabelas = null;
const cache = () => {
	if (!cacheTabelas) cacheTabelas = bancoEmpresa.porEmpresa(() => ({ em: 0, cest: null }));
	return cacheTabelas();
};
async function carregarTabelas() {
	const c = cache();
	if (c.cest !== null && Date.now() - c.em < 10 * 60 * 1000) return c;
	const linhas = await publico.query(`SELECT 1 x FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = :banco AND TABLE_NAME = 'cad_cest' AND COLUMN_NAME = 'ID_CLASSFISCAL'`,
		{ replacements: { banco: `${bancoEmpresa.prefixo()}_publico` }, type: QueryTypes.SELECT }).catch(() => []);
	return Object.assign(c, { em: Date.now(), cest: linhas.length > 0 });
}
function temCest() {
	try { return cache().cest !== false; } catch (e) { return true; }
}

const dataSql = (expr) => `IF(${expr} > '1900-01-01', DATE_FORMAT(${expr}, '%Y-%m-%d'), NULL)`;
const NCM_DIGITOS = "REPLACE(REPLACE(c.NCM, '.', ''), '-', '')";
const SQL = {
	produtos: () => `(SELECT COUNT(*) FROM ${PUB()}.cad_prod p WHERE p.CLASS_FISCAL = c.CODIGO)`,
	produtos_ativos: () => `(SELECT COUNT(*) FROM ${PUB()}.cad_prod p WHERE p.CLASS_FISCAL = c.CODIGO AND p.ATIVO = 'S')`,
	grades: () => `(SELECT COUNT(*) FROM ${PUB()}.grades g WHERE g.CLASS_FISCAL = c.CODIGO)`,
	// Regras fiscais do banco público presentes em todas as bases (ICMS, IPI/II, CFOP, Cofins/PIS/CSLL, contribuição previdenciária e FCP)
	regras: () => ['regras_icms', 'regras_ipi_ii', 'regras_cfop', 'regras_cofins', 'regras_contribprev', 'regras_fcp']
		.map((t) => `(SELECT COUNT(*) FROM ${PUB()}.${t} r WHERE r.CLASS_FISCAL = c.CODIGO)`).join(' + '),
	cest: () => (temCest()
		? `(SELECT COUNT(DISTINCT t.CEST) FROM ${PUB()}.cad_cest t WHERE t.ID_CLASSFISCAL = c.CODIGO OR (LENGTH(t.NCM) = 8 AND t.NCM = ${NCM_DIGITOS}))`
		: '0'),
	vigente: `IF(c.DATA_FIM IS NULL OR c.DATA_FIM <= '${SEM_FIM}' OR c.DATA_FIM >= CURDATE(), 'S', 'N')`,
	capitulo: `LEFT(${NCM_DIGITOS}, 4)`,
	ato: "NULLIF(TRIM(CONCAT_WS('/', NULLIF(TRIM(c.NUMERO_ATO), ''), NULLIF(TRIM(c.ANO_ATO), ''))), '')",
};

/** Campos do filtro avançado. */
function campos() {
	return {
		ncm: { rotulo: 'NCM', grupo: 'Identificação', tipo: 'texto', normalizar: 'digitos', sql: 'c.NCM', ajuda: 'Com ou sem pontos; "começa com 3208" pega a posição inteira.' },
		ex: { rotulo: 'EX', grupo: 'Identificação', tipo: 'texto', sql: 'TRIM(c.EX)', ajuda: '00 = sem exceção.' },
		descricao: { rotulo: 'Descrição', grupo: 'Identificação', tipo: 'texto', sql: 'CONVERT(c.DESCRICAO USING utf8)' },
		sem_descricao: { rotulo: 'Sem descrição', grupo: 'Identificação', tipo: 'sn', sql: "IF(TRIM(COALESCE(c.DESCRICAO, '')) = '', 'S', 'N')" },
		capitulo: { rotulo: 'Capítulo/posição (4 primeiros dígitos)', grupo: 'Identificação', tipo: 'texto', sql: SQL.capitulo },
		codigo: { rotulo: 'Código interno', grupo: 'Identificação', tipo: 'numero', sql: 'c.CODIGO' },
		data_inicio: { rotulo: 'Início da vigência', grupo: 'Vigência', tipo: 'data', sql: dataSql('c.DATA_INICIO') },
		data_fim: { rotulo: 'Fim da vigência', grupo: 'Vigência', tipo: 'data', sql: `IF(c.DATA_FIM > '${SEM_FIM}', DATE_FORMAT(c.DATA_FIM, '%Y-%m-%d'), NULL)` },
		vigente: { rotulo: 'Vigente hoje', grupo: 'Vigência', tipo: 'sn', sql: SQL.vigente, ajuda: 'Sem fim de vigência ou com fim a partir de hoje.' },
		ato: { rotulo: 'Ato (número/ano)', grupo: 'Vigência', tipo: 'texto', sql: SQL.ato },
		codigo_efd: { rotulo: 'Código EFD-Contribuições', grupo: 'EFD', tipo: 'numero', sql: 'c.CODIGO_EFD' },
		gerar_efd: { rotulo: 'Gera contribuição previdenciária (EFD)', grupo: 'EFD', tipo: 'sn', sql: "COALESCE(c.GERAR_EFD, 'N')" },
		produtos: { rotulo: 'Produtos com a classificação', grupo: 'Uso', tipo: 'numero', get sql() { return SQL.produtos(); } },
		produtos_ativos: { rotulo: 'Produtos ativos com a classificação', grupo: 'Uso', tipo: 'numero', get sql() { return SQL.produtos_ativos(); } },
		grades: { rotulo: 'Grades com a classificação', grupo: 'Uso', tipo: 'numero', get sql() { return SQL.grades(); } },
		regras: { rotulo: 'Regras fiscais que a usam', grupo: 'Uso', tipo: 'numero', ajuda: 'ICMS, IPI/II, CFOP, Cofins/PIS/CSLL, contribuição previdenciária e FCP.', get sql() { return SQL.regras(); } },
	};
}

/* Colunas da grid. Tipos próprios da tela (desenhados no front): ncm, descricao, contagem e vigencia. */
function colunas() {
	return {
		ncm: { rotulo: 'NCM', grupo: 'Identificação', tipo: 'ncm', padrao: true, dado: 'ncm', ordem: 'ncm' },
		descricao: { rotulo: 'Descrição', grupo: 'Identificação', tipo: 'descricao', fixa: true, padrao: true, dado: 'descricao', ordem: 'descricao' },
		produtos: { rotulo: 'Produtos', grupo: 'Uso', tipo: 'contagem', padrao: true, dado: 'produtos', ordem: 'produtos' },
		vigencia: { rotulo: 'Vigência', grupo: 'Vigência', tipo: 'vigencia', padrao: true, dado: 'data_inicio', ordem: 'data_inicio' },
		ex: { rotulo: 'EX', grupo: 'Identificação', tipo: 'texto', dado: 'ex', ordem: 'ex' },
		codigo: { rotulo: 'Cód.', grupo: 'Identificação', tipo: 'codigo', dado: 'codigo', ordem: 'codigo' },
		capitulo: { rotulo: 'Capítulo/posição', grupo: 'Identificação', tipo: 'texto', sql: SQL.capitulo },
		ato: { rotulo: 'Ato (número/ano)', grupo: 'Vigência', tipo: 'texto', sql: SQL.ato },
		codigo_efd: { rotulo: 'Código EFD', grupo: 'EFD', tipo: 'numero', sql: 'c.CODIGO_EFD' },
		gerar_efd: { rotulo: 'Gera EFD', grupo: 'EFD', tipo: 'sn', sql: "COALESCE(c.GERAR_EFD, 'N')" },
		codigo_ibpt: { rotulo: 'Código IBPT', grupo: 'Identificação', tipo: 'numero', sql: 'c.CODIGO_IBPT' },
		grades: { rotulo: 'Grades', grupo: 'Uso', tipo: 'contagem', get sql() { return SQL.grades(); } },
		regras: { rotulo: 'Regras fiscais', grupo: 'Uso', tipo: 'contagem', get sql() { return SQL.regras(); } },
		cest: { rotulo: 'CEST vinculados', grupo: 'Uso', tipo: 'contagem', get sql() { return SQL.cest(); } },
	};
}

// Filtros prontos
const ATALHOS = [
	{ nome: 'Usadas por produtos', definicao: { op: 'E', itens: [{ campo: 'produtos', operador: 'maior', valor: '0' }] } },
	{ nome: 'Sem descrição', definicao: { op: 'E', itens: [{ campo: 'sem_descricao', operador: 'sim' }] } },
	{ nome: 'Com EX', definicao: { op: 'E', itens: [{ campo: 'ex', operador: 'diferente', valor: '00' }] } },
	{ nome: 'Vencidas', definicao: { op: 'E', itens: [{ campo: 'vigente', operador: 'nao' }] } },
];

/** Todos os campos valem para quem consulta a tela. */
async function permitido() {
	return () => true;
}

/** GET /class_fiscal/filtros — campos, operadores e filtros prontos. */
async function catalogo(req, res) {
	try {
		res.json({ campos: catalogoPublico(campos(), await permitido(req)), atalhos: ATALHOS });
	} catch (erro) {
		console.error('Erro ao montar o catálogo de filtros de classificações fiscais:', erro);
		res.status(500).json({ message: 'Erro ao carregar os filtros avançados.' });
	}
}

module.exports = { campos, colunas, permitido, catalogo, carregarTabelas, ATALHOS, SQL, SEM_FIM };
