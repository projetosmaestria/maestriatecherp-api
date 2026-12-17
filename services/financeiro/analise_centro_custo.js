const rt = require('./relatorio_titulos');

/*
 * Análise por centro de custo (Financeiro > Relatórios gerenciais): recebimentos e pagamentos do período, um ao lado do
 * outro, com o resultado (recebimentos − pagamentos), totalizados por centro de custo, plano financeiro ou projeto.
 * Portado do desktop FINANCEIRO/forms_relatorio/u_relAnaliseFinanceira.pas (TFrm_RelAnaliseFinanceira) e do modelo
 * relatorioPagarRecebCentroCusto.fr3. Decisões em docs/analise_centro_custo/01_levantamento.md.
 *
 * Cada título entra dividido pelas linhas do rateio (ct_rateio), na proporção de cada uma, pelas rotinas comuns dos
 * relatórios de títulos (services/financeiro/relatorio_titulos.js: sqlPartes, juntarPartes e aplicarRateio): os
 * filtros de plano, centro de custo e projeto valem para cada parte, e só as partes que atendem entram.
 *
 * Este arquivo não conhece requisição nem resposta: recebe o contexto já validado (controllers/financeiro/
 * analise_centro_custo.js) e devolve as linhas, os grupos e os totais.
 */

const { PRI, PUB, FIN, consultar, n, r2, dataOu, valida, limpo, nomeEmpresa } = rt;

const VALORES = ['valor', 'valor_pago'];
const SEM_PLANO = '(Sem plano financeiro)';
const SEM_CENTRO = '(Sem centro de custo)';
const SEM_PROJETO = '(Sem projeto)';

/** Recebimentos e pagamentos: tabela, coluna do rateio, pessoa e a condição de título baixado de cada um. */
const NATUREZAS = {
	recebimentos: {
		rotulo: 'Recebimentos',
		tabela: 'ct_receb',
		colunaRateio: 'RECEBER_ID',
		pessoa: { coluna: 'CLIENTE', tabela: 'cad_clie', razao: 'NOME', fantasia: 'APELIDO', vazio: '(Sem cliente)', rotulo: 'Cliente' },
		// Como a listagem de Contas a receber e o Relatório de recebimentos: com data de pagamento e valor pago
		baixado: `(${valida('ct_receb.DATA_PGTO')} AND IFNULL(ct_receb.VALOR_PAGO, 0) > 0)`,
	},
	pagamentos: {
		rotulo: 'Pagamentos',
		tabela: 'ct_pagar',
		colunaRateio: 'PAGAR_ID',
		pessoa: { coluna: 'FORNECEDOR', tabela: 'cad_forn', razao: 'RAZAO_SOCIAL', fantasia: 'NOME_FANTASIA', vazio: '(Sem fornecedor)', rotulo: 'Fornecedor' },
		// Como a listagem de Pagamentos e o Relatório de pagamentos (inclui o quitado só com desconto)
		baixado: require('../../controllers/financeiro/relatorio_pagamentos').SQL_PAGO,
	},
};

/** "Agrupar por" da tela (o desktop tinha <Nenhum>, Plano Financeiro, Centro de Custo e Projeto). */
const AGRUPAMENTOS = {
	centro_custo: { rotulo: 'Centro de custo', chave: 'centro_custo', nome: 'centro_custo_nome', vazio: SEM_CENTRO },
	plano_financeiro: { rotulo: 'Plano financeiro', chave: 'plano_financeiro', nome: 'plano_financeiro_nome', vazio: SEM_PLANO },
	projeto: { rotulo: 'Projeto', chave: 'projeto', nome: 'projeto_nome', vazio: SEM_PROJETO, modulo: 'projeto' },
	nenhum: { rotulo: 'Sem agrupamento', chave: null },
};

/** Data usada no período ("Filtro data" do desktop, mais a data do pagamento). */
const TIPOS_DATA = {
	lancamento: { rotulo: 'Lançamento', coluna: (t) => `${t}.DATA_LANCAMENTO` },
	vencimento: { rotulo: 'Vencimento', coluna: (t) => `${t}.VENCIMENTO` },
	pagamento: { rotulo: 'Pagamento / recebimento', coluna: (t) => `${t}.DATA_PGTO` },
	competencia: { rotulo: 'Competência', mes: true },
};

const SITUACOES = {
	todas: 'Todas',
	baixados: 'Pagos / recebidos',
	pendentes: 'Pendentes',
};

