const { catalogoPublico } = require('../../utils/filtro_avancado');
const bancoEmpresa = require('../../utils/banco_empresa');

/*
 * Filtro avançado e colunas da grid de Financeiro > Créditos de clientes (controllers/financeiro/credito_cliente.js).
 * A listagem é SQL direto sobre financeiro.cred_clie (apelido "cr"), com o cliente (publico.cad_clie, "cl") e a tabela
 * derivada "vinc" (lançamentos usados ou gerados numa baixa: contas_cred / caixas_cred). Mantenha CAMPOS e COLUNAS
 * alinhados. O crédito é do cliente, sem empresa (cred_clie não tem FILIAL), como no desktop.
 */

const FIN = () => bancoEmpresa.banco('financeiro');
const HISTORICO = 'CONVERT(CONVERT(cr.HISTORICO USING latin1) USING utf8)';
// Origem do lançamento: nota que gerou o crédito, baixa de recebimento que gerou ou usou, ou lançamento manual
const ORIGEM = "(CASE WHEN cr.NOTA_ID > 0 THEN 'nota' WHEN vinc.CREDITO IS NOT NULL THEN 'baixa' ELSE 'manual' END)";
const NOME = "COALESCE(NULLIF(TRIM(cl.NOME), ''), TRIM(cl.APELIDO))";

const TIPOS = [{ valor: 'C', texto: 'Crédito' }, { valor: 'D', texto: 'Débito' }];
const CARACTERISTICAS = [{ valor: 'N', texto: 'Normal' }, { valor: 'E', texto: 'Especial' }];
const ORIGENS = [{ valor: 'manual', texto: 'Lançamento manual' }, { valor: 'baixa', texto: 'Baixa de recebimento' }, { valor: 'nota', texto: 'Nota fiscal' }];

/**
 * Tabela derivada dos lançamentos com vínculo de baixa (uma linha por lançamento). Só entra na consulta quando a
 * origem é filtrada ou ordenada: nas outras, a origem das linhas da página é calculada à parte (é a parte cara em bases
 * com centenas de milhares de vínculos).
 */
const JUNCAO_VINCULOS = () => `LEFT JOIN (SELECT CREDITO FROM ${FIN()}.contas_cred WHERE PAGAR_RECEB = 'R'
	UNION SELECT CREDITO FROM ${FIN()}.caixas_cred WHERE PAGAR_RECEB = 'R') vinc ON vinc.CREDITO = cr.CODIGO`;

/** Campos do filtro avançado. */
function campos() {
	return {
		// Lançamento
		codigo: { rotulo: 'Código do lançamento', grupo: 'Lançamento', tipo: 'numero', sql: 'cr.CODIGO' },
		data: { rotulo: 'Data do lançamento', grupo: 'Lançamento', tipo: 'data', sql: "NULLIF(cr.DATA, '0000-00-00')" },
		tipo: { rotulo: 'Tipo (crédito ou débito)', grupo: 'Lançamento', tipo: 'lista', valorTexto: true, sql: 'cr.CREDITO_DEBITO' },
		valor: { rotulo: 'Valor', grupo: 'Lançamento', tipo: 'numero', unidade: 'R$', sql: 'cr.VALOR' },
		caracteristica: { rotulo: 'Característica', grupo: 'Lançamento', tipo: 'lista', valorTexto: true, sql: 'cr.CARAC_CREDITO' },
		historico: { rotulo: 'Histórico', grupo: 'Lançamento', tipo: 'texto', sql: HISTORICO },
		origem: { rotulo: 'Origem', grupo: 'Lançamento', tipo: 'lista', valorTexto: true, sql: ORIGEM, ajuda: 'Lançamento manual (desta tela), gerado ou usado numa baixa de recebimento, ou gerado por uma nota fiscal.' },

		// Cliente
		cliente: { rotulo: 'Cliente', grupo: 'Cliente', tipo: 'lista', sql: 'cr.CLIENTE', busca: { endpoint: '/cliente/', titulo: 'Selecionar cliente' } },
		cliente_nome: { rotulo: 'Nome do cliente', grupo: 'Cliente', tipo: 'texto', sql: 'cl.NOME' },
		cliente_apelido: { rotulo: 'Nome fantasia / apelido', grupo: 'Cliente', tipo: 'texto', sql: 'cl.APELIDO' },
		cliente_documento: { rotulo: 'CPF/CNPJ do cliente', grupo: 'Cliente', tipo: 'texto', normalizar: 'documento', sql: 'cl.CPF' },
		cliente_cidade: { rotulo: 'Cidade do cliente', grupo: 'Cliente', tipo: 'texto', sql: 'cl.CIDADE' },
		cliente_uf: { rotulo: 'UF do cliente', grupo: 'Cliente', tipo: 'texto', sql: 'cl.ESTADO' },
		cliente_ativo: { rotulo: 'Cliente ativo', grupo: 'Cliente', tipo: 'sn', sql: "IF(cl.ATIVO = 'N', 'N', 'S')" },
		saldo_cliente: { rotulo: 'Saldo de crédito do cliente', grupo: 'Cliente', tipo: 'numero', unidade: 'R$', sql: 'IFNULL(cl.CREDITO, 0)', ajuda: 'Saldo atual gravado no cadastro do cliente.' },
		liberado_cliente: { rotulo: 'Crédito liberado do cliente', grupo: 'Cliente', tipo: 'numero', unidade: 'R$', sql: 'IFNULL(cl.CRED_LIBERADO, 0)', ajuda: 'Quanto do saldo está liberado para uso na baixa (vale nas empresas com "Usar só o crédito liberado do cliente").' },
	};
}

