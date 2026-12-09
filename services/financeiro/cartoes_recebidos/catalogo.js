const b = require('../baixa/banco');

/*
 * Expressões SQL, filtro avançado e colunas da grid dos cartões recebidos (Financeiro > Movimentação > Movimento de
 * cartões do desktop, Cartoes.pas). A listagem é SQL direto sobre financeiro.cartao_mvtos (apelido "cm") com a conta
 * (ct_mvto "ct"), o cartão da conta (ct_cartao "ca", por CONTA + CARTAO), o crédito da conciliação (mv_conta "mv") e o
 * título a pagar da taxa (ct_pagar "cp").
 *
 * Os títulos a receber de origem (contas_cartoes → ct_receb) não entram no FROM: um recebível pode vir de vários
 * títulos (baixa múltipla) e o desktop mostrava só um deles (GROUP BY). Aqui as condições usam EXISTS e a página lê os
 * títulos à parte (consulta.titulosDe). Mantenha CAMPOS e COLUNAS alinhados.
 */

const FIN = () => b.FIN();
const PUB = () => b.PUB();

const FROM = () => `FROM ${FIN()}.cartao_mvtos cm
	LEFT JOIN ${FIN()}.ct_mvto ct ON ct.CODIGO = cm.CONTA
	LEFT JOIN ${FIN()}.ct_cartao ca ON ca.CONTA = cm.CONTA AND ca.CARTAO = cm.CARTAO
	LEFT JOIN ${FIN()}.mv_conta mv ON mv.CODIGO = cm.MVTO_DIN AND cm.MVTO_DIN > 0
	LEFT JOIN ${FIN()}.ct_pagar cp ON cp.CODIGO = cm.MVTO_JUR AND cm.MVTO_JUR > 0`;

const data = (coluna) => `IF(${coluna} > '1900-01-01', ${coluna}, NULL)`;
const HISTORICO = 'CONVERT(CONVERT(cm.HISTORICO USING latin1) USING utf8)';
/** Líquido: o gravado na conciliação; em aberto, bruto − taxa % (como a grid do desktop). */
const LIQUIDO = "IF(cm.BAIXADO = 'S' AND cm.VALOR_LIQ IS NOT NULL, ROUND(cm.VALOR_LIQ, 2), ROUND(cm.VALOR_BRUTO - (cm.VALOR_BRUTO * cm.JUROS / 100), 2))";
const VALOR_TAXA = `ROUND(cm.VALOR_BRUTO - ${LIQUIDO}, 2)`;
/**
 * Data da conciliação: a do crédito lançado na conta; nos antigos sem o lançamento, a do título da taxa e, por
 * último, a data de crédito (como o desktop).
 */
const CONCILIACAO = `IF(cm.BAIXADO = 'S', COALESCE(IF(mv.CONCILIADO = 'S', ${data('mv.DATA_CONCILIACAO')}, NULL), ${data('cp.DATA_LANCAMENTO')}, cm.DATA_CREDITO), NULL)`;

/** Títulos a receber do recebível (subconsulta correlacionada; `onde` restringe os títulos). */
const titulos = (onde) => `EXISTS (SELECT 1 FROM ${FIN()}.contas_cartoes x JOIN ${FIN()}.ct_receb cr ON cr.CODIGO = x.CT_RECEB
	WHERE x.CARTAO = cm.CODIGO AND ${onde})`;
const SEM_TITULO = () => `NOT EXISTS (SELECT 1 FROM ${FIN()}.contas_cartoes x WHERE x.CARTAO = cm.CODIGO)`;
/** Empresa do recebível: a dos títulos de origem (filtro Empresa do desktop) ou, sem título (lançado à mão), a da conta. */
const daEmpresa = (marcador) => `(${titulos(`cr.FILIAL IN (${marcador})`)} OR (${SEM_TITULO()} AND ct.FILIAL IN (${marcador})))`;
const DOCUMENTOS = () => `(SELECT GROUP_CONCAT(DISTINCT TRIM(cr.DOCUMENTO) SEPARATOR ', ') FROM ${FIN()}.contas_cartoes x
	JOIN ${FIN()}.ct_receb cr ON cr.CODIGO = x.CT_RECEB WHERE x.CARTAO = cm.CODIGO)`;
const CLIENTES = () => `(SELECT GROUP_CONCAT(DISTINCT TRIM(cl.NOME) SEPARATOR ', ') FROM ${FIN()}.contas_cartoes x
	JOIN ${FIN()}.ct_receb cr ON cr.CODIGO = x.CT_RECEB JOIN ${PUB()}.cad_clie cl ON cl.CODIGO = cr.CLIENTE WHERE x.CARTAO = cm.CODIGO)`;

const TIPOS_CARTAO = { D: 'Débito', C: 'Crédito' };
const SITUACOES = { aberto: 'Em aberto', conciliado: 'Conciliado', antecipado: 'Antecipado' };
const SITUACAO = "IF(cm.COD_ANTECIPACAO <> 0, 'antecipado', IF(cm.BAIXADO = 'S', 'conciliado', 'aberto'))";

