const b = require('../../financeiro/baixa/banco');
const { SITUACOES, TIPOS_UTILIZACAO } = require('./regras');

/*
 * Expressões SQL, filtro avançado e colunas da grid da Ordem de Faturamento: principal.ordens_fatur "o", com a empresa
 * (empresas "e"), a transação (transacoes "t") e a série (series "s"), como a consulta do desktop (OrdensFatur.ExibirDados).
 * O valor total da ordem (ZQuery1CalcFields) é calculado depois, só para as ordens da página (cad_orca.ORDEM_FATUR
 * não tem índice: uma soma por linha leria a tabela inteira a cada ordem).
 */

const FROM = () => `FROM ${b.PRI()}.ordens_fatur o
	LEFT JOIN ${b.PRI()}.empresas e ON e.FILIAL = o.FILIAL
	LEFT JOIN ${b.PRI()}.transacoes t ON t.FILIAL = o.FILIAL AND t.CODIGO = o.TRANSACAO
	LEFT JOIN ${b.PRI()}.series s ON s.CODIGO = o.SERIE`;

const casos = (coluna, mapa, senao) => `(CASE ${coluna} ${Object.entries(mapa).map(([k, v]) => `WHEN '${k}' THEN '${v}'`).join(' ')} ELSE '${senao}' END)`;
const UTILIZACAO = casos('o.TIPO_UTILIZACAO', TIPOS_UTILIZACAO, 'Outros');
const DATA = (c) => `IF(${c} > '1900-01-01', DATE_FORMAT(${c}, '%Y-%m-%d'), NULL)`;

/** Quantidade de faturamentos (notas) gerados pela ordem. */
const FATURAMENTOS = () => `(SELECT COUNT(*) FROM ${b.PRI()}.fatur_ordem fo WHERE fo.ORDEM = o.CODIGO)`;

/** Campos do filtro avançado. */
function campos() {
	return {
		codigo: { rotulo: 'Código', grupo: 'Ordem', tipo: 'numero', sql: 'o.CODIGO' },
		situacao: { rotulo: 'Situação', grupo: 'Ordem', tipo: 'lista', valorTexto: true, sql: 'o.SITUACAO' },
		cadastro: { rotulo: 'Data de cadastro', grupo: 'Ordem', tipo: 'data', sql: 'o.DATA_CADASTRO' },
		empresa: { rotulo: 'Empresa', grupo: 'Ordem', tipo: 'lista', sql: 'o.FILIAL' },
		transacao: { rotulo: 'Transação (nome)', grupo: 'Faturamento', tipo: 'texto', sql: "IFNULL(t.NOME, '')" },
		serie: { rotulo: 'Série', grupo: 'Faturamento', tipo: 'texto', sql: "IFNULL(s.NOME, '')" },
		lote: { rotulo: 'Lote de pedidos', grupo: 'Faturamento', tipo: 'numero', sql: 'o.LOTE_PED' },
		venc_contrato: { rotulo: 'Vencimento dos contratos (MM/AAAA)', grupo: 'Faturamento', tipo: 'texto', sql: "IFNULL(o.VENC_CONTR, '')" },
		recebimentos: { rotulo: 'Ordem de recebimentos', grupo: 'Faturamento', tipo: 'sn', sql: "IFNULL(o.ORDEM_FATURAMENTO_RECEBIMENTO, 'N')" },
		agrupar: { rotulo: 'Agrupa pedidos do mesmo cliente', grupo: 'Faturamento', tipo: 'sn', sql: 'o.AGRUP_PED' },
		multi: { rotulo: 'Multifaturamento', grupo: 'Faturamento', tipo: 'sn', sql: "IFNULL(o.MULTI_FATURAMENTO, 'N')" },
		faturamentos: { rotulo: 'Faturamentos gerados', grupo: 'Faturamento', tipo: 'numero', sql: FATURAMENTOS() },
	};
}

/*
 * Colunas da grid: as do desktop (código, data e hora de cadastro, empresa, transação, série, lote e valor total),
 * mais situação (a cor da linha no desktop) e o que a ordem guarda. Tipos próprios (desenhados no front): codigo,
 * situacao, moeda, contagem e sn.
 */
function colunas() {
	return {
		codigo: { rotulo: 'Cód.', grupo: 'Ordem', tipo: 'codigo', fixa: true, padrao: true, dado: 'codigo', ordem: 'codigo' },
		situacao: { rotulo: 'Situação', grupo: 'Ordem', tipo: 'situacao', padrao: true, dado: 'situacao', ordem: 'situacao' },
		cadastro: { rotulo: 'Cadastro', grupo: 'Ordem', tipo: 'data_hora', padrao: true, dado: 'data_cadastro', ordem: 'cadastro' },
		empresa: { rotulo: 'Empresa', grupo: 'Ordem', tipo: 'texto', padrao: true, dado: 'empresa_nome', ordem: 'empresa' },
		transacao: { rotulo: 'Transação', grupo: 'Faturamento', tipo: 'texto', padrao: true, dado: 'transacao_nome', ordem: 'transacao' },
		serie: { rotulo: 'Série', grupo: 'Faturamento', tipo: 'texto', padrao: true, dado: 'serie_nome', ordem: 'serie' },
		lote: { rotulo: 'Lote', grupo: 'Faturamento', tipo: 'contagem', padrao: true, dado: 'lote', ordem: 'lote' },
		total: { rotulo: 'Valor total', grupo: 'Valores', tipo: 'moeda', padrao: true, dado: 'total' },
		venc_contrato: { rotulo: 'Venc. contratos', grupo: 'Faturamento', tipo: 'texto', sql: "IFNULL(o.VENC_CONTR, '')" },
		faturamentos: { rotulo: 'Faturamentos', grupo: 'Faturamento', tipo: 'contagem', sql: FATURAMENTOS() },
		recebimentos: { rotulo: 'De recebimentos', grupo: 'Faturamento', tipo: 'sn', sql: "IFNULL(o.ORDEM_FATURAMENTO_RECEBIMENTO, 'N')" },
		agrupar: { rotulo: 'Agrupa por cliente', grupo: 'Faturamento', tipo: 'sn', sql: 'o.AGRUP_PED' },
		utilizacao: { rotulo: 'Tipo de utilização', grupo: 'Faturamento', tipo: 'texto', sql: UTILIZACAO },
	};
}

// Ordenação da listagem: campo da tela -> expressão
const ORDENACOES = {
	codigo: 'o.CODIGO', situacao: 'o.SITUACAO', cadastro: 'o.DATA_CADASTRO, o.HORA_CADASTRO', empresa: 'o.FILIAL',
	transacao: 't.NOME', serie: 's.NOME', lote: 'o.LOTE_PED',
};

const OPCOES_SITUACAO = Object.entries(SITUACOES).map(([valor, texto]) => ({ valor, texto }));

// Filtros prontos
const ATALHOS = [
	{ nome: 'Faturadas sem faturamentos ligados', definicao: { op: 'E', itens: [{ campo: 'situacao', operador: 'em', valor: ['F'] },{ campo: 'faturamentos', operador: 'igual', valor: 0 }] } },
	{ nome: 'Ordens de recebimentos', definicao: { op: 'E', itens: [{ campo: 'recebimentos', operador: 'sim' }] } },
	{ nome: 'Ordens de lote de pedidos', definicao: { op: 'E', itens: [{ campo: 'lote', operador: 'maior', valor: 0 }] } },
];

module.exports = { FROM, UTILIZACAO, DATA, FATURAMENTOS, campos, colunas, ORDENACOES, OPCOES_SITUACAO, ATALHOS };
