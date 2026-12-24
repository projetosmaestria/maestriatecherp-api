const { catalogoPublico } = require('../../utils/filtro_avancado');
const bancoEmpresa = require('../../utils/banco_empresa');
const filiais = require('../../utils/filiais_usuario');
const competenciaFiltros = require('./competencia_filtros');
const { TIPOS_TRANSACAO, NOMES_SITUACAO_NFE, listas } = require('../vendas/resumo_faturamentos_filtros');

/*
 * Valores, filtro avançado e colunas da grid de Contábil e Escrita > Escrita fiscal > Apurações > Faturamento detalhado
 * (uma linha por nota). Apelidos da consulta (services/contabil/faturamento_detalhado.js): n (cad_nf), s (series),
 * t (transacoes), c (cad_clie), f (cad_forn), v (cad_vend), e (empresas), tr (impostos dos itens somados por nota) e
 * ib (IBS e CBS dos itens somados por nota). Mantenha CAMPOS e COLUNAS alinhados.
 */

const INICIO_IBSCBS = '2027-01-01';
const TOLERANCIA = 0.05;

/* Impostos: `nota` é o valor do cabeçalho e `item` a coluna de mvto_tributos. Vale o dos itens; na falta dele, o da nota. */
const IMPOSTOS = {
	base_icms: { rotulo: 'Base do ICMS', nota: 'BASE_ICMS', item: 'BASE_ICMS', base: true },
	icms: { rotulo: 'ICMS', nota: 'VALOR_ICMS', item: 'VALOR_ICMS' },
	base_st: { rotulo: 'Base do ICMS ST', nota: 'BASE_ICMS_SUB', item: 'BASE_SUBST', base: true },
	st: { rotulo: 'ICMS ST', nota: 'VALOR_ICMS_SUB', item: 'VALOR_SUBST' },
	base_fcp: { rotulo: 'Base do FCP', nota: 'BASE_FCP', item: 'BASE_FCP', base: true },
	fcp: { rotulo: 'FCP', nota: 'VALOR_FCP', item: 'VALOR_FCP' },
	base_fcp_st: { rotulo: 'Base do FCP ST', nota: 'BASE_FCPST', item: 'BASE_FCPST', base: true },
	fcp_st: { rotulo: 'FCP ST', nota: 'VALOR_FCPST', item: 'VALOR_FCPST' },
	ipi: { rotulo: 'IPI', nota: 'VALOR_IPI', item: 'VALOR_IPI' },
	pis: { rotulo: 'PIS/PASEP', nota: 'PIS_DEST', item: 'VALOR_PIS' },
	cofins: { rotulo: 'COFINS', nota: 'COFINS_DEST', item: 'VALOR_COFINS' },
	csll: { rotulo: 'CSLL', nota: 'CSLL_DEST', item: 'VALOR_CSLL' },
	iss: { rotulo: 'ISSQN', nota: 'ISSQN', item: 'VALOR_ISS' },
};
/* Valores que só existem na nota (o total da nota é formado por eles). */
const DA_NOTA = {
	produtos: { rotulo: 'Produtos', sql: 'n.TOTAL_PRODUTOS' },
	servicos: { rotulo: 'Serviços', sql: 'n.TOTAL_SERVICOS' },
	desconto: { rotulo: 'Desconto', sql: '(n.DESC_PROD + n.DESC_SERV)' },
	total: { rotulo: 'Total da nota', sql: 'n.TOTAL_NF' },
	frete: { rotulo: 'Frete', sql: 'n.VALOR_FRETE' },
	seguro: { rotulo: 'Seguro', sql: 'n.VALOR_SEGURO' },
	outras: { rotulo: 'Outras despesas', sql: 'n.VALOR_OUTRAS_DESPESAS' },
};
/* IBS e CBS: só nas notas emitidas a partir de 2027 (antes disso são valores de teste); nas demais, sem valor. */
const REFORMA = { ibs: { rotulo: 'IBS', item: 'IBS' }, cbs: { rotulo: 'CBS', item: 'CBS' } };

const itemSql = (k) => `ROUND(COALESCE(tr.${IMPOSTOS[k].item}, 0), 2)`;
const notaSql = (k) => `n.${IMPOSTOS[k].nota}`;
const VALOR = {
	...Object.fromEntries(Object.entries(DA_NOTA).map(([k, x]) => [k, x.sql])),
	...Object.fromEntries(Object.keys(IMPOSTOS).map((k) => [k, `IF(${itemSql(k)} <> 0, ${itemSql(k)}, ${notaSql(k)})`])),
	...Object.fromEntries(Object.entries(REFORMA).map(([k, x]) => [k, `IF(n.DATA_EMISSAO >= '${INICIO_IBSCBS}', COALESCE(ib.${x.item}, 0), NULL)`])),
};
const DIVERGE = `(${Object.keys(IMPOSTOS).filter((k) => !IMPOSTOS[k].base).map((k) => `(${itemSql(k)} <> 0 AND ABS(${itemSql(k)} - ${notaSql(k)}) > ${TOLERANCIA})`).join(' OR ')})`;