/** Campos do filtro avançado. */
function campos() {
	return {
		codigo: { rotulo: 'Código do lançamento', grupo: 'Lançamento', tipo: 'numero', sql: 'cm.CODIGO' },
		situacao: { rotulo: 'Situação', grupo: 'Lançamento', tipo: 'lista', valorTexto: true, sql: SITUACAO },
		bruto: { rotulo: 'Valor bruto', grupo: 'Valores', tipo: 'numero', unidade: 'R$', sql: 'cm.VALOR_BRUTO' },
		taxa: { rotulo: 'Taxa (%)', grupo: 'Valores', tipo: 'numero', unidade: '%', sql: 'cm.JUROS' },
		valor_taxa: { rotulo: 'Valor da taxa', grupo: 'Valores', tipo: 'numero', unidade: 'R$', sql: VALOR_TAXA },
		liquido: { rotulo: 'Valor líquido', grupo: 'Valores', tipo: 'numero', unidade: 'R$', sql: LIQUIDO },
		parcela: { rotulo: 'Parcela', grupo: 'Lançamento', tipo: 'numero', sql: 'cm.PARCELA' },
		lancamento: { rotulo: 'Data de lançamento', grupo: 'Datas', tipo: 'data', sql: data('cm.DATA_LANCAMENTO') },
		credito: { rotulo: 'Data de crédito', grupo: 'Datas', tipo: 'data', sql: data('cm.DATA_CREDITO') },
		conciliacao: { rotulo: 'Data da conciliação', grupo: 'Datas', tipo: 'data', sql: CONCILIACAO },
		nsu: { rotulo: 'NSU (documento do cartão)', grupo: 'Identificação', tipo: 'texto', sql: 'cm.DOC_CARTAO' },
		autorizacao: { rotulo: 'Código de autorização', grupo: 'Identificação', tipo: 'texto', sql: 'cm.AUTORIZACAO_CARTAO' },
		controle: { rotulo: 'Controle do cartão', grupo: 'Identificação', tipo: 'texto', sql: 'cm.CONTROLE_CARTAO' },
		historico: { rotulo: 'Histórico', grupo: 'Lançamento', tipo: 'texto', sql: HISTORICO },
		manual: { rotulo: 'Lançado à mão (sem título)', grupo: 'Origem', tipo: 'sn', sql: `IF(${SEM_TITULO()}, 'S', 'N')` },
		documento: { rotulo: 'Documento/faturamento', grupo: 'Origem', tipo: 'texto', sql: DOCUMENTOS() },
		cliente_nome: { rotulo: 'Nome do cliente', grupo: 'Origem', tipo: 'texto', sql: CLIENTES() },
		conta: { rotulo: 'Conta (código)', grupo: 'Conta e cartão', tipo: 'numero', sql: 'cm.CONTA' },
		conta_nome: { rotulo: 'Nome da conta', grupo: 'Conta e cartão', tipo: 'texto', sql: 'ct.NOME' },
		cartao_nome: { rotulo: 'Nome do cartão', grupo: 'Conta e cartão', tipo: 'texto', sql: 'ca.NOME' },
		tipo_cartao: { rotulo: 'Débito ou crédito', grupo: 'Conta e cartão', tipo: 'lista', valorTexto: true, sql: 'ca.TIPO_CAR' },
		empresa_conta: { rotulo: 'Empresa da conta', grupo: 'Conta e cartão', tipo: 'numero', sql: 'ct.FILIAL' },
	};
}

/*
 * Colunas da grid: as padrão são as da grid do desktop (documento, conta, cartão, parcela, bruto, taxa %, valor da taxa,
 * líquido, lançamento, crédito, conciliação, NSU, autorização e cliente) mais a situação. Tipos próprios (desenhados no
 * front): situacao, conta, cartao, titulos e historico.
 */
