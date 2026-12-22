const b = require('../baixa/banco');

/*
 * Expressões SQL, colunas da grid e campos do filtro avançado da consulta de holerites: financeiro.holerites "h" com
 * o funcionário (publico.cad_vend "v") e o título a pagar gerado (financeiro.ct_pagar "p", com fornecedor "f", plano
 * "pc", centro de custo "d", tipo de pagamento "tr" e empresa "e"), como a consulta do desktop (u_dm_holerite.dfm).
 * `estrutura` = { somar }: false quando o banco não tem a coluna SOMAR_SAL_BASE (bancos antigos).
 * Mantenha CAMPOS, COLUNAS e ORDENACOES alinhados.
 */

const FROM = () => `FROM ${b.FIN()}.holerites h
	LEFT JOIN ${b.PUB()}.cad_vend v ON v.CODIGO = h.LIG_ID_FUNC
	LEFT JOIN ${b.FIN()}.ct_pagar p ON p.CODIGO = h.LIG_ID_PAGAR AND h.LIG_ID_PAGAR > 0
	LEFT JOIN ${b.PUB()}.cad_forn f ON f.CODIGO = p.FORNECEDOR
	LEFT JOIN ${b.PRI()}.plano_financeiro pc ON pc.CODIGO = p.CENTRO_CUSTO
	LEFT JOIN ${b.PRI()}.centro_custo d ON d.CODIGO = p.DEPART
	LEFT JOIN ${b.FIN()}.tip_rece tr ON tr.CODIGO = p.TIPO_PAGAMENTO
	LEFT JOIN ${b.PRI()}.empresas e ON e.FILIAL = p.FILIAL`;

const LIQUIDO = '(h.TOTAL_VENC - h.TOTAL_DESC)';
const SOMAR = ({ somar = true } = {}) => (somar ? "IF(h.SOMAR_SAL_BASE = 'S', 'S', 'N')" : "'N'");
// baixas-somente-leitura: só lê se o título do holerite foi pago
const PAGO = "(p.VALOR_PAGO > 0 OR p.DATA_PGTO > '1900-01-01')";
/** Situação do pagamento: sem pagamento, título em aberto, pago ou título que não existe mais (excluído fora da tela). */
const SITUACAO = `CASE WHEN h.LIG_ID_PAGAR <= 0 THEN 'SEM_PAGAMENTO' WHEN p.CODIGO IS NULL THEN 'TITULO_EXCLUIDO'
	WHEN ${PAGO} THEN 'PAGO' ELSE 'EM_ABERTO' END`;
// Importação do SAX Web e do Pholha no desktop, e a do Questor no desktop (o Domínio do desktop não deixa marca)
const PLANILHA = "IF(h.OBSERVACAO LIKE 'Importação da Planilha%' OR h.OBSERVACAO LIKE 'Planilha Questor%', 'S', 'N')";
const COMPETENCIA_ORDEM = 'CONCAT(SUBSTRING(h.COMPETENCIA, 4, 4), SUBSTRING(h.COMPETENCIA, 1, 2))';
const ITENS = () => `(SELECT COUNT(*) FROM ${b.FIN()}.itens_holerite ih WHERE ih.LIG_ID_HOLERITE = h.CODIGO)`;
const dataOuNula = (c) => `IF(${c} > '1900-01-01', ${c}, NULL)`;

const SITUACOES_PAGAMENTO = {
	SEM_PAGAMENTO: 'Sem pagamento',
	EM_ABERTO: 'Título em aberto',
	PAGO: 'Pago',
	TITULO_EXCLUIDO: 'Título excluído',
};