/** Competências "MM/AAAA" de cada mês entre as datas (COMPETENCIA é texto no banco, sem índice de data). */
function competenciasDoPeriodo(ini, fim) {
	const lista = [];
	let ano = Number(ini.slice(0, 4));
	let mes = Number(ini.slice(5, 7));
	const ultimo = Number(fim.slice(0, 4)) * 12 + Number(fim.slice(5, 7));
	while (ano * 12 + mes <= ultimo) {
		lista.push(`${String(mes).padStart(2, '0')}/${ano}`);
		mes += 1;
		if (mes > 12) { mes = 1; ano += 1; }
	}
	return lista;
}

/**
 * Condições da natureza: empresas, agrupamento (só os títulos que não foram agrupados em outro, como o desktop),
 * período, situação, filtros por parte do rateio e a visibilidade da listagem de cada natureza (regras).
 */
function condicoes(natureza, ctx, regras) {
	const nat = NATUREZAS[natureza];
	const t = nat.tabela;
	const partes = rt.sqlPartes(t, nat.colunaRateio);
	const cond = [`${t}.CODIGO > 0`, `IFNULL(${t}.AGRUP_DESTINO, 0) = 0`];
	const repl = {};

	const filiais = rt.condicaoFiliais(ctx.filiais, `${t}.FILIAL`);
	if (filiais) cond.push(filiais);

	const tipo = TIPOS_DATA[ctx.tipoData];
	if (tipo.mes) {
		cond.push(`${t}.COMPETENCIA IN (:competencias)`);
		repl.competencias = competenciasDoPeriodo(ctx.ini, ctx.fim);
	} else {
		cond.push(`${tipo.coluna(t)} BETWEEN :ini AND :fim`);
		repl.ini = ctx.ini;
		repl.fim = ctx.fim;
	}

	if (ctx.situacao === 'baixados') cond.push(nat.baixado);
	else if (ctx.situacao === 'pendentes') cond.push(`NOT ${nat.baixado}`);

	// Plano, centro de custo e projeto de cada parte do rateio (os do título quando ele não tem rateio)
	const porParte = { planos: partes.plano, centros: partes.centro, projetos: partes.projeto };
	for (const [filtro, expr] of Object.entries(porParte)) {
		const lista = ctx.filtros[filtro];
		if (!lista.length) continue;
		cond.push(`IFNULL(${expr}, 0) IN (:${filtro})`);
		repl[filtro] = lista;
	}

	cond.push(...regras);
	return { cond, repl, join: partes.join };
}

/**
 * SELECT dos títulos da natureza: uma linha por parte do rateio que atende (rt.juntarPartes refaz um título por código).
 * Só códigos, datas e valores: os nomes (cliente/fornecedor, plano, centro, projeto, atividade e empresa) vêm depois,
 * uma vez por código (nomesDosCodigos), em vez de repetidos em cada uma das dezenas de milhares de linhas.
 */
function sqlTitulos(natureza, ctx, regras) {
	const nat = NATUREZAS[natureza];
	const t = nat.tabela;
	const { cond, repl, join } = condicoes(natureza, ctx, regras);
	return {
		sql: `SELECT ${t}.CODIGO codigo, rta.ID rateio_id, ${t}.FILIAL filial, TRIM(${t}.DOCUMENTO) documento, ${t}.PARCELA parcela,
			${t}.${nat.pessoa.coluna} pessoa, ${t}.CENTRO_CUSTO plano_financeiro, ${t}.DEPART centro_custo, ${t}.ID_PROJETO projeto, ${t}.ID_ATIVIDADE atividade,
			${t}.COMPETENCIA competencia, ${t}.DATA_LANCAMENTO data_lancamento, ${t}.VENCIMENTO vencimento,
			${t}.DATA_PGTO data_pagamento, ${t}.INADIMPLENCIA data_perdido,
			${t}.VALOR valor, ${t}.VALOR_PAGO valor_pago, IF(${nat.baixado}, 1, 0) baixado
		  FROM ${FIN()}.${t} ${t}
		  ${join}
		 WHERE ${cond.join('\n		   AND ')}
		 LIMIT ${rt.LIMITE_LINHAS + 1}`,
		repl,
	};
}

const LOTE_NOMES = 5000;

/** Mapa código → nome dos códigos distintos (em lotes), pela consulta "SELECT codigo, nome ... IN (:lote)". */
async function mapaDeNomes(codigos, sql) {
	const lista = [...new Set(codigos.map(n).filter((c) => c > 0))];
	const mapa = new Map();
	for (let i = 0; i < lista.length; i += LOTE_NOMES) {
		const linhas = await consultar(sql, { lote: lista.slice(i, i + LOTE_NOMES) });
		for (const l of linhas) mapa.set(n(l.codigo), l);
	}
	return mapa;
}

