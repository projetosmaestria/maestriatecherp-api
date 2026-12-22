const db_financeiro = require('../../databases/sq_financeiro');
const { sqlComValores } = require('../../utils/filtro_avancado');
const rt = require('./relatorio_titulos');
const cat = require('../../controllers/financeiro/relatorio_rateios_filtros');

/*
 * Relatório de rateios (Financeiro > Relatórios gerenciais): uma linha por linha do rateio (ct_rateio) dos títulos a
 * receber e a pagar, com plano financeiro, centro de custo, projeto, atividade, percentual e valor gravados.
 * Portado do desktop _Shared/forms_relatorio/u_relatorioRateios.pas (TFrm_relatorioRateios) e de relatorioRateios.fr3.
 * Decisões em docs/relatorio_rateios/01_levantamento.md.
 *
 * Ao contrário dos relatórios de recebimentos e de pagamentos, o valor NÃO é refeito na proporção do título: aparece o
 * que está gravado, e o título em que a soma não fecha vem marcado (diferente). Este arquivo não conhece requisição nem
 * resposta: recebe o contexto validado pelo controller.
 */

const { PRI, PUB, FIN, consultar, n, r2, dataOu, limpo, nomeEmpresa } = rt;

const ORDEM_NATUREZA = { recebimentos: 0, pagamentos: 1 };

/** Condições da natureza: empresas, período, situação, agrupamento, pessoa, visibilidade e filtro avançado. */
function condicoes(natureza, ctx, regras) {
	const nat = cat.NATUREZAS[natureza];
	const t = nat.tabela;
	const cond = [`${t}.CODIGO > 0`];
	const repl = {};

	const filiais = rt.condicaoFiliais(ctx.filiais, `${t}.FILIAL`);
	if (filiais) cond.push(filiais);

	const coluna = `${t}.${cat.TIPOS_DATA[ctx.tipoData].coluna}`;
	if (ctx.ini) { cond.push(`${coluna} >= :ini`); repl.ini = ctx.ini; }
	if (ctx.fim) { cond.push(`${coluna} <= :fim`); repl.fim = ctx.fim; }
	// Sem data (o desktop grava 30/12/1899): fora do período quando só a data final foi informada
	if (ctx.fim && !ctx.ini) cond.push(cat.valida(coluna));

	if (ctx.situacao === 'baixados') cond.push(cat.baixado(natureza));
	else if (ctx.situacao === 'abertos') cond.push(`NOT ${cat.baixado(natureza)}`);

	// Título agrupado em outro: o rateio dele foi copiado para o título gerado, e os dois juntos contam em dobro
	if (ctx.titulos === 'gerados') cond.push(`IFNULL(${t}.AGRUP_DESTINO, 0) = 0`);
	else if (ctx.titulos === 'originais') cond.push(`${t}.AGRUP_DESTINO > 0`);

	const pessoa = ctx.pessoas[natureza];
	if (pessoa) { cond.push(`${t}.${nat.pessoa.coluna} = :pessoa`); repl.pessoa = pessoa; }

	cond.push(...regras);
	const av = ctx.avancado && ctx.avancado[natureza];
	if (av && av.sql) cond.push(`(${sqlComValores(av, (v) => db_financeiro.escape(v))})`);
	return { cond, repl };
}

