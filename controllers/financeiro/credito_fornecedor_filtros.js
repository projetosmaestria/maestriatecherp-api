const { catalogoPublico } = require('../../utils/filtro_avancado');
const bancoEmpresa = require('../../utils/banco_empresa');
const { NOTA_SQL } = require('../../services/financeiro/baixa/credito_fornecedor');

/*
 * Filtro avançado e colunas da grid de Financeiro > Fornecedores > Créditos de fornecedores
 * (controllers/financeiro/credito_fornecedor.js). A listagem é SQL direto sobre financeiro.cred_forn (apelido "cr"), com o
 * fornecedor (publico.cad_forn, "fo") e a tabela derivada "vinc" (lançamentos usados ou gerados numa baixa de pagamento:
 * contas_cred / caixas_cred com PAGAR_RECEB = 'P'). Mantenha CAMPOS e COLUNAS alinhados. O crédito é do fornecedor,
 * sem empresa (cred_forn não tem FILIAL), como no desktop.
 */

const FIN = () => bancoEmpresa.banco('financeiro');
const HISTORICO = 'CONVERT(CONVERT(cr.HISTORICO USING latin1) USING utf8)';
// Origem: baixa de pagamento que gerou ou usou (vínculo), nota (pelo histórico que o desktop grava) ou manual/sem vínculo
const ORIGEM = `(CASE WHEN vinc.CREDITO IS NOT NULL THEN 'baixa' WHEN ${NOTA_SQL(HISTORICO)} THEN 'nota' ELSE 'manual' END)`;
const NOME = "COALESCE(NULLIF(TRIM(fo.RAZAO_SOCIAL), ''), TRIM(fo.NOME_FANTASIA))";

const TIPOS = [{ valor: 'C', texto: 'Crédito' }, { valor: 'D', texto: 'Débito' }];
const ORIGENS = [{ valor: 'manual', texto: 'Manual ou sem vínculo' }, { valor: 'baixa', texto: 'Baixa de pagamento' }, { valor: 'nota', texto: 'Nota fiscal' }];

/**
 * Tabela derivada dos lançamentos com vínculo de baixa (uma linha por lançamento). Só entra na consulta quando a
 * origem é filtrada ou ordenada: nas outras, a origem das linhas da página é calculada à parte.
 */
const JUNCAO_VINCULOS = () => `LEFT JOIN (SELECT CREDITO FROM ${FIN()}.contas_cred WHERE PAGAR_RECEB = 'P'
	UNION SELECT CREDITO FROM ${FIN()}.caixas_cred WHERE PAGAR_RECEB = 'P') vinc ON vinc.CREDITO = cr.CODIGO`;

/** Campos do filtro avançado. */
function campos() {
	return {
		// Lançamento
		codigo: { rotulo: 'Código do lançamento', grupo: 'Lançamento', tipo: 'numero', sql: 'cr.CODIGO' },
		data: { rotulo: 'Data do lançamento', grupo: 'Lançamento', tipo: 'data', sql: "NULLIF(cr.DATA, '0000-00-00')" },
		tipo: { rotulo: 'Tipo (crédito ou débito)', grupo: 'Lançamento', tipo: 'lista', valorTexto: true, sql: 'cr.CREDITO_DEBITO' },
		valor: { rotulo: 'Valor', grupo: 'Lançamento', tipo: 'numero', unidade: 'R$', sql: 'cr.VALOR' },
		historico: { rotulo: 'Histórico', grupo: 'Lançamento', tipo: 'texto', sql: HISTORICO },
		origem: { rotulo: 'Origem', grupo: 'Lançamento', tipo: 'lista', valorTexto: true, sql: ORIGEM, ajuda: 'Gerado ou usado numa baixa de pagamento, gerado por uma nota fiscal (reconhecido pelo histórico) ou lançado à mão.' },
		moeda: { rotulo: 'Lançado em outra moeda', grupo: 'Lançamento', tipo: 'sn', sql: "IF(IFNULL(cr.MOEDA_ID, 0) > 0, 'S', 'N')", ajuda: 'Lançamentos com moeda e cotação (várias moedas, feitos no MaestriaTech desktop).' },

		// Fornecedor
		fornecedor: { rotulo: 'Fornecedor', grupo: 'Fornecedor', tipo: 'lista', sql: 'cr.FORNECEDOR', busca: { endpoint: '/fornecedor/', titulo: 'Selecionar fornecedor' } },
		fornecedor_razao: { rotulo: 'Razão social', grupo: 'Fornecedor', tipo: 'texto', sql: 'fo.RAZAO_SOCIAL' },
		fornecedor_fantasia: { rotulo: 'Nome fantasia', grupo: 'Fornecedor', tipo: 'texto', sql: 'fo.NOME_FANTASIA' },
		fornecedor_documento: { rotulo: 'CNPJ/CPF do fornecedor', grupo: 'Fornecedor', tipo: 'texto', normalizar: 'documento', sql: 'fo.CNPJ' },
		fornecedor_cidade: { rotulo: 'Cidade do fornecedor', grupo: 'Fornecedor', tipo: 'texto', sql: 'fo.CIDADE' },
		fornecedor_uf: { rotulo: 'UF do fornecedor', grupo: 'Fornecedor', tipo: 'texto', sql: 'fo.ESTADO' },
		fornecedor_ativo: { rotulo: 'Fornecedor ativo', grupo: 'Fornecedor', tipo: 'sn', sql: "IF(fo.ATIVO = 'N', 'N', 'S')" },
		saldo_fornecedor: { rotulo: 'Saldo de crédito do fornecedor', grupo: 'Fornecedor', tipo: 'numero', unidade: 'R$', sql: 'IFNULL(fo.CREDITO, 0)', ajuda: 'Saldo atual gravado no cadastro do fornecedor.' },
	};
}

