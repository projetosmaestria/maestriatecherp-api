const bancoEmpresa = require('../../../utils/banco_empresa');
const { SITUACOES, ALINEAS, ALINEA_TROCA } = require('./regras');

/*
 * Expressões SQL, filtro avançado e colunas da grid dos cheques recebidos. A listagem é SQL direto sobre
 * financeiro.cheques (apelido "ch") com o cliente (publico.cad_clie "cl"), a conta do depósito (financeiro.ct_mvto
 * "cd"), a conta do desconto ("ct"), o fornecedor pago (publico.cad_forn "fo") e a empresa do cheque
 * (principal.empresas "em"). Mantenha CAMPOS e COLUNAS alinhados.
 */

const FIN = () => bancoEmpresa.banco('financeiro');
const PUB = () => bancoEmpresa.banco('publico');
const PRI = () => bancoEmpresa.banco('principal');

const HISTORICO = 'CONVERT(CONVERT(ch.HISTORICO USING latin1) USING utf8)';
const data = (coluna) => `IF(${coluna} > '1900-01-01', ${coluna}, NULL)`;
const CLIENTE = "IF(ch.CLIENTE = 0, '(Múltiplos clientes)', TRIM(cl.NOME))";
const FORNECEDOR = "COALESCE(NULLIF(TRIM(fo.RAZAO_SOCIAL), ''), TRIM(fo.NOME_FANTASIA))";
const EMPRESA = "IF(ch.FILIAL_DEPOSITO > 0, CONCAT(LPAD(ch.FILIAL_DEPOSITO, 3, '0'), ' - ', COALESCE(NULLIF(TRIM(em.NOME_FANTASIA), ''), TRIM(em.NOME_REDUZ))), NULL)";
// Destino: conta do depósito, conta do desconto ou fornecedor pago com o cheque
const DESTINO = `(CASE WHEN ch.CONTA_DEPOSITO > 0 THEN CONCAT('Depósito: ', TRIM(cd.NOME))
	WHEN ch.CONTA_DESCONTO > 0 THEN CONCAT('Desconto: ', TRIM(ct.NOME))
	WHEN ch.FORNEC_PAGO > 0 THEN CONCAT('Pagamento: ', ${FORNECEDOR}) END)`;
// Conta de destino do cheque (relatório agrupado, 121 do desktop): a do depósito e, sem ela, a do desconto
const CONTA_DESTINO = 'IF(ch.CONTA_DEPOSITO > 0, ch.CONTA_DEPOSITO, IF(ch.CONTA_DESCONTO > 0, ch.CONTA_DESCONTO, 0))';
// Nome como está em ct_mvto (NULL sem conta ou com a conta apagada); na linha, a conta apagada aparece como "(conta não encontrada)"
const CONTA_DESTINO_NOME_CADASTRO = 'IF(ch.CONTA_DEPOSITO > 0, TRIM(cd.NOME), IF(ch.CONTA_DESCONTO > 0, TRIM(ct.NOME), NULL))';
const CONTA_DESTINO_NOME = `IF(ch.CONTA_DEPOSITO > 0 OR ch.CONTA_DESCONTO > 0, COALESCE(${CONTA_DESTINO_NOME_CADASTRO}, '(conta não encontrada)'), NULL)`;
const CONTA_DESTINO_TIPO = "IF(ch.CONTA_DEPOSITO > 0, 'deposito', IF(ch.CONTA_DESCONTO > 0, 'desconto', ''))";
// Origem: baixa de recebimento ('R'), cheque de entrada de um desconto de cheques ('D') ou avulso ('N')
const ORIGEM = () => `(CASE WHEN EXISTS (SELECT 1 FROM ${FIN()}.contas_cheques x WHERE x.EMIT_RECEB = 'R' AND x.PAGAR_RECEB = 'R' AND x.CHEQ_EMIT_RECEB = ch.CODIGO) THEN 'R'
	WHEN EXISTS (SELECT 1 FROM ${FIN()}.ent_desc e WHERE e.COD_CHEQUE = ch.CODIGO) THEN 'D' ELSE 'N' END)`;

