const { QueryTypes } = require('sequelize');
const db_principal = require('../../databases/sq_principal');
const { catalogoPublico } = require('../../utils/filtro_avancado');
const bancoEmpresa = require('../../utils/banco_empresa');

/*
 * Filtro avançado e colunas da grid das listagens de Vendas > Pedidos, Orçamentos e Ordens de serviço
 * (controllers/vendas/pedido_venda.js). As expressões usam os apelidos da listagem: "c" (cad_orca), "cl" (cad_clie)
 * e "v" (cad_vend do vendedor) — os únicos ligados também na contagem; o resto vai em subconsulta.
 * Cada tela tem o próprio catálogo (ex.: data do pedido e separação só em Pedidos, validade só nos em aberto).
 * Mantenha CAMPOS e COLUNAS alinhados ao incluir campos na tela.
 */

const P = () => bancoEmpresa.prefixo();
const consultar = (sql, replacements) => db_principal.query(sql, { type: QueryTypes.SELECT, replacements });

// Telas do SAX Web (filtro_salvo / grid_preferencia) -> tela da API
const TELAS_GRID = { vendas_pedidos: 'pedidos', vendas_orcamentos: 'orcamentos', vendas_os: 'os' };

const ORIGENS = { 1: 'Orçamento', 2: 'Orçamento (gerado fora do sistema)', 3: 'Ordem de serviço' };
const FRETES = { C: 'Por conta do emitente (CIF)', F: 'Por conta do destinatário (FOB)', T: 'Por conta de terceiros', R: 'Próprio do remetente', D: 'Próprio do destinatário', S: 'Sem frete' };
const SEPARACOES = { N: 'Não separado', P: 'Separado parcialmente', I: 'Separado' };
const UFS = ['AC', 'AL', 'AM', 'AP', 'BA', 'CE', 'DF', 'ES', 'GO', 'MA', 'MG', 'MS', 'MT', 'PA', 'PB', 'PE', 'PI', 'PR', 'RJ', 'RN', 'RO', 'RR', 'RS', 'SC', 'SE', 'SP', 'TO'];

const casos = (coluna, mapa) => `CASE ${coluna} ${Object.entries(mapa).map(([v, t]) => `WHEN '${v}' THEN '${t}'`).join(' ')} ELSE NULL END`;
const dataSql = (coluna) => `IF(${coluna} > '1900-01-01', DATE_FORMAT(${coluna}, '%Y-%m-%d'), NULL)`;
const nomeColaborador = (coluna) => `(SELECT COALESCE(NULLIF(TRIM(t.NOME), ''), t.APELIDO) FROM ${P()}_publico.cad_vend t WHERE t.CODIGO = ${coluna} AND ${coluna} > 0)`;

const descricaoCrm = (tabela, coluna) => `(SELECT TRIM(x.descricao) FROM ${P()}_principal.${tabela} x WHERE x.id = ${coluna} AND ${coluna} > 0)`;

