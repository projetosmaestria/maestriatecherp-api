const { catalogoPublico } = require('../../utils/filtro_avancado');
const modulos = require('../../utils/modulos_cliente');
const rt = require('../../services/financeiro/relatorio_titulos');

/*
 * Catálogos de Financeiro > Relatórios gerenciais > Relatório de rateios (controllers/financeiro/relatorio_rateios.js),
 * o "Relatório de Rateios" do desktop (_Shared/forms_relatorio/u_relatorioRateios.pas).
 *   NATUREZAS     recebimentos (ct_receb) e pagamentos (ct_pagar), cada uma com a permissão de ratear dela
 *   AGRUPAMENTOS  o "Agrupar por" do desktop, mais empresa e cliente/fornecedor
 *   campos()      filtro avançado; as mesmas chaves nas duas naturezas, com o SQL de cada uma (camposDe)
 *   colunas()     colunas do analítico (escolhidas pelo usuário, GET/PUT /grid_preferencia/relatorio_rateios)
 * Plano, centro de custo, projeto e atividade são sempre os da linha do rateio (apelido ra), nunca os do título.
 */

const { PRI, PUB, FIN, consultar, valida } = rt;

// Diferença aceita entre a soma do rateio e o valor do título (centavos do arredondamento)
const TOLERANCIA = 0.02;

const NATUREZAS = {
	recebimentos: {
		rotulo: 'Recebimentos', permissao: '102.33', tabela: 'ct_receb', colunaRateio: 'RECEBER_ID', tipo: 'TIPO_RECEBIMENTO',
		pessoa: { coluna: 'CLIENTE', tabela: 'cad_clie', razao: 'NOME', fantasia: 'APELIDO', documento: 'CPF', vazio: '(Sem cliente)', rotulo: 'Cliente' },
	},
	pagamentos: {
		rotulo: 'Pagamentos', permissao: '115.21', tabela: 'ct_pagar', colunaRateio: 'PAGAR_ID', tipo: 'TIPO_PAGAMENTO',
		pessoa: { coluna: 'FORNECEDOR', tabela: 'cad_forn', razao: 'RAZAO_SOCIAL', fantasia: 'NOME_FANTASIA', documento: 'CNPJ', vazio: '(Sem fornecedor)', rotulo: 'Fornecedor' },
	},
};

const AGRUPAMENTOS = {
	nenhum: { rotulo: 'Nenhum', chave: null },
	plano_financeiro: { rotulo: 'Plano financeiro', chave: 'plano_financeiro', nome: 'plano_financeiro_nome', vazio: '(Sem plano financeiro)' },
	centro_custo: { rotulo: 'Centro de custo', chave: 'centro_custo', nome: 'centro_custo_nome', vazio: '(Sem centro de custo)' },
	projeto: { rotulo: 'Projeto', chave: 'projeto', nome: 'projeto_nome', vazio: '(Sem projeto)', modulo: 'projeto' },
	atividade: { rotulo: 'Projeto/atividade', chave: 'atividade_chave', nome: 'atividade_nome', vazio: '(Sem projeto)', modulo: 'projeto' },
	pessoa: { rotulo: 'Cliente/fornecedor', chave: 'pessoa', nome: 'pessoa_nome', sub: 'pessoa_sub', vazio: '(Sem cliente/fornecedor)' },
	empresa: { rotulo: 'Empresa', chave: 'filial', nome: 'empresa_nome' },
};

const TIPOS_DATA = {
	lancamento: { rotulo: 'Lançamento', coluna: 'DATA_LANCAMENTO' },
	vencimento: { rotulo: 'Vencimento', coluna: 'VENCIMENTO' },
	pagamento: { rotulo: 'Pagamento/recebimento', coluna: 'DATA_PGTO' },
};

const SITUACOES = { todas: 'Todas', abertos: 'Em aberto', baixados: 'Baixados' };

/** Agrupamento de títulos: "Gerados" = os que não foram agrupados em outro (sem contar o valor duas vezes). */
const TITULOS = { gerados: 'Sem os agrupados', originais: 'Só os agrupados em outro', todos: 'Todos' };

/** Soma das linhas do rateio do título e se ela difere do valor do título. */
const somaRateio = (nat) => `(SELECT SUM(rs.VALOR) FROM ${FIN()}.ct_rateio rs WHERE rs.${nat.colunaRateio} = ${nat.tabela}.CODIGO)`;
const diferente = (nat) => `IF(ABS(IFNULL(${somaRateio(nat)}, 0) - IFNULL(${nat.tabela}.VALOR, 0)) > ${TOLERANCIA}, 'S', 'N')`;

