const bancoEmpresa = require('../../../utils/banco_empresa');
const { SITUACOES, ALINEAS } = require('./regras');

/*
 * Expressões SQL, filtro avançado e colunas da grid dos cheques emitidos. A listagem é SQL direto sobre
 * financeiro.che_emit (apelido "ce") com a conta (financeiro.ct_mvto "cm"), a conta do desconto ("cd"), o fornecedor
 * (publico.cad_forn "fo") e o cliente (publico.cad_clie "cl"). Mantenha CAMPOS e COLUNAS alinhados.
 */

const FIN = () => bancoEmpresa.banco('financeiro');
const PUB = () => bancoEmpresa.banco('publico');

const HISTORICO = 'CONVERT(CONVERT(ce.HISTORICO USING latin1) USING utf8)';
const data = (coluna) => `IF(${coluna} > '1900-01-01', ${coluna}, NULL)`;
// Favorecido: o fornecedor; cheque de troco a cliente (baixa de recebimento) mostra o cliente
const FAVORECIDO = `(CASE WHEN ce.FORNECEDOR > 0 THEN COALESCE(NULLIF(TRIM(fo.RAZAO_SOCIAL), ''), TRIM(fo.NOME_FANTASIA))
	WHEN ce.CLIENTE > 0 THEN TRIM(cl.NOME) END)`;
const TIPO_FAVORECIDO = "(CASE WHEN ce.FORNECEDOR > 0 THEN 'F' WHEN ce.CLIENTE > 0 THEN 'C' ELSE '' END)";
// Origem: baixa de pagamento ('P') ou de recebimento ('R') que usou o cheque (contas_cheques); avulso: 'N'
const ORIGEM = () => `IFNULL((SELECT MIN(x.PAGAR_RECEB) FROM ${FIN()}.contas_cheques x WHERE x.EMIT_RECEB = 'E' AND x.CHEQ_EMIT_RECEB = ce.CODIGO), 'N')`;
const EM_BRANCO = "(ce.SITUACAO = 'A' AND ce.VALOR = 0 AND ce.CHAVE_MVTO = 0)";

const FROM = () => `FROM ${FIN()}.che_emit ce
	LEFT JOIN ${FIN()}.ct_mvto cm ON cm.CODIGO = ce.CONTA
	LEFT JOIN ${FIN()}.ct_mvto cd ON cd.CODIGO = ce.CONTA_DESCONTO AND ce.CONTA_DESCONTO > 0
	LEFT JOIN ${PUB()}.cad_forn fo ON fo.CODIGO = ce.FORNECEDOR AND ce.FORNECEDOR > 0
	LEFT JOIN ${PUB()}.cad_clie cl ON cl.CODIGO = ce.CLIENTE AND ce.CLIENTE > 0`;

const OPCOES_SITUACAO = Object.entries(SITUACOES).map(([valor, texto]) => ({ valor, texto }));
const OPCOES_ALINEA = ALINEAS.map((a) => ({ valor: String(a.codigo), texto: `${String(a.codigo).padStart(2, '0')} - ${a.descricao}` }));
const OPCOES_ORIGEM = [{ valor: 'P', texto: 'Baixa de pagamento' }, { valor: 'R', texto: 'Baixa de recebimento' }, { valor: 'N', texto: 'Avulso (Novo)' }];

