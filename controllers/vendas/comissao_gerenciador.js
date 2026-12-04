const { QueryTypes } = require('sequelize');
const db_principal = require('../../databases/sq_principal');
const db_financeiro = require('../../databases/sq_financeiro');
const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const filiais = require('../../utils/filiais_usuario');
const bancoEmpresa = require('../../utils/banco_empresa');
const parametrosCliente = require('../../utils/parametros_cliente');
const { compilar, ErroFiltro } = require('../../utils/filtro_avancado');
const colunasGrid = require('../../utils/colunas_grid');
const comissaoBaixa = require('../../services/financeiro/baixa/comissao');
const pagamentos = require('../../services/vendas/comissao_pagamento');
const itensComissao = require('../../services/vendas/comissao_itens');
const itensRegra = require('../../services/vendas/comissao_itens_regra');
const filtros = require('./comissao_gerenciador_filtros');

/*
 * Vendas > Comissões > Gerenciador de comissões (desktop VENDAS/GerencComiss.pas, TForm_GerencComis; decisões em
 * docs/comissoes/decisoes.md). Lista as comissões a pagar (principal.comis_pgto: uma por faturamento × vendedor com
 * TIPO_PGTO_COMIS = F, ou uma por parcela do contas a receber com P), libera/bloqueia à mão, ajusta o valor, gera o
 * pagamento (títulos no contas a pagar) e estorna o pagamento. O motor de cálculo (geradores 344) continua no desktop.
 *
 *   GET  /comissao_gerenciador                 listagem server-side + totais dos filtrados (072.01)
 *                                              itens=1: produtos e serviços de cada comissão (relatório; 072.06 + 072.04)
 *   GET  /comissao_gerenciador/filtros         catálogo do filtro avançado
 *   GET  /comissao_gerenciador/:id/resumo      prévia: faturamento, título a receber, itens da comissão e títulos a pagar
 *   POST /comissao_gerenciador/liberar         { ids } liberação manual, tudo ou nada (072.03 + 072.04)
 *   POST /comissao_gerenciador/bloquear        { ids } bloqueio manual, tudo ou nada (072.03 + 072.04)
 *   POST /comissao_gerenciador/ajustar         { ids, percentual } ou { itens: [{ id, comissao, base? }] } (072.03 + 072.04)
 *   GET  /comissao_gerenciador/pagamento/preparar?ids=   valores iniciais e pendências do "Gerar pagamento"
 *   POST /comissao_gerenciador/pagamento       gera os títulos a pagar de um vendedor (072.03)
 *   GET  /comissao_gerenciador/estorno?ids=|titulos=     o pagamento inteiro que será estornado (títulos e comissões)
 *   POST /comissao_gerenciador/estorno         { ids | titulos, confirmar? } estorna (072.03 + 115.04)
 *   GET  /comissao_gerenciador/titulo_pagar/:ids         comissões pagas pelos títulos a pagar (Pagamentos > Mais ações)
 *   GET  /comissao_gerenciador/contas_receber_vendedor   títulos a receber dos clientes do vendedor pelo CPF (relatório; 072.04 + 102.01)
 *
 * Permissões do desktop (072 - Gerenciador de comissão): .01 acessar, .02 ver outros vendedores (sem ela, só as
 * comissões do próprio usuário), .03 alterar valores (liberar/bloquear, ajustar, gerar e estornar pagamento), .04 dados
 * restritos (série/número, transação, %, comissão e paga; vencimento só do mês corrente; liberar/bloquear), .05 base
 * efetiva, .07 total com desconto nos itens. Visibilidade por empresa: filiais.condicao em tudo (404 fora das liberadas).
 */

const PRI = () => bancoEmpresa.banco('principal');
const PUB = () => bancoEmpresa.banco('publico');
const FIN = () => bancoEmpresa.banco('financeiro');
const consultar = (sql, replacements = {}) => db_principal.query(sql, { replacements, type: QueryTypes.SELECT });
const r2 = (v) => Math.round((Number(v) || 0) * 100) / 100;
const { SQL, FROM } = filtros;

const CAMINHO_072 = 'Cadastros &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Venda e Faturamento &gt; Faturamento &gt; Comissões &gt; 072 - Gerenciador de comissão';
const CAMINHO_115 = 'Cadastros &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Financeiro &gt; Pagamentos &gt; Lançamentos/baixas &gt; 115 - Geral';
const CAMINHO_102 = 'Cadastros &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Financeiro &gt; Recebimentos &gt; Lançamentos/baixas &gt; 102 - Geral';
const PERMISSOES = {
	consultar: ['072.01', 'Acessar (072.01)', 'consultar o gerenciador de comissões', CAMINHO_072],
	outros: ['072.02', 'Alterar vendedor (072.02)', 'ver as comissões de outros vendedores', CAMINHO_072],
	alterar: ['072.03', 'Alterar valores (072.03)', 'alterar comissões (liberar, bloquear, ajustar e gerar ou estornar pagamentos)', CAMINHO_072],
	restritos: ['072.04', 'Visualizar dados restritos (072.04)', 'ver os dados restritos das comissões e liberá-las ou bloqueá-las', CAMINHO_072],
	excluirPagar: ['115.04', 'Excluir (115.04)', 'excluir títulos a pagar (o estorno do pagamento exclui o título)', CAMINHO_115],
	receber: ['102.01', 'Consultar (102.01)', 'consultar o contas a receber (contas a receber do vendedor no relatório de comissões)', CAMINHO_102],
};

const LOG = {
	tabela: 'comis_pgto', entidade: 'Comissão',
	rotulos: {
		liberado: 'Liberada', tipo_lib: 'Tipo de liberação', data_lib: 'Data de liberação', base: 'Base de cálculo', comissao: 'Comissão',
		comissao_paga: 'Comissão paga', data_pgto: 'Pagamento gerado em', titulos_pagar: 'Títulos a pagar',
	},
};
const SIM_NAO = { S: 'Sim', N: 'Não' };
const TIPO_LIB = { A: 'Automática', M: 'Manual' };

async function temPermissao(req, chave) {
	return helper.verificarPermissao(PERMISSOES[chave][0], req.userId);
}
function negar(res, chave) {
	const [, funcao, acao, caminho] = PERMISSOES[chave];
	return res.status(403).json({ message: `Você não tem permissão para ${acao}.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${caminho} &gt; Marcar ${funcao}</small>` });
}
async function exigir(req, res, ...chaves) {
	for (const chave of chaves) {
		if (!(await temPermissao(req, chave))) { negar(res, chave); return false; }
	}
	return true;
}

function responderErro(res, erro, contexto) {
	if (erro instanceof pagamentos.ErroBaixa) return res.status(erro.status).json({ message: erro.message, erros: Array.isArray(erro.detalhes) ? erro.detalhes : [erro.message] });
	if (erro instanceof ErroFiltro) return res.status(422).json({ message: erro.message, erros: [erro.message] });
	// Gatilho de ct_pagar (título em remessa de pagamento ou na alçada): a mensagem do banco vai para a tela
	if (erro && erro.original && erro.original.sqlState === '45000') return res.status(409).json({ message: erro.original.sqlMessage || erro.message });
	console.error(`Gerenciador de comissões (${contexto}):`, erro);
	return res.status(500).json({ message: 'Não foi possível concluir a operação com as comissões agora.' });
}

/** Parâmetros do sistema que a tela lê (colunas que não existirem na base valem o padrão do desktop). */
async function parametros() {
	const colunas = await parametrosCliente.colunasExistentes('parametros', ['TIPO_PGTO_COMIS', 'LIBER_COMIS', 'COMISSAO_POR_FAIXA_DE_VALOR', 'COMIS_ORC']);
	const [p] = colunas.length ? await consultar(`SELECT ${colunas.join(', ')} FROM ${PRI()}.parametros LIMIT 1`) : [{}];
	const v = (c, padrao) => String((p && p[c]) || padrao).trim().toUpperCase();
	return { tipo: v('TIPO_PGTO_COMIS', 'F'), liberacao: v('LIBER_COMIS', 'AF'), faixa: v('COMISSAO_POR_FAIXA_DE_VALOR', 'N') === 'S', sobrePedido: v('COMIS_ORC', 'N') === 'S' };
}

const ids = (v) => [...new Set((Array.isArray(v) ? v : String(v ?? '').split(','))
	.map((x) => Number(helper.verificarDecodificarPk(String(x).trim()))).filter((n) => Number.isInteger(n) && n > 0))];
const dataIso = (v) => (/^\d{4}-\d{2}-\d{2}$/.test(String(v || '')) ? String(v) : '');
function mesCorrente() {
	const d = new Date();
	const p2 = (n) => String(n).padStart(2, '0');
	const fim = new Date(d.getFullYear(), d.getMonth() + 1, 0);
	return [`${d.getFullYear()}-${p2(d.getMonth() + 1)}-01`, `${fim.getFullYear()}-${p2(fim.getMonth() + 1)}-${p2(fim.getDate())}`];
}

/**
 * Vendedor da consulta: sem 072.02, só o próprio usuário (pedir outro responde 403, como o campo travado do desktop);
 * com ela, o informado ou todos (0/vazio).
 */
async function vendedorDaConsulta(req, pedido) {
	const a = await filtros.acessos(req);
	const eu = Number(req.userId) || 0;
	const v = Number(helper.verificarDecodificarPk(pedido)) || 0;
	if (a.outrosVendedores) return { vendedor: v, travado: false };
	if (v && v !== eu) return { negado: true };
	return { vendedor: eu, travado: true };
}

/** Condições comuns a listagem, totais, exportação e ações (filial, vendedor e a linha mínima do desktop). */
async function escopo(req, vendedor) {
	const where = [
		// Como o desktop: base entre -0,01 e 0,01 só aparece se for comissão "filha" (baixa parcial)
		'(((CP.BASE > 0.01 OR CP.BASE < -0.01) AND CP.comis_pgto_pai_id IS NULL) OR CP.comis_pgto_pai_id IS NOT NULL)',
	];
	const repl = {};
	if (vendedor) { where.push('CP.VEND = :vendedor'); repl.vendedor = vendedor; } else where.push('CP.VEND <> 0');
	const condFilial = await filiais.condicao(req, SQL.FILIAL);
	if (condFilial) where.push(condFilial.replace(/^ AND /, ''));
	return { where, repl };
}

