const { QueryTypes } = require('sequelize');
const db_financeiro = require('../../databases/sq_financeiro');
const { catalogoPublico } = require('../../utils/filtro_avancado');
const bancoEmpresa = require('../../utils/banco_empresa');
const receber = require('./contas_receber_filtros');
const rt = require('../../services/financeiro/relatorio_titulos');

/*
 * Catálogos de Financeiro > Relatórios gerenciais > Relatório de recebimentos (controllers/financeiro/relatorio_recebimentos.js),
 * o relatório 375 do desktop (FINANCEIRO/forms_relatorio/u_relRecebimentos.pas).
 *   AGRUPAMENTOS  o "Totalizar por" do desktop (+ projeto e projeto/atividade com o módulo de projetos)
 *   campos()      filtro avançado: os campos da listagem de Contas a receber (mesmo apelido ct_receb) mais as datas e
 *                 vínculos que só o relatório filtrava (desconto, caução, cartório, perdido, protesto, conta de desconto,
 *                 região, responsável/cobrador, atividade)
 *   colunas()     colunas do relatório analítico (escolhidas pelo usuário, GET/PUT /grid_preferencia/relatorio_recebimentos)
 * Mantenha os catálogos alinhados com contas_receber_filtros.js ao incluir campos no cadastro do título.
 */

const P = () => bancoEmpresa.prefixo();
const FIN = () => bancoEmpresa.banco('financeiro');
const consultar = (sql, replacements) => db_financeiro.query(sql, { type: QueryTypes.SELECT, replacements });

/*
 * "Totalizar por" (cmbTotalizar do desktop). chave/nome: campos da linha do título (montada pelo controller).
 * rateio: no agrupamento, o título com rateio (ct_rateio) entra dividido pelas linhas do rateio (decisão 9a de 11/12/2026).
 * natural: ordena pela chave (datas). modulo: só aparece com o módulo ativo.
 */
const AGRUPAMENTOS = {
	cliente: { rotulo: 'Cliente', chave: 'cliente', nome: 'cliente_nome', sub: 'cliente_sub' },
	centro_custo: { rotulo: 'Centro de custo', chave: 'centro_custo', nome: 'centro_custo_nome', rateio: true, vazio: '(Sem centro de custo)' },
	conta_desconto: { rotulo: 'Conta de desconto', chave: 'conta_desconto', nome: 'conta_desconto_nome', vazio: '(Sem conta de desconto)', soDescontados: true },
	plano_financeiro: { rotulo: 'Plano financeiro', chave: 'plano_financeiro', nome: 'plano_financeiro_nome', rateio: true, vazio: '(Sem plano financeiro)' },
	tipo_recebimento: { rotulo: 'Tipo de recebimento', chave: 'tipo_recebimento', nome: 'tipo_recebimento_nome', vazio: '(Sem tipo de recebimento)' },
	vendedor: { rotulo: 'Vendedor', chave: 'vendedor', nome: 'vendedor_nome', vazio: '(Sem vendedor)' },
	vencimento: { rotulo: 'Vencimento', chave: 'vencimento', nome: 'vencimento', natural: true, vazio: '(Sem vencimento)', data: true },
	box: { rotulo: 'Box', chave: 'box', nome: 'box', vazio: '(Sem box)' },
	empresa: { rotulo: 'Empresa', chave: 'filial', nome: 'empresa_nome' },
	responsavel: { rotulo: 'Responsável/cobrador', chave: 'responsavel', nome: 'responsavel_nome', vazio: '(Sem responsável)' },
	projeto: { rotulo: 'Projeto', chave: 'projeto', nome: 'projeto_nome', rateio: true, vazio: '(Sem projeto)', modulo: 'projeto' },
	atividade: { rotulo: 'Projeto/atividade', chave: 'atividade_chave', nome: 'atividade_nome', rateio: true, vazio: '(Sem projeto)', modulo: 'projeto' },
	nenhum: { rotulo: 'Nenhum (só o total geral)', chave: null, nome: null },
};