function colunas() {
	return {
		situacao: { rotulo: 'Situação', grupo: 'Lançamento', tipo: 'situacao', padrao: true, fixa: true, dado: 'situacao', ordem: 'situacao' },
		codigo: { rotulo: 'Cód.', grupo: 'Lançamento', tipo: 'numero', padrao: true, dado: 'codigo', ordem: 'codigo' },
		documento: { rotulo: 'Documento', grupo: 'Origem', tipo: 'titulos', padrao: true, dado: 'documento' },
		conta: { rotulo: 'Conta', grupo: 'Conta e cartão', tipo: 'conta', padrao: true, dado: 'conta_nome', ordem: 'conta' },
		cartao: { rotulo: 'Cartão', grupo: 'Conta e cartão', tipo: 'cartao', padrao: true, fixa: true, dado: 'cartao_nome', ordem: 'cartao' },
		parcela: { rotulo: 'Parc.', grupo: 'Lançamento', tipo: 'numero', padrao: true, dado: 'parcela', ordem: 'parcela' },
		bruto: { rotulo: 'Bruto', grupo: 'Valores', tipo: 'moeda', padrao: true, dado: 'bruto', ordem: 'bruto' },
		taxa: { rotulo: 'Taxa %', grupo: 'Valores', tipo: 'numero', padrao: true, dado: 'taxa', ordem: 'taxa' },
		valor_taxa: { rotulo: 'Valor da taxa', grupo: 'Valores', tipo: 'moeda', padrao: true, dado: 'valor_taxa', ordem: 'valor_taxa' },
		liquido: { rotulo: 'Líquido', grupo: 'Valores', tipo: 'moeda', padrao: true, dado: 'liquido', ordem: 'liquido' },
		lancamento: { rotulo: 'Lançamento', grupo: 'Datas', tipo: 'data', padrao: true, dado: 'lancamento', ordem: 'lancamento' },
		credito: { rotulo: 'Crédito', grupo: 'Datas', tipo: 'data', padrao: true, fixa: true, dado: 'credito', ordem: 'credito' },
		conciliacao: { rotulo: 'Conciliação', grupo: 'Datas', tipo: 'data', padrao: true, dado: 'conciliacao', ordem: 'conciliacao' },
		nsu: { rotulo: 'NSU', grupo: 'Identificação', tipo: 'texto', padrao: true, dado: 'nsu', ordem: 'nsu' },
		autorizacao: { rotulo: 'Autorização', grupo: 'Identificação', tipo: 'texto', padrao: true, dado: 'autorizacao', ordem: 'autorizacao' },
		cliente: { rotulo: 'Cliente', grupo: 'Origem', tipo: 'texto', padrao: true, dado: 'cliente_nome' },

		titulo: { rotulo: 'Título a receber', grupo: 'Origem', tipo: 'numero', dado: 'titulo' },
		controle: { rotulo: 'Controle', grupo: 'Identificação', tipo: 'texto', dado: 'controle', ordem: 'controle' },
		historico: { rotulo: 'Histórico', grupo: 'Lançamento', tipo: 'historico', dado: 'historico' },
		tipo_cartao: { rotulo: 'Débito/crédito', grupo: 'Conta e cartão', tipo: 'texto', dado: 'tipo_cartao_texto', ordem: 'tipo_cartao' },
		antecipacao: { rotulo: 'Antecipação', grupo: 'Lançamento', tipo: 'numero', dado: 'antecipacao', ordem: 'antecipacao' },
		empresa_conta: { rotulo: 'Empresa da conta', grupo: 'Conta e cartão', tipo: 'numero', dado: 'empresa_conta', ordem: 'empresa_conta' },
	};
}

/** Ordenações da listagem (chave → expressão). */
const ORDENACOES = {
	situacao: SITUACAO, codigo: 'cm.CODIGO', conta: 'ct.NOME', cartao: 'ca.NOME', parcela: 'cm.PARCELA', bruto: 'cm.VALOR_BRUTO', taxa: 'cm.JUROS',
	valor_taxa: VALOR_TAXA, liquido: LIQUIDO, lancamento: 'cm.DATA_LANCAMENTO', credito: 'cm.DATA_CREDITO', conciliacao: CONCILIACAO,
	nsu: 'cm.DOC_CARTAO', autorizacao: 'cm.AUTORIZACAO_CARTAO', controle: 'cm.CONTROLE_CARTAO', tipo_cartao: 'ca.TIPO_CAR',
	antecipacao: 'cm.COD_ANTECIPACAO', empresa_conta: 'ct.FILIAL',
};

const ATALHOS = [
	{ nome: 'Crédito vencido sem conciliar', definicao: { op: 'E', itens: [{ campo: 'situacao', operador: 'em', valor: ['aberto'] }, { campo: 'credito', operador: 'mais_de_dias', valor: 0 }] } },
	{ nome: 'Lançados à mão (sem título)', definicao: { op: 'E', itens: [{ campo: 'manual', operador: 'sim' }] } },
	{ nome: 'Sem NSU', definicao: { op: 'E', itens: [{ campo: 'nsu', operador: 'vazio' }] } },
	{ nome: 'Débito', definicao: { op: 'E', itens: [{ campo: 'tipo_cartao', operador: 'em', valor: ['D'] }] } },
	{ nome: 'Crédito', definicao: { op: 'E', itens: [{ campo: 'tipo_cartao', operador: 'em', valor: ['C'] }] } },
];

const OPCOES = {
	situacao: Object.entries(SITUACOES).map(([valor, texto]) => ({ valor, texto })),
	tipo_cartao: Object.entries(TIPOS_CARTAO).map(([valor, texto]) => ({ valor, texto })),
};

module.exports = {
	FROM, data, HISTORICO, LIQUIDO, VALOR_TAXA, CONCILIACAO, SITUACAO, SEM_TITULO, titulos, daEmpresa, campos, colunas, ORDENACOES, ATALHOS,
	OPCOES, SITUACOES, TIPOS_CARTAO,
};