/** Condições da listagem a partir da querystring (lança ErroFiltro para o 422). */
async function condicoes(req, q) {
	const a = await filtros.acessos(req);
	const vend = await vendedorDaConsulta(req, q.vendedor);
	if (vend.negado) return { negado: true };
	const { where, repl } = await escopo(req, vend.vendedor);
	const avisos = [];

	if (q.filial !== undefined && q.filial !== '' && Number(q.filial) > 0) {
		if (!(await filiais.liberada(req, q.filial))) return { filialNegada: true };
		where.push(`${SQL.FILIAL} = :filial`); repl.filial = Number(q.filial);
	}
	if (['S', 'N'].includes(q.liberado)) { where.push('CP.LIBERADO = :liberado'); repl.liberado = q.liberado; }
	if (q.pago === 'S') where.push(SQL.PAGA);
	else if (q.pago === 'N') where.push(`NOT ${SQL.PAGA}`);

	// Período pelo tipo de data escolhido
	const DATAS = { cadastro: 'CP.DATA_CADASTRO', vencimento: 'CP.VENCIMENTO', liberacao: 'CP.DATA_LIB', pagamento: 'CP.DATA_PGTO', pagamento_titulo: SQL.PGTO_TITULO };
	const tipoData = DATAS[q.tipo_data] ? q.tipo_data : 'cadastro';
	const ini = dataIso(q.data_inicial);
	const fim = dataIso(q.data_final);
	// Sem dados restritos (como o desktop): vencimento só do mês corrente e sem os períodos de cadastro e de pagamento
	const bloqueadaSemRestritos = !a.restritos && ['cadastro', 'pagamento', 'vencimento'].includes(tipoData);
	if ((ini || fim) && bloqueadaSemRestritos) avisos.push('Sem a permissão de dados restritos (072.04), vale só o vencimento no mês corrente.');
	else {
		if (ini) { where.push(`${DATAS[tipoData]} >= :ini`); repl.ini = ini; }
		if (fim) { where.push(`${DATAS[tipoData]} <= :fim`); repl.fim = fim; }
	}
	if (!a.restritos) {
		const [vi, vf] = mesCorrente();
		where.push('CP.VENCIMENTO BETWEEN :venc_ini AND :venc_fim'); repl.venc_ini = vi; repl.venc_fim = vf;
	}

	const faturamento = String(q.faturamento || '').replace(/\D/g, '');
	if (faturamento && a.restritos) { where.push('N.NUMERO_NF LIKE :faturamento'); repl.faturamento = `%${faturamento}%`; }
	else if (faturamento) avisos.push('Sem a permissão de dados restritos (072.04), o filtro pelo número do faturamento não vale.');
	if (Number(q.parcela) > 0) { where.push('R.PARCELA = :parcela'); repl.parcela = Number(q.parcela); }
	// Atacado/varejo do cliente (opção do relatório, como o desktop RelComiss.pas rdgAtacado)
	if (['A', 'V'].includes(q.atacado_varejo)) { where.push('C.ATAC_VAREJO = :atacado_varejo'); repl.atacado_varejo = q.atacado_varejo; }

	// Busca: número do faturamento (com dados restritos) ou nome/fantasia/código do cliente
	const palavras = String(q.texto || '').trim().split(/\s+/).filter(Boolean).slice(0, 6);
	palavras.forEach((p, i) => {
		repl[`t${i}`] = `%${p.replace(/[\\%_]/g, (c) => '\\' + c)}%`;
		const ou = ['C.NOME LIKE :t' + i, 'C.APELIDO LIKE :t' + i];
		if (/^\d+$/.test(p)) {
			repl[`n${i}`] = Number(p);
			ou.push(`N.CODIGO_CLI_FOR = :n${i}`);
			if (a.restritos) ou.push(`N.NUMERO_NF LIKE :t${i}`);
		}
		where.push(`(${ou.join(' OR ')})`);
	});

	if (q.avancado) {
		const compilado = compilar(q.avancado, filtros.campos(), { permitido: await filtros.permitido(req) });
		if (compilado.sql) { where.push(compilado.sql); Object.assign(repl, compilado.repl); }
	}
	const base = a.baseEfetiva && q.base !== 'venda' ? 'efetiva' : 'venda';
	return { where: where.join(' AND '), repl, avisos, base, vendedor: vend.vendedor, travado: vend.travado, acessos: a };
}

const ORDENACOES = {
	codigo: 'CP.CODIGO', data_cadastro: 'CP.DATA_CADASTRO', faturamento: 'S.NOME {d}, N.NUMERO_NF', vendedor: SQL.VENDEDOR_NOME, parcela: 'R.PARCELA',
	transacao: 'T.TIPO', vencimento: 'CP.VENCIMENTO', comissao: 'CP.COMISSAO', comissao_paga: 'CP.comis_paga', data_pgto: 'CP.DATA_PGTO',
	liberacao: 'CP.LIBERADO {d}, CP.DATA_LIB', empresa: SQL.FILIAL, cliente_fantasia: 'C.APELIDO', cidade: 'C.CIDADE', pedido: 'N.PEDIDO',
	total_produtos: '(N.TOTAL_PRODUTOS - N.DESC_PROD)', total_servicos: '(N.TOTAL_SERVICOS - N.DESC_SERV)', pgto_titulo: SQL.PGTO_TITULO, prazo_medio: 'N.PRAZO_MEDIO',
};
const RESTRITAS = ['faturamento', 'transacao', 'percentual', 'comissao', 'comissao_paga'];

const dataSel = (expr) => `IF(${expr} > '1900-01-01', DATE_FORMAT(${expr}, '%Y-%m-%d'), NULL)`;
const SELECT_LINHA = (base) => `CP.CODIGO AS codigo, CP.VEND AS vendedor, ${SQL.VENDEDOR_NOME} AS vendedor_nome, V.TIPO AS vendedor_tipo,
	${SQL.FILIAL} AS filial, CP.COD_NF AS nota, CP.COD_REC AS titulo_receber, TRIM(S.NOME) AS serie, N.NUMERO_NF AS numero_nf,
	N.CODIGO_CLI_FOR AS cliente, NULLIF(TRIM(C.NOME), '') AS cliente_nome, NULLIF(TRIM(C.APELIDO), '') AS cliente_fantasia,
	NULLIF(CONCAT_WS('-', NULLIF(TRIM(C.CIDADE), ''), NULLIF(TRIM(C.ESTADO), '')), '') AS cidade_uf,
	${dataSel('CP.DATA_CADASTRO')} AS data_cadastro, ${dataSel('CP.VENCIMENTO')} AS vencimento, ${base} AS base, CP.BASE AS base_efetiva, ${SQL.BASE_VENDA} AS base_venda,
	CP.COMISSAO AS comissao, CP.comis_paga AS comissao_paga, ${dataSel('CP.DATA_PGTO')} AS data_pgto, CP.LIBERADO AS liberado, CP.TIPO_LIB AS tipo_lib,
	${dataSel('CP.DATA_LIB')} AS data_lib, ${SQL.TRANSACAO_TIPO} AS transacao_tipo, T.ENT_SAI AS ent_sai, N.PEDIDO AS pedido,
	(N.TOTAL_PRODUTOS - N.DESC_PROD) AS total_produtos, (N.TOTAL_SERVICOS - N.DESC_SERV) AS total_servicos, N.PRAZO_MEDIO AS prazo_medio,
	DATE_FORMAT(${SQL.PGTO_TITULO}, '%Y-%m-%d') AS pgto_titulo, R.PARCELA AS parcela, IFNULL(CP.cartao_mvtos_id, 0) AS cartao,
	IFNULL(CP.comis_pgto_pai_id, 0) AS pai, N.CANCELADA AS cancelada, IF(${SQL.PAGA}, 1, 0) AS paga, IF(${SQL.ORFAO_NOTA}, 1, 0) AS orfa_nota,
	IF(${SQL.ORFAO_TITULO}, 1, 0) AS orfa_titulo`;

/** Linha para a tela: selos, % e o que os dados restritos escondem. */
function formatar(l, { restritos, parcelas }) {
	const base = Number(l.base) || 0;
	const comissao = Number(l.comissao) || 0;
	const paga = Number(l.paga) === 1;
	const liberada = l.liberado === 'S';
	const orfaNota = Number(l.orfa_nota) === 1;
	const linha = {
		...l,
		base: r2(base), base_efetiva: undefined, comissao: r2(comissao), comissao_paga: r2(l.comissao_paga),
		percentual: Math.round(base !== 0 ? (comissao * 100 / base) * 100 : 0) / 100,
		total_produtos: r2(l.total_produtos), total_servicos: r2(l.total_servicos), prazo_medio: l.prazo_medio === null ? null : Number(l.prazo_medio),
		parcela_texto: Number(l.titulo_receber) > 0 && l.parcela !== null ? `${l.parcela}/${parcelas.get(Number(l.nota)) || l.parcela}` : '',
		tipo_lib_texto: liberada ? TIPO_LIB[l.tipo_lib] || '' : '',
		selos: {
			liberada, bloqueada: !liberada, paga, devolucao: l.ent_sai === 'E' || comissao < 0, cancelada: l.cancelada === 'S',
			faturamento_excluido: orfaNota, titulo_excluido: Number(l.orfa_titulo) === 1,
		},
		// Só a comissão liberada, sem pagamento e com o faturamento existente pode ser marcada para gerar pagamento
		selecionavel: liberada && !paga && !orfaNota,
	};
	delete linha.base_efetiva; delete linha.base_venda; delete linha.paga; delete linha.orfa_nota; delete linha.orfa_titulo; delete linha.ent_sai;
	if (!restritos) Object.assign(linha, { serie: null, numero_nf: null, transacao_tipo: null, percentual: null, comissao: null, comissao_paga: null });
	return linha;
}

/** Total de parcelas a receber de cada nota (coluna Parcela "n/total", como o desktop). */
async function parcelasDasNotas(linhas) {
	const notas = [...new Set(linhas.filter((l) => Number(l.titulo_receber) > 0).map((l) => Number(l.nota)))];
	if (!notas.length) return new Map();
	const r = await consultar(`SELECT CHAVE_MVTO AS nota, COUNT(*) AS qtd FROM ${FIN()}.ct_receb WHERE CHAVE_MVTO IN (:notas) GROUP BY CHAVE_MVTO`, { notas });
	return new Map(r.map((x) => [Number(x.nota), Number(x.qtd)]));
}