const FROM = () => `FROM ${FIN()}.cheques ch
	LEFT JOIN ${PUB()}.cad_clie cl ON cl.CODIGO = ch.CLIENTE AND ch.CLIENTE > 0
	LEFT JOIN ${FIN()}.ct_mvto cd ON cd.CODIGO = ch.CONTA_DEPOSITO AND ch.CONTA_DEPOSITO > 0
	LEFT JOIN ${FIN()}.ct_mvto ct ON ct.CODIGO = ch.CONTA_DESCONTO AND ch.CONTA_DESCONTO > 0
	LEFT JOIN ${PUB()}.cad_forn fo ON fo.CODIGO = ch.FORNEC_PAGO AND ch.FORNEC_PAGO > 0
	LEFT JOIN ${PRI()}.empresas em ON em.FILIAL = ch.FILIAL_DEPOSITO AND ch.FILIAL_DEPOSITO > 0`;

const OPCOES_SITUACAO = Object.entries(SITUACOES).map(([valor, texto]) => ({ valor, texto }));
const OPCOES_ALINEA = [{ valor: '0', texto: '00 - Não devolvido' }, ...ALINEAS.map((a) => ({ valor: String(a.codigo), texto: `${String(a.codigo).padStart(2, '0')} - ${a.descricao}` }))];
const OPCOES_ORIGEM = [{ valor: 'R', texto: 'Baixa de recebimento' }, { valor: 'D', texto: 'Desconto de cheques (troca)' }, { valor: 'N', texto: 'Avulso (Novo)' }];

/** Campos do filtro avançado. */
function campos() {
	return {
		codigo: { rotulo: 'Código do cheque', grupo: 'Cheque', tipo: 'numero', sql: 'ch.CODIGO' },
		numero: { rotulo: 'Número do cheque', grupo: 'Cheque', tipo: 'texto', sql: 'ch.NUM_CHEQUE' },
		situacao: { rotulo: 'Situação', grupo: 'Cheque', tipo: 'lista', valorTexto: true, sql: 'ch.SITUACAO' },
		valor: { rotulo: 'Valor', grupo: 'Cheque', tipo: 'numero', unidade: 'R$', sql: 'ch.VALOR' },
		juros: { rotulo: 'Juros', grupo: 'Cheque', tipo: 'numero', unidade: 'R$', sql: 'ch.JUROS' },
		cadastro: { rotulo: 'Data de cadastro', grupo: 'Cheque', tipo: 'data', sql: data('ch.DATA_CADASTRO') },
		vencimento: { rotulo: 'Vencimento', grupo: 'Cheque', tipo: 'data', sql: data('ch.VENCIMENTO') },
		baixa: { rotulo: 'Data da baixa', grupo: 'Cheque', tipo: 'data', sql: data('ch.DATA_BAIXA'), ajuda: 'Data do depósito, do desconto ou do pagamento feito com o cheque.' },
		emitente: { rotulo: 'Emitente', grupo: 'Cheque', tipo: 'texto', sql: 'ch.EMITENTE' },
		historico: { rotulo: 'Histórico', grupo: 'Cheque', tipo: 'texto', sql: HISTORICO },
		origem: { rotulo: 'Origem', grupo: 'Cheque', tipo: 'lista', valorTexto: true, sql: ORIGEM(), ajuda: 'Baixa de recebimento, cheque recebido na troca de um desconto de cheques ou avulso (cadastrado pelo Novo).' },
		trocado: { rotulo: 'Trocado no caixa', grupo: 'Cheque', tipo: 'sn', sql: "IF(ch.COD_TROCA > 0, 'S', 'N')" },

		banco: { rotulo: 'Banco', grupo: 'Dados bancários', tipo: 'texto', sql: 'ch.BANCO' },
		agencia: { rotulo: 'Agência', grupo: 'Dados bancários', tipo: 'texto', sql: 'ch.AGENCIA' },
		conta: { rotulo: 'Conta', grupo: 'Dados bancários', tipo: 'texto', sql: 'ch.CONTA' },

		cliente: { rotulo: 'Cliente', grupo: 'Cliente', tipo: 'lista', sql: 'ch.CLIENTE', busca: { endpoint: '/cliente/', titulo: 'Selecionar cliente' } },
		cliente_nome: { rotulo: 'Nome do cliente', grupo: 'Cliente', tipo: 'texto', sql: 'cl.NOME' },
		cliente_documento: { rotulo: 'CNPJ/CPF do cliente', grupo: 'Cliente', tipo: 'texto', normalizar: 'documento', sql: 'cl.CPF' },

		alinea: { rotulo: 'Última alínea de devolução', grupo: 'Devolução', tipo: 'lista', valorTexto: true, sql: 'CAST(ch.ALINEA AS CHAR)' },
		devolucao: { rotulo: 'Última devolução', grupo: 'Devolução', tipo: 'data', sql: data('ch.DATA_ULT_DEVOL') },
		substituto: { rotulo: 'Tem título substituto', grupo: 'Devolução', tipo: 'sn', sql: "IF(ch.RECEB_SUBST > 0 OR ch.PGTO_SUBST > 0, 'S', 'N')" },

		conta_deposito: { rotulo: 'Conta do depósito (código)', grupo: 'Destino', tipo: 'numero', sql: 'ch.CONTA_DEPOSITO' },
		conta_desconto: { rotulo: 'Conta do desconto (código)', grupo: 'Destino', tipo: 'numero', sql: 'ch.CONTA_DESCONTO' },
		fornecedor: { rotulo: 'Fornecedor pago', grupo: 'Destino', tipo: 'lista', sql: 'ch.FORNEC_PAGO', busca: { endpoint: '/fornecedor/', titulo: 'Selecionar fornecedor' } },
		filial: { rotulo: 'Empresa do cheque', grupo: 'Destino', tipo: 'numero', sql: 'ch.FILIAL_DEPOSITO' },
	};
}

