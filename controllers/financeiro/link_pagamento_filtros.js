const { catalogoPublico } = require('../../utils/filtro_avancado');
const { BB_SQL } = require('../../services/financeiro/link_pagamento/comum');

/*
 * Filtro avançado e colunas da grid de Financeiro > Recebimentos > Links de pagamento
 * (services/financeiro/link_pagamento/consulta.js: SQL sobre ct_receb_linkpagamento "L" com ct_receb "R", cad_orca "O" e
 * cad_clie "CR"/"CO"). Mantenha CAMPOS e COLUNAS alinhados ao incluir campos.
 */

// Situação da liquidação do link pago (o que a efetivação já fez)
const LIQUIDACAO = `(CASE
	WHEN L.STATUS <> 'SUCCESS' THEN ''
	WHEN L.ORIGEM = 'ORCAMENTO' THEN IF(L.CT_RECEB_ID > 0, 'liquidado', 'pendente')
	WHEN L.AGRUPAMENTO = 'S' THEN (CASE L.STATUS_AGRUPAMENTO WHEN 'EFETIVADO' THEN 'liquidado' WHEN 'ERRO' THEN 'erro' WHEN 'CANCELADO' THEN 'cancelado' ELSE 'pendente' END)
	WHEN R.CODIGO IS NULL THEN 'sem_titulo'
	WHEN IFNULL(R.VALOR_PAGO, 0) > 0 THEN 'liquidado'
	WHEN IFNULL(R.AGRUP_DESTINO, 0) > 0 THEN 'agrupado'
	ELSE 'pendente' END)`;

const LIQUIDACOES = {
	liquidado: 'Liquidado',
	pendente: 'Aguardando liquidação',
	erro: 'Erro na liquidação',
	cancelado: 'Agrupamento cancelado',
	sem_titulo: 'Título não encontrado',
	agrupado: 'Título agrupado em outro',
};
const SITUACOES = { WAITING: 'Aguardando', SUCCESS: 'Pago', CANCELED: 'Cancelado' };
const METODOS = { PIX: 'PIX', CREDITO: 'Cartão de crédito', DEBITO: 'Cartão de débito', BOLETO: 'Boleto', NENHUM: 'Não informado' };
const TIPO = `IF(L.APP = 'SICREDI' OR IFNULL(L.PIX_ID, 0) > 0, 'pix', IF(${BB_SQL}, 'bbpay', 'gateway'))`;
const CLIENTE = 'COALESCE(CR.NOME, CO.NOME)';

