const regras = require('./regras');

/*
 * Catálogos da tela Vendas > Notas de débito de antecipações: campos do filtro avançado (compilados por
 * utils/filtro_avancado.js), colunas da grid (utils/colunas_grid.js) e filtros prontos.
 *
 * Apelidos da consulta (consulta.js): nd = nota_debito_antecipacao, cc = cad_clie, o = cad_orca (pedido),
 * nfd = cad_nf da nota de débito, nfv = cad_nf da nota de venda. `bd` = { PRI, PUB, FIN }.
 */

const SITUACOES = regras.SITUACOES;
const PRAZOS = { VENCIDO: 'Vencido', VENCE_HOJE: 'Vence hoje', VENCE_AMANHA: 'Vence amanhã', NO_PRAZO: 'No prazo', ENCERRADA: 'Sem prazo (emitida, dispensada ou cancelada)' };

/** Situação do prazo em SQL (só a pendente tem prazo). */
const SQL_PRAZO = `(CASE WHEN nd.SITUACAO <> 'PENDENTE' THEN 'ENCERRADA' WHEN nd.PRAZO_EMISSAO < CURDATE() THEN 'VENCIDO'
	WHEN nd.PRAZO_EMISSAO = CURDATE() THEN 'VENCE_HOJE' WHEN nd.PRAZO_EMISSAO = DATE_ADD(CURDATE(), INTERVAL 1 DAY) THEN 'VENCE_AMANHA' ELSE 'NO_PRAZO' END)`;
const NOME_CLIENTE = "COALESCE(NULLIF(TRIM(cc.NOME), ''), TRIM(cc.APELIDO))";

function campos(bd) {
	const usuario = `(SELECT TRIM(v.APELIDO) FROM ${bd.PUB}.cad_vend v WHERE v.CODIGO = nd.USUARIO_ID)`;
	const vendedor = `(SELECT TRIM(v.APELIDO) FROM ${bd.PUB}.cad_vend v WHERE v.CODIGO = o.VENDEDOR)`;
	return {
		situacao: { rotulo: 'Situação', grupo: 'Antecipação', tipo: 'lista', valorTexto: true, sql: 'nd.SITUACAO' },
		prazo: { rotulo: 'Prazo para emitir', grupo: 'Antecipação', tipo: 'lista', valorTexto: true, sql: SQL_PRAZO, ajuda: 'Situação do prazo das pendentes (vencido, vence hoje, amanhã ou no prazo).' },
		filial: { rotulo: 'Empresa', grupo: 'Antecipação', tipo: 'lista', sql: 'nd.FILIAL' },
		id: { rotulo: 'Código da antecipação', grupo: 'Antecipação', tipo: 'numero', sql: 'nd.ID' },
		data_recebimento: { rotulo: 'Data do recebimento', grupo: 'Datas', tipo: 'data', sql: 'nd.DATA_RECEBIMENTO' },
		prazo_emissao: { rotulo: 'Último dia para emitir', grupo: 'Datas', tipo: 'data', sql: 'nd.PRAZO_EMISSAO' },
		criado_em: { rotulo: 'Registrada em', grupo: 'Datas', tipo: 'data', sql: 'DATE(nd.CRIADO_EM)' },
		valor: { rotulo: 'Valor recebido', grupo: 'Valores', tipo: 'numero', unidade: 'R$', sql: 'nd.VALOR' },
		valor_dispensado: { rotulo: 'Faturado em até 5 dias', grupo: 'Valores', tipo: 'numero', unidade: 'R$', sql: 'nd.VALOR_DISPENSADO', ajuda: 'Parte do recebido que a venda faturou em até 5 dias (dispensada da nota de débito).' },
		valor_nota: { rotulo: 'Valor da nota de débito', grupo: 'Valores', tipo: 'numero', unidade: 'R$', sql: '(nd.VALOR - nd.VALOR_DISPENSADO)', ajuda: 'O recebido menos o faturado em até 5 dias.' },
		cliente_codigo: { rotulo: 'Código do cliente', grupo: 'Cliente', tipo: 'numero', sql: 'nd.CLIENTE' },
		cliente: { rotulo: 'Nome do cliente', grupo: 'Cliente', tipo: 'texto', sql: NOME_CLIENTE },
		documento: { rotulo: 'CPF/CNPJ do cliente', grupo: 'Cliente', tipo: 'texto', normalizar: 'documento', sql: 'cc.CPF' },
		pedido: { rotulo: 'Pedido', grupo: 'Pedido', tipo: 'numero', sql: 'nd.ORCAMENTO_ID' },
		vendedor: { rotulo: 'Vendedor do pedido', grupo: 'Pedido', tipo: 'texto', sql: `COALESCE(${vendedor}, '')` },
		situacao_pedido: { rotulo: 'Situação do pedido', grupo: 'Pedido', tipo: 'texto', sql: "COALESCE(o.SITUACAO, '')" },
		nota_debito: { rotulo: 'Número da nota de débito', grupo: 'Notas', tipo: 'numero', sql: 'nfd.NUMERO_NF' },
		tem_nota_venda: { rotulo: 'Tem nota de venda', grupo: 'Notas', tipo: 'sn', sql: "IF(IFNULL(nd.NOTA_VENDA_ID, 0) > 0, 'S', 'N')" },
		nota_venda: { rotulo: 'Número da nota de venda', grupo: 'Notas', tipo: 'numero', sql: 'nfv.NUMERO_NF' },
		motivo: { rotulo: 'Motivo (dispensa/cancelamento)', grupo: 'Antecipação', tipo: 'texto', sql: "COALESCE(nd.MOTIVO, '')" },
		titulo: { rotulo: 'Título a receber', grupo: 'Antecipação', tipo: 'numero', sql: 'nd.CT_RECEB_ID', ajuda: 'Título baixado com "Antecipar" (vazio no crédito manual).' },
		usuario: { rotulo: 'Registrada por', grupo: 'Antecipação', tipo: 'texto', sql: `COALESCE(${usuario}, '')` },
	};
}