/** Título baixado, com a regra da listagem de cada natureza (a mesma da Análise por centro de custo). */
const baixado = (natureza) => require('../../services/financeiro/analise_centro_custo').NATUREZAS[natureza].baixado;

/** Campos do filtro avançado com o SQL da natureza. O campo da outra natureza (cliente/fornecedor) não acha nada. */
function camposDe(natureza) {
	const nat = NATUREZAS[natureza];
	const t = nat.tabela;
	const pessoa = (qual) => (natureza === qual ? `${t}.${nat.pessoa.coluna}` : '0');
	return {
		natureza: { rotulo: 'Pagamentos ou recebimentos', grupo: 'Título', tipo: 'lista', valorTexto: true, sql: `'${natureza}'`, semValor: '(1 = 0)' },
		codigo: { rotulo: 'Código do título', grupo: 'Título', tipo: 'numero', sql: `${t}.CODIGO` },
		documento: { rotulo: 'Documento', grupo: 'Título', tipo: 'texto', sql: `${t}.DOCUMENTO` },
		parcela: { rotulo: 'Parcela', grupo: 'Título', tipo: 'numero', sql: `${t}.PARCELA` },
		filial: { rotulo: 'Empresa', grupo: 'Título', tipo: 'lista', sql: `${t}.FILIAL` },
		historico: { rotulo: 'Histórico', grupo: 'Título', tipo: 'texto', sql: `CAST(${t}.HISTORICO AS CHAR)` },
		baixado: { rotulo: 'Baixado', grupo: 'Título', tipo: 'sn', sql: `IF(${baixado(natureza)}, 'S', 'N')` },
		do_faturamento: { rotulo: 'Gerado por faturamento (nota)', grupo: 'Título', tipo: 'sn', sql: `IF(${t}.CHAVE_MVTO > 0, 'S', 'N')` },
		gerado_agrupamento: { rotulo: 'Gerado por agrupamento', grupo: 'Título', tipo: 'sn', sql: `IF(${t}.AGRUP_ORIGEM > 0, 'S', 'N')` },
		tipo_titulo: { rotulo: 'Tipo de recebimento/pagamento', grupo: 'Título', tipo: 'lista', sql: `${t}.${nat.tipo}`, semValor: `(IFNULL(${t}.${nat.tipo}, 0) = 0)` },

		cliente: { rotulo: 'Cliente', grupo: 'Cliente e fornecedor', tipo: 'lista', sql: pessoa('recebimentos'), busca: { endpoint: '/cliente/', titulo: 'Selecionar cliente' } },
		fornecedor: { rotulo: 'Fornecedor', grupo: 'Cliente e fornecedor', tipo: 'lista', sql: pessoa('pagamentos'), busca: { endpoint: '/fornecedor/', titulo: 'Selecionar fornecedor' } },

		plano_financeiro: { rotulo: 'Plano financeiro', grupo: 'Rateio', tipo: 'lista', sql: 'ra.PLANO_ID', semValor: '(IFNULL(ra.PLANO_ID, 0) = 0)' },
		centro_custo: { rotulo: 'Centro de custo', grupo: 'Rateio', tipo: 'lista', sql: 'ra.CENTROCUSTO_ID', semValor: '(IFNULL(ra.CENTROCUSTO_ID, 0) = 0)' },
		projeto: { rotulo: 'Projeto', grupo: 'Rateio', tipo: 'lista', sql: 'ra.PROJETO_ID', semValor: '(IFNULL(ra.PROJETO_ID, 0) = 0)', modulo: 'projeto' },
		atividade: { rotulo: 'Atividade do projeto', grupo: 'Rateio', tipo: 'lista', sql: 'ra.ATIVIDADE_ID', semValor: '(IFNULL(ra.ATIVIDADE_ID, 0) = 0)', modulo: 'projeto' },
		percentual: { rotulo: 'Percentual do rateio', grupo: 'Rateio', tipo: 'numero', unidade: '%', sql: 'ra.PERCENTUAL' },
		valor: { rotulo: 'Valor rateado', grupo: 'Rateio', tipo: 'numero', unidade: 'R$', sql: 'ra.VALOR' },
		get rateio_diferente() {
			return { rotulo: 'Rateio diferente do título', grupo: 'Rateio', tipo: 'sn', sql: diferente(nat), ajuda: 'A soma das linhas do rateio não fecha com o valor do título.' };
		},

		valor_titulo: { rotulo: 'Valor do título', grupo: 'Valores do título', tipo: 'numero', unidade: 'R$', sql: `${t}.VALOR` },
		valor_pago: { rotulo: 'Valor pago/recebido', grupo: 'Valores do título', tipo: 'numero', unidade: 'R$', sql: `${t}.VALOR_PAGO` },

		data_lancamento: { rotulo: 'Lançamento', grupo: 'Datas', tipo: 'data', sql: `${t}.DATA_LANCAMENTO` },
		vencimento: { rotulo: 'Vencimento', grupo: 'Datas', tipo: 'data', sql: `${t}.VENCIMENTO` },
		data_pagamento: { rotulo: 'Pagamento/recebimento', grupo: 'Datas', tipo: 'data', sql: `${t}.DATA_PGTO` },
		competencia: { rotulo: 'Competência', grupo: 'Datas', tipo: 'data', sql: `STR_TO_DATE(CONCAT('01/', ${t}.COMPETENCIA), '%d/%m/%Y')` },
	};
}