/*
 * Colunas da grid: as padrão reproduzem a grid do desktop (código, cliente, número, banco, agência, conta, valor,
 * cadastro, vencimento, baixa e alínea) mais a situação. Tipos próprios (desenhados no front): situacao, cliente,
 * alinea e historico.
 */
function colunas() {
	return {
		situacao: { rotulo: 'Situação', grupo: 'Cheque', tipo: 'situacao', padrao: true, fixa: true, dado: 'situacao', ordem: 'situacao' },
		codigo: { rotulo: 'Cód.', grupo: 'Cheque', tipo: 'numero', padrao: true, dado: 'codigo', ordem: 'codigo' },
		cliente: { rotulo: 'Cliente', grupo: 'Cliente', tipo: 'cliente', padrao: true, fixa: true, dado: 'cliente_nome', ordem: 'cliente' },
		numero: { rotulo: 'Número', grupo: 'Cheque', tipo: 'texto', padrao: true, dado: 'numero', ordem: 'numero' },
		banco: { rotulo: 'Banco', grupo: 'Dados bancários', tipo: 'texto', padrao: true, dado: 'banco', ordem: 'banco' },
		agencia: { rotulo: 'Agência', grupo: 'Dados bancários', tipo: 'texto', padrao: true, dado: 'agencia', ordem: 'agencia' },
		conta: { rotulo: 'Conta', grupo: 'Dados bancários', tipo: 'texto', padrao: true, dado: 'conta', ordem: 'conta' },
		valor: { rotulo: 'Valor', grupo: 'Cheque', tipo: 'moeda', padrao: true, dado: 'valor', ordem: 'valor' },
		cadastro: { rotulo: 'Cadastro', grupo: 'Cheque', tipo: 'data', padrao: true, dado: 'cadastro', ordem: 'cadastro' },
		vencimento: { rotulo: 'Vencimento', grupo: 'Cheque', tipo: 'data', padrao: true, dado: 'vencimento', ordem: 'vencimento' },
		baixa: { rotulo: 'Baixa', grupo: 'Cheque', tipo: 'data', padrao: true, dado: 'baixa', ordem: 'baixa' },
		alinea: { rotulo: 'Alínea', grupo: 'Devolução', tipo: 'alinea', padrao: true, dado: 'alinea', ordem: 'alinea' },

		emitente: { rotulo: 'Emitente', grupo: 'Cheque', tipo: 'texto', dado: 'emitente', ordem: 'emitente' },
		destino: { rotulo: 'Destino', grupo: 'Destino', tipo: 'texto', dado: 'destino' },
		historico: { rotulo: 'Histórico', grupo: 'Cheque', tipo: 'historico', dado: 'historico' },
		juros: { rotulo: 'Juros', grupo: 'Cheque', tipo: 'moeda', sql: 'ch.JUROS' },
		devolucao: { rotulo: 'Últ. devolução', grupo: 'Devolução', tipo: 'data', sql: `DATE_FORMAT(${data('ch.DATA_ULT_DEVOL')}, '%Y-%m-%d')` },
		empresa: { rotulo: 'Empresa', grupo: 'Destino', tipo: 'texto', sql: EMPRESA },
		fornecedor: { rotulo: 'Fornecedor pago', grupo: 'Destino', tipo: 'texto', sql: `IF(ch.FORNEC_PAGO > 0, CONCAT(ch.FORNEC_PAGO, ' - ', ${FORNECEDOR}), NULL)` },
		cliente_documento: { rotulo: 'CNPJ/CPF do cliente', grupo: 'Cliente', tipo: 'texto', sql: "NULLIF(TRIM(cl.CPF), '')" },
		lancamento: { rotulo: 'Lançamento de conta', grupo: 'Destino', tipo: 'numero', sql: 'NULLIF(ch.CHAVE_MVTO, 0)' },
	};
}