/** Campos do filtro avançado da tela (orcamentos | os | pedidos). */
function campos(tela) {
	const pedidos = tela === 'pedidos';
	const os = tela === 'os';
	const comOs = tela !== 'orcamentos';
	const pub = `${P()}_publico`;
	const prin = `${P()}_principal`;
	const itensDoProduto = `SELECT 1 FROM ${prin}.pro_orca po WHERE po.ORCAMENTO = c.CODIGO`;
	const lista = {
		// Identificação
		codigo: { rotulo: 'Número', grupo: 'Identificação', tipo: 'numero', sql: 'c.CODIGO' },
		id_interna: { rotulo: 'Identificação interna', grupo: 'Identificação', tipo: 'texto', sql: 'c.ID_INTERNA' },
		tipo: pedidos ? { rotulo: 'Origem', grupo: 'Identificação', tipo: 'lista', valorTexto: true, sql: 'c.TIPO' } : null,
		situacao: { rotulo: 'Situação', grupo: 'Identificação', tipo: 'lista', valorTexto: true, sql: 'c.SITUACAO' },
		status: { rotulo: 'Status', grupo: 'Identificação', tipo: 'lista', sql: 'c.STATUS', semValor: '(c.STATUS = 0)' },
		filial: { rotulo: 'Empresa', grupo: 'Identificação', tipo: 'lista', sql: 'c.FILIAL' },
		tipo_pedido: { rotulo: 'Tipo de pedido', grupo: 'Identificação', tipo: 'lista', sql: 'c.TIPO_PEDIDO', semValor: '(c.TIPO_PEDIDO = 0)' },
		tipo_os: comOs ? { rotulo: 'Tipo de OS', grupo: 'Identificação', tipo: 'lista', sql: 'c.TIPO_OS', semValor: '(c.TIPO_OS = 0)' } : null,

		// Cliente
		cliente: { rotulo: 'Cliente', grupo: 'Cliente', tipo: 'lista', sql: 'c.CLIENTE', busca: { endpoint: '/cliente/', titulo: 'Selecionar cliente' } },
		cliente_nome: { rotulo: 'Nome do cliente', grupo: 'Cliente', tipo: 'texto', sql: "CONCAT_WS(' ', cl.NOME, cl.APELIDO)" },
		cliente_documento: { rotulo: 'CPF/CNPJ do cliente', grupo: 'Cliente', tipo: 'texto', normalizar: 'digitos', sql: "REPLACE(cl.CPF, '/', '')" },
		cliente_cidade: { rotulo: 'Cidade do cliente', grupo: 'Cliente', tipo: 'texto', sql: 'cl.CIDADE' },
		cliente_uf: { rotulo: 'UF do cliente', grupo: 'Cliente', tipo: 'lista', valorTexto: true, sql: 'cl.ESTADO' },
		cliente_rede_grupo: { rotulo: 'Rede/grupo do cliente', grupo: 'Cliente', tipo: 'lista', sql: 'cl.REDE_GRUPO', semValor: '(COALESCE(cl.REDE_GRUPO, 0) = 0)' },
		cidade_entrega: { rotulo: 'Cidade de entrega', grupo: 'Cliente', tipo: 'texto', sql: 'c.CIDADE_CLI' },
		contato: { rotulo: 'Contato', grupo: 'Cliente', tipo: 'texto', sql: 'c.CONTATO' },
		// Origem do cliente no CRM (cadastro do cliente; o desktop grava 0 para "sem vínculo")
		cliente_midia: { rotulo: 'Mídia do cliente (CRM)', grupo: 'Cliente', tipo: 'lista', sql: 'cl.MIDIA_CRM_ID', semValor: '(COALESCE(cl.MIDIA_CRM_ID, 0) = 0)' },
		cliente_campanha: { rotulo: 'Campanha do cliente (CRM)', grupo: 'Cliente', tipo: 'lista', sql: 'cl.CAMPANHA_CRM_ID', semValor: '(COALESCE(cl.CAMPANHA_CRM_ID, 0) = 0)' },
		cliente_evento: { rotulo: 'Evento do cliente (CRM)', grupo: 'Cliente', tipo: 'lista', sql: 'cl.EVENTO_CRM_ID', semValor: '(COALESCE(cl.EVENTO_CRM_ID, 0) = 0)' },

		// Equipe
		vendedor: { rotulo: 'Vendedor', grupo: 'Equipe', tipo: 'lista', sql: 'c.VENDEDOR', semValor: '(c.VENDEDOR = 0)' },
		tecnico_execucao: comOs ? { rotulo: 'Técnico da execução', grupo: 'Equipe', tipo: 'lista', sql: 'c.TECNICO_EXECUCAO_OS_ID', semValor: '(COALESCE(c.TECNICO_EXECUCAO_OS_ID, 0) = 0)' } : null,
		tecnico_orcamento: os ? { rotulo: 'Técnico do orçamento', grupo: 'Equipe', tipo: 'lista', sql: 'c.TECNICO_ORCAMENTO_OS_ID', semValor: '(COALESCE(c.TECNICO_ORCAMENTO_OS_ID, 0) = 0)' } : null,

		// Produtos e serviços
		produto: {
			rotulo: 'Contém o produto', grupo: 'Produtos e serviços', tipo: 'lista', sql: 'c.CODIGO',
			busca: { endpoint: '/produto/cadastro', titulo: 'Selecionar produto' },
			emLista: (valores) => `EXISTS (${itensDoProduto} AND po.PRODUTO IN (${valores}))`,
			semValor: `(NOT EXISTS (${itensDoProduto}))`,
		},
		grupo_produto: {
			rotulo: 'Contém produto do grupo', grupo: 'Produtos e serviços', tipo: 'lista', sql: 'c.CODIGO',
			emLista: (valores) => `EXISTS (${itensDoProduto} AND po.PRODUTO IN (SELECT pr.CODIGO FROM ${pub}.cad_prod pr WHERE pr.GRUPO IN (${valores})))`,
			semValor: `(NOT EXISTS (${itensDoProduto}))`,
		},
		itens: { rotulo: 'Quantidade de itens (produtos)', grupo: 'Produtos e serviços', tipo: 'numero', sql: `(SELECT COUNT(*) FROM ${prin}.pro_orca po WHERE po.ORCAMENTO = c.CODIGO)` },
		servicos: { rotulo: 'Quantidade de serviços', grupo: 'Produtos e serviços', tipo: 'numero', sql: `(SELECT COUNT(*) FROM ${prin}.ser_orca so WHERE so.ORCAMENTO = c.CODIGO)` },
		sit_separ: pedidos ? { rotulo: 'Separação', grupo: 'Produtos e serviços', tipo: 'lista', valorTexto: true, sql: "COALESCE(NULLIF(c.SIT_SEPAR, ''), 'N')" } : null,

		// Valores
		total_geral: { rotulo: 'Total geral', grupo: 'Valores', tipo: 'numero', unidade: 'R$', sql: 'c.TOTAL_GERAL' },
		total_produtos: { rotulo: 'Total dos produtos', grupo: 'Valores', tipo: 'numero', unidade: 'R$', sql: 'c.TOTAL_PRODUTOS' },
		total_servicos: { rotulo: 'Total dos serviços', grupo: 'Valores', tipo: 'numero', unidade: 'R$', sql: 'c.TOTAL_SERVICOS' },
		desconto: { rotulo: 'Desconto (produtos + serviços)', grupo: 'Valores', tipo: 'numero', unidade: 'R$', sql: '(c.DESC_PROD + c.DESC_SERV)' },
		valor_frete: { rotulo: 'Valor do frete', grupo: 'Valores', tipo: 'numero', unidade: 'R$', sql: 'c.VALOR_FRETE' },

		// Pagamento e entrega
		forma_pagamento: { rotulo: 'Forma de pagamento', grupo: 'Pagamento e entrega', tipo: 'lista', sql: 'c.FORMA_PAGAMENTO', semValor: '(c.FORMA_PAGAMENTO = 0)' },
		qtde_parcelas: { rotulo: 'Quantidade de parcelas', grupo: 'Pagamento e entrega', tipo: 'numero', sql: 'c.QTDE_PARCELAS' },
		frete: { rotulo: 'Modalidade do frete', grupo: 'Pagamento e entrega', tipo: 'lista', valorTexto: true, sql: 'c.FRETE' },
		observacoes: { rotulo: 'Observações', grupo: 'Pagamento e entrega', tipo: 'texto', sql: 'c.OBSERVACOES' },

		// Datas
		data_cadastro: { rotulo: 'Data de cadastro', grupo: 'Datas', tipo: 'data', sql: 'c.DATA_CADASTRO' },
		data_validade: !pedidos ? {
			rotulo: 'Validade', grupo: 'Datas', tipo: 'data', sql: 'c.DATA_VALIDADE',
			especiais: { vencida: { rotulo: 'já venceu', sql: "c.DATA_VALIDADE > '1900-01-01' AND c.DATA_VALIDADE < CURDATE()" } },
		} : null,
		data_pedido: pedidos ? { rotulo: 'Data do pedido (aprovação)', grupo: 'Datas', tipo: 'data', sql: 'c.DATA_PEDIDO' } : null,
		previsao_entrega: {
			rotulo: 'Previsão de entrega', grupo: 'Datas', tipo: 'data', sql: 'c.PREVISAO_ENTREGA',
			// O desktop não grava a data da entrega: atrasado é a previsão vencida com o pedido ainda a faturar
			especiais: { atrasada: { rotulo: 'atrasada (já passou e não faturado)', sql: "c.PREVISAO_ENTREGA > '1900-01-01' AND c.PREVISAO_ENTREGA < CURDATE() AND c.SITUACAO IN ('EA', 'AI', 'AP', 'FP')" } },
		},
		data_inicio: comOs ? { rotulo: 'Início do serviço', grupo: 'Datas', tipo: 'data', sql: 'c.DATA_INICIO' } : null,
		data_termino: comOs ? { rotulo: 'Término do serviço', grupo: 'Datas', tipo: 'data', sql: 'c.DATA_TERMINO' } : null,
		data_cancelamento: { rotulo: 'Data do cancelamento', grupo: 'Datas', tipo: 'data', sql: 'c.DATA_CANCELAMENTO' },
	};
	return Object.fromEntries(Object.entries(lista).filter(([, c]) => c));
}