/** Totais dos filtrados (Totaliza do desktop): base só das linhas com comissão, uma vez por nota/parcela no modo venda. */
async function totais(cond) {
	const exprBase = cond.base === 'efetiva' ? SQL.BASE_EFETIVA : SQL.BASE_VENDA;
	const [soma] = await consultar(`SELECT COUNT(*) AS total, IFNULL(SUM(CP.COMISSAO), 0) AS comissao, IFNULL(SUM(CP.comis_paga), 0) AS paga,
		IFNULL(SUM(IF(CP.COMISSAO <> 0, ${SQL.BASE_EFETIVA}, 0)), 0) AS base_efetiva ${FROM()} WHERE ${cond.where}`, cond.repl);
	let base = Number(soma.base_efetiva);
	if (cond.base === 'venda') {
		const [b] = await consultar(`SELECT IFNULL(SUM(x.b), 0) AS base FROM (SELECT MAX(${exprBase}) AS b ${FROM()} WHERE ${cond.where} AND CP.COMISSAO <> 0
			GROUP BY CP.COD_NF, CP.COD_REC) x`, cond.repl);
		base = Number(b.base);
	}
	const comissao = r2(soma.comissao);
	return {
		quantidade: Number(soma.total), base: r2(base), comissao, paga: r2(soma.paga),
		percentual: base !== 0 ? Math.round((comissao * 100 / base) * 100) / 100 : 0,
	};
}

/** GET /comissao_gerenciador */
module.exports.index = async function (req, res) {
	if (!(await exigir(req, res, 'consultar'))) return;
	try {
		const q = req.query;
		const cond = await condicoes(req, q);
		if (cond.negado) return negar(res, 'outros');
		if (cond.filialNegada) return res.status(403).json({ message: 'Esta empresa não está liberada para você.' });
		const restritos = cond.acessos.restritos;

		if (q.somente_total === '1') {
			const [c] = await consultar(`SELECT COUNT(*) AS total ${FROM()} WHERE ${cond.where}`, cond.repl);
			return res.json({ total: Number(c.total) });
		}
		const soma = await totais(cond);
		const catalogo = filtros.colunas();
		const permitido = await filtros.permitido(req);
		const pedidas = q.colunas ? colunasGrid.colunasValidas(catalogo, q.colunas, permitido) : colunasGrid.colunasPadrao(catalogo, permitido);
		const extras = pedidas.filter((c) => catalogo[c].sql);
		const exprBase = cond.base === 'efetiva' ? SQL.BASE_EFETIVA : SQL.BASE_VENDA;

		let ordem = 'CP.DATA_CADASTRO, S.NOME, N.NUMERO_NF, CP.COD_REC, CP.CODIGO';
		try {
			const pedida = JSON.parse(q.ordem || '[]')[0];
			const d = pedida && String(pedida.ordem).toLowerCase() === 'desc' ? 'DESC' : 'ASC';
			const campo = pedida && pedida.campo;
			if (campo && (restritos || !RESTRITAS.includes(campo))) {
				if (campo === 'base') ordem = `${exprBase} ${d}, CP.CODIGO ${d}`;
				else if (campo === 'percentual') ordem = `${SQL.PERCENTUAL(exprBase)} ${d}, CP.CODIGO ${d}`;
				else if (ORDENACOES[campo]) ordem = `${ORDENACOES[campo].replace('{d}', d)} ${d}, CP.CODIGO ${d}`;
				else if (extras.includes(campo)) ordem = `col_${campo} ${d}, CP.CODIGO ${d}`;
			}
		} catch (e) { /* ordem inválida: a padrão */ }
		const limit = q.limit === undefined ? 100 : parseInt(q.limit, 10);
		const pagina = limit > 0 ? `LIMIT ${limit} OFFSET ${Math.max(parseInt(q.offset, 10) || 0, 0)}` : '';

		const linhas = await consultar(`SELECT ${SELECT_LINHA(exprBase)} ${colunasGrid.selectExtra(catalogo, extras)}
			${FROM()} WHERE ${cond.where} ORDER BY ${ordem} ${pagina}`, cond.repl);
		const parcelas = await parcelasDasNotas(linhas);
		const p = await parametros();
		// itens=1 (relatório em PDF): os produtos e serviços de cada comissão, só com 072.06 e os dados restritos (072.04)
		const comItens = q.itens === '1' && restritos && cond.acessos.itensRelatorio;
		const itens = comItens ? await itensDasComissoes(linhas, cond.acessos) : null;
		// regra=1 ("Exibir regra" do relatório): a regra de comissão que o motor aplica hoje em cada item
		if (itens && q.regra === '1') await itensRegra.regrasParaRelatorio(null, linhas, itens);
		res.json({
			total: soma.quantidade,
			data: linhas.map((l) => ({ ...formatar(l, { restritos, parcelas }), ...(itens ? { itens: itens.get(Number(l.codigo)) || [] } : {}) })),
			itens: !!comItens, itens_total_visivel: !!(comItens && cond.acessos.totalDesconto), itens_regra: !!(itens && q.regra === '1'),
			totais: restritos ? soma : { quantidade: soma.quantidade, base: soma.base, comissao: null, paga: null, percentual: null },
			base_exibida: cond.base, vendedor: cond.vendedor, vendedor_travado: cond.travado, restritos,
			tipo_pgto_comis: p.tipo, liberacao: p.liberacao,
			// COMISSAO_POR_FAIXA_DE_VALOR = S: os valores dependem de rodar o Gerador de comissões no desktop (aviso do desktop ao filtrar)
			aviso_faixa: p.faixa ? 'A comissão é calculada por faixa de valores: rode o Gerador de comissões (MaestriaTech desktop) antes de conferir, porque os valores podem estar desatualizados.' : null,
			avisos: cond.avisos,
		});
	} catch (erro) {
		return responderErro(res, erro, 'listagem');
	}
};

module.exports.filtros = (req, res) => filtros.catalogo(req, res);

/**
 * Comissões pelo CODIGO dentro do que o usuário enxerga (empresa liberada e, sem 072.02, só as dele). Devolve
 * { linhas, faltando } — o que faltar responde 404 em quem chama.
 */
async function visiveis(req, lista) {
	if (!lista.length) return { linhas: [], faltando: [] };
	const a = await filtros.acessos(req);
	const { where, repl } = await escopo(req, a.outrosVendedores ? 0 : Number(req.userId) || 0);
	// A linha mínima do desktop (base > 0,01) não vale aqui: o código veio da tela
	where.shift();
	const linhas = await consultar(`SELECT ${SELECT_LINHA(SQL.BASE_EFETIVA)} ${FROM()} WHERE CP.CODIGO IN (:lista) AND ${where.join(' AND ')}`, { ...repl, lista });
	const achados = new Set(linhas.map((l) => Number(l.codigo)));
	return { linhas, faltando: lista.filter((c) => !achados.has(c)) };
}
const naoEncontradas = (res, faltando) => res.status(404).json({ message: `Comissão(ões) não encontrada(s): ${faltando.join(', ')}. Nada foi gravado.`, erros: faltando });

/** Como a comissão aparece no log de auditoria (valores em R$ e datas dd/mm/aaaa, como na tela). */
const { reaisLog, dataLog } = pagamentos;
const paraLog = (l, titulos) => l && ({
	liberado: SIM_NAO[l.liberado] || l.liberado, tipo_lib: TIPO_LIB[l.tipo_lib] || l.tipo_lib, data_lib: dataLog(l.data_lib),
	base: reaisLog(l.base_efetiva !== undefined ? l.base_efetiva : l.base), comissao: reaisLog(l.comissao), comissao_paga: reaisLog(l.comissao_paga),
	data_pgto: dataLog(l.data_pgto), ...(titulos !== undefined ? { titulos_pagar: titulos } : {}),
});
const descricaoLog = (l) => `vendedor ${l.vendedor}, faturamento ${l.numero_nf || l.nota}${Number(l.titulo_receber) > 0 ? `, título ${l.titulo_receber}` : ''}`;

/** Log 'A' de cada comissão (antes × depois relido); `titulos`: { antes, depois } dos títulos a pagar ligados. */
async function registrarComissoes(req, antes, { titulos } = {}) {
	const depois = await visiveisPorCodigo(antes.map((l) => Number(l.codigo)));
	for (const l of antes) {
		await auditoria.registrar(req, {
			...LOG, registroId: l.codigo, acao: 'A', descricao: descricaoLog(l),
			antes: paraLog(l, titulos ? titulos.antes : undefined), depois: paraLog(depois.get(Number(l.codigo)), titulos ? titulos.depois : undefined),
		});
	}
}
async function visiveisPorCodigo(lista) {
	if (!lista.length) return new Map();
	const linhas = await consultar(`SELECT ${SELECT_LINHA(SQL.BASE_EFETIVA)} ${FROM()} WHERE CP.CODIGO IN (:lista)`, { lista });
	return new Map(linhas.map((l) => [Number(l.codigo), l]));
}

/** POST /comissao_gerenciador/liberar e /bloquear { ids } */
async function liberarOuBloquear(req, res, liberar) {
	if (!(await exigir(req, res, 'consultar', 'alterar', 'restritos'))) return;
	try {
		const lista = ids((req.body || {}).ids);
		if (!lista.length) return res.status(422).json({ message: 'Escolha as comissões.', erros: ['Escolha as comissões.'] });
		const { linhas, faltando } = await visiveis(req, lista);
		if (faltando.length) return naoEncontradas(res, faltando);
		const mudadas = await db_financeiro.transaction((t) => comissaoBaixa.liberarManual(t, lista, { liberar }));
		await registrarComissoes(req, linhas.filter((l) => mudadas.includes(Number(l.codigo))));
		res.json({ message: mudadas.length ? `${mudadas.length} comissão(ões) ${liberar ? 'liberada(s)' : 'bloqueada(s)'}.` : `As comissões já estavam ${liberar ? 'liberadas' : 'bloqueadas'}.`, alteradas: mudadas });
	} catch (erro) {
		return responderErro(res, erro, liberar ? 'liberar' : 'bloquear');
	}
}
module.exports.liberar = (req, res) => liberarOuBloquear(req, res, true);
module.exports.bloquear = (req, res) => liberarOuBloquear(req, res, false);

const numero = (v) => {
	if (v === null || v === undefined || v === '') return null;
	const t = String(v).trim();
	const n = typeof v === 'number' ? v : Number(t.includes(',') ? t.replace(/\./g, '').replace(',', '.') : t);
	return Number.isFinite(n) ? n : null;
};