/** Campos do filtro avançado. */
function campos(estrutura = {}) {
	const g = { h: 'Holerite', f: 'Funcionário', p: 'Pagamento gerado' };
	return {
		codigo: { rotulo: 'Código do holerite', grupo: g.h, tipo: 'numero', sql: 'h.CODIGO' },
		competencia: { rotulo: 'Competência (mm/aaaa)', grupo: g.h, tipo: 'texto', sql: 'h.COMPETENCIA' },
		data_cadastro: { rotulo: 'Data do cadastro', grupo: g.h, tipo: 'data', sql: dataOuNula('h.DATA_CADASTRO') },
		liquido: { rotulo: 'Valor líquido', grupo: g.h, tipo: 'numero', sql: LIQUIDO },
		vencimentos: { rotulo: 'Total de vencimentos', grupo: g.h, tipo: 'numero', sql: 'h.TOTAL_VENC' },
		descontos: { rotulo: 'Total de descontos', grupo: g.h, tipo: 'numero', sql: 'h.TOTAL_DESC' },
		salario_base: { rotulo: 'Salário base', grupo: g.h, tipo: 'numero', sql: 'h.SAL_BASE' },
		inss: { rotulo: 'INSS', grupo: g.h, tipo: 'numero', sql: 'h.INSS' },
		fgts: { rotulo: 'FGTS', grupo: g.h, tipo: 'numero', sql: 'h.FGTS' },
		irrf: { rotulo: 'Valor do IRRF', grupo: g.h, tipo: 'numero', sql: 'h.VALOR_IRRF' },
		somar: { rotulo: 'Soma o salário base', grupo: g.h, tipo: 'sn', sql: SOMAR(estrutura) },
		planilha: { rotulo: 'Importado de planilha', grupo: g.h, tipo: 'sn', sql: PLANILHA },
		observacao: { rotulo: 'Observação', grupo: g.h, tipo: 'texto', sql: "IFNULL(h.OBSERVACAO, '')" },
		itens: { rotulo: 'Quantidade de vencimentos/descontos', grupo: g.h, tipo: 'numero', sql: ITENS() },
		funcionario: { rotulo: 'Nome do funcionário', grupo: g.f, tipo: 'texto', sql: "IFNULL(v.NOME, '')" },
		codigo_funcionario: { rotulo: 'Código do funcionário', grupo: g.f, tipo: 'numero', sql: 'h.LIG_ID_FUNC' },
		cpf: { rotulo: 'CPF', grupo: g.f, tipo: 'texto', normalizar: 'documento', sql: "IFNULL(v.CPF, '')" },
		funcionario_ativo: { rotulo: 'Funcionário ativo', grupo: g.f, tipo: 'sn', sql: "IF(IFNULL(v.ATIVO, 'S') <> 'N', 'S', 'N')" },
		situacao: { rotulo: 'Situação do pagamento', grupo: g.p, tipo: 'lista', valorTexto: true, sql: SITUACAO },
		titulo: { rotulo: 'Título a pagar', grupo: g.p, tipo: 'numero', sql: 'h.LIG_ID_PAGAR' },
		documento: { rotulo: 'Documento', grupo: g.p, tipo: 'texto', sql: "IFNULL(p.DOCUMENTO, '')" },
		vencimento: { rotulo: 'Vencimento do título', grupo: g.p, tipo: 'data', sql: dataOuNula('p.VENCIMENTO') },
		data_pagamento: { rotulo: 'Data do pagamento', grupo: g.p, tipo: 'data', sql: dataOuNula('p.DATA_PGTO') },
		fornecedor: { rotulo: 'Fornecedor do título', grupo: g.p, tipo: 'texto', sql: "IFNULL(f.RAZAO_SOCIAL, '')" },
		plano: { rotulo: 'Plano financeiro', grupo: g.p, tipo: 'texto', sql: "CONCAT_WS(' ', pc.COD_CONTABIL, pc.NOME)" },
		centro: { rotulo: 'Centro de custo', grupo: g.p, tipo: 'texto', sql: "IFNULL(d.NOME, '')" },
		tipo_pagamento: { rotulo: 'Tipo de pagamento', grupo: g.p, tipo: 'texto', sql: "IFNULL(tr.NOME, '')" },
	};
}

/*
 * Colunas da grid: as do desktop (código, funcionário, competência, líquido, pagamento gerado, salário base, INSS,
 * FGTS, IRRF, somar, centro de custo e plano) e as demais do holerite e do título. Tipos próprios (desenhados no front):
 * codigo, funcionario, pagamento (situação com o título) e sn_somar.
 */