/*
 * Colunas da grid: as padrão são as da listagem original; as com `dado` já vêm no SELECT da listagem e as com `sql`
 * são acrescentadas só quando escolhidas. Tipos próprios da tela (desenhados no front): numero_venda, cliente,
 * total, situacao, status e telefone.
 */
function colunas(tela) {
	const pedidos = tela === 'pedidos';
	const comOs = tela !== 'orcamentos';
	const lista = {
		numero: { rotulo: 'Nº / data', tipo: 'numero_venda', fixa: true, padrao: true, dado: 'codigo', ordem: 'codigo' },
		cliente: { rotulo: 'Cliente', grupo: 'Cliente', tipo: 'cliente', padrao: true, dado: 'cliente_nome', ordem: 'cliente' },
		vendedor: { rotulo: 'Vendedor', grupo: 'Equipe', tipo: 'texto', padrao: true, dado: 'vendedor_nome', ordem: 'vendedor' },
		data_validade: !pedidos ? { rotulo: 'Validade', grupo: 'Datas', tipo: 'data', padrao: tela === 'orcamentos', dado: 'data_validade', ordem: 'data_validade' } : null,
		previsao_entrega: {
			rotulo: { pedidos: 'Entrega', os: 'Previsão', orcamentos: 'Previsão de entrega' }[tela], grupo: 'Datas', tipo: 'data',
			padrao: tela !== 'orcamentos', dado: 'previsao_entrega', ordem: 'previsao_entrega',
		},
		total_geral: { rotulo: 'Total', grupo: 'Valores', tipo: 'total', padrao: true, dado: 'total_geral', ordem: 'total_geral' },
		situacao: { rotulo: 'Situação', grupo: 'Identificação', tipo: 'situacao', padrao: true, dado: 'situacao', ordem: 'situacao' },

		status: { rotulo: 'Status', grupo: 'Identificação', tipo: 'status', dado: 'status_nome', ordem: 'status' },
		tipo: pedidos ? { rotulo: 'Origem', grupo: 'Identificação', tipo: 'texto', dado: 'tipo_nome', ordem: false } : null,
		empresa: { rotulo: 'Empresa', grupo: 'Identificação', tipo: 'texto', dado: 'empresa', ordem: 'empresa' },
		id_interna: { rotulo: 'Id. interna', grupo: 'Identificação', tipo: 'texto', dado: 'id_interna', ordem: 'id_interna' },
		tipo_pedido: { rotulo: 'Tipo de pedido', grupo: 'Identificação', tipo: 'texto', dado: 'tipo_pedido_nome', ordem: false },
		tipo_os: comOs ? { rotulo: 'Tipo de OS', grupo: 'Identificação', tipo: 'texto', dado: 'tipo_os_nome', ordem: false } : null,
		cliente_documento: { rotulo: 'CPF/CNPJ', grupo: 'Cliente', tipo: 'texto', dado: 'cliente_documento', ordem: false },
		cliente_cidade: { rotulo: 'Cidade/UF', grupo: 'Cliente', tipo: 'texto', sql: "NULLIF(CONCAT_WS('/', NULLIF(TRIM(cl.CIDADE), ''), NULLIF(TRIM(cl.ESTADO), '')), '')" },
		cliente_telefone: { rotulo: 'Telefone', grupo: 'Cliente', tipo: 'telefone', dado: 'cliente_celular', ordem: false },
		cliente_rede_grupo: { rotulo: 'Rede/grupo', grupo: 'Cliente', tipo: 'texto', sql: `(SELECT TRIM(rg.NOME) FROM ${P()}_publico.redes_grupos rg WHERE rg.CODIGO = cl.REDE_GRUPO AND cl.REDE_GRUPO > 0)` },
		contato: { rotulo: 'Contato', grupo: 'Cliente', tipo: 'texto', sql: "NULLIF(TRIM(c.CONTATO), '')" },
		cliente_midia: { rotulo: 'Mídia (CRM)', grupo: 'Cliente', tipo: 'texto', sql: descricaoCrm('crm_midias', 'cl.MIDIA_CRM_ID') },
		cliente_campanha: { rotulo: 'Campanha (CRM)', grupo: 'Cliente', tipo: 'texto', sql: descricaoCrm('crm_campanhas', 'cl.CAMPANHA_CRM_ID') },
		cliente_evento: { rotulo: 'Evento (CRM)', grupo: 'Cliente', tipo: 'texto', sql: descricaoCrm('crm_eventos', 'cl.EVENTO_CRM_ID') },
		cidade_entrega: { rotulo: 'Cidade de entrega', grupo: 'Cliente', tipo: 'texto', sql: "NULLIF(CONCAT_WS('/', NULLIF(TRIM(c.CIDADE_CLI), ''), NULLIF(TRIM(c.ESTADO_CLI), '')), '')" },
		tecnico_execucao: comOs ? { rotulo: 'Técnico da execução', grupo: 'Equipe', tipo: 'texto', sql: nomeColaborador('c.TECNICO_EXECUCAO_OS_ID') } : null,
		tecnico_orcamento: tela === 'os' ? { rotulo: 'Técnico do orçamento', grupo: 'Equipe', tipo: 'texto', sql: nomeColaborador('c.TECNICO_ORCAMENTO_OS_ID') } : null,
		itens: { rotulo: 'Itens', grupo: 'Produtos e serviços', tipo: 'quantidade', dado: 'itens', ordem: 'itens' },
		servicos: { rotulo: 'Serviços', grupo: 'Produtos e serviços', tipo: 'quantidade', dado: 'servicos', ordem: 'servicos' },
		sit_separ: pedidos ? { rotulo: 'Separação', grupo: 'Produtos e serviços', tipo: 'texto', sql: casos("COALESCE(NULLIF(c.SIT_SEPAR, ''), 'N')", SEPARACOES) } : null,
		total_produtos: { rotulo: 'Total dos produtos', grupo: 'Valores', tipo: 'moeda', dado: 'total_produtos', ordem: 'total_produtos' },
		total_servicos: { rotulo: 'Total dos serviços', grupo: 'Valores', tipo: 'moeda', dado: 'total_servicos', ordem: 'total_servicos' },
		desconto: { rotulo: 'Desconto', grupo: 'Valores', tipo: 'moeda', sql: '(c.DESC_PROD + c.DESC_SERV)' },
		valor_frete: { rotulo: 'Frete', grupo: 'Valores', tipo: 'moeda', sql: 'c.VALOR_FRETE' },
		forma_pagamento: {
			rotulo: 'Forma de pagamento', grupo: 'Pagamento e entrega', tipo: 'texto',
			sql: `(SELECT TRIM(fp.DESCRICAO) FROM ${P()}_publico.cad_fpgt fp WHERE fp.CODIGO = c.FORMA_PAGAMENTO AND c.FORMA_PAGAMENTO > 0)`,
		},
		qtde_parcelas: { rotulo: 'Parcelas', grupo: 'Pagamento e entrega', tipo: 'numero', sql: 'NULLIF(c.QTDE_PARCELAS, 0)' },
		frete: { rotulo: 'Modalidade do frete', grupo: 'Pagamento e entrega', tipo: 'texto', sql: casos('c.FRETE', FRETES) },
		observacoes: { rotulo: 'Observações', grupo: 'Pagamento e entrega', tipo: 'texto', sql: "NULLIF(TRIM(CAST(LEFT(c.OBSERVACOES, 200) AS CHAR)), '')", ordem: false },
		data_cadastro: { rotulo: 'Cadastro', grupo: 'Datas', tipo: 'data', dado: 'data_cadastro', ordem: 'data_cadastro' },
		data_pedido: pedidos ? { rotulo: 'Data do pedido', grupo: 'Datas', tipo: 'data', dado: 'data_pedido', ordem: 'data_pedido' } : null,
		data_inicio: comOs ? { rotulo: 'Início do serviço', grupo: 'Datas', tipo: 'data', sql: dataSql('c.DATA_INICIO') } : null,
		data_termino: comOs ? { rotulo: 'Término do serviço', grupo: 'Datas', tipo: 'data', sql: dataSql('c.DATA_TERMINO') } : null,
		data_cancelamento: { rotulo: 'Cancelado em', grupo: 'Datas', tipo: 'data', dado: 'data_cancelamento', ordem: 'data_cancelamento' },
		dias_em_aberto: !pedidos ? { rotulo: 'Dias em aberto', grupo: 'Datas', tipo: 'numero', dado: 'dias_em_aberto', ordem: false } : null,
	};
	return Object.fromEntries(Object.entries(lista).filter(([, c]) => c));
}