const fin = () => bancoEmpresa.banco('financeiro');
/* Projeto ou atividade das parcelas da nota (contas a receber e a pagar) ou do rateio delas (no rateio, o desktop olhava o projeto do título). */
const nasParcelas = (coluna, colunaRateio) => (valores) => `(${[['ct_receb', 'RECEBER_ID'], ['ct_pagar', 'PAGAR_ID']].map(([tabela, vinculo]) => `EXISTS (SELECT 1 FROM ${fin()}.${tabela} r
	WHERE r.CHAVE_MVTO = n.CODIGO AND r.FILIAL = n.FILIAL AND (r.${coluna} IN (${valores}) OR EXISTS (SELECT 1 FROM ${fin()}.ct_rateio a WHERE a.${vinculo} = r.CODIGO AND a.${colunaRateio} IN (${valores}))))`).join(' OR ')})`;

const SQL = {
	ENT_SAI: "COALESCE(t.ENT_SAI, IF(n.CLI_FOR = 'F', 'E', 'S'))",
	NOME: "TRIM(IF(n.CLI_FOR = 'F', f.RAZAO_SOCIAL, c.NOME))",
	FANTASIA: "TRIM(IF(n.CLI_FOR = 'F', f.NOME_FANTASIA, c.APELIDO))",
	DOCUMENTO: "TRIM(IF(n.CLI_FOR = 'F', f.CNPJ, c.CPF))",
	UF: "TRIM(IF(n.CLI_FOR = 'F', f.ESTADO, c.ESTADO))",
	EMPRESA: competenciaFiltros.SQL.EMPRESA,
	TRANSACAO: "CONCAT(n.FILIAL, '/', n.TRANSACAO)",
};

const GRUPO_PESSOA = 'Cliente / fornecedor';
const valorCampo = (grupo) => ([k, x]) => [k, { rotulo: x.rotulo, grupo, tipo: 'numero', unidade: 'R$', sql: VALOR[k] }];