/** Nomes dos códigos das linhas da natureza: cliente/fornecedor, plano, centro, projeto, atividade e empresa. */
async function nomesDosCodigos(linhas, natureza, exibirFilial) {
	const p = NATUREZAS[natureza].pessoa;
	const de = (campo) => linhas.map((l) => l[campo]);
	const [pessoas, planos, centros, projetos, atividades, empresas] = await Promise.all([
		mapaDeNomes(de('pessoa'), `SELECT CODIGO codigo, TRIM(${p.razao}) razao, TRIM(${p.fantasia}) fantasia FROM ${PUB()}.${p.tabela} WHERE CODIGO IN (:lote)`),
		mapaDeNomes(de('plano_financeiro'), `SELECT CODIGO codigo, TRIM(SUBSTRING_INDEX(NOME, '\\r', 1)) nome FROM ${PRI()}.plano_financeiro WHERE CODIGO IN (:lote)`),
		mapaDeNomes(de('centro_custo'), `SELECT CODIGO codigo, TRIM(NOME) nome FROM ${PRI()}.centro_custo WHERE CODIGO IN (:lote)`),
		mapaDeNomes(de('projeto'), `SELECT ID_PROJETO codigo, TRIM(DESCRICAO) nome FROM ${PUB()}.projeto WHERE ID_PROJETO IN (:lote)`),
		mapaDeNomes(de('atividade'), `SELECT ID_ATIVIDADE codigo, TRIM(DESCRICAO) nome FROM ${PUB()}.projeto_atividades WHERE ID_ATIVIDADE IN (:lote)`),
		mapaDeNomes(de('filial'), `SELECT e.FILIAL codigo, TRIM(${nomeEmpresa(exibirFilial)}) nome FROM ${PRI()}.empresas e WHERE e.FILIAL IN (:lote)`),
	]);
	return { pessoas, planos, centros, projetos, atividades, empresas };
}

/** Linha do título: datas, nomes, valores e situação (baixado, pendente ou perdido). */
function montarTitulo(l, natureza, ctx, nomes) {
	const p = NATUREZAS[natureza].pessoa;
	const t = { ...l, natureza };
	for (const c of ['data_lancamento', 'vencimento', 'data_pagamento', 'data_perdido']) t[c] = dataOu(l[c]);
	for (const c of ['codigo', 'filial', 'parcela', 'pessoa', 'plano_financeiro', 'centro_custo', 'projeto', 'atividade']) t[c] = n(l[c]);
	t.valor = n(l.valor);
	t.valor_pago = n(l.valor_pago);
	const nome = (mapa, codigo) => limpo((mapa.get(codigo) || {}).nome);
	const pes = nomes.pessoas.get(t.pessoa) || {};
	const razao = limpo(pes.razao);
	const fantasia = limpo(pes.fantasia);
	t.pessoa_nome = (ctx.nome === 'F' ? fantasia || razao : razao || fantasia) || (t.pessoa ? `${p.rotulo} ${t.pessoa}` : p.vazio);
	t.empresa_nome = t.filial ? `${t.filial} - ${nome(nomes.empresas, t.filial) || 'Empresa'}` : '';
	t.competencia = limpo(l.competencia);
	t.plano_financeiro_nome = nome(nomes.planos, t.plano_financeiro);
	t.centro_custo_nome = nome(nomes.centros, t.centro_custo);
	t.projeto_nome = nome(nomes.projetos, t.projeto);
	rt.projetoAtividade(t, t.projeto_nome, nome(nomes.atividades, t.atividade));
	t.situacao = n(l.baixado) ? 'baixado' : t.data_perdido ? 'perdido' : 'pendente';
	t.linha = String(t.codigo);
	delete t.baixado;
	return t;
}

/**
 * Títulos de uma natureza já divididos pelo rateio. Devolve { titulos } ou { excedeu: true } quando passa do limite
 * dos relatórios de títulos (rt.LIMITE_TITULOS).
 */
async function titulosDaNatureza(natureza, ctx, regras, exibirFilial) {
	const s = sqlTitulos(natureza, ctx, regras);
	const brutas = await consultar(s.sql, s.repl);
	if (brutas.length > rt.LIMITE_LINHAS) return { excedeu: true };
	const { linhas, atende } = rt.juntarPartes(brutas);
	if (linhas.length > rt.LIMITE_TITULOS) return { excedeu: true };
	const nomes = await nomesDosCodigos(linhas, natureza, exibirFilial);
	const titulos = linhas.map((l) => montarTitulo(l, natureza, ctx, nomes));
	const partes = await rt.aplicarRateio(titulos, { coluna: NATUREZAS[natureza].colunaRateio, valores: VALORES, atende, dividir: true });
	// Chave única da linha: R/P + código do título (aplicarRateio acrescenta "-n" em cada parte do rateio)
	const prefixo = natureza === 'recebimentos' ? 'R' : 'P';
	for (const t of partes) t.linha = `${prefixo}${t.linha}`;
	return { titulos: partes };
}