// Filtros prontos de cada tela (só entram os que usam campos da tela)
const ATALHOS = [
	{ telas: ['pedidos'], nome: 'Entrega atrasada', definicao: { op: 'E', itens: [{ campo: 'previsao_entrega', operador: 'atrasada' }] } },
	{ telas: ['pedidos'], nome: 'Separação pendente', definicao: { op: 'E', itens: [{ campo: 'sit_separ', operador: 'em', valor: ['N', 'P'] }] } },
	{ telas: ['orcamentos', 'os'], nome: 'Validade vencida', definicao: { op: 'E', itens: [{ campo: 'data_validade', operador: 'vencida' }] } },
	{ telas: ['orcamentos', 'os'], nome: 'Em aberto há mais de 30 dias', definicao: { op: 'E', itens: [{ campo: 'data_cadastro', operador: 'mais_de_dias', valor: 30 }] } },
	{ telas: ['orcamentos', 'os', 'pedidos'], nome: 'Sem status', definicao: { op: 'E', itens: [{ campo: 'status', operador: 'vazio' }] } },
	{ telas: ['orcamentos', 'os', 'pedidos'], nome: 'Acima de R$ 10.000', definicao: { op: 'E', itens: [{ campo: 'total_geral', operador: 'maior_igual', valor: 10000 }] } },
	{ telas: ['orcamentos', 'os', 'pedidos'], nome: 'Cadastrados nos últimos 30 dias', definicao: { op: 'E', itens: [{ campo: 'data_cadastro', operador: 'ultimos_dias', valor: 30 }] } },
];

