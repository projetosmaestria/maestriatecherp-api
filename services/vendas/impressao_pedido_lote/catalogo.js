const t = require('./tabelas');

/*
 * Filtro avançado e colunas da grid da impressão de pedidos em lote. A listagem é SQL direto sobre principal.cad_orca
 * (apelido "c", com o cliente em "cc", o vendedor em "cv", o status em "st" e o tipo de pedido em "tp"). Mantenha
 * CAMPOS e COLUNAS alinhados.
 */

const opcoes = (mapa) => Object.entries(mapa).map(([valor, texto]) => ({ valor, texto }));
const DATA = (c) => `IF(${c} > '1900-01-01', ${c}, NULL)`;

function campos() {
	return {
		codigo: { rotulo: 'Código', grupo: 'Pedido', tipo: 'numero', sql: 'c.CODIGO' },
		id_interna: { rotulo: 'Código interno', grupo: 'Pedido', tipo: 'texto', sql: 'c.ID_INTERNA' },
		situacao: { rotulo: 'Situação', grupo: 'Pedido', tipo: 'lista', valorTexto: true, sql: 'c.SITUACAO' },
		cadastro: { rotulo: 'Data de cadastro', grupo: 'Datas', tipo: 'data', sql: DATA('c.DATA_CADASTRO') },
		data_pedido: { rotulo: 'Data do pedido', grupo: 'Datas', tipo: 'data', sql: DATA('c.DATA_PEDIDO') },
		previsao: { rotulo: 'Previsão de entrega', grupo: 'Datas', tipo: 'data', sql: DATA('c.PREVISAO_ENTREGA') },
		cliente: { rotulo: 'Cliente', grupo: 'Cliente', tipo: 'texto', sql: "CONCAT(c.CLIENTE, ' ', COALESCE(cc.NOME, ''), ' ', COALESCE(cc.APELIDO, ''))" },
		cidade: { rotulo: 'Cidade do cliente', grupo: 'Cliente', tipo: 'texto', sql: 'c.CIDADE_CLI' },
		uf: { rotulo: 'UF do cliente', grupo: 'Cliente', tipo: 'texto', sql: 'c.ESTADO_CLI' },
		contato: { rotulo: 'Contato', grupo: 'Cliente', tipo: 'texto', sql: 'c.CONTATO' },
		vendedor: { rotulo: 'Vendedor', grupo: 'Pedido', tipo: 'texto', sql: "CONCAT(c.VENDEDOR, ' ', COALESCE(cv.NOME, ''), ' ', COALESCE(cv.APELIDO, ''))" },
		status: { rotulo: 'Status', grupo: 'Pedido', tipo: 'texto', sql: "COALESCE(st.DESCRICAO, '')" },
		total: { rotulo: 'Total geral', grupo: 'Valores', tipo: 'numero', sql: 'c.TOTAL_GERAL' },
		peso: { rotulo: 'Peso líquido', grupo: 'Valores', tipo: 'numero', sql: 'c.PESO_LIQUIDO' },
	};
}

const opcoesFiltro = () => ({ situacao: opcoes(t.SITUACOES) });

/* Colunas da grid: as do desktop (empresa, código, código interno, cadastro, cliente, data do pedido, situação, contato,
 * vendedor, produtos, serviços, descontos e total geral) mais impresso, lote, status e tipo de pedido. */
function colunas() {
	return {
		codigo: { rotulo: 'Código', grupo: 'Pedido', tipo: 'numero', padrao: true, fixa: true, dado: 'codigo', ordem: 'codigo' },
		empresa: { rotulo: 'Empr.', grupo: 'Pedido', tipo: 'numero', padrao: true, dado: 'filial', ordem: 'empresa' },
		id_interna: { rotulo: 'Cód. interno', grupo: 'Pedido', tipo: 'texto', padrao: true, dado: 'id_interna', ordem: 'id_interna' },
		cadastro: { rotulo: 'Cadastro', grupo: 'Datas', tipo: 'data', padrao: true, dado: 'data_cadastro', ordem: 'cadastro' },
		cliente: { rotulo: 'Cliente', grupo: 'Cliente', tipo: 'regra', padrao: true, dado: 'texto_cliente', ordem: 'cliente' },
		data_pedido: { rotulo: 'Data do pedido', grupo: 'Datas', tipo: 'data', padrao: true, dado: 'data_pedido', ordem: 'data_pedido' },
		situacao: { rotulo: 'Situação', grupo: 'Pedido', tipo: 'situacao', padrao: true, dado: 'situacao', ordem: 'situacao' },
		contato: { rotulo: 'Contato', grupo: 'Cliente', tipo: 'texto', padrao: true, dado: 'contato' },
		vendedor: { rotulo: 'Vendedor', grupo: 'Pedido', tipo: 'texto', padrao: true, dado: 'texto_vendedor', ordem: 'vendedor' },
		produtos: { rotulo: 'Produtos (R$)', grupo: 'Valores', tipo: 'moeda', padrao: true, dado: 'total_produtos' },
		servicos: { rotulo: 'Serviços (R$)', grupo: 'Valores', tipo: 'moeda', padrao: true, dado: 'total_servicos' },
		descontos: { rotulo: 'Descontos (R$)', grupo: 'Valores', tipo: 'moeda', padrao: true, dado: 'descontos' },
		total: { rotulo: 'Total geral (R$)', grupo: 'Valores', tipo: 'moeda', padrao: true, dado: 'total', ordem: 'total' },
		impresso: { rotulo: 'Impresso', grupo: 'Pedido', tipo: 'texto', padrao: true, dado: 'texto_impresso', ordem: 'impresso' },
		lote: { rotulo: 'Lote', grupo: 'Pedido', tipo: 'numero', dado: 'lote', ordem: 'lote' },
		status: { rotulo: 'Status', grupo: 'Pedido', tipo: 'texto', dado: 'texto_status' },
		tipo_pedido: { rotulo: 'Tipo de pedido', grupo: 'Pedido', tipo: 'texto', dado: 'texto_tipo_pedido' },
		previsao: { rotulo: 'Previsão de entrega', grupo: 'Datas', tipo: 'data', dado: 'previsao_entrega', ordem: 'previsao' },
		peso: { rotulo: 'Peso líquido (kg)', grupo: 'Valores', tipo: 'numero', dado: 'peso' },
	};
}

const ORDENACOES = () => ({
	codigo: ['c.CODIGO'], empresa: ['c.FILIAL'], id_interna: ['c.ID_INTERNA'], cadastro: ['c.DATA_CADASTRO', 'c.HORA_CADASTRO'],
	cliente: ['cc.NOME'], data_pedido: ['c.DATA_PEDIDO'], situacao: ['c.SITUACAO'], vendedor: ['cv.NOME'], total: ['c.TOTAL_GERAL'],
	impresso: ['c.IMPRESSO'], lote: ['c.LOTE_PED'], previsao: ['c.PREVISAO_ENTREGA'],
});

const ATALHOS = [
	{ nome: 'Pedidos de hoje', definicao: { op: 'E', itens: [{ campo: 'data_pedido', operador: 'ultimos_dias', valor: 0 }] } },
	{ nome: 'Pedidos dos últimos 7 dias', definicao: { op: 'E', itens: [{ campo: 'data_pedido', operador: 'ultimos_dias', valor: 7 }] } },
];

module.exports = { campos, opcoesFiltro, colunas, ORDENACOES, ATALHOS };