/** Campos do filtro avançado. */
function campos() {
	return {
		numero: { rotulo: 'Número da nota', grupo: 'Nota', tipo: 'numero', sql: 'n.NUMERO_NF' },
		filial: { rotulo: 'Empresa', grupo: 'Nota', tipo: 'lista', sql: 'n.FILIAL' },
		serie: { rotulo: 'Série', grupo: 'Nota', tipo: 'lista', sql: 'n.SERIE' },
		modelo: { rotulo: 'Modelo do documento', grupo: 'Nota', tipo: 'texto', sql: 's.MOD_SINTEGRA' },
		gera_livro: { rotulo: 'Série gera livro fiscal', grupo: 'Nota', tipo: 'sn', sql: 's.GERAR' },
		transacao: { rotulo: 'Transação', grupo: 'Nota', tipo: 'lista', valorTexto: true, sql: SQL.TRANSACAO, semValor: '(t.CODIGO IS NULL)' },
		tipo: { rotulo: 'Tipo da transação', grupo: 'Nota', tipo: 'lista', valorTexto: true, sql: "COALESCE(t.TIPO, '')", semValor: "(COALESCE(t.TIPO, '') = '')" },
		operacao: { rotulo: 'Entrada ou saída', grupo: 'Nota', tipo: 'lista', valorTexto: true, sql: SQL.ENT_SAI, semValor: '(t.ENT_SAI IS NULL)' },
		cfop: { rotulo: 'CFOP', grupo: 'Nota', tipo: 'texto', sql: 'n.CFOP', normalizar: 'digitos' },
		cancelada: { rotulo: 'Cancelada', grupo: 'Nota', tipo: 'sn', sql: 'n.CANCELADA' },
		situacao_nfe: { rotulo: 'Situação da NF-e', grupo: 'Nota', tipo: 'lista', valorTexto: true, sql: 'n.SITUACAO_NFE', semValor: "(COALESCE(n.SITUACAO_NFE, '') = '')" },
		chave: { rotulo: 'Chave da NF-e', grupo: 'Nota', tipo: 'texto', sql: 'n.CHAVE_NFE' },
		data_emissao: { rotulo: 'Data de emissão', grupo: 'Nota', tipo: 'data', sql: 'n.DATA_EMISSAO' },
		data: { rotulo: 'Data de saída/entrada', grupo: 'Nota', tipo: 'data', sql: 'n.DATA_SAIDA_ENTRADA' },
		pedido: { rotulo: 'Pedido', grupo: 'Nota', tipo: 'numero', sql: 'n.PEDIDO' },
		vendedor: { rotulo: 'Vendedor / comprador', grupo: 'Nota', tipo: 'lista', sql: 'n.VEND1', busca: { endpoint: '/colaborador/', titulo: 'Selecionar vendedor' } },
		cliente: {
			rotulo: 'Cliente', grupo: GRUPO_PESSOA, tipo: 'lista', sql: 'n.CODIGO_CLI_FOR', semValor: "(n.CLI_FOR = 'F')", busca: { endpoint: '/cliente/', titulo: 'Selecionar cliente' },
			emLista: (valores) => `(n.CLI_FOR <> 'F' AND n.CODIGO_CLI_FOR IN (${valores}))`,
		},
		fornecedor: {
			rotulo: 'Fornecedor', grupo: GRUPO_PESSOA, tipo: 'lista', sql: 'n.CODIGO_CLI_FOR', semValor: "(n.CLI_FOR <> 'F')", busca: { endpoint: '/fornecedor/', titulo: 'Selecionar fornecedor' },
			emLista: (valores) => `(n.CLI_FOR = 'F' AND n.CODIGO_CLI_FOR IN (${valores}))`,
		},
		nome: { rotulo: 'Nome ou razão social', grupo: GRUPO_PESSOA, tipo: 'texto', sql: SQL.NOME },
		documento: { rotulo: 'CPF/CNPJ', grupo: GRUPO_PESSOA, tipo: 'texto', normalizar: 'documento', sql: SQL.DOCUMENTO },
		uf: { rotulo: 'UF', grupo: GRUPO_PESSOA, tipo: 'texto', sql: SQL.UF },
		projeto: {
			rotulo: 'Projeto das parcelas', grupo: 'Projeto', tipo: 'lista', sql: '0', busca: { endpoint: '/projeto/', titulo: 'Selecionar projeto' },
			emLista: nasParcelas('ID_PROJETO', 'PROJETO_ID'), semValor: `(NOT ${semVinculo('ID_PROJETO', 'PROJETO_ID')})`,
			ajuda: 'Notas com parcela a receber ou a pagar no projeto, ou com o rateio da parcela nele.',
		},
		atividade: {
			rotulo: 'Atividade das parcelas', grupo: 'Projeto', tipo: 'lista', sql: '0',
			emLista: nasParcelas('ID_ATIVIDADE', 'ATIVIDADE_ID'), semValor: `(NOT ${semVinculo('ID_ATIVIDADE', 'ATIVIDADE_ID')})`,
		},
		...Object.fromEntries(Object.entries(DA_NOTA).map(valorCampo('Valores'))),
		...Object.fromEntries([...Object.entries(IMPOSTOS), ...Object.entries(REFORMA)].map(valorCampo('Impostos'))),
		diverge: {
			rotulo: 'Imposto dos itens diferente do da nota', grupo: 'Impostos', tipo: 'sn', sql: `IF(${DIVERGE}, 'S', 'N')`,
			ajuda: 'Notas em que a soma de algum imposto dos itens não é igual ao valor gravado na nota.',
		},
	};
}
/** Existe parcela (ou rateio dela) com projeto ou atividade informado. */
function semVinculo(coluna, colunaRateio) {
	return nasParcelas(coluna, colunaRateio)('0').replace(/IN \(0\)/g, '> 0');
}