/** Todos os campos e colunas valem para quem consulta a tela (a visibilidade por vendedor é da listagem). */
async function permitido() {
	return () => true;
}

/** Opções das listas (cliente e produto são buscados na tela). */
async function opcoes(tela) {
	const { SITUACOES, TELAS } = require('./pedido_venda');
	const pub = `${P()}_publico`;
	const coluna = tela === 'pedidos' ? 'EXIBIR_EM_PEDIDOS' : 'EXIBIR_EM_ORCAMENTOS';
	const crm = (tabela) => consultar(`SELECT id valor, IF(COALESCE(ativo, 1) = 0, CONCAT(TRIM(descricao), ' (inativo)'), TRIM(descricao)) texto
		FROM ${P()}_principal.${tabela} WHERE TRIM(descricao) <> '' ORDER BY COALESCE(ativo, 1) = 0, descricao`).catch(() => []);
	const [status, empresas, colaboradores, tiposPedido, tiposOs, formas, grupos, midias, campanhas, eventos, redes] = await Promise.all([
		consultar(`SELECT CODIGO valor, IF(SITUACAO = 'False', CONCAT(TRIM(DESCRICAO), ' (inativo)'), TRIM(DESCRICAO)) texto
			FROM ${pub}.cad_status WHERE COALESCE(${coluna}, 'S') <> 'N' ORDER BY DESCRICAO`).catch(() => []),
		consultar(`SELECT FILIAL valor, CONCAT(FILIAL, ' - ', COALESCE(NULLIF(TRIM(NOME_FANTASIA), ''), NOME_REDUZ)) texto FROM ${P()}_principal.empresas ORDER BY FILIAL`).catch(() => []),
		consultar(`SELECT CODIGO valor, IF(ATIVO = 'N', CONCAT(COALESCE(NULLIF(TRIM(NOME), ''), APELIDO), ' (inativo)'), COALESCE(NULLIF(TRIM(NOME), ''), APELIDO)) texto
			FROM ${pub}.cad_vend WHERE COALESCE(NULLIF(TRIM(NOME), ''), TRIM(APELIDO)) <> '' ORDER BY ATIVO = 'N', 2`).catch(() => []),
		consultar(`SELECT CODIGO valor, TRIM(TIPO) texto FROM ${pub}.tipos_pedidos WHERE TRIM(COALESCE(TIPO, '')) <> '' ORDER BY TIPO`).catch(() => []),
		consultar(`SELECT CODIGO valor, TRIM(DESCRICAO) texto FROM ${pub}.tipos_os WHERE TRIM(DESCRICAO) <> '' ORDER BY DESCRICAO`).catch(() => []),
		consultar(`SELECT CODIGO valor, IF(ATIVO = 'N', CONCAT(TRIM(DESCRICAO), ' (inativa)'), TRIM(DESCRICAO)) texto FROM ${pub}.cad_fpgt ORDER BY ATIVO = 'N', DESCRICAO`).catch(() => []),
		consultar(`SELECT CODIGO valor, TRIM(NOME) texto FROM ${pub}.cad_pgru ORDER BY NOME`).catch(() => []),
		crm('crm_midias'), crm('crm_campanhas'), crm('crm_eventos'),
		consultar(`SELECT CODIGO valor, IF(ATIVO = 'N', CONCAT(TRIM(NOME), ' (inativo)'), TRIM(NOME)) texto FROM ${pub}.redes_grupos WHERE TRIM(NOME) <> '' ORDER BY ATIVO = 'N', NOME`).catch(() => []),
	]);
	const doMapa = (mapa) => Object.entries(mapa).map(([valor, texto]) => ({ valor, texto }));
	return {
		tipo: doMapa(ORIGENS),
		situacao: TELAS[tela].situacoes.map((s) => ({ valor: s, texto: SITUACOES[s] })),
		status, filial: empresas, vendedor: colaboradores, tecnico_execucao: colaboradores, tecnico_orcamento: colaboradores,
		tipo_pedido: tiposPedido, tipo_os: tiposOs, forma_pagamento: formas, grupo_produto: grupos,
		cliente_uf: UFS.map((uf) => ({ valor: uf, texto: uf })),
		frete: doMapa(FRETES), sit_separ: doMapa(SEPARACOES),
		cliente_midia: midias, cliente_campanha: campanhas, cliente_evento: eventos,
		cliente_rede_grupo: redes,
	};
}