const SITUACOES = {
	recebidos: 'Recebidos',
	pendentes: 'Pendentes',
	perdidos: 'Perdidos',
	caucao: 'Caução',
	cartorio: 'Cartório',
};

const TIPOS_DATA = {
	vencimento: { rotulo: 'Vencimento', coluna: 'ct_receb.VENCIMENTO' },
	recebimento: { rotulo: 'Recebimento', coluna: 'ct_receb.DATA_PGTO' },
	lancamento: { rotulo: 'Lançamento', coluna: 'ct_receb.DATA_LANCAMENTO' },
	competencia: { rotulo: 'Competência', coluna: "STR_TO_DATE(CONCAT('01/', ct_receb.COMPETENCIA), '%d/%m/%Y')", mes: true },
};

/** Filtro avançado: os campos da listagem de Contas a receber mais os que só o relatório do desktop tinha. */
// Plano, centro de custo, projeto e atividade valem para cada parte do rateio (rt.camposPorParte)
function campos() {
	const base = receber.campos();
	return rt.camposPorParte({
		...base,
		data_desconto: { rotulo: 'Data do desconto (carteira)', grupo: 'Datas', tipo: 'data', sql: 'ct_receb.DATA_DESCONTO' },
		data_caucao: { rotulo: 'Data da caução', grupo: 'Datas', tipo: 'data', sql: 'ct_receb.CAUCAO' },
		data_cartorio: { rotulo: 'Data do cartório', grupo: 'Datas', tipo: 'data', sql: 'ct_receb.CARTORIO' },
		data_perdido: { rotulo: 'Data em que foi dado como perdido', grupo: 'Datas', tipo: 'data', sql: 'ct_receb.INADIMPLENCIA' },
		data_protesto: { rotulo: 'Data de envio para protesto', grupo: 'Datas', tipo: 'data', sql: 'ct_receb.DATA_PROTESTO_ENT' },
		conta_desconto: { rotulo: 'Conta de desconto', grupo: 'Situação de cobrança', tipo: 'lista', sql: 'ct_receb.CONTA_DESCONTO', semValor: '(IFNULL(ct_receb.CONTA_DESCONTO, 0) = 0)' },
		get regiao() {
			return {
				rotulo: 'Região do cliente', grupo: 'Cliente', tipo: 'lista',
				sql: `(SELECT MIN(sr.REGIAO) FROM ${P()}_publico.clientes_subregiao cs JOIN ${P()}_publico.subregioes sr ON sr.CODIGO = cs.SUBREGIAO WHERE cs.CLIENTE = ct_receb.CLIENTE)`,
			};
		},
		responsavel: { rotulo: 'Responsável/cobrador', grupo: 'Classificação', tipo: 'lista', sql: 'ct_receb.RESPONSAVEL_ID', semValor: '(IFNULL(ct_receb.RESPONSAVEL_ID, 0) = 0)' },
		atividade: { rotulo: 'Atividade do projeto', grupo: 'Classificação', tipo: 'lista', sql: 'ct_receb.ID_ATIVIDADE', semValor: '(IFNULL(ct_receb.ID_ATIVIDADE, 0) = 0)' },
		valor_multa: { rotulo: 'Multa (gravada)', grupo: 'Valores', tipo: 'numero', unidade: 'R$', sql: 'ct_receb.VALOR_MULTA' },
	}, rt.sqlPartes('ct_receb', 'RECEBER_ID'));
}

/*
 * Colunas do relatório analítico (uma linha por título). Todas vêm da linha montada pelo controller (`dado`).
 * Tipos próprios da tela: titulo (documento/parcela), cliente.
 */