/* Colunas da grid. Tipos próprios da tela (desenhados no front): nota, operacao, pessoa, situacao e divergencia. */
function colunas() {
	const valor = (grupo, padrao) => ([k, x]) => [k, { rotulo: x.rotulo, grupo, tipo: 'moeda', padrao: padrao.includes(k), dado: k, ordem: k }];
	return {
		nota: { rotulo: 'Nota', grupo: 'Nota', tipo: 'nota', fixa: true, padrao: true, dado: 'numero', ordem: 'numero' },
		data: { rotulo: 'Data', grupo: 'Nota', tipo: 'data', padrao: true, dado: 'data', ordem: 'data' },
		operacao: { rotulo: 'Transação', grupo: 'Nota', tipo: 'operacao', padrao: true, dado: 'tipo_nome', ordem: 'tipo' },
		cfop: { rotulo: 'CFOP', grupo: 'Nota', tipo: 'texto', padrao: true, dado: 'cfop', ordem: 'cfop' },
		pessoa: { rotulo: 'Cliente / fornecedor', grupo: GRUPO_PESSOA, tipo: 'pessoa', padrao: true, dado: 'nome', ordem: 'nome' },
		...Object.fromEntries(Object.entries(DA_NOTA).map(valor('Valores', ['produtos', 'servicos', 'desconto', 'total']))),
		situacao: { rotulo: 'Situação', grupo: 'Nota', tipo: 'situacao', padrao: true, dado: 'cancelada', ordem: 'cancelada' },
		...Object.fromEntries([...Object.entries(IMPOSTOS), ...Object.entries(REFORMA)].map(valor('Impostos', []))),
		diverge: { rotulo: 'Diferença de impostos', grupo: 'Impostos', tipo: 'divergencia', dado: 'diverge', ordem: 'diverge' },
		empresa: { rotulo: 'Empresa', grupo: 'Nota', tipo: 'texto', dado: 'empresa_texto', ordem: 'empresa' },
		data_emissao: { rotulo: 'Emissão', grupo: 'Nota', tipo: 'data', dado: 'data_emissao', ordem: 'data_emissao' },
		modelo: { rotulo: 'Modelo', grupo: 'Nota', tipo: 'texto', dado: 'modelo', ordem: 'modelo' },
		pedido: { rotulo: 'Pedido', grupo: 'Nota', tipo: 'texto', dado: 'pedido', ordem: 'pedido' },
		vendedor: { rotulo: 'Vendedor / comprador', grupo: 'Nota', tipo: 'texto', dado: 'vendedor', ordem: 'vendedor' },
		chave: { rotulo: 'Chave da NF-e', grupo: 'Nota', tipo: 'texto', dado: 'chave', ordem: 'chave' },
		uf: { rotulo: 'UF', grupo: GRUPO_PESSOA, tipo: 'texto', dado: 'uf', ordem: 'uf' },
	};
}

const um = (campo, operador, valor) => ({ op: 'E', itens: [{ campo, operador, ...(valor === undefined ? {} : { valor }) }] });
const ATALHOS = [
	{ nome: 'Imposto dos itens diferente do da nota', definicao: um('diverge', 'sim') },
	{ nome: 'Só notas com serviço', definicao: um('servicos', 'maior', 0) },
	{ nome: 'Conhecimentos de transporte', definicao: um('tipo', 'em', ['H']) },
	{ nome: 'Só séries que geram livro fiscal', definicao: um('gera_livro', 'sim') },
];

/** Todos os campos e colunas valem para quem tem 021.01. */
async function permitido() {
	return () => true;
}

const opcoesDe = (nomes) => Object.entries(nomes).map(([valor, texto]) => ({ valor, texto }));

/** GET /contabil_faturamento_detalhado/filtros. */
async function catalogo(req, consultar) {
	const pub = bancoEmpresa.banco('publico');
	const [l, empresas, atividade] = await Promise.all([
		filiais.permitidas(req).then((p) => listas(consultar, p)),
		competenciaFiltros.empresas(req),
		consultar(`SELECT a.ID_ATIVIDADE valor, CONCAT(TRIM(p.DESCRICAO), ' / ', TRIM(a.DESCRICAO)) texto FROM ${pub}.projeto_atividades a
			JOIN ${pub}.projeto p ON p.ID_PROJETO = a.LIG_ID_PROJETO ORDER BY texto`),
	]);
	const limpo = (lista) => lista.map(({ valor, texto }) => ({ valor, texto }));
	const opcoes = {
		filial: empresas, serie: limpo(l.series), transacao: limpo(l.transacoes), atividade: limpo(atividade),
		tipo: opcoesDe(TIPOS_TRANSACAO), operacao: opcoesDe({ E: 'Entrada', S: 'Saída' }), situacao_nfe: opcoesDe(NOMES_SITUACAO_NFE),
	};
	return { campos: catalogoPublico(campos(), await permitido(req)).map((c) => (opcoes[c.campo] ? { ...c, opcoes: opcoes[c.campo] } : c)), atalhos: ATALHOS };
}

module.exports = { IMPOSTOS, DA_NOTA, REFORMA, INICIO_IBSCBS, TOLERANCIA, VALOR, DIVERGE, SQL, TIPOS_TRANSACAO, NOMES_SITUACAO_NFE, campos, colunas, permitido, catalogo, ATALHOS };