/** Catálogo da tela e dos filtros salvos (chaves e tipos iguais nas duas naturezas). */
const campos = () => camposDe('pagamentos');

/** Colunas do analítico (uma linha por linha de rateio). Tipos próprios da tela: titulo, pessoa, situacao_titulo, rateado e percentual. */
function colunas() {
	return {
		titulo: { rotulo: 'Documento', grupo: 'Título', tipo: 'titulo', fixa: true, padrao: true, dado: 'documento', ordem: 'documento' },
		pessoa: { rotulo: 'Cliente/fornecedor', grupo: 'Título', tipo: 'pessoa', padrao: true, dado: 'pessoa_nome', ordem: 'pessoa_nome' },
		data_lancamento: { rotulo: 'Lançamento', grupo: 'Datas', tipo: 'data', padrao: true, dado: 'data_lancamento', ordem: 'data_lancamento' },
		vencimento: { rotulo: 'Vencimento', grupo: 'Datas', tipo: 'data', padrao: true, dado: 'vencimento', ordem: 'vencimento' },
		data_pagamento: { rotulo: 'Pagamento', grupo: 'Datas', tipo: 'data', padrao: true, dado: 'data_pagamento', ordem: 'data_pagamento' },
		valor_titulo: { rotulo: 'Valor do título', grupo: 'Valores', tipo: 'moeda', padrao: true, dado: 'valor_titulo', ordem: 'valor_titulo' },
		percentual: { rotulo: '% do rateio', grupo: 'Rateio', tipo: 'percentual', padrao: true, dado: 'percentual', ordem: 'percentual' },
		valor: { rotulo: 'Valor rateado', grupo: 'Rateio', tipo: 'rateado', fixa: true, padrao: true, dado: 'valor', ordem: 'valor' },
		plano_financeiro: { rotulo: 'Plano financeiro', grupo: 'Rateio', tipo: 'texto', padrao: true, dado: 'plano_financeiro_nome', ordem: 'plano_financeiro_nome' },
		centro_custo: { rotulo: 'Centro de custo', grupo: 'Rateio', tipo: 'texto', padrao: true, dado: 'centro_custo_nome', ordem: 'centro_custo_nome' },
		projeto: { rotulo: 'Projeto', grupo: 'Rateio', tipo: 'texto', dado: 'projeto_nome', ordem: 'projeto_nome', modulo: 'projeto' },
		atividade: { rotulo: 'Atividade', grupo: 'Rateio', tipo: 'texto', dado: 'atividade_texto', ordem: 'atividade_texto', modulo: 'projeto' },
		soma_rateio: { rotulo: 'Soma do rateio do título', grupo: 'Valores', tipo: 'moeda', dado: 'soma_rateio', ordem: 'soma_rateio' },
		valor_pago: { rotulo: 'Valor pago', grupo: 'Valores', tipo: 'moeda', dado: 'valor_pago', ordem: 'valor_pago' },
		situacao: { rotulo: 'Situação', grupo: 'Título', tipo: 'situacao_titulo', dado: 'situacao', ordem: 'situacao' },
		empresa: { rotulo: 'Empresa', grupo: 'Título', tipo: 'texto', dado: 'empresa_nome', ordem: 'filial' },
		parcela: { rotulo: 'Parcela', grupo: 'Título', tipo: 'numero', dado: 'parcela', ordem: 'parcela' },
		tipo_titulo: { rotulo: 'Tipo de recebimento/pagamento', grupo: 'Título', tipo: 'texto', dado: 'tipo_titulo_nome', ordem: 'tipo_titulo_nome' },
		competencia: { rotulo: 'Competência', grupo: 'Datas', tipo: 'texto', dado: 'competencia', ordem: false },
		pessoa_documento: { rotulo: 'CNPJ/CPF', grupo: 'Título', tipo: 'texto', dado: 'pessoa_documento', ordem: false },
		historico: { rotulo: 'Histórico', grupo: 'Título', tipo: 'texto', dado: 'historico', ordem: false },
		codigo: { rotulo: 'Cód. do título', grupo: 'Título', tipo: 'numero', dado: 'codigo', ordem: 'codigo' },
	};
}