/** Colunas da grid. Tipos próprios: situacao (selo), prazo (data com o selo do prazo), nota (série-número). */
function colunas() {
	return {
		cliente: { rotulo: 'Cliente', grupo: 'Cliente', tipo: 'cliente', fixa: true, padrao: true, dado: 'cliente_nome', ordem: 'cliente' },
		pedido: { rotulo: 'Pedido', grupo: 'Pedido', tipo: 'numero', padrao: true, dado: 'pedido', ordem: 'pedido' },
		data_recebimento: { rotulo: 'Recebimento', grupo: 'Datas', tipo: 'data', padrao: true, dado: 'data_recebimento', ordem: 'data_recebimento' },
		valor: { rotulo: 'Valor (R$)', grupo: 'Valores', tipo: 'moeda', padrao: true, dado: 'valor', ordem: 'valor' },
		valor_dispensado: { rotulo: 'Faturado em até 5 dias (R$)', grupo: 'Valores', tipo: 'moeda', dado: 'valor_dispensado', ordem: false },
		valor_nota: { rotulo: 'Valor da nota de débito (R$)', grupo: 'Valores', tipo: 'moeda', dado: 'valor_nota', ordem: false },
		prazo_emissao: { rotulo: 'Emitir até', grupo: 'Datas', tipo: 'prazo', padrao: true, dado: 'prazo_emissao', ordem: 'prazo_emissao' },
		situacao: { rotulo: 'Situação', grupo: 'Antecipação', tipo: 'situacao', padrao: true, dado: 'situacao', ordem: 'situacao' },
		nota_debito: { rotulo: 'Nota de débito', grupo: 'Notas', tipo: 'nota', padrao: true, dado: 'nota_debito_texto', ordem: false },
		nota_venda: { rotulo: 'Nota de venda', grupo: 'Notas', tipo: 'nota', dado: 'nota_venda_texto', ordem: false },
		empresa: { rotulo: 'Empresa', grupo: 'Antecipação', tipo: 'texto', dado: 'empresa_nome', ordem: 'filial' },
		documento: { rotulo: 'CPF/CNPJ', grupo: 'Cliente', tipo: 'texto', dado: 'cliente_documento', ordem: false },
		motivo: { rotulo: 'Motivo', grupo: 'Antecipação', tipo: 'texto', dado: 'motivo', ordem: false },
		titulo: { rotulo: 'Título a receber', grupo: 'Antecipação', tipo: 'numero', dado: 'titulo', ordem: false },
		criado_em: { rotulo: 'Registrada em', grupo: 'Datas', tipo: 'texto', dado: 'criado_em', ordem: 'criado_em' },
		usuario: { rotulo: 'Registrada por', grupo: 'Antecipação', tipo: 'texto', dado: 'usuario_nome', ordem: false },
		id: { rotulo: 'Código', grupo: 'Antecipação', tipo: 'numero', dado: 'id', ordem: 'id' },
	};
}

const ATALHOS = [
	{ nome: 'Pendentes com prazo vencido', definicao: { op: 'E', itens: [{ campo: 'prazo', operador: 'em', valor: ['VENCIDO'] }] } },
	{ nome: 'Pendentes que vencem hoje ou amanhã', definicao: { op: 'E', itens: [{ campo: 'prazo', operador: 'em', valor: ['VENCE_HOJE', 'VENCE_AMANHA'] }] } },
	{ nome: 'Emitidas sem nota de venda', definicao: { op: 'E', itens: [{ campo: 'situacao', operador: 'em', valor: ['EMITIDA'] }, { campo: 'tem_nota_venda', operador: 'nao' }] } },
	{ nome: 'Dispensadas pelo faturamento em até 5 dias', definicao: { op: 'E', itens: [{ campo: 'situacao', operador: 'em', valor: ['DISPENSADA'] }, { campo: 'tem_nota_venda', operador: 'sim' }] } },
];

const doMapa = (mapa) => Object.entries(mapa).map(([valor, texto]) => ({ valor, texto }));

/** Opções das listas do filtro avançado (empresas liberadas: [{ codigo, nome }]). */
function opcoes(empresas = []) {
	return {
		situacao: doMapa(SITUACOES), prazo: doMapa(PRAZOS),
		filial: empresas.map((e) => ({ valor: Number(e.codigo), texto: `${e.codigo} - ${e.nome}` })),
	};
}

/** Todos os campos e colunas valem para quem consulta a tela (1053.01). */
async function permitido() {
	return () => true;
}

module.exports = { campos, colunas, ATALHOS, opcoes, permitido, SITUACOES, PRAZOS, SQL_PRAZO, NOME_CLIENTE };