/** Campos do filtro avançado. */
function campos() {
	return {
		codigo: { rotulo: 'Código do cheque', grupo: 'Cheque', tipo: 'numero', sql: 'ce.CODIGO' },
		numero: { rotulo: 'Número do cheque', grupo: 'Cheque', tipo: 'texto', sql: 'ce.NUM_CHEQUE' },
		situacao: { rotulo: 'Situação', grupo: 'Cheque', tipo: 'lista', valorTexto: true, sql: 'ce.SITUACAO' },
		valor: { rotulo: 'Valor', grupo: 'Cheque', tipo: 'numero', unidade: 'R$', sql: 'ce.VALOR' },
		emissao: { rotulo: 'Emissão', grupo: 'Cheque', tipo: 'data', sql: data('ce.DATA_CADASTRO') },
		vencimento: { rotulo: 'Vencimento', grupo: 'Cheque', tipo: 'data', sql: data('ce.VENCIMENTO') },
		baixa: { rotulo: 'Data da baixa', grupo: 'Cheque', tipo: 'data', sql: data('ce.DATA_BAIXA') },
		data_talao: { rotulo: 'Cadastro do talão', grupo: 'Cheque', tipo: 'data', sql: data('ce.DATA_TALAO') },
		historico: { rotulo: 'Histórico', grupo: 'Cheque', tipo: 'texto', sql: HISTORICO },
		em_branco: { rotulo: 'Folha em branco', grupo: 'Cheque', tipo: 'sn', sql: `IF(${EM_BRANCO}, 'S', 'N')`, ajuda: 'Folha do talão ainda não preenchida (aberta, sem valor e sem lançamento).' },
		usado: { rotulo: 'Usado na baixa de contas', grupo: 'Cheque', tipo: 'sn', sql: "IF(ce.USADO_CT_PAGAR = 'S', 'S', 'N')" },
		origem: { rotulo: 'Origem', grupo: 'Cheque', tipo: 'lista', valorTexto: true, sql: ORIGEM(), ajuda: 'Baixa de pagamento ou de recebimento que usou o cheque, ou avulso (cadastrado pelo Novo).' },
		alinea: { rotulo: 'Última alínea de devolução', grupo: 'Devolução', tipo: 'lista', valorTexto: true, sql: 'CAST(ce.ALINEA AS CHAR)' },
		devolucao: { rotulo: 'Última devolução', grupo: 'Devolução', tipo: 'data', sql: data('ce.DATA_ULT_DEVOL') },
		desconto: { rotulo: 'Data do desconto', grupo: 'Desconto', tipo: 'data', sql: data('ce.DATA_DESCONTO') },
		conta_desconto: { rotulo: 'Conta do desconto', grupo: 'Desconto', tipo: 'numero', sql: 'ce.CONTA_DESCONTO' },

		conta: { rotulo: 'Conta (código)', grupo: 'Conta', tipo: 'numero', sql: 'ce.CONTA' },
		conta_nome: { rotulo: 'Descrição da conta', grupo: 'Conta', tipo: 'texto', sql: 'cm.NOME' },
		banco: { rotulo: 'Banco', grupo: 'Conta', tipo: 'texto', sql: 'cm.BANCO' },
		agencia: { rotulo: 'Agência', grupo: 'Conta', tipo: 'texto', sql: 'cm.AGENCIA' },
		conta_corrente: { rotulo: 'Conta corrente', grupo: 'Conta', tipo: 'texto', sql: 'cm.CONTA' },
		filial: { rotulo: 'Empresa da conta', grupo: 'Conta', tipo: 'numero', sql: 'cm.FILIAL' },

		fornecedor: { rotulo: 'Fornecedor', grupo: 'Favorecido', tipo: 'lista', sql: 'ce.FORNECEDOR', busca: { endpoint: '/fornecedor/', titulo: 'Selecionar fornecedor' } },
		cliente: { rotulo: 'Cliente', grupo: 'Favorecido', tipo: 'lista', sql: 'ce.CLIENTE', busca: { endpoint: '/cliente/', titulo: 'Selecionar cliente' } },
		favorecido: { rotulo: 'Nome do favorecido', grupo: 'Favorecido', tipo: 'texto', sql: FAVORECIDO },
		fornecedor_documento: { rotulo: 'CNPJ/CPF do fornecedor', grupo: 'Favorecido', tipo: 'texto', normalizar: 'documento', sql: 'fo.CNPJ' },
	};
}

/*
 * Colunas da grid: as padrão reproduzem a grid do desktop (agência, conta, número, valor, emissão, vencimento,
 * fornecedor, alínea, descrição da conta e banco) mais a situação. Tipos próprios (desenhados no front): situacao,
 * favorecido, alinea e historico.
 */