function colunas() {
	return {
		titulo: { rotulo: 'Documento', grupo: 'Título', tipo: 'titulo', fixa: true, padrao: true, dado: 'documento', ordem: 'documento' },
		cliente: { rotulo: 'Cliente', grupo: 'Cliente', tipo: 'cliente', padrao: true, dado: 'cliente_nome', ordem: 'cliente_nome' },
		data_lancamento: { rotulo: 'Lançamento', grupo: 'Datas', tipo: 'data', padrao: true, dado: 'data_lancamento', ordem: 'data_lancamento' },
		vencimento: { rotulo: 'Vencimento', grupo: 'Datas', tipo: 'data', padrao: true, dado: 'vencimento', ordem: 'vencimento' },
		data_pagamento: { rotulo: 'Recebimento', grupo: 'Datas', tipo: 'data', padrao: true, dado: 'data_pagamento', ordem: 'data_pagamento' },
		valor: { rotulo: 'Valor', grupo: 'Valores', tipo: 'moeda', padrao: true, dado: 'valor', ordem: 'valor' },
		desconto: { rotulo: 'Desconto', grupo: 'Valores', tipo: 'moeda', padrao: true, dado: 'desconto', ordem: 'desconto' },
		juros: { rotulo: 'Juros', grupo: 'Valores', tipo: 'moeda', padrao: true, dado: 'juros', ordem: 'juros' },
		multa: { rotulo: 'Multa', grupo: 'Valores', tipo: 'moeda', padrao: true, dado: 'multa', ordem: 'multa' },
		valor_pago: { rotulo: 'Valor recebido', grupo: 'Valores', tipo: 'moeda', padrao: true, dado: 'valor_pago', ordem: 'valor_pago' },
		total_atualizado: { rotulo: 'Total c/ juros e multa', grupo: 'Valores', tipo: 'moeda', padrao: true, dado: 'total_atualizado', ordem: 'total_atualizado' },
		dias_atraso: { rotulo: 'Dias de atraso', grupo: 'Valores', tipo: 'numero', padrao: true, dado: 'dias_atraso', ordem: 'dias_atraso' },
		acrescimo: { rotulo: 'Acréscimo', grupo: 'Valores', tipo: 'moeda', dado: 'acrescimo', ordem: 'acrescimo' },
		situacao: { rotulo: 'Situação', grupo: 'Título', tipo: 'situacao_titulo', dado: 'situacao', ordem: 'situacao' },
		empresa: { rotulo: 'Empresa', grupo: 'Título', tipo: 'texto', dado: 'empresa_nome', ordem: 'filial' },
		parcela: { rotulo: 'Parcela', grupo: 'Título', tipo: 'numero', dado: 'parcela', ordem: 'parcela' },
		tipo_recebimento: { rotulo: 'Tipo de recebimento', grupo: 'Classificação', tipo: 'texto', dado: 'tipo_recebimento_nome', ordem: 'tipo_recebimento_nome' },
		plano_financeiro: { rotulo: 'Plano financeiro', grupo: 'Classificação', tipo: 'texto', dado: 'plano_financeiro_nome', ordem: 'plano_financeiro_nome' },
		centro_custo: { rotulo: 'Centro de custo', grupo: 'Classificação', tipo: 'texto', dado: 'centro_custo_nome', ordem: 'centro_custo_nome' },
		vendedor: { rotulo: 'Vendedor', grupo: 'Classificação', tipo: 'texto', dado: 'vendedor_nome', ordem: 'vendedor_nome' },
		responsavel: { rotulo: 'Responsável/cobrador', grupo: 'Classificação', tipo: 'texto', dado: 'responsavel_nome', ordem: 'responsavel_nome' },
		projeto: { rotulo: 'Projeto/atividade', grupo: 'Classificação', tipo: 'texto', dado: 'atividade_nome', ordem: 'atividade_nome' },
		competencia: { rotulo: 'Competência', grupo: 'Datas', tipo: 'texto', dado: 'competencia', ordem: false },
		data_desconto: { rotulo: 'Descontado em', grupo: 'Situação de cobrança', tipo: 'data', dado: 'data_desconto', ordem: 'data_desconto' },
		conta_desconto: { rotulo: 'Conta de desconto', grupo: 'Situação de cobrança', tipo: 'texto', dado: 'conta_desconto_nome', ordem: 'conta_desconto_nome' },
		data_cartorio: { rotulo: 'Cartório', grupo: 'Situação de cobrança', tipo: 'data', dado: 'data_cartorio', ordem: 'data_cartorio' },
		data_caucao: { rotulo: 'Caução', grupo: 'Situação de cobrança', tipo: 'data', dado: 'data_caucao', ordem: 'data_caucao' },
		data_perdido: { rotulo: 'Perdido', grupo: 'Situação de cobrança', tipo: 'data', dado: 'data_perdido', ordem: 'data_perdido' },
		data_protesto: { rotulo: 'Protesto', grupo: 'Situação de cobrança', tipo: 'data', dado: 'data_protesto', ordem: 'data_protesto' },
		cliente_documento: { rotulo: 'CNPJ/CPF', grupo: 'Cliente', tipo: 'texto', dado: 'cliente_documento', ordem: false },
		cliente_telefone: { rotulo: 'Telefone', grupo: 'Cliente', tipo: 'texto', dado: 'cliente_telefone', ordem: false },
		cliente_email: { rotulo: 'E-mail', grupo: 'Cliente', tipo: 'texto', dado: 'cliente_email', ordem: false },
		cliente_credito: { rotulo: 'Crédito do cliente', grupo: 'Cliente', tipo: 'moeda', dado: 'cliente_credito', ordem: false },
		box: { rotulo: 'Box', grupo: 'Título', tipo: 'texto', dado: 'box', ordem: 'box' },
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

/** GET /relatorio_recebimentos/filtros — campos, operadores, opções das listas e filtros prontos. */
async function catalogo(req, res) {
	try {
		const pub = `${P()}_publico`;
		const [contas, regioes, atividades] = await Promise.all([
			consultar(`SELECT CODIGO valor, TRIM(NOME) texto FROM ${FIN()}.ct_mvto WHERE TRIM(NOME) <> '' ORDER BY NOME`).catch(() => []),
			consultar(`SELECT CODIGO valor, TRIM(NOME) texto FROM ${pub}.regioes WHERE TRIM(NOME) <> '' ORDER BY NOME`).catch(() => []),
			consultar(`SELECT a.ID_ATIVIDADE valor, CONCAT(TRIM(p.DESCRICAO), ' / ', TRIM(a.DESCRICAO)) texto FROM ${pub}.projeto_atividades a
				JOIN ${pub}.projeto p ON p.ID_PROJETO = a.ID_PROJETO WHERE TRIM(a.DESCRICAO) <> '' ORDER BY p.DESCRICAO, a.DESCRICAO`).catch(() => []),
		]);
		// Reaproveita as opções das listas da listagem de Contas a receber
		let listas = { campos: [], atalhos: [] };
		await receber.catalogo(req, { json: (j) => { listas = j; }, status: () => ({ json: () => {} }) });
		const opcoesReceber = Object.fromEntries((listas.campos || []).filter((c) => c.opcoes).map((c) => [c.campo, c.opcoes]));
		const opcoes = { ...opcoesReceber, conta_desconto: contas, regiao: regioes, responsavel: opcoesReceber.vendedor || [], atividade: atividades };
		const lista = catalogoPublico(campos(), await permitido(req))
			.map((c) => (opcoes[c.campo] ? { ...c, opcoes: opcoes[c.campo] } : c))
			.filter((c) => c.tipo !== 'lista' || c.busca || (c.opcoes && c.opcoes.length));
		res.json({ campos: lista, atalhos: listas.atalhos || [] });
	} catch (erro) {
		console.error('Erro ao montar o catálogo de filtros do relatório de recebimentos:', erro);
		res.status(500).json({ message: 'Erro ao carregar os filtros avançados.' });
	}
}

module.exports = { AGRUPAMENTOS, SITUACOES, TIPOS_DATA, campos, colunas, permitido, agrupamentosPublicos, catalogo };