/** POST /comissao_gerenciador/ajustar — { ids, percentual } (sobre a base efetiva) ou { itens: [{ id, comissao, base? }] } */
module.exports.ajustar = async function (req, res) {
	if (!(await exigir(req, res, 'consultar', 'alterar', 'restritos'))) return;
	try {
		const corpo = req.body || {};
		const erros = [];
		let itens = [];
		if (Array.isArray(corpo.itens) && corpo.itens.length) {
			itens = corpo.itens.map((i) => ({ id: ids([i.id])[0], comissao: numero(i.comissao), base: i.base === undefined ? undefined : numero(i.base) }));
			itens.forEach((i, n) => {
				if (!i.id) erros.push(`Linha ${n + 1}: comissão não informada.`);
				if (i.comissao === null || Math.abs(i.comissao) > 1e9) erros.push(`Linha ${n + 1}: informe o valor da comissão.`);
				if (i.base === null || (i.base !== undefined && Math.abs(i.base) > 1e10)) erros.push(`Linha ${n + 1}: base de cálculo inválida.`);
			});
		} else {
			const lista = ids(corpo.ids);
			const percentual = numero(corpo.percentual);
			if (!lista.length) erros.push('Escolha as comissões.');
			if (percentual === null || percentual < 0 || percentual > 100) erros.push('Informe o % da comissão (de 0 a 100).');
			itens = lista.map((id) => ({ id, percentual }));
		}
		if (erros.length) return res.status(422).json({ message: `Corrija:<br>- ${erros.join('<br>- ')}`, erros });
		const lista = itens.map((i) => i.id);
		const { linhas, faltando } = await visiveis(req, lista);
		if (faltando.length) return naoEncontradas(res, faltando);
		const porId = new Map(linhas.map((l) => [Number(l.codigo), l]));
		// "Aplicar %": comissão = base efetiva × % (devolução com base negativa fica negativa)
		const finais = itens.map((i) => (i.percentual !== undefined ? { id: i.id, comissao: r2(Number(porId.get(i.id).base) * i.percentual / 100) } : i));
		await db_financeiro.transaction((t) => comissaoBaixa.ajustarValores(t, finais));
		await registrarComissoes(req, linhas);
		res.json({ message: `${finais.length} comissão(ões) ajustada(s).`, alteradas: lista });
	} catch (erro) {
		return responderErro(res, erro, 'ajustar');
	}
};

// ---------- prévia ----------

/*
 * Itens que formaram cada comissão, para a prévia e para o relatório em PDF e a planilha (072.06). Faturamento:
 * comis_ger ligado ao item da nota por CHAVE_MVTO = COD_NF e ITEM (CHAVE é o código do produto/serviço, como no desktop);
 * comissão por parcela: os itens do título a receber quando a geração os separou por título, senão os da nota inteira.
 * Origem pedido (itens da nota com COD_PED > 0): os itens do pedido (comis_gerorca) que a nota copiou. O total do item só
 * com 072.07. Devolve Map(codigo da comissão -> itens).
 */
const LIMITE_ITENS = 500;
const SQL_ITENS_NOTA = () => `SELECT CG.COD_NF AS nota, CG.VEND AS vendedor, IFNULL(CG.CONTA_RECEBER_ID, 0) AS titulo, CG.COD_PED AS pedido, CG.ITEM AS item, CG.TIPO AS tipo,
		CG.CHAVE AS chave, CG.BASE AS base, CG.COMISSAO AS comissao, CG.CODIGO AS codigo,
		COALESCE(TRIM(CPR.DESCRICAO), TRIM(CS.APLICACAO)) AS descricao, COALESCE(MP.QUANTIDADE, MS.QUANTIDADE) AS quantidade,
		COALESCE(MP.VALOR_UNITARIO, MS.VALOR_UNITARIO) AS unitario, COALESCE(MP.VALOR_DESCONTO, MS.VALOR_DESCONTO) AS desconto
	FROM ${PRI()}.comis_ger CG
	LEFT JOIN ${PRI()}.mvto_produtos MP ON CG.TIPO = 'P' AND MP.CHAVE_MVTO = CG.COD_NF AND MP.ITEM = CG.ITEM AND MP.TIPO = 'F'
	LEFT JOIN ${PUB()}.cad_prod CPR ON CG.TIPO = 'P' AND CPR.CODIGO = CG.CHAVE
	LEFT JOIN ${PRI()}.mvto_servicos MS ON CG.TIPO = 'S' AND MS.CHAVE_MVTO = CG.COD_NF AND MS.ITEM = CG.ITEM
	LEFT JOIN ${PUB()}.cad_serv CS ON CG.TIPO = 'S' AND CS.CODIGO = CG.CHAVE
	WHERE CG.COD_NF IN (:notas) AND CG.VEND IN (:vendedores) AND CG.TIPO IN ('P', 'S') ORDER BY CG.COD_NF, CG.VEND, CG.TIPO, CG.ITEM, CG.CODIGO`;
const SQL_ITENS_PEDIDO = () => `SELECT G.COD_PED AS pedido, G.VEND AS vendedor, G.ITEM AS item, G.TIPO AS tipo, G.CHAVE AS chave, G.BASE AS base, G.COMISSAO AS comissao,
		G.CODIGO AS codigo, COALESCE(TRIM(CPR.DESCRICAO), TRIM(CS.APLICACAO)) AS descricao, COALESCE(PO.QUANTIDADE, SO.QUANTIDADE) AS quantidade,
		COALESCE(PO.UNITARIO, SO.UNITARIO) AS unitario, COALESCE(PO.DESCONTO, SO.DESCONTO) AS desconto
	FROM ${PRI()}.comis_gerorca G
	LEFT JOIN ${PRI()}.pro_orca PO ON G.TIPO = 'P' AND PO.ORCAMENTO = G.COD_PED AND PO.SEQUENCIA = G.ITEM
	LEFT JOIN ${PUB()}.cad_prod CPR ON G.TIPO = 'P' AND CPR.CODIGO = G.CHAVE
	LEFT JOIN ${PRI()}.ser_orca SO ON G.TIPO = 'S' AND SO.ORCAMENTO = G.COD_PED AND SO.SEQUENCIA = G.ITEM
	LEFT JOIN ${PUB()}.cad_serv CS ON G.TIPO = 'S' AND CS.CODIGO = G.CHAVE
	WHERE G.COD_PED IN (:pedidos) AND G.VEND IN (:vendedores) AND G.TIPO IN ('P', 'S') ORDER BY G.COD_PED, G.TIPO, G.ITEM, G.CODIGO`;

async function itensDasComissoes(linhas, a) {
	const porComissao = new Map();
	const { bruto } = await itensComissao.parametros(null).catch(() => ({ bruto: false }));
	const notas = [...new Set(linhas.map((l) => Number(l.nota)).filter((n) => n > 0))];
	const vendedores = [...new Set(linhas.map((l) => Number(l.vendedor)))];
	const registros = [];
	for (let i = 0; i < notas.length; i += 500) {
		registros.push(...await consultar(SQL_ITENS_NOTA(), { notas: notas.slice(i, i + 500), vendedores }).catch(() => []));
	}
	const pedidos = [...new Set(registros.filter((r) => Number(r.pedido) > 0).map((r) => Number(r.pedido)))];
	const doPedido = [];
	for (let i = 0; i < pedidos.length; i += 500) {
		doPedido.push(...await consultar(SQL_ITENS_PEDIDO(), { pedidos: pedidos.slice(i, i + 500), vendedores }).catch(() => []));
	}
	const grupos = new Map();
	for (const r of registros) {
		const chave = `${Number(r.nota)}-${Number(r.vendedor)}`;
		if (!grupos.has(chave)) grupos.set(chave, []);
		grupos.get(chave).push(r);
	}
	for (const l of linhas) {
		const doFaturamento = grupos.get(`${Number(l.nota)}-${Number(l.vendedor)}`) || [];
		let itens;
		if (doFaturamento.some((r) => Number(r.pedido) > 0)) {
			const chaves = new Set(doFaturamento.map((r) => `${Number(r.pedido)}-${r.tipo}-${Number(r.item)}`));
			itens = itensComissao.agrupar(doPedido.filter((g) => Number(g.vendedor) === Number(l.vendedor) && chaves.has(`${Number(g.pedido)}-${g.tipo}-${Number(g.item)}`)), { pedido: true, bruto });
		} else {
			const doTitulo = Number(l.titulo_receber) > 0 ? doFaturamento.filter((r) => Number(r.titulo) === Number(l.titulo_receber)) : [];
			itens = itensComissao.agrupar(doTitulo.length ? doTitulo : doFaturamento, { bruto });
		}
		porComissao.set(Number(l.codigo), itens.slice(0, LIMITE_ITENS).map((i) => ({
			tipo: i.tipo_texto, item: i.codigo, sequencia: i.item, pedido: i.pedido || null, descricao: i.descricao,
			quantidade: i.quantidade, total: a.totalDesconto && i.total !== null ? r2(i.total) : null,
			base: r2(i.base), comissao: r2(i.comissao), percentual: i.percentual,
		})));
	}
	return porComissao;
}

/** GET /comissao_gerenciador/:id/resumo */
module.exports.resumo = async function (req, res) {
	if (!(await exigir(req, res, 'consultar'))) return;
	try {
		const id = ids([req.params.id])[0];
		const a = await filtros.acessos(req);
		const { linhas } = await visiveis(req, id ? [id] : []);
		if (!linhas.length) return res.status(404).json({ message: 'Comissão não encontrada.' });
		const l = linhas[0];
		const p = await parametros();
		const parcelas = await parcelasDasNotas(linhas);
		// Base como na listagem: a efetiva só com 072.05 (senão, venda/parcela)
		const linha = { ...formatar({ ...l, base: a.baseEfetiva ? l.base_efetiva : l.base_venda }, { restritos: a.restritos, parcelas }), base_exibida: a.baseEfetiva ? 'efetiva' : 'venda' };
		// Nome da empresa como no filtro da tela (parâmetro EXIBIR_NOME_FILIAL)
		const [empresa] = Number(linha.filial) ? await filtros.empresasComNome(linha.filial).catch(() => []) : [];
		linha.filial_nome = empresa ? empresa.texto : null;
		const bloqueio = (perm) => ({ bloqueado: `Sem a permissão "${PERMISSOES[perm][1]}". Caminho: ${PERMISSOES[perm][3]}` });

		// Faturamento
		const [nota] = Number(l.orfa_nota) ? [null] : await consultar(`SELECT N.CODIGO AS codigo, N.NUMERO_NF AS numero, TRIM(S.NOME) AS serie, N.FILIAL AS filial,
			${dataSel('N.DATA_EMISSAO')} AS emissao, N.TOTAL_NF AS total, N.PEDIDO AS pedido, N.CANCELADA AS cancelada, T.NOME AS transacao
			FROM ${PRI()}.cad_nf N LEFT JOIN ${PRI()}.series S ON S.CODIGO = N.SERIE LEFT JOIN ${PRI()}.transacoes T ON T.CODIGO = N.TRANSACAO AND T.FILIAL = N.FILIAL
			WHERE N.CODIGO = :nota`, { nota: l.nota });
		const faturamento = !nota ? { excluido: true, codigo: Number(l.nota) } : a.restritos ? { ...nota, total: r2(nota.total) } : bloqueio('restritos');

		// Título a receber (por parcela)
		let tituloReceber = null;
		if (Number(l.titulo_receber) > 0) {
			// baixas-somente-leitura: só a situação do título para a prévia
			const [r] = await consultar(`SELECT R.CODIGO AS codigo, R.DOCUMENTO AS documento, R.PARCELA AS parcela, R.VALOR AS valor, R.VALOR_PAGO AS valor_pago,
				${dataSel('R.VENCIMENTO')} AS vencimento, ${dataSel('R.DATA_PGTO')} AS data_pagamento FROM ${FIN()}.ct_receb R WHERE R.CODIGO = :c`, { c: l.titulo_receber });
			tituloReceber = r ? { ...r, valor: r2(r.valor), valor_pago: r2(r.valor_pago), situacao: r.data_pagamento ? 'recebido' : 'em aberto' } : { excluido: true, codigo: Number(l.titulo_receber) };
		}

		// Itens da comissão (comis_ger: produto/serviço do faturamento; comis_gerorca quando a comissão é sobre o pedido)
		const itens = a.restritos ? ((await itensDasComissoes([l], a)).get(Number(l.codigo)) || []) : [];

		// Títulos a pagar do pagamento desta comissão (contas_comis)
		const pag = await pagamentos.pagamento(null, { comissoes: [l.codigo] });
		const titulos = await pagamentos.lerTitulos(null, pag.titulos);

		res.json({
			comissao: linha, faturamento, titulo_receber: tituloReceber,
			// Origem pela linha: itens copiados de pedido (COD_PED > 0) ou do faturamento
			itens: a.restritos ? { origem: itens.some((i) => i.pedido) ? 'pedido' : 'faturamento', lista: itens, total_visivel: a.totalDesconto } : bloqueio('restritos'),
			titulos_pagar: titulos.map((t) => ({ ...t, valor: r2(t.valor) })),
			tipo_pgto_comis: p.tipo,
		});
	} catch (erro) {
		return responderErro(res, erro, 'resumo');
	}
};