/*
 * Colunas da grid: as padrão reproduzem a grid do desktop (código, data, cliente, crédito, débito, saldo e
 * característica) mais histórico e origem. Tipos próprios da tela (desenhados no front): cliente, caracteristica,
 * origem e historico.
 */
function colunas() {
	return {
		codigo: { rotulo: 'Cód.', grupo: 'Lançamento', tipo: 'numero', padrao: true, dado: 'codigo', ordem: 'codigo' },
		data: { rotulo: 'Data', grupo: 'Lançamento', tipo: 'data', padrao: true, dado: 'data', ordem: 'data' },
		cliente: { rotulo: 'Cliente', grupo: 'Cliente', tipo: 'cliente', fixa: true, padrao: true, dado: 'cliente_nome', ordem: 'cliente' },
		credito: { rotulo: 'Crédito', grupo: 'Lançamento', tipo: 'moeda', padrao: true, dado: 'credito', ordem: 'credito' },
		debito: { rotulo: 'Débito', grupo: 'Lançamento', tipo: 'moeda', padrao: true, dado: 'debito', ordem: 'debito' },
		// Calculado pela API sobre os lançamentos dos clientes da página (não ordena)
		saldo_apos: { rotulo: 'Saldo do cliente', grupo: 'Lançamento', tipo: 'moeda', padrao: true, dado: 'saldo_apos', ajuda: 'Saldo do cliente logo depois deste lançamento.' },
		caracteristica: { rotulo: 'Característica', grupo: 'Lançamento', tipo: 'caracteristica', padrao: true, dado: 'caracteristica', ordem: 'caracteristica' },
		historico: { rotulo: 'Histórico', grupo: 'Lançamento', tipo: 'historico', padrao: true, dado: 'historico' },
		origem: { rotulo: 'Origem', grupo: 'Lançamento', tipo: 'origem', padrao: true, dado: 'origem', ordem: 'origem' },

		cliente_documento: { rotulo: 'CPF/CNPJ', grupo: 'Cliente', tipo: 'texto', sql: "NULLIF(TRIM(cl.CPF), '')" },
		cliente_cidade: { rotulo: 'Cidade/UF', grupo: 'Cliente', tipo: 'texto', sql: "NULLIF(CONCAT_WS('/', NULLIF(TRIM(cl.CIDADE), ''), NULLIF(TRIM(cl.ESTADO), '')), '')" },
		saldo_cliente: { rotulo: 'Saldo atual do cliente', grupo: 'Cliente', tipo: 'moeda', sql: 'IFNULL(cl.CREDITO, 0)' },
		liberado_cliente: { rotulo: 'Liberado do cliente', grupo: 'Cliente', tipo: 'moeda', sql: 'IFNULL(cl.CRED_LIBERADO, 0)' },
	};
}

// Filtros prontos
const ATALHOS = [
	{ nome: 'Lançamentos manuais', definicao: { op: 'E', itens: [{ campo: 'origem', operador: 'em', valor: ['manual'] }] } },
	{ nome: 'Créditos especiais', definicao: { op: 'E', itens: [{ campo: 'caracteristica', operador: 'em', valor: ['E'] }] } },
	{ nome: 'Clientes com saldo negativo', definicao: { op: 'E', itens: [{ campo: 'saldo_cliente', operador: 'menor', valor: 0 }] } },
	{ nome: 'Lançados nos últimos 30 dias', definicao: { op: 'E', itens: [{ campo: 'data', operador: 'ultimos_dias', valor: 30 }] } },
];

/** Todos os campos valem para quem consulta a tela. */
async function permitido() {
	return () => true;
}

/** GET /credito_cliente/filtros — campos, operadores, opções das listas e filtros prontos. */
async function catalogo(req, res) {
	try {
		const opcoes = { tipo: TIPOS, caracteristica: CARACTERISTICAS, origem: ORIGENS };
		const lista = catalogoPublico(campos(), await permitido(req)).map((c) => (opcoes[c.campo] ? { ...c, opcoes: opcoes[c.campo] } : c));
		res.json({ campos: lista, atalhos: ATALHOS });
	} catch (erro) {
		console.error('Erro ao montar o catálogo de filtros de créditos de clientes:', erro);
		res.status(500).json({ message: 'Erro ao carregar os filtros avançados.' });
	}
}

module.exports = { campos, colunas, permitido, catalogo, HISTORICO, ORIGEM, NOME, JUNCAO_VINCULOS, TIPOS, CARACTERISTICAS, ORIGENS };