function colunas() {
	const g = { h: 'Holerite', p: 'Pagamento gerado' };
	return {
		codigo: { rotulo: 'Cód.', grupo: g.h, tipo: 'codigo', padrao: true, dado: 'numero', ordem: 'codigo' },
		funcionario: { rotulo: 'Funcionário', grupo: g.h, tipo: 'funcionario', fixa: true, padrao: true, dado: 'funcionario_nome', ordem: 'funcionario' },
		competencia: { rotulo: 'Competência', grupo: g.h, tipo: 'texto', padrao: true, dado: 'competencia', ordem: 'competencia' },
		liquido: { rotulo: 'Valor líquido', grupo: g.h, tipo: 'moeda', padrao: true, dado: 'liquido', ordem: 'liquido' },
		pagamento: { rotulo: 'Pagamento', grupo: g.p, tipo: 'pagamento', padrao: true, dado: 'situacao', ordem: 'situacao' },
		salario_base: { rotulo: 'Salário base', grupo: g.h, tipo: 'moeda', padrao: true, dado: 'salario_base', ordem: 'salario_base' },
		inss: { rotulo: 'INSS', grupo: g.h, tipo: 'moeda', padrao: true, dado: 'inss', ordem: 'inss' },
		fgts: { rotulo: 'FGTS', grupo: g.h, tipo: 'moeda', padrao: true, dado: 'fgts', ordem: 'fgts' },
		irrf: { rotulo: 'IRRF', grupo: g.h, tipo: 'moeda', padrao: true, dado: 'valor_irrf', ordem: 'irrf' },
		somar: { rotulo: 'Somar', grupo: g.h, tipo: 'sn', padrao: true, dado: 'somar_salario_base', ordem: false },
		centro: { rotulo: 'Centro de custo', grupo: g.p, tipo: 'texto', padrao: true, dado: 'centro_nome', ordem: 'centro' },
		plano: { rotulo: 'Plano financeiro', grupo: g.p, tipo: 'texto', padrao: true, dado: 'plano_nome', ordem: 'plano' },
		vencimentos: { rotulo: 'Vencimentos', grupo: g.h, tipo: 'moeda', dado: 'total_vencimentos', ordem: 'vencimentos' },
		descontos: { rotulo: 'Descontos', grupo: g.h, tipo: 'moeda', dado: 'total_descontos', ordem: 'descontos' },
		fgts_mes: { rotulo: 'FGTS do mês', grupo: g.h, tipo: 'moeda', dado: 'fgts_mes', ordem: false },
		base_irrf: { rotulo: 'Base do IRRF', grupo: g.h, tipo: 'moeda', dado: 'base_irrf', ordem: false },
		data_cadastro: { rotulo: 'Cadastro', grupo: g.h, tipo: 'data', dado: 'data_cadastro', ordem: 'data_cadastro' },
		cpf: { rotulo: 'CPF', grupo: g.h, tipo: 'texto', dado: 'cpf', ordem: false },
		observacao: { rotulo: 'Observação', grupo: g.h, tipo: 'texto', dado: 'observacao', ordem: false },
		itens: { rotulo: 'Itens', grupo: g.h, tipo: 'numero', sql: ITENS() },
		documento: { rotulo: 'Documento', grupo: g.p, tipo: 'texto', dado: 'documento', ordem: false },
		vencimento: { rotulo: 'Vencimento do título', grupo: g.p, tipo: 'data', dado: 'vencimento', ordem: 'vencimento' },
		data_pagamento: { rotulo: 'Pago em', grupo: g.p, tipo: 'data', dado: 'data_pagamento', ordem: false },
		tipo_pagamento: { rotulo: 'Tipo de pagamento', grupo: g.p, tipo: 'texto', dado: 'tipo_pagamento_nome', ordem: false },
		empresa: { rotulo: 'Empresa do título', grupo: g.p, tipo: 'texto', dado: 'empresa_nome', ordem: false },
	};
}

// Ordenação da listagem: campo da tela -> expressão
const ORDENACOES = {
	codigo: 'h.CODIGO', funcionario: 'v.NOME', competencia: COMPETENCIA_ORDEM, liquido: LIQUIDO, situacao: SITUACAO,
	salario_base: 'h.SAL_BASE', inss: 'h.INSS', fgts: 'h.FGTS', irrf: 'h.VALOR_IRRF', centro: 'd.NOME', plano: 'pc.NOME',
	vencimentos: 'h.TOTAL_VENC', descontos: 'h.TOTAL_DESC', data_cadastro: 'h.DATA_CADASTRO', vencimento: 'p.VENCIMENTO',
};

const OPCOES_SITUACAO = Object.entries(SITUACOES_PAGAMENTO).map(([valor, texto]) => ({ valor, texto }));

// Filtros prontos
const ATALHOS = [
	{ nome: 'Sem pagamento gerado', definicao: { op: 'E', itens: [{ campo: 'situacao', operador: 'em', valor: ['SEM_PAGAMENTO'] }] } },
	{ nome: 'Título gerado ainda em aberto', definicao: { op: 'E', itens: [{ campo: 'situacao', operador: 'em', valor: ['EM_ABERTO'] }] } },
	{ nome: 'Importados de planilha', definicao: { op: 'E', itens: [{ campo: 'planilha', operador: 'sim' }] } },
	{ nome: 'Sem vencimentos/descontos lançados', definicao: { op: 'E', itens: [{ campo: 'itens', operador: 'igual', valor: 0 }] } },
];

module.exports = {
	FROM, LIQUIDO, SOMAR, PAGO, SITUACAO, PLANILHA, COMPETENCIA_ORDEM, ITENS, SITUACOES_PAGAMENTO,
	campos, colunas, ORDENACOES, OPCOES_SITUACAO, ATALHOS,
};
