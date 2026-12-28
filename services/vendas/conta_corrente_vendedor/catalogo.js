const t = require('./tabelas');
const { deRotulos } = require('../filtro_lista');

/*
 * Colunas da grid da Conta Corrente do Vendedor: as do desktop (empresa, data do faturamento, faturamento, tipo de
 * documento, vendedor, débito/crédito, data do lançamento, valor, saldo, cliente/fornecedor da nota, aceite,
 * verificação financeira, data/hora e usuário do lançamento) mais a descrição. Só a data ordena (o saldo é corrido).
 */
function colunas() {
	return {
		data_faturamento: { rotulo: 'Data', grupo: 'Lançamento', tipo: 'data', padrao: true, fixa: true, dado: 'data_faturamento', ordem: 'data' },
		tipo_documento: { rotulo: 'Documento', grupo: 'Lançamento', tipo: 'documento', padrao: true, dado: 'tipo_documento_nome' },
		descricao: { rotulo: 'Descrição', grupo: 'Lançamento', tipo: 'texto', padrao: true, dado: 'descricao' },
		faturamento: { rotulo: 'Faturamento', grupo: 'Faturamento', tipo: 'texto', padrao: true, dado: 'faturamento' },
		cliente_fornecedor: { rotulo: 'Cliente/fornecedor', grupo: 'Faturamento', tipo: 'texto', padrao: true, dado: 'cliente_fornecedor' },
		vendedor: { rotulo: 'Vendedor', grupo: 'Lançamento', tipo: 'vendedor', padrao: true, dado: 'vendedor_nome' },
		valor: { rotulo: 'Valor (R$)', grupo: 'Valores', tipo: 'moeda', padrao: true, dado: 'valor' },
		saldo: { rotulo: 'Saldo (R$)', grupo: 'Valores', tipo: 'moeda', padrao: true, dado: 'saldo' },
		aceite: { rotulo: 'Aceite', grupo: 'Situação', tipo: 'situacao', padrao: true, dado: 'aceite' },
		data_lancamento: { rotulo: 'Data do lançamento', grupo: 'Lançamento', tipo: 'data', dado: 'data_lancamento' },
		empresa: { rotulo: 'Empresa', grupo: 'Lançamento', tipo: 'texto', dado: 'empresa_nome' },
		pedido: { rotulo: 'Pedido', grupo: 'Faturamento', tipo: 'numero', dado: 'pedido' },
		verificacao_financeira: { rotulo: 'Verificação financeira', grupo: 'Situação', tipo: 'sn', dado: 'verificacao_financeira' },
		data_hora: { rotulo: 'Lançado em', grupo: 'Lançamento', tipo: 'texto', dado: 'data_hora' },
		usuario: { rotulo: 'Lançado por', grupo: 'Lançamento', tipo: 'texto', dado: 'usuario_nome' },
		observacao: { rotulo: 'Observação', grupo: 'Lançamento', tipo: 'texto', dado: 'observacao' },
		id: { rotulo: 'Código', grupo: 'Lançamento', tipo: 'numero', dado: 'id' },
	};
}

/*
 * Campos do filtro avançado. Apelidos da lista (consulta.js): lcc = lancamento_conta_corrente, nf = cad_nf do
 * faturamento, cc = cad_clie e cf = cad_forn da nota. O resto vem por subconsulta, para não mudar o FROM do saldo.
 * A observação fica fora: a dos lançamentos diretos só aparece para quem tem a 464.02.
 */
