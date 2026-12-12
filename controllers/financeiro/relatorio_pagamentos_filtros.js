const { QueryTypes } = require('sequelize');
const db_financeiro = require('../../databases/sq_financeiro');
const { catalogoPublico } = require('../../utils/filtro_avancado');
const bancoEmpresa = require('../../utils/banco_empresa');
const pagar = require('./contas_pagar_filtros');
const rt = require('../../services/financeiro/relatorio_titulos');

/*
 * Catálogos de Financeiro > Relatórios gerenciais > Relatório de pagamentos (controllers/financeiro/relatorio_pagamentos.js),
 * o relatório 386 do desktop (FINANCEIRO/RelPagamentos.pas).
 *   AGRUPAMENTOS  o "Totalizar por" do desktop (projeto e projeto/atividade só com o módulo de projetos)
 *   campos()      filtro avançado: os campos da listagem de Pagamentos (mesmo apelido ct_pagar) mais os que só o relatório
 *                 do desktop filtrava (aceite, provisão, parcial, série, atividade do fornecedor, multa)
 *   colunas()     colunas do relatório analítico (escolhidas pelo usuário, GET/PUT /grid_preferencia/relatorio_pagamentos)
 * Mantenha os catálogos alinhados com contas_pagar_filtros.js ao incluir campos no cadastro do título.
 */

const P = () => bancoEmpresa.prefixo();
const consultar = (sql, replacements) => db_financeiro.query(sql, { type: QueryTypes.SELECT, replacements });

/*
 * "Totalizar por" (cmbTotalizar do desktop). chave/nome: campos da linha do título (montada pelo controller).
 * rateio: o título com rateio (ct_rateio) entra dividido pelas linhas do rateio (decisão 9a de 11/12/2026).
 * natural: ordena pela chave (datas). modulo: só aparece com o módulo ativo.
 */
const AGRUPAMENTOS = {
	fornecedor: { rotulo: 'Fornecedor', chave: 'fornecedor', nome: 'fornecedor_nome', sub: 'fornecedor_sub', vazio: '(Sem fornecedor)' },
	centro_custo: { rotulo: 'Centro de custo', chave: 'centro_custo', nome: 'centro_custo_nome', rateio: true, vazio: '(Sem centro de custo)' },
	plano_financeiro: { rotulo: 'Plano financeiro', chave: 'plano_financeiro', nome: 'plano_financeiro_nome', rateio: true, vazio: '(Sem plano financeiro)' },
	centro_plano: { rotulo: 'Centro de custo/plano financeiro', chave: 'centro_plano_chave', nome: 'centro_plano_nome', rateio: true, vazio: '(Sem centro de custo e plano)' },
	tipo_pagamento: { rotulo: 'Tipo de pagamento', chave: 'tipo_pagamento', nome: 'tipo_pagamento_nome', vazio: '(Sem tipo de pagamento)' },
	vencimento: { rotulo: 'Vencimento', chave: 'vencimento', nome: 'vencimento', natural: true, vazio: '(Sem vencimento)', data: true },
	data_pagamento: { rotulo: 'Data de pagamento', chave: 'data_pagamento', nome: 'data_pagamento', natural: true, vazio: '(Não pago)', data: true },
	comprador: { rotulo: 'Comprador', chave: 'comprador', nome: 'comprador_nome', vazio: '(Sem comprador)' },
	empresa: { rotulo: 'Empresa', chave: 'filial', nome: 'empresa_nome' },
	projeto: { rotulo: 'Projeto', chave: 'projeto', nome: 'projeto_nome', rateio: true, vazio: '(Sem projeto)', modulo: 'projeto' },
	atividade: { rotulo: 'Projeto/atividade', chave: 'atividade_chave', nome: 'atividade_nome', rateio: true, vazio: '(Sem projeto)', modulo: 'projeto' },
	nenhum: { rotulo: 'Nenhum (só o total geral)', chave: null, nome: null },
};

const SITUACOES = {
	pagos: 'Pagos',
	pendentes: 'Pendentes',
	perdidos: 'Perdidos',
};

const TIPOS_DATA = {
	vencimento: { rotulo: 'Vencimento', coluna: 'ct_pagar.VENCIMENTO' },
	pagamento: { rotulo: 'Pagamento', coluna: 'ct_pagar.DATA_PGTO' },
	lancamento: { rotulo: 'Lançamento', coluna: 'ct_pagar.DATA_LANCAMENTO' },
	competencia: { rotulo: 'Competência', coluna: "STR_TO_DATE(CONCAT('01/', ct_pagar.COMPETENCIA), '%d/%m/%Y')", mes: true },
	perdido: { rotulo: 'Perdido', coluna: 'ct_pagar.INADIMPLENCIA' },
};