/** Campos do filtro avançado. */
function campos() {
	return {
		situacao: { rotulo: 'Situação', grupo: 'Link', tipo: 'lista', valorTexto: true, sql: 'L.STATUS' },
		liquidacao: { rotulo: 'Liquidação', grupo: 'Link', tipo: 'lista', valorTexto: true, sql: LIQUIDACAO },
		tipo: { rotulo: 'Tipo (serviço do link)', grupo: 'Link', tipo: 'lista', valorTexto: true, sql: TIPO },
		origem: { rotulo: 'Origem', grupo: 'Link', tipo: 'lista', valorTexto: true, sql: 'L.ORIGEM' },
		metodo: { rotulo: 'Método do pagamento', grupo: 'Pagamento', tipo: 'lista', valorTexto: true, sql: 'L.METODO' },
		agrupamento: { rotulo: 'Agrupa vários títulos', grupo: 'Link', tipo: 'sn', sql: 'L.AGRUPAMENTO' },
		criado_em: { rotulo: 'Data de criação', grupo: 'Link', tipo: 'data', sql: 'DATE(L.CREATED_AT)' },
		efetivado_em: { rotulo: 'Data da efetivação do agrupamento', grupo: 'Link', tipo: 'data', sql: 'DATE(L.DATA_EFETIVACAO)' },
		descricao: { rotulo: 'Descrição do link', grupo: 'Link', tipo: 'texto', sql: 'L.NOME_LINK' },
		slug: { rotulo: 'Identificador do link', grupo: 'Link', tipo: 'texto', sql: 'L.SLUG' },
		cliente: { rotulo: 'Cliente', grupo: 'Cliente', tipo: 'texto', sql: CLIENTE },
		titulo: { rotulo: 'Código do título', grupo: 'Título', tipo: 'numero', sql: 'L.CT_RECEB_ID' },
		documento: { rotulo: 'Documento do título', grupo: 'Título', tipo: 'texto', sql: 'R.DOCUMENTO' },
		titulo_valor: { rotulo: 'Valor do título', grupo: 'Título', tipo: 'numero', sql: 'R.VALOR' },
		orcamento: { rotulo: 'Orçamento/pedido', grupo: 'Orçamento', tipo: 'numero', sql: 'L.ORCAMENTO_ID' },
		valor_link: { rotulo: 'Valor do link', grupo: 'Valores', tipo: 'numero', sql: 'L.VALOR_LINK' },
		valor_cobrado: { rotulo: 'Valor cobrado', grupo: 'Valores', tipo: 'numero', sql: 'L.VALOR_COBRADO' },
		juros: { rotulo: 'Juros do link', grupo: 'Valores', tipo: 'numero', sql: 'L.VALOR_JUROS' },
		desconto: { rotulo: 'Desconto do link', grupo: 'Valores', tipo: 'numero', sql: 'L.VALOR_DESCONTO' },
		parcelas: { rotulo: 'Parcelas permitidas', grupo: 'Pagamento', tipo: 'numero', sql: 'L.PARCELAS' },
		parcelas_pagas: { rotulo: 'Parcelas pagas no cartão', grupo: 'Pagamento', tipo: 'numero', sql: 'L.INSTALLMENTS' },
		bandeira: { rotulo: 'Bandeira do cartão', grupo: 'Pagamento', tipo: 'texto', sql: 'L.BANDEIRA' },
		empresa: { rotulo: 'Empresa (código)', grupo: 'Título', tipo: 'numero', sql: 'COALESCE(R.FILIAL, O.FILIAL)' },
		codigo: { rotulo: 'Código do link', grupo: 'Link', tipo: 'numero', sql: 'L.ID' },
	};
}

/* Colunas da grid. Tipos próprios da tela (desenhados no front): situacao, liquidacao, cliente e referencia. */
function colunas() {
	return {
		criado_em: { rotulo: 'Data', grupo: 'Link', tipo: 'data_hora', padrao: true, dado: 'criado_em', ordem: 'criado_em' },
		status: { rotulo: 'Situação', grupo: 'Link', tipo: 'situacao', fixa: true, padrao: true, dado: 'situacao', ordem: 'status' },
		liquidacao: { rotulo: 'Liquidação', grupo: 'Link', tipo: 'liquidacao', padrao: true, dado: 'liquidacao_descricao', ordem: 'liquidacao' },
		tipo: { rotulo: 'Tipo', grupo: 'Link', tipo: 'texto', padrao: true, dado: 'tipo', ordem: 'tipo' },
		cliente: { rotulo: 'Cliente', grupo: 'Cliente', tipo: 'cliente', fixa: true, padrao: true, dado: 'cliente_nome', ordem: 'cliente' },
		referencia: { rotulo: 'Título / orçamento', grupo: 'Título', tipo: 'referencia', padrao: true, dado: 'titulo_documento', ordem: 'documento' },
		valor_cobrado: { rotulo: 'Valor cobrado', grupo: 'Valores', tipo: 'moeda', padrao: true, dado: 'valor_cobrado', ordem: 'valor_cobrado' },
		metodo: { rotulo: 'Método', grupo: 'Pagamento', tipo: 'texto', padrao: true, dado: 'metodo_descricao', ordem: 'metodo' },
		origem: { rotulo: 'Origem', grupo: 'Link', tipo: 'texto', dado: 'origem', ordem: 'origem' },
		nome_link: { rotulo: 'Descrição', grupo: 'Link', tipo: 'texto', dado: 'nome_link', ordem: 'nome_link' },
		titulo: { rotulo: 'Cód. título', grupo: 'Título', tipo: 'numero', dado: 'ct_receb_id', ordem: 'titulo' },
		valor_link: { rotulo: 'Valor do link', grupo: 'Valores', tipo: 'moeda', dado: 'valor_link', ordem: 'valor_link' },
		titulo_valor: { rotulo: 'Valor do título', grupo: 'Título', tipo: 'moeda', dado: 'titulo_valor', ordem: 'titulo_valor' },
		orcamento_valor: { rotulo: 'Valor do orçamento', grupo: 'Orçamento', tipo: 'moeda', dado: 'orcamento_valor', ordem: 'orcamento_valor' },
		parcelas: { rotulo: 'Parcelas', grupo: 'Pagamento', tipo: 'numero', dado: 'parcelas', ordem: 'parcelas' },
		juros: { rotulo: 'Juros', grupo: 'Valores', tipo: 'moeda', sql: 'L.VALOR_JUROS' },
		desconto: { rotulo: 'Desconto', grupo: 'Valores', tipo: 'moeda', sql: 'L.VALOR_DESCONTO' },
		bandeira: { rotulo: 'Bandeira', grupo: 'Pagamento', tipo: 'texto', sql: "TRIM(IFNULL(L.BANDEIRA, ''))" },
		parcelas_pagas: { rotulo: 'Parcelas pagas', grupo: 'Pagamento', tipo: 'numero', sql: 'IFNULL(L.INSTALLMENTS, 0)' },
		slug: { rotulo: 'Identificador', grupo: 'Link', tipo: 'texto', dado: 'slug' },
		empresa: { rotulo: 'Empresa', grupo: 'Título', tipo: 'numero', dado: 'empresa_id' },
	};
}