/** GET /pedidos_venda/filtros/:tela — campos, operadores, opções das listas e filtros prontos. */
module.exports.catalogo = async function (req, res) {
	try {
		const tela = String(req.params.tela || '');
		if (!['pedidos', 'orcamentos', 'os'].includes(tela)) return res.status(422).json({ message: 'Informe a tela: orcamentos, os ou pedidos.' });
		const lista = await opcoes(tela);
		const catalogo = campos(tela);
		// Lista sem nenhuma opção cadastrada (ex.: tipos de OS) não entra
		const lista_campos = catalogoPublico(catalogo, await permitido(req))
			.map((c) => (lista[c.campo] ? { ...c, opcoes: lista[c.campo] } : c))
			.filter((c) => c.tipo !== 'lista' || c.busca || (c.opcoes && c.opcoes.length));
		const usaCampos = (g) => (g.itens || []).every((i) => (Array.isArray(i.itens) ? usaCampos(i) : !!catalogo[i.campo]));
		const atalhos = ATALHOS.filter((a) => a.telas.includes(tela) && usaCampos(a.definicao)).map(({ nome, definicao }) => ({ nome, definicao }));
		res.json({ campos: lista_campos, atalhos });
	} catch (erro) {
		console.error('Erro ao montar o catálogo de filtros de vendas:', erro);
		res.status(500).json({ message: 'Erro ao carregar os filtros avançados.' });
	}
};

module.exports.TELAS_GRID = TELAS_GRID;
module.exports.campos = campos;
module.exports.colunas = colunas;
module.exports.permitido = permitido;