/*
 * Colunas da grid: as padrão reproduzem a grid do desktop (código, data, fornecedor, crédito, débito, saldo e
 * histórico) mais a origem. Tipos próprios da tela (desenhados no front): fornecedor, origem, historico e moeda_lanc.
 */
function colunas() {
	return {
		codigo: { rotulo: 'Cód.', grupo: 'Lançamento', tipo: 'numero', padrao: true, dado: 'codigo', ordem: 'codigo' },
		data: { rotulo: 'Data', grupo: 'Lançamento', tipo: 'data', padrao: true, dado: 'data', ordem: 'data' },
		fornecedor: { rotulo: 'Fornecedor', grupo: 'Fornecedor', tipo: 'fornecedor', fixa: true, padrao: true, dado: 'fornecedor_nome', ordem: 'fornecedor' },
		credito: { rotulo: 'Crédito', grupo: 'Lançamento', tipo: 'moeda', padrao: true, dado: 'credito', ordem: 'credito' },
		debito: { rotulo: 'Débito', grupo: 'Lançamento', tipo: 'moeda', padrao: true, dado: 'debito', ordem: 'debito' },
		// Calculado pela API sobre os lançamentos dos fornecedores da página (não ordena)
		saldo_apos: { rotulo: 'Saldo do fornecedor', grupo: 'Lançamento', tipo: 'moeda', padrao: true, dado: 'saldo_apos', ajuda: 'Saldo do fornecedor logo depois deste lançamento.' },
		historico: { rotulo: 'Histórico', grupo: 'Lançamento', tipo: 'historico', padrao: true, dado: 'historico' },
		origem: { rotulo: 'Origem', grupo: 'Lançamento', tipo: 'origem', padrao: true, dado: 'origem', ordem: 'origem' },
		moeda: { rotulo: 'Moeda', grupo: 'Lançamento', tipo: 'moeda_lanc', dado: 'moeda', ajuda: 'Moeda e cotação do lançamento feito em outra moeda no MaestriaTech desktop.' },

		fornecedor_documento: { rotulo: 'CNPJ/CPF', grupo: 'Fornecedor', tipo: 'texto', sql: "NULLIF(TRIM(fo.CNPJ), '')" },
		fornecedor_cidade: { rotulo: 'Cidade/UF', grupo: 'Fornecedor', tipo: 'texto', sql: "NULLIF(CONCAT_WS('/', NULLIF(TRIM(fo.CIDADE), ''), NULLIF(TRIM(fo.ESTADO), '')), '')" },
		saldo_fornecedor: { rotulo: 'Saldo atual do fornecedor', grupo: 'Fornecedor', tipo: 'moeda', sql: 'IFNULL(fo.CREDITO, 0)' },
	};
}

// Filtros prontos
const ATALHOS = [
	{ nome: 'Lançamentos manuais', definicao: { op: 'E', itens: [{ campo: 'origem', operador: 'em', valor: ['manual'] }] } },
	{ nome: 'Usados ou gerados em baixas', definicao: { op: 'E', itens: [{ campo: 'origem', operador: 'em', valor: ['baixa'] }] } },
	{ nome: 'Fornecedores com saldo negativo', definicao: { op: 'E', itens: [{ campo: 'saldo_fornecedor', operador: 'menor', valor: 0 }] } },
	{ nome: 'Lançados nos últimos 30 dias', definicao: { op: 'E', itens: [{ campo: 'data', operador: 'ultimos_dias', valor: 30 }] } },
];

/** Todos os campos valem para quem consulta a tela. */
async function permitido() {
	return () => true;
}

/** GET /credito_fornecedor/filtros — campos, operadores, opções das listas e filtros prontos. */
async function catalogo(req, res) {
	try {
		const opcoes = { tipo: TIPOS, origem: ORIGENS };
		const lista = catalogoPublico(campos(), await permitido(req)).map((c) => (opcoes[c.campo] ? { ...c, opcoes: opcoes[c.campo] } : c));
		res.json({ campos: lista, atalhos: ATALHOS });
	} catch (erro) {
		console.error('Erro ao montar o catálogo de filtros de créditos de fornecedores:', erro);
		res.status(500).json({ message: 'Erro ao carregar os filtros avançados.' });
	}
}

module.exports = { campos, colunas, permitido, catalogo, HISTORICO, ORIGEM, NOME, JUNCAO_VINCULOS, TIPOS, ORIGENS };