function campos(bd) {
	const nomeVend = (coluna) => `(SELECT TRIM(v.APELIDO) FROM ${bd.PUB}.cad_vend v WHERE v.CODIGO = ${coluna})`;
	return {
		tipo_documento: { rotulo: 'Tipo de documento', grupo: 'Lançamento', tipo: 'lista', valorTexto: true, sql: 'lcc.TIPO_DOCUMENTO' },
		movimento: { rotulo: 'Débito/crédito', grupo: 'Lançamento', tipo: 'lista', valorTexto: true, sql: 'lcc.TIPO_MOVIMENTO' },
		empresa: { rotulo: 'Empresa', grupo: 'Lançamento', tipo: 'lista', sql: 'lcc.EMPRESA_ID' },
		id: { rotulo: 'Código do lançamento', grupo: 'Lançamento', tipo: 'numero', sql: 'lcc.ID' },
		descricao: { rotulo: 'Descrição', grupo: 'Lançamento', tipo: 'texto', sql: 'lcc.DESCRICAO' },
		valor: { rotulo: 'Valor', grupo: 'Lançamento', tipo: 'numero', unidade: 'R$', sql: 'lcc.VALOR' },
		usuario: { rotulo: 'Lançado por', grupo: 'Lançamento', tipo: 'texto', sql: nomeVend('lcc.USUARIO_ID') },
		data_lancamento: { rotulo: 'Data do lançamento', grupo: 'Datas', tipo: 'data', sql: 'DATE(lcc.DATA_LANCAMENTO)' },
		data_faturamento: { rotulo: 'Data do faturamento', grupo: 'Datas', tipo: 'data', sql: 'lcc.DATA_FATURAMENTO' },
		data_hora: { rotulo: 'Incluído em', grupo: 'Datas', tipo: 'data', sql: 'DATE(lcc.DATA_HORA_LANCAMENTO)' },
		aceite: { rotulo: 'Aceito', grupo: 'Situação', tipo: 'sn', sql: 'lcc.ACEITE' },
		verificacao_financeira: { rotulo: 'Verificação financeira', grupo: 'Situação', tipo: 'sn', sql: 'lcc.VERIFICACAO_FINANCEIRA' },
		vendedor_codigo: { rotulo: 'Código do vendedor', grupo: 'Vendedor', tipo: 'numero', sql: 'lcc.USUARIO_VENDEDOR_ID' },
		vendedor: { rotulo: 'Vendedor', grupo: 'Vendedor', tipo: 'texto', sql: nomeVend('lcc.USUARIO_VENDEDOR_ID') },
		numero_nf: { rotulo: 'Número do faturamento', grupo: 'Faturamento', tipo: 'texto', sql: 'nf.NUMERO_NF' },
		pedido: { rotulo: 'Pedido', grupo: 'Faturamento', tipo: 'numero', sql: 'nf.PEDIDO' },
		total_nf: { rotulo: 'Total do faturamento', grupo: 'Faturamento', tipo: 'numero', unidade: 'R$', sql: 'nf.TOTAL_NF' },
		cliente: { rotulo: 'Nome do cliente', grupo: 'Faturamento', tipo: 'texto', sql: 'cc.NOME' },
		cliente_uf: { rotulo: 'UF do cliente', grupo: 'Faturamento', tipo: 'texto', sql: 'cc.ESTADO' },
		fornecedor: { rotulo: 'Nome do fornecedor', grupo: 'Faturamento', tipo: 'texto', sql: 'cf.RAZAO_SOCIAL' },
	};
}

/** Opções das listas do filtro avançado. */
const opcoes = (empresas = []) => ({
	tipo_documento: deRotulos(t.TIPOS_DOCUMENTO), movimento: deRotulos(t.MOVIMENTOS), empresa: empresas.map((e) => ({ valor: e.codigo, texto: e.texto })),
});

/** Filtros prontos do menu "Filtros salvos". */
const ATALHOS = [
	{ nome: 'Lançamentos diretos', definicao: { op: 'E', itens: [{ campo: 'tipo_documento', operador: 'em', valor: [t.LANCAMENTO_DIRETO] }] } },
	{ nome: 'Sem verificação financeira', definicao: { op: 'E', itens: [{ campo: 'verificacao_financeira', operador: 'nao' }] } },
	{ nome: 'Débitos de frete', definicao: { op: 'E', itens: [{ campo: 'movimento', operador: 'em', valor: ['DEBITO'] }, { campo: 'tipo_documento', operador: 'em', valor: ['FRETE', 'CONHECIMENTO_FRETE'] }] } },
];

module.exports = { colunas, campos, opcoes, ATALHOS };