const ATALHOS = [
	{ nome: 'Pagos aguardando liquidação', definicao: { op: 'E', itens: [{ campo: 'liquidacao', operador: 'em', valor: ['pendente', 'erro'] }] } },
	{ nome: 'Aguardando há mais de 5 dias', definicao: { op: 'E', itens: [{ campo: 'situacao', operador: 'em', valor: ['WAITING'] }, { campo: 'criado_em', operador: 'mais_de_dias', valor: 5 }] } },
	{ nome: 'PIX Sicredi', definicao: { op: 'E', itens: [{ campo: 'tipo', operador: 'em', valor: ['pix'] }] } },
	{ nome: 'BB Pay', definicao: { op: 'E', itens: [{ campo: 'tipo', operador: 'em', valor: ['bbpay'] }] } },
	{ nome: 'Pagos com cartão', definicao: { op: 'E', itens: [{ campo: 'metodo', operador: 'em', valor: ['CREDITO', 'DEBITO'] }] } },
	{ nome: 'Links com agrupamento de títulos', definicao: { op: 'E', itens: [{ campo: 'agrupamento', operador: 'sim' }] } },
];

/** Todos os campos valem para quem consulta a tela. */
async function permitido() {
	return () => true;
}

const opcoes = (mapa) => Object.entries(mapa).map(([valor, texto]) => ({ valor, texto }));

/** GET /link_pagamento/filtros — campos, operadores, opções das listas e filtros prontos. */
async function catalogo(req, res) {
	try {
		const listas = {
			situacao: opcoes(SITUACOES),
			liquidacao: opcoes(LIQUIDACOES),
			tipo: [{ valor: 'pix', texto: 'PIX Sicredi' }, { valor: 'gateway', texto: 'Link de pagamento (MaestriaTech Pagamentos)' }, { valor: 'bbpay', texto: 'BB Pay' }],
			origem: [{ valor: 'RECEBER', texto: 'Contas a receber' }, { valor: 'ORCAMENTO', texto: 'Orçamento/pedido' }],
			metodo: opcoes(METODOS),
		};
		const lista = catalogoPublico(campos(), await permitido(req)).map((c) => (listas[c.campo] ? { ...c, opcoes: listas[c.campo] } : c));
		res.json({ campos: lista, atalhos: ATALHOS });
	} catch (erro) {
		console.error('Erro ao montar o catálogo de filtros de links de pagamento:', erro);
		res.status(500).json({ message: 'Erro ao carregar os filtros avançados.' });
	}
}

module.exports = { TIPO, LIQUIDACAO, LIQUIDACOES, SITUACOES, METODOS, campos, colunas, permitido, catalogo };
