const bancoEmpresa = require('../../../utils/banco_empresa');
const t = require('./tabelas');

/*
 * Filtro avançado e colunas da grid da impressão de faturamentos em lote. A listagem é SQL direto sobre
 * principal.cad_nf (apelido "n", com a série em "s", o cliente em "c" e o fornecedor em "f"). Mantenha CAMPOS e COLUNAS alinhados.
 */

const opcoes = (mapa) => Object.entries(mapa).map(([valor, texto]) => ({ valor, texto }));
const DATA = (c) => `IF(${c} > '1900-01-01', ${c}, NULL)`;
// 1º vencimento (a parcela 1 do título do faturamento; sem título, a emissão), como o desktop
const SQL_VENCIMENTO = (a = 'n') => `COALESCE((SELECT MIN(cr.VENCIMENTO) FROM ${bancoEmpresa.banco('financeiro')}.ct_receb cr
	WHERE cr.CHAVE_MVTO = ${a}.CODIGO AND cr.PARCELA = 1 AND cr.PARCIAL = 'N' AND cr.AGRUP_ORIGEM = 0), ${a}.DATA_EMISSAO)`;

function campos() {
	return {
		numero: { rotulo: 'Número', grupo: 'Faturamento', tipo: 'numero', sql: 'n.NUMERO_NF' },
		emissao: { rotulo: 'Emissão', grupo: 'Faturamento', tipo: 'data', sql: DATA('n.DATA_EMISSAO') },
		total: { rotulo: 'Total do faturamento', grupo: 'Faturamento', tipo: 'numero', sql: 'n.TOTAL_NF' },
		situacao_nfe: { rotulo: 'Situação da NF-e', grupo: 'Faturamento', tipo: 'lista', valorTexto: true, sql: 'n.SITUACAO_NFE' },
		tipo_impressao: { rotulo: 'Tipo de impressão da série', grupo: 'Faturamento', tipo: 'lista', valorTexto: true, sql: 's.TIPO_IMPR' },
		vencimento: { rotulo: '1º vencimento', grupo: 'Faturamento', tipo: 'data', sql: SQL_VENCIMENTO() },
		cliente: { rotulo: 'Cliente/fornecedor (código)', grupo: 'Participante', tipo: 'numero', sql: 'n.CODIGO_CLI_FOR' },
		cidade: { rotulo: 'Cidade do participante', grupo: 'Participante', tipo: 'texto', sql: 'n.CIDADE_CLI_FOR' },
		uf: { rotulo: 'UF do participante', grupo: 'Participante', tipo: 'texto', sql: 'n.ESTADO_CLI_FOR' },
	};
}

const opcoesFiltro = () => ({
	situacao_nfe: opcoes(t.SITUACOES_NFE),
	tipo_impressao: Object.entries(t.TIPOS_IMPRESSAO).map(([valor, x]) => ({ valor, texto: x.rotulo })),
});

/* Colunas da grid: as do desktop (empresa, série, faturamento, emissão, cliente, total, 1º vencimento e impresso) mais
 * a situação da NF-e e o que o SAX Web imprime. */
function colunas() {
	return {
		empresa: { rotulo: 'Empr.', grupo: 'Faturamento', tipo: 'numero', padrao: true, dado: 'filial', ordem: 'empresa' },
		serie: { rotulo: 'Série', grupo: 'Faturamento', tipo: 'texto', padrao: true, dado: 'serie' },
		numero: { rotulo: 'Faturamento', grupo: 'Faturamento', tipo: 'numero', padrao: true, fixa: true, dado: 'numero', ordem: 'numero' },
		emissao: { rotulo: 'Emissão', grupo: 'Faturamento', tipo: 'data', padrao: true, dado: 'emissao', ordem: 'emissao' },
		cliente: { rotulo: 'Cliente', grupo: 'Participante', tipo: 'regra', padrao: true, dado: 'texto_cliente', ordem: 'cliente' },
		total: { rotulo: 'Total (R$)', grupo: 'Faturamento', tipo: 'moeda', padrao: true, dado: 'total', ordem: 'total' },
		vencimento: { rotulo: '1º vencimento', grupo: 'Faturamento', tipo: 'data', padrao: true, dado: 'vencimento', ordem: 'vencimento' },
		impresso: { rotulo: 'Impr.', grupo: 'Faturamento', tipo: 'texto', padrao: true, dado: 'texto_impresso', ordem: 'impresso' },
		situacao_nfe: { rotulo: 'NF-e', grupo: 'Faturamento', tipo: 'texto', padrao: true, dado: 'texto_situacao_nfe' },
		web: { rotulo: 'Impressão', grupo: 'Faturamento', tipo: 'texto', padrao: true, dado: 'texto_impressao' },
		cidade: { rotulo: 'Cidade - UF', grupo: 'Participante', tipo: 'texto', dado: 'localidade' },
		vendedor: { rotulo: 'Vendedor', grupo: 'Faturamento', tipo: 'texto', dado: 'texto_vendedor' },
	};
}

const ORDENACOES = () => ({
	numero: ['n.NUMERO_NF'], empresa: ['n.FILIAL'], emissao: ['n.DATA_EMISSAO'], cliente: ['nome_participante', 'n.DATA_EMISSAO'],
	total: ['n.TOTAL_NF'], vencimento: ['vencimento'], impresso: ['n.IMPRESSO'],
});

const ATALHOS = [
	{ nome: 'NF-e autorizadas', definicao: { op: 'E', itens: [{ campo: 'situacao_nfe', operador: 'em', valor: ['A'] }] } },
	{ nome: 'DANFE (NF-e)', definicao: { op: 'E', itens: [{ campo: 'tipo_impressao', operador: 'em', valor: ['DN'] }] } },
];

module.exports = { campos, opcoesFiltro, colunas, ORDENACOES, ATALHOS, SQL_VENCIMENTO };