/** SELECT das linhas do rateio da natureza (as linhas sem título não entram, como no desktop). */
function sqlLinhas(natureza, ctx, regras, exibirFilial) {
	const nat = cat.NATUREZAS[natureza];
	const t = nat.tabela;
	const p = nat.pessoa;
	const { cond, repl } = condicoes(natureza, ctx, regras);
	return {
		sql: `SELECT ra.ID rateio_id, ${t}.CODIGO codigo, ${t}.FILIAL filial, TRIM(${nomeEmpresa(exibirFilial)}) empresa_nome,
			TRIM(${t}.DOCUMENTO) documento, ${t}.PARCELA parcela, ${t}.${p.coluna} pessoa, TRIM(pe.${p.razao}) razao, TRIM(pe.${p.fantasia}) fantasia,
			TRIM(pe.${p.documento}) pessoa_documento, TRIM(tr.NOME) tipo_titulo_nome, ${t}.COMPETENCIA competencia,
			${t}.DATA_LANCAMENTO data_lancamento, ${t}.VENCIMENTO vencimento, ${t}.DATA_PGTO data_pagamento, ${t}.INADIMPLENCIA data_perdido,
			${t}.VALOR valor_titulo, ${t}.VALOR_PAGO valor_pago, IF(${cat.baixado(natureza)}, 1, 0) baixado,
			${t}.AGRUP_DESTINO agrupado_em, ${t}.AGRUP_ORIGEM agrupamento, ${cat.somaRateio(nat)} soma_rateio,
			ra.VALOR valor, ra.PERCENTUAL percentual,
			ra.PLANO_ID plano_financeiro, TRIM(SUBSTRING_INDEX(pf.NOME, '\\r', 1)) plano_financeiro_nome,
			ra.CENTROCUSTO_ID centro_custo, TRIM(cc.NOME) centro_custo_nome,
			ra.PROJETO_ID projeto, TRIM(po.DESCRICAO) projeto_nome, ra.ATIVIDADE_ID atividade, TRIM(pa.DESCRICAO) atividade_texto,
			NULLIF(TRIM(CONVERT(CAST(LEFT(${t}.HISTORICO, 200) AS CHAR CHARACTER SET latin1) USING utf8)), '') historico
		  FROM ${FIN()}.ct_rateio ra
		  JOIN ${FIN()}.${t} ${t} ON ${t}.CODIGO = ra.${nat.colunaRateio}
		  LEFT JOIN ${PUB()}.${p.tabela} pe ON pe.CODIGO = ${t}.${p.coluna}
		  LEFT JOIN ${FIN()}.tip_rece tr ON tr.CODIGO = ${t}.${nat.tipo}
		  LEFT JOIN ${PRI()}.plano_financeiro pf ON pf.CODIGO = ra.PLANO_ID AND ra.PLANO_ID > 0
		  LEFT JOIN ${PRI()}.centro_custo cc ON cc.CODIGO = ra.CENTROCUSTO_ID AND ra.CENTROCUSTO_ID > 0
		  LEFT JOIN ${PUB()}.projeto po ON po.ID_PROJETO = ra.PROJETO_ID AND ra.PROJETO_ID > 0
		  LEFT JOIN ${PUB()}.projeto_atividades pa ON pa.ID_ATIVIDADE = ra.ATIVIDADE_ID AND ra.ATIVIDADE_ID > 0
		  LEFT JOIN ${PRI()}.empresas e ON e.FILIAL = ${t}.FILIAL
		 WHERE ${cond.join('\n		   AND ')}
		 LIMIT ${rt.LIMITE_TITULOS + 1}`,
		repl,
	};
}

/** Linha do relatório: nomes, datas, situação e o aviso da soma que não fecha com o título. */
function montarLinha(l, natureza, ctx) {
	const p = cat.NATUREZAS[natureza].pessoa;
	const t = { ...l, natureza };
	for (const c of ['data_lancamento', 'vencimento', 'data_pagamento', 'data_perdido']) t[c] = dataOu(l[c]);
	for (const c of ['rateio_id', 'codigo', 'filial', 'parcela', 'pessoa', 'valor_titulo', 'valor_pago', 'soma_rateio', 'valor', 'percentual',
		'plano_financeiro', 'centro_custo', 'projeto', 'atividade', 'agrupado_em', 'agrupamento']) t[c] = n(l[c]);
	const razao = limpo(l.razao);
	const fantasia = limpo(l.fantasia);
	t.pessoa_nome = (ctx.nome === 'F' ? fantasia || razao : razao || fantasia) || (t.pessoa ? `${p.rotulo} ${t.pessoa}` : p.vazio);
	const outro = ctx.nome === 'F' ? razao : fantasia;
	t.pessoa_sub = outro !== t.pessoa_nome ? outro : '';
	t.pessoa_documento = limpo(l.pessoa_documento);
	t.empresa_nome = t.filial ? `${t.filial} - ${limpo(l.empresa_nome) || 'Empresa'}` : '';
	// Código que não existe mais no cadastro aparece pelo número, em vez de sumir no "(Sem ...)"
	const nomeDe = (campo, rotulo, texto = `${campo}_nome`) => { t[texto] = limpo(l[texto]) || (t[campo] ? `${rotulo} ${t[campo]}` : ''); };
	nomeDe('plano_financeiro', 'Plano');
	nomeDe('centro_custo', 'Centro');
	nomeDe('projeto', 'Projeto');
	nomeDe('atividade', 'Atividade', 'atividade_texto');
	rt.projetoAtividade(t, t.projeto_nome, t.atividade_texto);
	t.situacao = n(l.baixado) ? 'baixado' : t.data_perdido ? 'perdido' : 'aberto';
	t.diferente = Math.abs(r2(t.soma_rateio - t.valor_titulo)) > cat.TOLERANCIA;
	t.linha = `${natureza === 'recebimentos' ? 'R' : 'P'}${t.rateio_id}`;
	for (const c of ['razao', 'fantasia', 'baixado', 'data_perdido']) delete t[c];
	return t;
}