// ---------- comissões por item ----------

/** Como a análise vai para a tela (sem as linhas internas; total do item só com 072.07). */
function analiseParaTela(x, a) {
	const item = (i) => ({
		chave: i.chave, tipo: i.tipo, tipo_texto: i.tipo_texto, sequencia: i.item, pedido: i.pedido || null, codigo: i.codigo, descricao: i.descricao,
		quantidade: i.quantidade, total: a.totalDesconto ? i.total : null, base: r2(Math.abs(i.base)), comissao: r2(Math.abs(i.comissao)),
		percentual: Math.abs(i.percentual), linhas: i.linhas.length,
	});
	const alvo = (c) => ({
		codigo: Number(c.codigo), nota: Number(c.nota), faturamento: itensComissao.textoNota(c), parcela: c.parcela ?? null, titulo_receber: Number(c.titulo) || 0,
		base: r2(c.base), comissao: r2(c.comissao), paga: Number(c.paga) === 1,
		// Itens da nota inteira com várias parcelas: a comissão desta é refeita na proporção da base (sem as pagas)
		redistribui: ((x.planos && x.planos.get(Number(c.nota))) || {}).plano === 'proporcional',
	});
	return {
		codigo: x.codigo, origem: x.origem, modo: x.modo, editavel: x.editavel, motivo: x.motivo, pedidos: x.pedidos, devolucao: x.sinal < 0,
		limitar: x.limitar, limites: { produtos: x.limites.P, servicos: x.limites.S }, total_visivel: a.totalDesconto,
		produtos: x.itens.filter((i) => i.tipo === 'P').map(item), servicos: x.itens.filter((i) => i.tipo === 'S').map(item),
		// Comissões a pagar que a gravação muda (a da linha e, sobre pedido ou por parcela, as outras); a tela manda de volta em "confirmar"
		alvos: x.alvos.map(alvo), outras_notas: x.notas.filter((n) => n !== x.nota).length,
		// Parcelas com o pagamento gerado que ficam como estão (a alteração vai para as outras parcelas da nota)
		mantidas: (x.mantidas || []).map(alvo),
		diferenca: x.diferenca,
	};
}

async function comissaoDaTela(req, res) {
	const id = ids([req.params.id])[0];
	const { linhas } = await visiveis(req, id ? [id] : []);
	if (!linhas.length) { res.status(404).json({ message: 'Comissão não encontrada.' }); return null; }
	if (Number(linhas[0].orfa_nota) === 1) { res.status(409).json({ message: 'O faturamento desta comissão foi excluído: não há itens para editar.' }); return null; }
	return linhas[0];
}

/** GET /comissao_gerenciador/:id/itens — comissões por item (abas produtos e serviços), limites e o que a gravação muda. */
module.exports.itens = async function (req, res) {
	if (!(await exigir(req, res, 'consultar', 'restritos'))) return;
	try {
		const linha = await comissaoDaTela(req, res);
		if (!linha) return;
		const a = await filtros.acessos(req);
		const x = await itensComissao.analisar(null, linha);
		res.json({ ...analiseParaTela(x, a), pode_alterar: await temPermissao(req, 'alterar') });
	} catch (erro) {
		return responderErro(res, erro, 'itens da comissão');
	}
};

/** A proposta do "Recalcular pela regra" como vai para a tela (sem os mapas internos). */
function propostaParaTela(prop) {
	const soma = (lista, campo, lado) => r2(lista.reduce((s, i) => s + i[lado][campo], 0));
	const totais = (tipo) => {
		const l = prop.itens.filter((i) => i.tipo === tipo);
		return { base_antes: soma(l, 'base', 'antes'), base_depois: soma(l, 'base', 'depois'), comissao_antes: soma(l, 'comissao', 'antes'), comissao_depois: soma(l, 'comissao', 'depois') };
	};
	return {
		aplicavel: prop.aplicavel, motivo: prop.motivo, avisos: prop.avisos, itens: prop.itens,
		totais: { produtos: totais('P'), servicos: totais('S') }, muda: prop.itens.some((i) => i.mudou),
	};
}

/**
 * GET /comissao_gerenciador/:id/itens/regra — "Recalcular pela regra": por item, a regra de hoje, a base, o % e a
 * comissão antes e depois (motor de cálculo, como o Gerador de comissões). Só calcula; a gravação é o PUT /:id/itens
 * com regra = true. Exige 072.01 e 072.04.
 */
module.exports.itensRegra = async function (req, res) {
	if (!(await exigir(req, res, 'consultar', 'restritos'))) return;
	try {
		const linha = await comissaoDaTela(req, res);
		if (!linha) return;
		const a = await filtros.acessos(req);
		const x = await itensComissao.analisar(null, linha);
		const prop = await itensRegra.propor(null, x);
		const erros = prop.aplicavel ? itensRegra.validar(x, prop) : [];
		// outras_afetadas: comissões de outras notas ou parcelas que a gravação pela regra de fato muda (vazia quando nada muda)
		const outras = prop.aplicavel ? itensRegra.alvosAfetados(x, prop) : [];
		res.json({ ...analiseParaTela(x, a), recalculo: { ...propostaParaTela(prop), erros, outras_afetadas: outras }, pode_alterar: await temPermissao(req, 'alterar') });
	} catch (erro) {
		return responderErro(res, erro, 'recalcular itens pela regra');
	}
};

/**
 * PUT /comissao_gerenciador/:id/itens — { itens: [{ chave, comissao | percentual }], confirmar: [códigos das comissões
 * mostradas], confirmar_diferenca } grava os itens e a soma nas comissões a pagar, numa transação.
 */
module.exports.gravarItens = async function (req, res) {
	if (!(await exigir(req, res, 'consultar', 'alterar', 'restritos'))) return;
	try {
		const linha = await comissaoDaTela(req, res);
		if (!linha) return;
		const corpo = req.body || {};
		const pelaRegra = corpo.regra === true;
		if (!pelaRegra && (!Array.isArray(corpo.itens) || !corpo.itens.length)) return res.status(422).json({ message: 'Informe os itens.', erros: ['Nenhum item informado.'] });
		const antesLinhas = new Map();
		const resultado = await db_financeiro.transaction(async (t) => {
			const x = await itensComissao.analisar(t, linha, { travar: true });
			if (!x.editavel) throw new pagamentos.ErroBaixa(x.pagas.length ? 409 : 422, x.motivo);
			// A tela confirmou exatamente estas comissões (sobre pedido: as das outras notas também)
			const esperadas = x.alvos.map((c) => Number(c.codigo)).sort((p, q) => p - q).join(',');
			const confirmadas = ids(corpo.confirmar).sort((p, q) => p - q).join(',');
			if (confirmadas !== esperadas) {
				throw new pagamentos.ErroBaixa(409, 'As comissões que a alteração muda não são mais as mostradas na tela (outra nota ou comissão entrou ou saiu). Nada foi gravado; abra os itens de novo.');
			}
			if (x.diferenca && corpo.confirmar_diferenca !== true) {
				throw new pagamentos.ErroBaixa(409, `A comissão de hoje (${reaisLog(x.diferenca.comissao_atual)}) é diferente da soma dos itens (${reaisLog(x.diferenca.soma_itens)}): confirme que ela passa a ser a soma dos itens.`);
			}
			let novos;
			let proposta = null;
			if (pelaRegra) {
				// Recalcular pela regra: o servidor calcula de novo (na transação) e confere com o que a tela mostrou
				proposta = await itensRegra.propor(t, x);
				if (!proposta.aplicavel) throw new pagamentos.ErroBaixa(422, proposta.motivo);
				if (!itensRegra.conferirEsperado(proposta, corpo.esperado)) {
					throw new pagamentos.ErroBaixa(409, 'O cálculo pela regra mudou desde que a tela foi aberta (regra, cadastro ou itens alterados). Nada foi gravado; recalcule de novo.');
				}
				const erros = itensRegra.validar(x, proposta);
				if (erros.length) throw new pagamentos.ErroBaixa(422, `O cálculo pela regra passa dos limites:<br>- ${erros.join('<br>- ')}`, erros);
				novos = proposta.novos;
			} else {
				const v = itensComissao.validar(x, corpo.itens);
				if (v.erros.length) throw new pagamentos.ErroBaixa(422, `Corrija:<br>- ${v.erros.join('<br>- ')}`, v.erros);
				novos = v.novos;
			}
			for (const c of x.alvos) antesLinhas.set(Number(c.codigo), c);
			const g = await itensComissao.gravar(t, x, novos);
			return { ...g, analise: x, proposta };
		});
		// Log: cada comissão a pagar alterada; na da linha, os itens que mudaram
		const codigos = [...antesLinhas.keys()];
		const depois = await visiveisPorCodigo(codigos);
		const regraDoItem = new Map(((resultado.proposta && resultado.proposta.itens) || []).map((i) => [i.chave, i]));
		const textoItens = (lista, campo) => lista.map((m) => {
			const pr = regraDoItem.get(m.chave);
			const extra = pr && campo === 'depois' ? ` (base ${reaisLog(m.base_depois)}, ${pr.regra ? `regra ${pr.regra.codigo}, ${pr.depois.percentual}%` : 'sem regra'})` : (pr ? ` (base ${reaisLog(m.base_antes)})` : '');
			return `${m.item.tipo_texto} ${m.item.item}${m.item.pedido ? ` (pedido ${m.item.pedido})` : ''}${m.item.descricao ? ` - ${m.item.descricao}` : ''}: ${reaisLog(m[campo])}${extra}`;
		}).join('; ');
		const titulo = resultado.proposta ? 'comissões por item recalculadas pela regra' : 'comissões por item';
		for (const codigo of codigos) {
			const c = antesLinhas.get(codigo);
			const d = depois.get(codigo);
			const principal = codigo === resultado.analise.codigo;
			await auditoria.registrar(req, {
				...LOG, rotulos: { ...LOG.rotulos, itens: 'Comissão dos itens' }, registroId: codigo, acao: 'A',
				descricao: `${principal ? titulo : `${titulo} do pedido ${resultado.analise.pedidos.join(', ')}`} - vendedor ${linha.vendedor}, faturamento ${itensComissao.textoNota(c)}`,
				antes: { base: reaisLog(c.base), comissao: reaisLog(c.comissao), ...(principal ? { itens: textoItens(resultado.itens, 'antes') } : {}) },
				depois: { base: reaisLog(d ? d.base_efetiva : c.base), comissao: reaisLog(d ? d.comissao : c.comissao), ...(principal ? { itens: textoItens(resultado.itens, 'depois') } : {}) },
			});
		}
		res.json({
			message: `${resultado.itens.length} item(ns) alterado(s); ${resultado.alteradas.length} comissão(ões) a pagar recalculada(s).`,
			alteradas: resultado.alteradas,
		});
	} catch (erro) {
		return responderErro(res, erro, 'gravar itens da comissão');
	}
};