/** Ordenações da listagem (chave da coluna → expressão). */
const ORDENACOES = {
	situacao: 'ch.SITUACAO', codigo: 'ch.CODIGO', cliente: CLIENTE, numero: 'CAST(ch.NUM_CHEQUE AS UNSIGNED)', banco: 'ch.BANCO', agencia: 'ch.AGENCIA',
	conta: 'ch.CONTA', valor: 'ch.VALOR', cadastro: 'ch.DATA_CADASTRO', vencimento: "IF(ch.VENCIMENTO > '1900-01-01', ch.VENCIMENTO, '9999-12-31')",
	baixa: 'ch.DATA_BAIXA', alinea: 'ch.ALINEA', emitente: 'ch.EMITENTE',
	// Relatório agrupado pela conta de destino (relatório 121 do desktop): as contas pelo nome, "sem conta" no fim e o vencimento em cada conta
	// (as contas pelo nome, depois as que não existem mais em ct_mvto e por fim os cheques sem conta)
	conta_destino: `(CASE WHEN ${CONTA_DESTINO} = 0 THEN 2 WHEN ${CONTA_DESTINO_NOME_CADASTRO} IS NULL THEN 1 ELSE 0 END), ${CONTA_DESTINO_NOME_CADASTRO}, ${CONTA_DESTINO},
		IF(ch.VENCIMENTO > '1900-01-01', ch.VENCIMENTO, '9999-12-31')`,
};

const ATALHOS = [
	{ nome: 'A depositar (em carteira e em caixa)', definicao: { op: 'E', itens: [{ campo: 'situacao', operador: 'em', valor: ['C', 'X'] }] } },
	{ nome: 'Vencidos em carteira', definicao: { op: 'E', itens: [{ campo: 'situacao', operador: 'em', valor: ['C', 'X'] }, { campo: 'vencimento', operador: 'mais_de_dias', valor: 0 }] } },
	{ nome: 'Devolvidos (com alínea)', definicao: { op: 'E', itens: [{ campo: 'alinea', operador: 'nao_em', valor: ['0'] }] } },
	{ nome: 'Substituídos por título', definicao: { op: 'E', itens: [{ campo: 'substituto', operador: 'sim' }] } },
	{ nome: 'Avulsos (cadastrados pelo Novo)', definicao: { op: 'E', itens: [{ campo: 'origem', operador: 'em', valor: ['N'] }] } },
];

module.exports = {
	HISTORICO, CLIENTE, FORNECEDOR, EMPRESA, DESTINO, CONTA_DESTINO, CONTA_DESTINO_NOME, CONTA_DESTINO_TIPO, ORIGEM, FROM, data, campos, colunas, ORDENACOES, ATALHOS,
	OPCOES_SITUACAO, OPCOES_ALINEA, OPCOES_ORIGEM, ALINEA_TROCA,
};