function colunas() {
	return {
		situacao: { rotulo: 'Situação', grupo: 'Cheque', tipo: 'situacao', padrao: true, fixa: true, dado: 'situacao', ordem: 'situacao' },
		agencia: { rotulo: 'Agência', grupo: 'Conta', tipo: 'texto', padrao: true, dado: 'agencia', ordem: 'agencia' },
		conta_corrente: { rotulo: 'Conta', grupo: 'Conta', tipo: 'texto', padrao: true, dado: 'conta_corrente', ordem: 'conta_corrente' },
		numero: { rotulo: 'Número', grupo: 'Cheque', tipo: 'texto', padrao: true, fixa: true, dado: 'numero', ordem: 'numero' },
		valor: { rotulo: 'Valor', grupo: 'Cheque', tipo: 'moeda', padrao: true, dado: 'valor', ordem: 'valor' },
		emissao: { rotulo: 'Emissão', grupo: 'Cheque', tipo: 'data', padrao: true, dado: 'emissao', ordem: 'emissao' },
		vencimento: { rotulo: 'Vencimento', grupo: 'Cheque', tipo: 'data', padrao: true, dado: 'vencimento', ordem: 'vencimento' },
		favorecido: { rotulo: 'Fornecedor', grupo: 'Favorecido', tipo: 'favorecido', padrao: true, dado: 'favorecido', ordem: 'favorecido' },
		alinea: { rotulo: 'Alínea', grupo: 'Devolução', tipo: 'alinea', padrao: true, dado: 'alinea', ordem: 'alinea' },
		conta_nome: { rotulo: 'Descrição da conta', grupo: 'Conta', tipo: 'texto', padrao: true, dado: 'conta_nome', ordem: 'conta_nome' },
		banco: { rotulo: 'Banco', grupo: 'Conta', tipo: 'texto', padrao: true, dado: 'banco', ordem: 'banco' },

		codigo: { rotulo: 'Cód.', grupo: 'Cheque', tipo: 'numero', dado: 'codigo', ordem: 'codigo' },
		historico: { rotulo: 'Histórico', grupo: 'Cheque', tipo: 'historico', dado: 'historico' },
		baixa: { rotulo: 'Baixa', grupo: 'Cheque', tipo: 'data', dado: 'baixa', ordem: 'baixa' },
		data_talao: { rotulo: 'Talão', grupo: 'Cheque', tipo: 'data', sql: `DATE_FORMAT(${data('ce.DATA_TALAO')}, '%Y-%m-%d')` },
		devolucao: { rotulo: 'Últ. devolução', grupo: 'Devolução', tipo: 'data', sql: `DATE_FORMAT(${data('ce.DATA_ULT_DEVOL')}, '%Y-%m-%d')` },
		desconto: { rotulo: 'Desconto', grupo: 'Desconto', tipo: 'data', sql: `DATE_FORMAT(${data('ce.DATA_DESCONTO')}, '%Y-%m-%d')` },
		conta_desconto: { rotulo: 'Conta do desconto', grupo: 'Desconto', tipo: 'texto', sql: "IF(ce.CONTA_DESCONTO > 0, CONCAT(ce.CONTA_DESCONTO, ' - ', TRIM(cd.NOME)), NULL)" },
		usado: { rotulo: 'Usado em baixa', grupo: 'Cheque', tipo: 'sn', sql: "IF(ce.USADO_CT_PAGAR = 'S', 'S', 'N')" },
		lancamento: { rotulo: 'Lançamento de conta', grupo: 'Conta', tipo: 'numero', sql: 'NULLIF(ce.CHAVE_MVTO, 0)' },
	};
}

/** Ordenações da listagem (chave da coluna → expressão). */
const ORDENACOES = {
	situacao: 'ce.SITUACAO', agencia: 'cm.AGENCIA', conta_corrente: 'cm.CONTA', numero: 'CAST(ce.NUM_CHEQUE AS UNSIGNED)', valor: 'ce.VALOR',
	emissao: 'ce.DATA_CADASTRO', vencimento: "IF(ce.VENCIMENTO > '1900-01-01', ce.VENCIMENTO, '9999-12-31')", favorecido: FAVORECIDO, alinea: 'ce.ALINEA', conta_nome: 'cm.NOME', banco: 'cm.BANCO',
	codigo: 'ce.CODIGO', baixa: 'ce.DATA_BAIXA',
};

const ATALHOS = [
	{ nome: 'Folhas em branco', definicao: { op: 'E', itens: [{ campo: 'em_branco', operador: 'sim' }] } },
	{ nome: 'A compensar (aberto com valor)', definicao: { op: 'E', itens: [{ campo: 'situacao', operador: 'em', valor: ['A'] }, { campo: 'valor', operador: 'maior', valor: 0 }] } },
	{ nome: 'Vencidos a compensar', definicao: { op: 'E', itens: [{ campo: 'situacao', operador: 'em', valor: ['A'] }, { campo: 'valor', operador: 'maior', valor: 0 }, { campo: 'vencimento', operador: 'mais_de_dias', valor: 0 }] } },
	{ nome: 'Devolvidos', definicao: { op: 'E', itens: [{ campo: 'situacao', operador: 'em', valor: ['R', 'S'] }] } },
	{ nome: 'Avulsos (cadastrados pelo Novo)', definicao: { op: 'E', itens: [{ campo: 'origem', operador: 'em', valor: ['N'] }, { campo: 'em_branco', operador: 'nao' }] } },
];

module.exports = {
	HISTORICO, FAVORECIDO, TIPO_FAVORECIDO, ORIGEM, EM_BRANCO, FROM, data, campos, colunas, ORDENACOES, ATALHOS,
	OPCOES_SITUACAO, OPCOES_ALINEA, OPCOES_ORIGEM,
};