// ---------- gerar pagamento ----------

/** Fornecedor, plano, centro, projeto e atividade da comissão no cadastro do colaborador (ParcComis do desktop). */
async function padroesDoVendedor(vendedor) {
	const [v] = await consultar(`SELECT CODIGO AS codigo, ${SQL.VENDEDOR_NOME.replace(/V\./g, '')} AS nome,
			IFNULL(COMISSAO_FORNECEDOR_ID, 0) AS fornecedor, IFNULL(COMISSAO_PLANO_CONTAS_ID, 0) AS plano, IFNULL(COMISSAO_CENTRO_CUSTO_ID, 0) AS centro_custo,
			IFNULL(COMISSAO_PROJETO_ID, 0) AS projeto, IFNULL(COMISSAO_ATIVIDADE_ID, 0) AS atividade
		FROM ${PUB()}.cad_vend WHERE CODIGO = :vendedor`, { vendedor });
	return v || null;
}

async function recPadrao(filial) {
	const [e] = await consultar(`SELECT IFNULL(REC_PADRAO, 0) AS rec FROM ${PRI()}.empresas WHERE FILIAL = :filial`, { filial }).catch(() => [null]);
	return e ? Number(e.rec) || 0 : 0;
}

/** Situação de cada comissão escolhida para o pagamento: o que impede (409) e o total. */
function conferirSelecao(linhas) {
	const bloqueios = [];
	for (const l of linhas) {
		const nome = `${l.codigo} (faturamento ${l.numero_nf || l.nota})`;
		if (Number(l.paga) === 1) bloqueios.push(`${nome}: o pagamento já foi gerado`);
		else if (l.liberado !== 'S') bloqueios.push(`${nome}: está bloqueada (libere antes)`);
	}
	return bloqueios;
}

/** GET /comissao_gerenciador/pagamento/preparar?ids= */
module.exports.preparar = async function (req, res) {
	if (!(await exigir(req, res, 'consultar', 'alterar'))) return;
	try {
		const lista = ids(req.query.ids);
		if (!lista.length) return res.status(422).json({ message: 'Escolha as comissões.', erros: ['Escolha as comissões.'] });
		const { linhas, faltando } = await visiveis(req, lista);
		if (faltando.length) return naoEncontradas(res, faltando);
		const vendedores = [...new Set(linhas.map((l) => Number(l.vendedor)))];
		const total = r2(linhas.reduce((s, l) => s + Number(l.comissao), 0));
		const v = vendedores.length === 1 ? await padroesDoVendedor(vendedores[0]) : null;
		const filiaisLinhas = [...new Set(linhas.map((l) => Number(l.filial)).filter(Boolean))];
		const filial = filiaisLinhas.length === 1 ? filiaisLinhas[0] : null;
		const pendencias = [];
		if (vendedores.length > 1) pendencias.push('Escolha as comissões de um vendedor só (o pagamento é gerado por vendedor).');
		if (v && !v.fornecedor) pendencias.push(`O colaborador ${v.nome} não tem o fornecedor da comissão no cadastro: informe aqui ou cadastre em Cadastros > Colaboradores > editar o colaborador > seção "Conta corrente e comissão".`);
		if (v && !v.plano) pendencias.push(`O colaborador ${v.nome} não tem o plano financeiro da comissão no cadastro: informe aqui ou cadastre em Cadastros > Colaboradores > editar o colaborador > seção "Conta corrente e comissão".`);
		const hoje = new Date();
		res.json({
			vendedor: v ? { codigo: v.codigo, nome: v.nome } : null, quantidade: linhas.length, total,
			filial, fornecedor: v ? v.fornecedor || null : null, plano: v ? v.plano || null : null, centro_custo: v ? v.centro_custo || null : null,
			projeto: v ? v.projeto || null : null, atividade: v ? v.atividade || null : null,
			tipo_pagamento: filial ? (await recPadrao(filial)) || null : null,
			competencia: `${String(hoje.getMonth() + 1).padStart(2, '0')}/${hoje.getFullYear()}`,
			bloqueios: conferirSelecao(linhas), pendencias,
		});
	} catch (erro) {
		return responderErro(res, erro, 'preparar pagamento');
	}
};

async function existe(sql, valor) {
	const [r] = await consultar(sql, { v: valor });
	return !!r;
}

/** Validação do "Gerar pagamento" (422 com a lista inteira). */
async function validarPagamento(req, d, total) {
	const erros = [];
	if (!d.filial) erros.push('Informe a empresa.');
	else if (!(await existe(`SELECT FILIAL FROM ${PRI()}.empresas WHERE FILIAL = :v`, d.filial))) erros.push(`Empresa ${d.filial} não encontrada.`);
	else if (!(await filiais.liberada(req, d.filial))) erros.push(`A empresa ${d.filial} não está liberada para você.`);
	if (!d.fornecedor) erros.push('Informe o fornecedor (o do colaborador vem do cadastro: Cadastros > Colaboradores > editar o colaborador > seção "Conta corrente e comissão").');
	else if (!(await existe(`SELECT CODIGO FROM ${PUB()}.cad_forn WHERE CODIGO = :v`, d.fornecedor))) erros.push(`Fornecedor ${d.fornecedor} não encontrado.`);
	if (!d.plano) erros.push('Informe o plano financeiro (o do colaborador vem do cadastro: Cadastros > Colaboradores > editar o colaborador > seção "Conta corrente e comissão").');
	else if (!(await existe(`SELECT CODIGO FROM ${PRI()}.plano_financeiro WHERE CODIGO = :v`, d.plano))) erros.push(`Plano financeiro ${d.plano} não encontrado.`);
	if (d.centro_custo && !(await existe(`SELECT CODIGO FROM ${PRI()}.centro_custo WHERE CODIGO = :v`, d.centro_custo))) erros.push(`Centro de custo ${d.centro_custo} não encontrado.`);
	if (d.filial && !d.centro_custo && !(d.dividir || []).includes('centro_custo')) {
		const [e] = await consultar(`SELECT CENTRO_CUSTO_OBRIGATORIO AS v FROM ${PRI()}.empresas WHERE FILIAL = :f`, { f: d.filial }).catch(() => [null]);
		if (e && String(e.v || '').toUpperCase() === 'S') erros.push('Informe o centro de custo (obrigatório nesta empresa).');
	}
	if (d.projeto && !(await existe(`SELECT ID_PROJETO FROM ${PUB()}.projeto WHERE ID_PROJETO = :v`, d.projeto))) erros.push(`Projeto ${d.projeto} não encontrado.`);
	if (d.serie && !(await existe(`SELECT CODIGO FROM ${PRI()}.series WHERE CODIGO = :v`, d.serie))) erros.push(`Série ${d.serie} não encontrada.`);
	if (!/^(0[1-9]|1[0-2])\/\d{4}$/.test(d.competencia || '')) erros.push('Informe a competência no formato MM/AAAA.');
	if (String(d.historico || '').length > 1000) erros.push('O histórico deve ter até 1.000 caracteres.');
	if (!(total > 0)) erros.push('O total das comissões escolhidas precisa ser maior que zero.');
	const tipos = new Set();
	if (Array.isArray(d.parcelas) && d.parcelas.length) {
		if ((d.dividir || []).length) erros.push('Com as parcelas divididas por projeto ou centro de custo, informe a quantidade, os dias e o intervalo (não a lista de parcelas).');
		let soma = 0;
		d.parcelas.forEach((p, i) => {
			const valor = numero(p.valor);
			if (!(valor > 0)) erros.push(`Parcela ${i + 1}: informe o valor.`);
			else soma += valor;
			if (!dataIso(String(p.vencimento || '').slice(0, 10))) erros.push(`Parcela ${i + 1}: informe o vencimento.`);
			if (Number(p.tipo_pagamento) > 0) tipos.add(Number(p.tipo_pagamento));
		});
		if (d.parcelas.length > 60) erros.push('No máximo 60 parcelas.');
		if (Math.abs(r2(soma) - r2(total)) > 0.009) erros.push(`A soma das parcelas (${r2(soma).toFixed(2)}) precisa ser igual ao total das comissões (${r2(total).toFixed(2)}).`);
	} else {
		const n = parseInt(d.quantidade ?? 1, 10);
		if (!(n >= 1 && n <= 60)) erros.push('Informe a quantidade de parcelas (de 1 a 60).');
		if (parseInt(d.dias_primeira ?? 0, 10) < 0 || parseInt(d.intervalo ?? 30, 10) < 0) erros.push('Dias e intervalo não podem ser negativos.');
	}
	if (Number(d.tipo_pagamento) > 0) tipos.add(Number(d.tipo_pagamento));
	for (const tipo of tipos) {
		if (!(await existe(`SELECT CODIGO FROM ${FIN()}.tip_rece WHERE CODIGO = :v`, tipo))) erros.push(`Tipo de pagamento ${tipo} não encontrado.`);
	}
	const invalidos = (d.dividir || []).filter((c) => !['projeto', 'atividade', 'centro_custo'].includes(c));
	if (invalidos.length) erros.push('Divisão das parcelas inválida (use projeto, atividade e/ou centro_custo).');
	return erros;
}