/** Filtro avançado: os campos da listagem de Pagamentos mais os que só o relatório do desktop tinha. */
// Plano, centro de custo, projeto e atividade valem para cada parte do rateio (rt.camposPorParte)
function campos() {
	return rt.camposPorParte({
		...pagar.campos(),
		aceite: { rotulo: 'Com aceite', grupo: 'Título', tipo: 'sn', sql: "IF(ct_pagar.ACEITE = 'S', 'S', 'N')" },
		provisao: { rotulo: 'Provisão', grupo: 'Título', tipo: 'sn', sql: "IF(ct_pagar.PROVISAO = 'S', 'S', 'N')" },
		parcial: { rotulo: 'Pagamento parcial', grupo: 'Título', tipo: 'sn', sql: "IF(ct_pagar.PARCIAL = 'S', 'S', 'N')" },
		serie: { rotulo: 'Série', grupo: 'Título', tipo: 'lista', sql: 'ct_pagar.SERIE', semValor: '(IFNULL(ct_pagar.SERIE, 0) = 0)' },
		get fornecedor_atividade() {
			return { rotulo: 'Atividade do fornecedor (cadastro)', grupo: 'Fornecedor', tipo: 'lista', sql: `(SELECT f.ATIVIDADE FROM ${P()}_publico.cad_forn f WHERE f.CODIGO = ct_pagar.FORNECEDOR)` };
		},
		atividade: { rotulo: 'Atividade do projeto', grupo: 'Classificação', tipo: 'lista', sql: 'ct_pagar.ID_ATIVIDADE', semValor: '(IFNULL(ct_pagar.ID_ATIVIDADE, 0) = 0)' },
		valor_multa: { rotulo: 'Multa (gravada)', grupo: 'Valores', tipo: 'numero', unidade: 'R$', sql: 'ct_pagar.VALOR_MULTA' },
	}, rt.sqlPartes('ct_pagar', 'PAGAR_ID'));
}

/*
 * Colunas do relatório analítico (uma linha por título). Todas vêm da linha montada pelo controller (`dado`).
 * Tipos próprios da tela: titulo (documento/parcela), fornecedor, situacao_titulo.
 */
function colunas() {
	return {
		titulo: { rotulo: 'Documento', grupo: 'Título', tipo: 'titulo', fixa: true, padrao: true, dado: 'documento', ordem: 'documento' },
		fornecedor: { rotulo: 'Fornecedor', grupo: 'Fornecedor', tipo: 'fornecedor', padrao: true, dado: 'fornecedor_nome', ordem: 'fornecedor_nome' },
		data_lancamento: { rotulo: 'Lançamento', grupo: 'Datas', tipo: 'data', padrao: true, dado: 'data_lancamento', ordem: 'data_lancamento' },
		vencimento: { rotulo: 'Vencimento', grupo: 'Datas', tipo: 'data', padrao: true, dado: 'vencimento', ordem: 'vencimento' },
		data_pagamento: { rotulo: 'Pagamento', grupo: 'Datas', tipo: 'data', padrao: true, dado: 'data_pagamento', ordem: 'data_pagamento' },
		valor: { rotulo: 'Valor', grupo: 'Valores', tipo: 'moeda', padrao: true, dado: 'valor', ordem: 'valor' },
		desconto: { rotulo: 'Desconto', grupo: 'Valores', tipo: 'moeda', padrao: true, dado: 'desconto', ordem: 'desconto' },
		juros: { rotulo: 'Juros', grupo: 'Valores', tipo: 'moeda', padrao: true, dado: 'juros', ordem: 'juros' },
		multa: { rotulo: 'Multa', grupo: 'Valores', tipo: 'moeda', padrao: true, dado: 'multa', ordem: 'multa' },
		valor_pago: { rotulo: 'Valor pago', grupo: 'Valores', tipo: 'moeda', padrao: true, dado: 'valor_pago', ordem: 'valor_pago' },
		total_atualizado: { rotulo: 'Total c/ juros e multa', grupo: 'Valores', tipo: 'moeda', padrao: true, dado: 'total_atualizado', ordem: 'total_atualizado' },
		dias_atraso: { rotulo: 'Dias de atraso', grupo: 'Valores', tipo: 'numero', padrao: true, dado: 'dias_atraso', ordem: 'dias_atraso' },
		situacao: { rotulo: 'Situação', grupo: 'Título', tipo: 'situacao_titulo', dado: 'situacao', ordem: 'situacao' },
		aprovado: { rotulo: 'Aprovado', grupo: 'Título', tipo: 'texto', dado: 'aprovado_texto', ordem: 'aprovado_texto' },
		empresa: { rotulo: 'Empresa', grupo: 'Título', tipo: 'texto', dado: 'empresa_nome', ordem: 'filial' },
		parcela: { rotulo: 'Parcela', grupo: 'Título', tipo: 'numero', dado: 'parcela', ordem: 'parcela' },
		tipo_pagamento: { rotulo: 'Tipo de pagamento', grupo: 'Classificação', tipo: 'texto', dado: 'tipo_pagamento_nome', ordem: 'tipo_pagamento_nome' },
		plano_financeiro: { rotulo: 'Plano financeiro', grupo: 'Classificação', tipo: 'texto', dado: 'plano_financeiro_nome', ordem: 'plano_financeiro_nome' },
		centro_custo: { rotulo: 'Centro de custo', grupo: 'Classificação', tipo: 'texto', dado: 'centro_custo_nome', ordem: 'centro_custo_nome' },
		comprador: { rotulo: 'Comprador', grupo: 'Classificação', tipo: 'texto', dado: 'comprador_nome', ordem: 'comprador_nome' },
		projeto: { rotulo: 'Projeto/atividade', grupo: 'Classificação', tipo: 'texto', dado: 'atividade_nome', ordem: 'atividade_nome' },
		competencia: { rotulo: 'Competência', grupo: 'Datas', tipo: 'texto', dado: 'competencia', ordem: false },
		data_perdido: { rotulo: 'Perdido', grupo: 'Datas', tipo: 'data', dado: 'data_perdido', ordem: 'data_perdido' },
		provisao: { rotulo: 'Provisão', grupo: 'Título', tipo: 'texto', dado: 'provisao_texto', ordem: 'provisao_texto' },
		fornecedor_documento: { rotulo: 'CNPJ/CPF', grupo: 'Fornecedor', tipo: 'texto', dado: 'fornecedor_documento', ordem: false },
		fornecedor_telefone: { rotulo: 'Telefone', grupo: 'Fornecedor', tipo: 'texto', dado: 'fornecedor_telefone', ordem: false },
		dados_bancarios: { rotulo: 'Dados bancários', grupo: 'Fornecedor', tipo: 'texto', dado: 'dados_bancarios', ordem: false },
		chave_pix: { rotulo: 'Chave PIX', grupo: 'Fornecedor', tipo: 'texto', dado: 'chave_pix', ordem: false },
		fornecedor_credito: { rotulo: 'Crédito do fornecedor', grupo: 'Fornecedor', tipo: 'moeda', dado: 'fornecedor_credito', ordem: false },
		cheques: { rotulo: 'Cheques emitidos', grupo: 'Título', tipo: 'texto', dado: 'cheques', ordem: false },
		historico: { rotulo: 'Histórico', grupo: 'Título', tipo: 'texto', dado: 'historico', ordem: false },
		codigo: { rotulo: 'Cód. do título', grupo: 'Título', tipo: 'numero', dado: 'codigo', ordem: 'codigo' },
	};
}