/** Linhas das naturezas liberadas: { titulos } (nome usado por rt.cacheado) ou { excedeu: true }. */
async function montar(ctx, acessos) {
	const exibirFilial = await rt.parametro('EXIBIR_NOME_FILIAL');
	const titulos = [];
	for (const natureza of Object.keys(acessos)) {
		const s = sqlLinhas(natureza, ctx, acessos[natureza], exibirFilial);
		const linhas = await consultar(s.sql, s.repl);
		if (titulos.length + linhas.length > rt.LIMITE_TITULOS) return { excedeu: true };
		for (const l of linhas) titulos.push(montarLinha(l, natureza, ctx));
	}
	return { titulos };
}

/** Quantidade de títulos (contados uma vez), de linhas e o valor rateado. O percentual não é somado. */
function somar(lista) {
	return {
		titulos: new Set(lista.map((t) => t.codigo)).size,
		linhas: lista.length,
		valor: r2(lista.reduce((s, t) => s + t.valor, 0)),
		diferentes: new Set(lista.filter((t) => t.diferente).map((t) => t.codigo)).size,
	};
}

const chaveGrupo = (t) => `${t.natureza}|${t.grupo_chave}`;

/** Um grupo por natureza + agrupamento, com a participação no total da natureza; recebimentos antes de pagamentos. */
function agrupar(linhas, agrupar_, resumo) {
	const a = cat.AGRUPAMENTOS[agrupar_];
	const mapa = new Map();
	for (const t of linhas) {
		const k = chaveGrupo(t);
		if (!mapa.has(k)) mapa.set(k, { id: k, natureza: t.natureza, chave: t.grupo_chave, nome: t.grupo_nome, sub: t.grupo_sub, itens: [] });
		mapa.get(k).itens.push(t);
	}
	return [...mapa.values()].map(({ itens, ...g }) => {
		const s = somar(itens);
		const base = resumo[g.natureza].valor;
		return { ...g, ...s, participacao: base ? r2((s.valor / base) * 100) : null };
	}).sort((x, y) => (ORDEM_NATUREZA[x.natureza] - ORDEM_NATUREZA[y.natureza]) || rt.compararGrupos(a, x, y));
}

const ORDENS_GRUPO = new Set(['nome', 'titulos', 'linhas', 'valor', 'participacao']);

/** Grupos pela coluna escolhida, sempre dentro da natureza. */
function ordenarGrupos(grupos, ordem, direcao, a) {
	if (!ORDENS_GRUPO.has(ordem)) return grupos;
	const fator = direcao === 'desc' ? -1 : 1;
	return [...grupos].sort((x, y) => (ORDEM_NATUREZA[x.natureza] - ORDEM_NATUREZA[y.natureza])
		|| (ordem === 'nome' ? fator * rt.compararGrupos(a, x, y) : rt.comparar(x[ordem], y[ordem], direcao)) || rt.compararGrupos(a, x, y));
}

/** Linhas na ordem dos grupos e, dentro deles, pela coluna escolhida; as linhas do mesmo título ficam juntas. */
function ordenarLinhas(linhas, grupos, ordem, direcao) {
	const posicao = new Map(grupos.map((g, i) => [g.id, i]));
	const ordens = new Set(Object.values(cat.colunas()).map((c) => c.ordem).filter(Boolean));
	const campo = ordens.has(ordem) ? ordem : 'data_lancamento';
	const lista = [...linhas].sort((x, y) => (posicao.get(chaveGrupo(x)) - posicao.get(chaveGrupo(y)))
		|| rt.comparar(x[campo], y[campo], direcao) || rt.comparar(x.documento, y.documento, 'asc') || (x.codigo - y.codigo) || (x.rateio_id - y.rateio_id));
	return { lista, campo };
}

module.exports = { condicoes, sqlLinhas, montarLinha, montar, somar, agrupar, ordenarGrupos, ordenarLinhas, chaveGrupo };