/** POST /comissao_gerenciador/pagamento */
module.exports.gerarPagamento = async function (req, res) {
	if (!(await exigir(req, res, 'consultar', 'alterar'))) return;
	try {
		const corpo = req.body || {};
		const lista = ids(corpo.ids);
		if (!lista.length) return res.status(422).json({ message: 'Escolha as comissões.', erros: ['Escolha as comissões.'] });
		const { linhas, faltando } = await visiveis(req, lista);
		if (faltando.length) return naoEncontradas(res, faltando);
		const vendedores = [...new Set(linhas.map((l) => Number(l.vendedor)))];
		if (vendedores.length > 1) return res.status(422).json({ message: 'Escolha as comissões de um vendedor só: o pagamento é gerado por vendedor.', erros: ['Comissões de mais de um vendedor.'] });
		const orfas = linhas.filter((l) => Number(l.orfa_nota) === 1).map((l) => l.codigo);
		if (orfas.length) return res.status(422).json({ message: `O faturamento das comissões ${orfas.join(', ')} foi excluído: elas não podem ser pagas.`, erros: orfas.map((c) => `Comissão ${c}: faturamento excluído.`) });
		const bloqueios = conferirSelecao(linhas);
		if (bloqueios.length) return res.status(409).json({ message: `Nenhum pagamento foi gerado:<br>- ${bloqueios.join('<br>- ')}`, erros: bloqueios });

		const padrao = (await padroesDoVendedor(vendedores[0])) || {};
		const num = (v, p) => (v === undefined || v === null || v === '' ? Number(p) || 0 : Number(helper.verificarDecodificarPk(v)) || 0);
		const dividir = (Array.isArray(corpo.dividir) ? corpo.dividir : String(corpo.dividir || '').split(',')).map((c) => String(c).trim()).filter(Boolean);
		const d = {
			vendedor: vendedores[0], filial: num(corpo.filial, [...new Set(linhas.map((l) => Number(l.filial)))].length === 1 ? linhas[0].filial : 0),
			fornecedor: num(corpo.fornecedor, padrao.fornecedor), plano: num(corpo.plano, padrao.plano), centro_custo: num(corpo.centro_custo, padrao.centro_custo),
			projeto: num(corpo.projeto, padrao.projeto), atividade: num(corpo.atividade, padrao.atividade), serie: num(corpo.serie, 0),
			competencia: String(corpo.competencia || '').trim(), historico: String(corpo.historico || `Pagamento de comissoes - ${padrao.nome || ''}`).trim(),
			documento: String(corpo.documento || '').trim().slice(0, 25), parcelas: corpo.parcelas, quantidade: corpo.quantidade,
			dias_primeira: corpo.dias_primeira, intervalo: corpo.intervalo, dividir,
		};
		d.tipo_pagamento = corpo.tipo_pagamento !== undefined && corpo.tipo_pagamento !== '' ? Number(corpo.tipo_pagamento) || 0 : d.filial ? await recPadrao(d.filial) : 0;
		const total = r2(linhas.reduce((s, l) => s + Number(l.comissao), 0));
		const erros = await validarPagamento(req, d, total);
		if (!erros.length && dividir.length && pagamentos.grupos(linhas.map((l) => ({ ...l, comissao: Number(l.comissao) })), dividir).some((g) => !(g.total > 0))) {
			erros.push('Ao dividir as parcelas, algum grupo ficou com total zero ou negativo (devoluções): gere sem dividir.');
		}
		if (erros.length) return res.status(422).json({ message: `Corrija os campos:<br>- ${erros.join('<br>- ')}`, erros });

		const antes = linhas;
		const resultado = await db_financeiro.transaction(async (t) => {
			const travadas = await pagamentos.lerComissoes(t, lista, { travar: true });
			if (travadas.some((c) => Number(c.paga) === 1 || c.liberado !== 'S')) {
				throw new pagamentos.ErroBaixa(409, 'Alguma comissão mudou de situação enquanto o pagamento era gerado (paga ou bloqueada). Nada foi gravado; atualize a lista.');
			}
			return pagamentos.gerar(t, { ...d, comissoes: travadas });
		});

		// Log: os títulos novos (como Pagamentos) e cada comissão (paga, com os títulos)
		const cadastroPagar = require('../financeiro/contas_pagar')._cadastro;
		for (const tit of resultado.titulos) {
			await auditoria.registrar(req, { ...cadastroPagar.LOG, registroId: tit.codigo, acao: 'I', depois: await cadastroPagar.lerParaLog(tit.codigo), descricao: `doc. ${tit.documento} - comissão do vendedor ${d.vendedor}` });
		}
		await registrarComissoes(req, antes, { titulos: { antes: '', depois: resultado.titulos.map((t) => t.codigo).join(', ') } });
		res.json({ message: `Pagamento gerado: ${resultado.titulos.length} título(s) a pagar, ${lista.length} comissão(ões).`, ...resultado });
	} catch (erro) {
		return responderErro(res, erro, 'gerar pagamento');
	}
};

// ---------- estorno ----------

/** O pagamento a estornar a partir de comissões (ids) ou títulos (titulos), com os títulos, as comissões e os bloqueios. */
async function analisarEstorno(req, { comissoes, titulos }) {
	const a = await filtros.acessos(req);
	if (comissoes.length) {
		const { linhas, faltando } = await visiveis(req, comissoes);
		if (faltando.length) return { faltando };
		const semPagamento = linhas.filter((l) => Number(l.paga) !== 1).map((l) => l.codigo);
		if (semPagamento.length) return { semPagamento };
	}
	const pag = await pagamentos.pagamento(null, { comissoes, titulos });
	if (pag.semVinculo.length) return { naoComissao: pag.semVinculo };
	if (!pag.titulos.length) return { semTitulo: true, pag };
	const lidos = await pagamentos.lerTitulos(null, pag.titulos);
	const bloqueados = await pagamentos.bloqueios(null, pag.titulos);
	// Comissões do pagamento que o usuário não enxerga (outra empresa ou outro vendedor): o estorno é tudo ou nada
	const { faltando: invisiveis, linhas } = await visiveis(req, pag.comissoes.map((c) => Number(c.id)));
	return {
		pag, linhas, invisiveis,
		titulos: lidos.map((t) => ({ ...t, valor: r2(t.valor), bloqueio: (bloqueados.get(Number(t.codigo)) || []).join('; ') || null })),
		comissoes: linhas.map((l) => ({
			codigo: l.codigo, vendedor: l.vendedor, vendedor_nome: l.vendedor_nome, nota: l.nota, titulo_receber: l.titulo_receber,
			numero_nf: a.restritos ? l.numero_nf : null, serie: a.restritos ? l.serie : null, cliente_nome: l.cliente_nome || l.cliente_fantasia,
			comissao: a.restritos ? r2(l.comissao) : null, data_pgto: l.data_pgto,
		})),
		total_titulos: r2(lidos.reduce((s, t) => s + Number(t.valor), 0)),
	};
}

function respostaAnalise(res, x) {
	if (x.faltando) { naoEncontradas(res, x.faltando); return true; }
	if (x.naoComissao) { res.status(409).json({ message: `Os títulos a pagar ${x.naoComissao.join(', ')} não são pagamento de comissões (ou não existem).`, erros: x.naoComissao }); return true; }
	if (x.semPagamento) { res.status(409).json({ message: `As comissões ${x.semPagamento.join(', ')} não têm pagamento gerado.`, erros: x.semPagamento }); return true; }
	if (x.semTitulo) {
		res.status(409).json({ message: 'Não há título a pagar ligado a estas comissões (pagamento gerado fora do gerenciador ou título já excluído). Ajuste pelo MaestriaTech desktop.' });
		return true;
	}
	return false;
}

/** GET /comissao_gerenciador/estorno?ids=|titulos= */
module.exports.analisarEstorno = async function (req, res) {
	if (!(await exigir(req, res, 'consultar'))) return;
	try {
		const x = await analisarEstorno(req, { comissoes: ids(req.query.ids), titulos: ids(req.query.titulos) });
		if (respostaAnalise(res, x)) return;
		res.json({
			titulos: x.titulos, comissoes: x.comissoes, total_titulos: x.total_titulos, comissoes_ocultas: x.invisiveis.length,
			pode_estornar: !x.titulos.some((t) => t.bloqueio) && !x.invisiveis.length,
		});
	} catch (erro) {
		return responderErro(res, erro, 'analisar estorno');
	}
};