/** Soma de uma lista de partes: títulos (contados uma vez), valor, pago e em aberto. */
function somar(lista) {
	const valor = lista.reduce((s, t) => s + t.valor, 0);
	const pago = lista.reduce((s, t) => s + t.valor_pago, 0);
	const aberto = lista.reduce((s, t) => s + (t.situacao === 'baixado' ? 0 : t.valor), 0);
	return { titulos: new Set(lista.map((t) => t.codigo)).size, valor: r2(valor), valor_pago: r2(pago), em_aberto: r2(aberto) };
}

/**
 * Resultado (recebimentos − pagamentos): previsto pelo valor dos títulos e realizado pelo que já foi recebido/pago.
 * Nulo quando falta uma das naturezas (não pedida ou sem a permissão dela).
 */
const resultado = (rec, pag) => (rec && pag ? { previsto: r2(rec.valor - pag.valor), realizado: r2(rec.valor_pago - pag.valor_pago) } : null);

/** Grupos: uma linha por grupo com recebimentos, pagamentos e resultado (o "(Sem ...)" no fim, depois pelo nome). */
function agrupar(titulos, naturezas) {
	const mapa = new Map();
	for (const t of titulos) {
		if (!mapa.has(t.grupo_chave)) mapa.set(t.grupo_chave, { chave: t.grupo_chave, nome: t.grupo_nome, itens: { recebimentos: [], pagamentos: [] } });
		mapa.get(t.grupo_chave).itens[t.natureza].push(t);
	}
	const grupos = [...mapa.values()].map((g) => {
		const o = { chave: g.chave, nome: g.nome };
		for (const nat of naturezas) o[nat] = somar(g.itens[nat]);
		o.resultado = resultado(o.recebimentos, o.pagamentos);
		if ([...g.itens.recebimentos, ...g.itens.pagamentos].some((t) => t.rateio_percentual !== undefined && t.rateio_percentual < 100)) o.com_rateio = true;
		return o;
	});
	return grupos.sort((x, y) => (!x.chave !== !y.chave ? (x.chave ? -1 : 1) : rt.comparar(x.nome, y.nome, 'asc')));
}

/**
 * Monta a análise (sem paginação): as partes das naturezas liberadas com o grupo de cada uma, os grupos e o resumo.
 * acessos: { recebimentos: [condições], pagamentos: [condições] } só com as naturezas pedidas e liberadas.
 */
async function montar(ctx, acessos) {
	const exibirFilial = await rt.parametro('EXIBIR_NOME_FILIAL');
	const naturezas = Object.keys(acessos);
	const titulos = [];
	for (const nat of naturezas) {
		const r = await titulosDaNatureza(nat, ctx, acessos[nat], exibirFilial);
		if (r.excedeu) return { excedeu: true };
		titulos.push(...r.titulos);
	}
	const a = AGRUPAMENTOS[ctx.agrupar];
	for (const t of titulos) {
		const g = rt.grupoDe(t, a);
		t.grupo_chave = g.chave;
		t.grupo_nome = g.nome;
	}
	const resumo = {};
	for (const nat of naturezas) resumo[nat] = somar(titulos.filter((t) => t.natureza === nat));
	resumo.resultado = resultado(resumo.recebimentos, resumo.pagamentos);
	return { titulos, grupos: agrupar(titulos, naturezas), resumo, naturezas };
}

const ORDEM_NATUREZA = { recebimentos: 0, pagamentos: 1 };
const ORDENS = new Set(['vencimento', 'data_lancamento', 'data_pagamento', 'documento', 'pessoa_nome', 'valor', 'valor_pago']);

/** Partes na ordem do relatório: natureza (recebimentos primeiro), grupo e a coluna escolhida (padrão vencimento). */
function ordenar(titulos, grupos, ordem, direcao) {
	const posicao = new Map(grupos.map((g, i) => [g.chave, i]));
	const campo = ORDENS.has(ordem) ? ordem : 'vencimento';
	return [...titulos].sort((x, y) => (ORDEM_NATUREZA[x.natureza] - ORDEM_NATUREZA[y.natureza])
		|| (posicao.get(x.grupo_chave) - posicao.get(y.grupo_chave))
		|| rt.comparar(x[campo], y[campo], direcao === 'desc' ? 'desc' : 'asc')
		|| rt.comparar(x.documento, y.documento, 'asc') || (x.codigo - y.codigo) || String(x.linha).localeCompare(String(y.linha)));
}

module.exports = { NATUREZAS, AGRUPAMENTOS, TIPOS_DATA, SITUACOES, VALORES, competenciasDoPeriodo, condicoes, sqlTitulos, montarTitulo, somar, resultado, agrupar, montar, ordenar };