/** Todos os campos valem para quem tem o relatório (empresas e visibilidade são regras do relatório). */
async function permitido() {
	return () => true;
}

/** Agrupamentos para a tela (os de projeto só com o módulo de projetos ativo). */
function agrupamentosPublicos(modulos = {}) {
	return Object.entries(AGRUPAMENTOS)
		.filter(([, a]) => !a.modulo || modulos[a.modulo])
		.map(([valor, a]) => ({ valor, texto: a.rotulo, rateio: !!a.rateio }));
}

/** GET /relatorio_pagamentos/filtros — campos, operadores, opções das listas e filtros prontos. */
async function catalogo(req, res) {
	try {
		const pub = `${P()}_publico`;
		const [series, atividadesForn, atividades] = await Promise.all([
			consultar(`SELECT CODIGO valor, CONCAT(CODIGO, ' - ', MIN(TRIM(NOME))) texto FROM ${P()}_principal.series WHERE TRIM(NOME) <> '' GROUP BY CODIGO ORDER BY CODIGO`).catch(() => []),
			consultar(`SELECT CODIGO valor, TRIM(NOME) texto FROM ${pub}.cad_ativ WHERE TRIM(NOME) <> '' ORDER BY NOME`).catch(() => []),
			consultar(`SELECT a.ID_ATIVIDADE valor, CONCAT(TRIM(p.DESCRICAO), ' / ', TRIM(a.DESCRICAO)) texto FROM ${pub}.projeto_atividades a
				JOIN ${pub}.projeto p ON p.ID_PROJETO = a.ID_PROJETO WHERE TRIM(a.DESCRICAO) <> '' ORDER BY p.DESCRICAO, a.DESCRICAO`).catch(() => []),
		]);
		// Reaproveita as opções das listas da listagem de Pagamentos
		let listas = { campos: [], atalhos: [] };
		await pagar.catalogo(req, { json: (j) => { listas = j; }, status: () => ({ json: () => {} }) });
		const opcoesPagar = Object.fromEntries((listas.campos || []).filter((c) => c.opcoes).map((c) => [c.campo, c.opcoes]));
		const opcoes = { ...opcoesPagar, serie: series, fornecedor_atividade: atividadesForn, atividade: atividades };
		const lista = catalogoPublico(campos(), await permitido(req))
			.map((c) => (opcoes[c.campo] ? { ...c, opcoes: opcoes[c.campo] } : c))
			.filter((c) => c.tipo !== 'lista' || c.busca || (c.opcoes && c.opcoes.length));
		res.json({ campos: lista, atalhos: listas.atalhos || [] });
	} catch (erro) {
		console.error('Erro ao montar o catálogo de filtros do relatório de pagamentos:', erro);
		res.status(500).json({ message: 'Erro ao carregar os filtros avançados.' });
	}
}

module.exports = { AGRUPAMENTOS, SITUACOES, TIPOS_DATA, campos, colunas, permitido, agrupamentosPublicos, catalogo };