/** POST /comissao_gerenciador/estorno { ids | titulos, confirmar?: [títulos mostrados na confirmação] } */
module.exports.estornar = async function (req, res) {
	if (!(await exigir(req, res, 'consultar', 'alterar', 'excluirPagar'))) return;
	try {
		const corpo = req.body || {};
		const comissoes = ids(corpo.ids);
		const titulos = ids(corpo.titulos);
		if (!comissoes.length && !titulos.length) return res.status(422).json({ message: 'Escolha as comissões ou os títulos a estornar.', erros: ['Nada escolhido.'] });
		const x = await analisarEstorno(req, { comissoes, titulos });
		if (respostaAnalise(res, x)) return;
		if (x.invisiveis.length) {
			return res.status(409).json({ message: `Nada foi estornado: o pagamento inclui comissões de empresa ou vendedor que você não pode ver (${x.invisiveis.length}). Peça a quem tem acesso a todas.` });
		}
		const bloqueados = x.titulos.filter((t) => t.bloqueio);
		if (bloqueados.length) {
			return res.status(409).json({
				message: `Nada foi estornado. Títulos a pagar que não podem ser excluídos:<br>${bloqueados.map((t) => `- ${t.codigo} (doc. ${t.documento}): ${t.bloqueio}`).join('<br>')}`,
				bloqueados: bloqueados.map((t) => ({ codigo: t.codigo, documento: t.documento, motivo: t.bloqueio })),
			});
		}
		// O que a tela mostrou na confirmação precisa ser o pagamento inteiro de agora
		const confirmados = ids(corpo.confirmar);
		if (confirmados.length && confirmados.sort((p, q) => p - q).join(',') !== x.pag.titulos.join(',')) {
			return res.status(409).json({ message: 'O pagamento mudou desde a confirmação (outros títulos ou comissões). Confira de novo antes de estornar.', titulos: x.pag.titulos });
		}
		const cadastroPagar = require('../financeiro/contas_pagar')._cadastro;
		const antesTitulos = new Map();
		for (const c of x.pag.titulos) antesTitulos.set(c, await cadastroPagar.lerParaLog(c));
		const resultado = await db_financeiro.transaction(async (t) => {
			// Confere de novo dentro da transação (baixa ou remessa no meio)
			const agora = await pagamentos.bloqueios(t, x.pag.titulos);
			if (agora.size) throw new pagamentos.ErroBaixa(409, 'Algum título a pagar foi baixado ou enviado ao banco no meio do estorno. Nada foi estornado; confira de novo.');
			return pagamentos.estornar(t, x.pag);
		});
		for (const c of x.pag.titulos) {
			const registro = antesTitulos.get(c);
			await auditoria.registrar(req, { ...cadastroPagar.LOG, registroId: c, acao: 'E', antes: registro, descricao: `doc. ${(registro && registro.documento) || ''} - estorno do pagamento de comissões`.trim() });
		}
		const textoTitulos = x.pag.titulos.join(', ');
		await registrarComissoes(req, x.linhas, { titulos: { antes: textoTitulos, depois: '' } });
		res.json({ message: `Pagamento estornado: ${resultado.titulos} título(s) a pagar excluído(s) (${textoTitulos}) e ${x.linhas.length} comissão(ões) sem pagamento.`, titulos: x.pag.titulos, comissoes: x.linhas.map((l) => l.codigo) });
	} catch (erro) {
		return responderErro(res, erro, 'estornar pagamento');
	}
};

/** GET /comissao_gerenciador/titulo_pagar/:ids — comissões pagas pelos títulos (ConsDetalhesComissao do desktop). */
module.exports.doTituloPagar = async function (req, res) {
	if (!(await exigir(req, res, 'consultar'))) return;
	try {
		const titulos = ids(req.params.ids);
		if (!titulos.length) return res.status(422).json({ message: 'Informe os títulos.' });
		const x = await analisarEstorno(req, { comissoes: [], titulos });
		// Título que não é pagamento de comissão: lista vazia (a tela de Pagamentos mostra "nenhuma comissão")
		if (x.semTitulo || x.naoComissao) return res.json({ titulos: [], comissoes: [], comissoes_ocultas: 0 });
		res.json({ titulos: x.titulos, comissoes: x.comissoes, total_titulos: x.total_titulos, comissoes_ocultas: x.invisiveis.length });
	} catch (erro) {
		return responderErro(res, erro, 'comissões do título');
	}
};

// ---------- contas a receber do vendedor ----------

/*
 * "Contas a receber do vendedor" do relatório de comissões (desktop VENDAS/RelComiss.pas, imprimirContasReceberDoVendedor;
 * aba oculta no desktop desde 2020): os títulos a receber dos clientes ligados ao vendedor pelo CPF (cad_vend.CPF =
 * cad_clie.CPF; aqui só os dígitos, e CPF vazio ou zerado não liga). Situação como o "Situação dos títulos" do desktop.
 */
const SITUACOES_RECEBER = {
	pendentes: { rotulo: 'Pendentes', sql: `R.VALOR_PAGO = 0 AND NOT IFNULL(R.INADIMPLENCIA > '1899-12-30', 0) AND NOT IFNULL(R.CAUCAO > '1899-12-30', 0) AND NOT IFNULL(R.CARTORIO > '1899-12-30', 0)` },
	recebidos: { rotulo: 'Recebidos', sql: `R.VALOR_PAGO > 0 AND R.DATA_PGTO > '1899-12-30'` },
	perdidos: { rotulo: 'Perdidos', sql: `R.VALOR_PAGO <= 0 AND R.INADIMPLENCIA > '1899-12-30'` },
	caucao: { rotulo: 'Caução', sql: `R.CAUCAO > '1899-12-30'` },
	cartorio: { rotulo: 'Cartório', sql: `R.CARTORIO > '1899-12-30'` },
	todos: { rotulo: 'Todos', sql: '1 = 1' },
};
const LIMITE_VENDEDORES_RECEBER = 300;
const LIMITE_TITULOS_RECEBER = 5000;
const soDigitos = (coluna) => `REPLACE(REPLACE(REPLACE(REPLACE(TRIM(IFNULL(${coluna}, '')), '.', ''), '-', ''), '/', ''), ' ', '')`;

/**
 * GET /comissao_gerenciador/contas_receber_vendedor?vendedores=1,2&situacao=pendentes&lancamento_inicio=&lancamento_fim=
 *     &vencimento_inicio=&vencimento_fim=&recebimento_inicio=&recebimento_fim=
 * Exige 072.01, 072.04 (dados restritos) e 102.01 (consultar o contas a receber); sem 072.02, só o próprio vendedor (outro: 403).
 * Só os títulos das empresas liberadas ao usuário.
 */
module.exports.contasReceberVendedor = async function (req, res) {
	if (!(await exigir(req, res, 'consultar', 'restritos', 'receber'))) return;
	try {
		const q = req.query || {};
		const a = await filtros.acessos(req);
		let lista = ids(q.vendedores);
		if (!a.outrosVendedores) {
			const eu = Number(req.userId) || 0;
			if (lista.some((v) => v !== eu)) return negar(res, 'outros');
			lista = [eu];
		}
		if (!lista.length) return res.status(422).json({ message: 'Informe os vendedores.', erros: ['Nenhum vendedor informado.'] });
		if (lista.length > LIMITE_VENDEDORES_RECEBER) {
			return res.status(422).json({ message: `No máximo ${LIMITE_VENDEDORES_RECEBER} vendedores por vez.`, erros: ['Vendedores demais.'] });
		}
		const situacao = SITUACOES_RECEBER[String(q.situacao || 'pendentes')] ? String(q.situacao || 'pendentes') : null;
		if (!situacao) return res.status(422).json({ message: 'Situação dos títulos inválida.', erros: [`Use ${Object.keys(SITUACOES_RECEBER).join(', ')}.`] });
		const repl = { vendedores: lista, limite: LIMITE_TITULOS_RECEBER + 1 };
		let datas = '';
		for (const [campo, coluna] of [['lancamento', 'R.DATA_LANCAMENTO'], ['vencimento', 'R.VENCIMENTO'], ['recebimento', 'R.DATA_PGTO']]) {
			const ini = dataIso(q[`${campo}_inicio`]);
			const fim = dataIso(q[`${campo}_fim`]);
			if (ini) { datas += ` AND ${coluna} >= :${campo}_inicio`; repl[`${campo}_inicio`] = ini; }
			if (fim) { datas += ` AND ${coluna} <= :${campo}_fim`; repl[`${campo}_fim`] = fim; }
		}
		const condFilial = await filiais.condicao(req, 'R.FILIAL');
		const vendedores = await consultar(`SELECT V.CODIGO AS codigo, TRIM(V.NOME) AS nome, ${soDigitos('V.CPF')} AS cpf
			FROM ${PUB()}.cad_vend V WHERE V.CODIGO IN (:vendedores) ORDER BY V.NOME`, { vendedores: lista });
		const comCpf = vendedores.filter((v) => /^\d{11,14}$/.test(v.cpf || '') && !/^0+$/.test(v.cpf));
		const titulos = comCpf.length ? await consultar(`SELECT V.CODIGO AS vendedor, R.CODIGO AS codigo, R.FILIAL AS filial, R.CLIENTE AS cliente,
				TRIM(C.NOME) AS cliente_nome, TRIM(R.DOCUMENTO) AS documento, R.PARCELA AS parcela, R.DATA_LANCAMENTO AS lancamento,
				R.VALOR AS valor, R.JUROS AS juros, R.ACRESCIMO AS acrescimo, R.DESCONTO AS desconto, R.VENCIMENTO AS vencimento,
				R.DATA_PGTO AS data_pgto, R.VALOR_PAGO AS valor_pago
			FROM ${FIN()}.ct_receb R
			JOIN ${PUB()}.cad_clie C ON C.CODIGO = R.CLIENTE
			JOIN ${PUB()}.cad_vend V ON ${soDigitos('V.CPF')} = ${soDigitos('C.CPF')}
			WHERE V.CODIGO IN (:vendedores) AND ${soDigitos('C.CPF')} NOT IN ('', '00000000000', '00000000000000')
				AND ${SITUACOES_RECEBER[situacao].sql}${datas}${condFilial}
			ORDER BY V.CODIGO, R.VENCIMENTO, R.CODIGO LIMIT :limite`, repl) : [];
		const excedeu = titulos.length > LIMITE_TITULOS_RECEBER;
		if (excedeu) titulos.length = LIMITE_TITULOS_RECEBER;
		const data = (v) => (v && String(v).slice(0, 4) > '1900' ? String(v).slice(0, 10) : null);
		const resposta = vendedores.map((v) => {
			const meus = titulos.filter((t) => Number(t.vendedor) === Number(v.codigo)).map((t) => ({
				codigo: Number(t.codigo), filial: Number(t.filial), cliente: Number(t.cliente), cliente_nome: t.cliente_nome, documento: t.documento,
				parcela: t.parcela, lancamento: data(t.lancamento), vencimento: data(t.vencimento), data_pgto: data(t.data_pgto),
				valor: r2(t.valor), juros: r2(t.juros), acrescimo: r2(t.acrescimo), desconto: r2(t.desconto), valor_pago: r2(t.valor_pago),
			}));
			const soma = (campo) => r2(meus.reduce((s, t) => s + t[campo], 0));
			return {
				vendedor: Number(v.codigo), nome: v.nome, cpf_informado: comCpf.includes(v),
				clientes: [...new Set(meus.map((t) => t.cliente))].length, titulos: meus,
				totais: { quantidade: meus.length, valor: soma('valor'), juros: soma('juros'), acrescimo: soma('acrescimo'), desconto: soma('desconto'), valor_pago: soma('valor_pago') },
			};
		});
		res.json({ situacao, situacao_texto: SITUACOES_RECEBER[situacao].rotulo, vendedores: resposta, limite_excedido: excedeu, limite: LIMITE_TITULOS_RECEBER });
	} catch (erro) {
		return responderErro(res, erro, 'contas a receber do vendedor');
	}
};

module.exports._teste = { condicoes, formatar, totais, conferirSelecao, validarPagamento, parametros, PERMISSOES, SITUACOES_RECEBER };