const projetoAtivo = () => modulos.ativo('projeto').catch(() => false);

/** Projeto e atividade (campo ou coluna) só com o módulo de projetos ativo. */
async function permitido() {
	const projeto = await projetoAtivo();
	return (chave, item) => !(item && item.modulo) || projeto;
}

const agrupamentosPublicos = (projeto) => Object.entries(AGRUPAMENTOS).filter(([, a]) => !a.modulo || projeto).map(([valor, a]) => ({ valor, texto: a.rotulo }));

const ATALHOS = [
	{ nome: 'Rateio diferente do título', definicao: { op: 'E', itens: [{ campo: 'rateio_diferente', operador: 'sim' }] } },
	{ nome: 'Sem centro de custo no rateio', definicao: { op: 'E', itens: [{ campo: 'centro_custo', operador: 'vazio' }] } },
	{ nome: 'Lançados nos últimos 7 dias', definicao: { op: 'E', itens: [{ campo: 'data_lancamento', operador: 'ultimos_dias', valor: 7 }] } },
];

/** Opções das listas do filtro avançado; as empresas são só as liberadas ao usuário. */
async function catalogo(req) {
	const lista = (sql) => consultar(sql).catch(() => []);
	const [empresas, planos, centros, tipos, projetos, atividades] = await Promise.all([
		rt.empresasDoUsuario(req),
		lista(`SELECT CODIGO valor, TRIM(SUBSTRING_INDEX(NOME, '\\r', 1)) texto FROM ${PRI()}.plano_financeiro WHERE TRIM(NOME) <> '' ORDER BY NOME`),
		lista(`SELECT CODIGO valor, IF(ATIVO = 'N', CONCAT(TRIM(NOME), ' (inativo)'), TRIM(NOME)) texto FROM ${PRI()}.centro_custo WHERE TRIM(NOME) <> '' ORDER BY ATIVO = 'N', NOME`),
		lista(`SELECT CODIGO valor, TRIM(NOME) texto FROM ${FIN()}.tip_rece WHERE TRIM(NOME) <> '' ORDER BY NOME`),
		lista(`SELECT ID_PROJETO valor, TRIM(DESCRICAO) texto FROM ${PUB()}.projeto WHERE TRIM(DESCRICAO) <> '' ORDER BY DESCRICAO`),
		lista(`SELECT a.ID_ATIVIDADE valor, CONCAT(TRIM(p.DESCRICAO), ' / ', TRIM(a.DESCRICAO)) texto FROM ${PUB()}.projeto_atividades a
			JOIN ${PUB()}.projeto p ON p.ID_PROJETO = a.LIG_ID_PROJETO WHERE TRIM(a.DESCRICAO) <> '' ORDER BY p.DESCRICAO, a.DESCRICAO`),
	]);
	const opcoes = {
		natureza: Object.entries(NATUREZAS).map(([valor, x]) => ({ valor, texto: x.rotulo })),
		filial: empresas, plano_financeiro: planos, centro_custo: centros, tipo_titulo: tipos, projeto: projetos, atividade: atividades,
	};
	return {
		campos: catalogoPublico(campos(), await permitido())
			.map((c) => (opcoes[c.campo] ? { ...c, opcoes: opcoes[c.campo] } : c))
			.filter((c) => c.tipo !== 'lista' || c.busca || (c.opcoes && c.opcoes.length)),
		atalhos: ATALHOS,
	};
}

module.exports = {
	NATUREZAS, AGRUPAMENTOS, TIPOS_DATA, SITUACOES, TITULOS, TOLERANCIA,
	somaRateio, baixado, valida, camposDe, campos, colunas, permitido, projetoAtivo, agrupamentosPublicos, catalogo,
};
