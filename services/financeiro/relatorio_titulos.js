const { QueryTypes } = require('sequelize');
const db_financeiro = require('../../databases/sq_financeiro');
const bancoEmpresa = require('../../utils/banco_empresa');
const filiais = require('../../utils/filiais_usuario');
const { compilar, ErroFiltro } = require('../../utils/filtro_avancado');

/*
 * Motor comum dos relatórios gerenciais de títulos do Financeiro (decisão 15a de 11/12/2026):
 *   - Relatório de recebimentos (375, controllers/financeiro/relatorio_recebimentos.js)
 *   - Relatório de pagamentos (386, controllers/financeiro/relatorio_pagamentos.js)
 *
 * Cada relatório monta a consulta dos títulos dele (ct_receb ou ct_pagar), a linha de cada título e a visibilidade;
 * aqui ficam as partes iguais: datas, empresas do filtro, filtro avançado, rateio proporcional (decisão 9a), grupos,
 * somas, ordem, cache e a resposta paginada (sintético: uma linha por grupo; analítico: os títulos com os subtotais).
 */

const P = () => bancoEmpresa.prefixo();
const PRI = () => `${P()}_principal`;
const PUB = () => `${P()}_publico`;
const FIN = () => bancoEmpresa.banco('financeiro');
const consultar = (sql, replacements) => db_financeiro.query(sql, { type: QueryTypes.SELECT, replacements });

const LIMITE_TITULOS = 100000;
// Linhas da consulta (uma por parte do rateio que atende): o título com rateio pode voltar em mais de uma
const LIMITE_LINHAS = LIMITE_TITULOS * 2;
const LIMITE_EXPORTACAO = 100000;
const CACHE_MS = 3 * 60 * 1000;
const CACHE_MAX = 30;
const GRAFICO_MAX = 15;
const LOTE_RATEIO = 5000;

const n = (v) => Number(v) || 0;
const r2 = (v) => Math.round(n(v) * 100) / 100;
const p2 = (x) => String(x).padStart(2, '0');
const iso = (d) => `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`;
const dataValida = (v) => /^\d{4}-\d{2}-\d{2}$/.test(v || '') && !isNaN(new Date(`${v}T12:00:00`));
const dataOu = (v) => {
	const s = v instanceof Date ? iso(v) : String(v || '').slice(0, 10);
	return dataValida(s) && s > '1900-01-01' ? s : null;
};
const br = (d) => (d ? `${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(0, 4)}` : '');
const semAcento = (t) => String(t || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
const inteiro = (v) => (/^\d{1,9}$/.test(String(v ?? '').trim()) ? Number(v) : 0);
const valida = (c) => `(${c} > '1900-01-01')`;
const semData = (c) => `(${c} IS NULL OR ${c} <= '1900-01-01')`;
const limpo = (t) => String(t ?? '').replace(/\s+/g, ' ').trim();
// Telefones de preenchimento ("(00)0000-0000", "(  )    -") não aparecem
const telefone = (t) => (/\d/.test(String(t || '').replace(/0/g, '')) ? limpo(t) : '');

/** Parâmetro do sistema (principal.parametros), em maiúsculas; vazio se não existir. */
async function parametro(coluna) {
	const [p] = await consultar(`SELECT ${coluna} v FROM ${PRI()}.parametros LIMIT 1`).catch(() => [null]);
	return p ? String(p.v || '').toUpperCase() : '';
}

/** Nome da empresa como o parâmetro EXIBIR_NOME_FILIAL manda (R razão, F fantasia, senão o nome reduzido). */
const nomeEmpresa = (exibir) => (exibir === 'R' ? 'e.RAZAO_SOCIAL' : exibir === 'F' ? 'e.NOME_FANTASIA' : 'e.NOME_REDUZ');

/** Período (data inicial/final) e "Posição em" da requisição; { erro } quando a final é anterior à inicial. */
function periodo(q) {
	const ini = dataValida(q.data_inicial) ? q.data_inicial : '';
	const fim = dataValida(q.data_final) ? q.data_final : '';
	if (ini && fim && fim < ini) return { erro: { status: 422, corpo: { message: 'A data final é anterior à inicial.' } } };
	return { ini, fim, posicao: dataValida(q.posicao) ? q.posicao : '' };
}

/** Situações pedidas (lista separada por vírgula, só as do catálogo); padrão Pendentes. */
function situacoesDe(q, catalogo) {
	const lista = [...new Set(String(q.situacoes === undefined ? 'pendentes' : q.situacoes).split(',').map((s) => s.trim()).filter((s) => catalogo[s]))];
	return lista.length ? { lista } : { erro: { status: 422, corpo: { message: 'Marque ao menos uma situação.' } } };
}

/** Empresas do relatório: as liberadas ao usuário (null = todas) ou a pedida, se liberada (senão 403). */
async function filiaisDoFiltro(req, q) {
	const lista = await filiais.permitidas(req);
	const filial = inteiro(q.filial);
	if (!filial) return { lista };
	if (lista && !lista.includes(filial)) return { erro: { status: 403, corpo: { message: 'Esta empresa não está liberada para você.' } } };
	return { lista: [filial] };
}

/** Filtro avançado compilado pelo catálogo do relatório; { erro } 422 quando inválido. */
async function avancadoDe(q, cat, req) {
	if (!q.avancado) return { compilado: null };
	try {
		return { compilado: compilar(q.avancado, cat.campos(), { permitido: await cat.permitido(req) }) };
	} catch (e) {
		if (e instanceof ErroFiltro) return { erro: { status: 422, corpo: { message: e.message } } };
		throw e;
	}
}

/** Condição das empresas na coluna indicada (vazia quando vê todas). */
const condicaoFiliais = (lista, coluna) => (lista === null ? '' : `${coluna} IN (${lista.length ? lista.map(Number).join(',') : '-1'})`);

/**
 * Rateio nas condições (ajuste de 12/12/2026): o filtro avançado por plano, centro de custo, projeto ou atividade e a
 * regra dos planos fora do resultado valem para cada parte do rateio, não só para o título. A consulta do relatório
 * junta as linhas do rateio (apelido rta; o título sem rateio fica com uma linha só, rta.ID nulo) e as condições usam
 * a classificação da parte, igual à de aplicarRateio: plano e projeto/atividade da linha do rateio, ou os do título
 * quando a linha não tem; centro de custo sempre o da linha. Cada linha que atende volta com rateio_id; juntarPartes
 * refaz um título por linha e aplicarRateio deixa só as partes que atenderam.
 */
function sqlPartes(tabela, coluna) {
	const plano = `IF(rta.ID IS NULL OR IFNULL(rta.PLANO_ID, 0) = 0, ${tabela}.CENTRO_CUSTO, rta.PLANO_ID)`;
	const semProjeto = 'rta.ID IS NULL OR IFNULL(rta.PROJETO_ID, 0) = 0';
	return {
		join: `LEFT JOIN ${FIN()}.ct_rateio rta ON rta.${coluna} = ${tabela}.CODIGO AND IFNULL(rta.AGRUP_DESTINO, 0) = 0
		  LEFT JOIN ${PRI()}.plano_financeiro pfp ON pfp.CODIGO = ${plano} AND ${plano} > 0`,
		plano,
		centro: `IF(rta.ID IS NULL, ${tabela}.DEPART, IFNULL(rta.CENTROCUSTO_ID, 0))`,
		projeto: `IF(${semProjeto}, ${tabela}.ID_PROJETO, rta.PROJETO_ID)`,
		atividade: `IF(${semProjeto}, ${tabela}.ID_ATIVIDADE, IFNULL(rta.ATIVIDADE_ID, 0))`,
		foraResultado: "(pfp.CODIGO IS NULL OR pfp.TOTAL_RESULT = 'S')",
	};
}

/** Campos do filtro avançado com plano, centro de custo, projeto e atividade da parte do rateio (sqlPartes). */
function camposPorParte(campos, partes) {
	const saida = { ...campos };
	const troca = { plano_financeiro: partes.plano, centro_custo: partes.centro, projeto: partes.projeto, atividade: partes.atividade };
	for (const [chave, expr] of Object.entries(troca)) {
		if (!saida[chave]) continue;
		const { emLista, ...campo } = saida[chave];
		saida[chave] = { ...campo, sql: expr, semValor: `(IFNULL(${expr}, 0) = 0)` };
	}
	return saida;
}

/** Linhas da consulta (uma por parte que atende) → um título por código e, por título, as linhas do rateio que atendem. */
function juntarPartes(linhas) {
	const titulos = [];
	const atende = new Map();
	for (const l of linhas) {
		const k = n(l.codigo);
		if (!atende.has(k)) { atende.set(k, new Set()); titulos.push(l); }
		if (l.rateio_id !== null && l.rateio_id !== undefined) atende.get(k).add(n(l.rateio_id));
	}
	for (const l of titulos) delete l.rateio_id;
	return { linhas: titulos, atende };
}

/**
 * Rateio (decisão 9a): o título com linhas em ct_rateio vira uma parte por linha, com os valores na proporção dela
 * (VALOR da linha quando as linhas fecham o valor do título; senão PERCENTUAL quando os percentuais somam 100; senão
 * VALOR sobre a soma das linhas). coluna: RECEBER_ID ou PAGAR_ID.
 * atende (de juntarPartes): só as partes que atenderam às condições ficam. dividir: falso nos agrupamentos que não
 * são pelo rateio; aí o título continua numa linha só, com os valores das partes que ficaram (rateio_percentual).
 */
async function aplicarRateio(titulos, { coluna, valores, atende = null, dividir = true }) {
	if (!titulos.length) return titulos;
	const codigos = atende ? titulos.map((t) => t.codigo).filter((c) => atende.has(c) && atende.get(c).size) : titulos.map((t) => t.codigo);
	if (!codigos.length) return titulos;
	const linhas = [];
	for (let i = 0; i < codigos.length; i += LOTE_RATEIO) {
		const lote = codigos.slice(i, i + LOTE_RATEIO);
		linhas.push(...(await consultar(`SELECT ra.ID id, ra.${coluna} titulo, IFNULL(ra.PLANO_ID, 0) plano, IFNULL(ra.CENTROCUSTO_ID, 0) centro,
			IFNULL(ra.PROJETO_ID, 0) projeto, IFNULL(ra.ATIVIDADE_ID, 0) atividade, IFNULL(ra.VALOR, 0) valor, IFNULL(ra.PERCENTUAL, 0) percentual,
			TRIM(SUBSTRING_INDEX(p.NOME, '\\r', 1)) plano_nome, TRIM(cc.NOME) centro_nome, TRIM(po.DESCRICAO) projeto_nome, TRIM(pa.DESCRICAO) atividade_nome
			FROM ${FIN()}.ct_rateio ra
			LEFT JOIN ${PRI()}.plano_financeiro p ON p.CODIGO = ra.PLANO_ID
			LEFT JOIN ${PRI()}.centro_custo cc ON cc.CODIGO = ra.CENTROCUSTO_ID
			LEFT JOIN ${PUB()}.projeto po ON po.ID_PROJETO = ra.PROJETO_ID
			LEFT JOIN ${PUB()}.projeto_atividades pa ON pa.ID_ATIVIDADE = ra.ATIVIDADE_ID
			WHERE ra.${coluna} IN (:lote) AND IFNULL(ra.AGRUP_DESTINO, 0) = 0 ORDER BY ra.${coluna}, ra.ID`, { lote })));
	}
	const porTitulo = new Map();
	for (const l of linhas) {
		const k = n(l.titulo);
		if (!porTitulo.has(k)) porTitulo.set(k, []);
		porTitulo.get(k).push(l);
	}
	const saida = [];
	for (const t of titulos) {
		const partes = porTitulo.get(t.codigo);
		if (!partes || !partes.length) { saida.push(t); continue; }
		const somaPerc = partes.reduce((s, p) => s + n(p.percentual), 0);
		const somaValor = partes.reduce((s, p) => s + n(p.valor), 0);
		// Linhas que fecham o valor do título: a fração vem do valor de cada uma (exato, sem o arredondamento do
		// percentual de 3 casas); senão, do percentual quando ele soma 100, ou do valor sobre a soma das linhas
		const valoresFecham = somaValor > 0 && Math.abs(somaValor - n(t.valor)) < 0.01;
		const usarPerc = !valoresFecham && Math.abs(somaPerc - 100) < 0.5;
		if (!usarPerc && somaValor <= 0) { saida.push(t); continue; }
		const ficam = atende && atende.has(t.codigo) ? atende.get(t.codigo) : null;
		const escolhidas = [];
		for (const [i, p] of partes.entries()) {
			if (ficam && !ficam.has(n(p.id))) continue;
			escolhidas.push({ i, p, fracao: usarPerc ? n(p.percentual) / 100 : n(p.valor) / somaValor });
		}
		if (!escolhidas.length) continue;
		if (!dividir) {
			if (escolhidas.length === partes.length) { saida.push(t); continue; }
			const fracao = escolhidas.reduce((s, e) => s + e.fracao, 0);
			const o = { ...t, rateio_percentual: r2(fracao * 100) };
			for (const k of valores) o[k] = t[k] * fracao;
			saida.push(o);
			continue;
		}
		for (const { i, p, fracao } of escolhidas) {
			const o = { ...t, linha: `${t.codigo}-${i + 1}`, rateio_percentual: r2(fracao * 100) };
			for (const k of valores) o[k] = t[k] * fracao;
			if (n(p.plano)) { o.plano_financeiro = n(p.plano); o.plano_financeiro_nome = limpo(p.plano_nome); }
			o.centro_custo = n(p.centro); o.centro_custo_nome = limpo(p.centro_nome);
			if (n(p.projeto)) {
				o.projeto = n(p.projeto); o.projeto_nome = limpo(p.projeto_nome); o.atividade = n(p.atividade);
				o.atividade_chave = `${o.projeto}/${o.atividade}`;
				o.atividade_nome = [o.projeto_nome || `Projeto ${o.projeto}`, o.atividade ? limpo(p.atividade_nome) || `Atividade ${o.atividade}` : ''].filter(Boolean).join(' / ');
			}
			saida.push(o);
		}
	}
	return saida;
}

/** Projeto e atividade do título como chave e nome do grupo "Projeto/atividade". */
function projetoAtividade(t, projetoNome, atividadeNome) {
	t.atividade_chave = `${t.projeto}/${t.atividade}`;
	t.atividade_nome = t.projeto ? [limpo(projetoNome) || `Projeto ${t.projeto}`, t.atividade ? limpo(atividadeNome) || `Atividade ${t.atividade}` : ''].filter(Boolean).join(' / ') : '';
}

/** Chave e nome do grupo do título (a = item de AGRUPAMENTOS). */
function grupoDe(t, a) {
	if (!a.chave) return { chave: 'total', nome: 'Total geral', sub: '' };
	const chave = t[a.chave];
	const vazio = chave === null || chave === undefined || chave === '' || chave === 0 || chave === '0/0';
	if (a.data) return { chave: chave || '', nome: chave ? br(chave) : a.vazio, sub: '' };
	const nome = vazio ? a.vazio || '(Sem informação)' : limpo(t[a.nome]) || `Código ${chave}`;
	return { chave: vazio ? '' : String(chave), nome, sub: a.sub ? t[a.sub] || '' : '' };
}

/** Soma dos valores de uma lista de títulos (títulos contados uma vez mesmo divididos pelo rateio). */
function somar(lista, valores) {
	const s = { titulos: new Set(lista.map((t) => t.codigo)).size };
	for (const k of valores) s[k] = lista.reduce((x, t) => x + n(t[k]), 0);
	return s;
}

/** Grupos (sintético): uma linha por grupo com as somas; extra(grupo, itens) acrescenta campos do relatório. */
function agrupar(titulos, valores, extra) {
	const mapa = new Map();
	for (const t of titulos) {
		if (!mapa.has(t.grupo_chave)) mapa.set(t.grupo_chave, { chave: t.grupo_chave, nome: t.grupo_nome, sub: t.grupo_sub, itens: [] });
		mapa.get(t.grupo_chave).itens.push(t);
	}
	return [...mapa.values()].map((g) => {
		const o = { chave: g.chave, nome: g.nome, sub: g.sub, ...somar(g.itens, valores) };
		// Grupo com parte de título rateado: a listagem de títulos mostra o valor inteiro (aviso na ação da tela)
		if (g.itens.some((t) => t.rateio_percentual !== undefined && t.rateio_percentual < 100)) o.com_rateio = true;
		return extra ? { ...o, ...extra(g.itens) } : o;
	});
}

const numerico = (v) => typeof v === 'number' || (v !== null && v !== undefined && v !== '' && /^-?\d+(\.\d+)?$/.test(String(v)));

/** Comparação com nulos por último. */
function comparar(a, b, direcao) {
	const vazioA = a === null || a === undefined || a === '';
	const vazioB = b === null || b === undefined || b === '';
	if (vazioA !== vazioB) return vazioA ? 1 : -1;
	if (vazioA) return 0;
	const fator = direcao === 'desc' ? -1 : 1;
	if (numerico(a) && numerico(b)) return (n(a) - n(b)) * fator;
	return String(a).localeCompare(String(b), 'pt-BR', { numeric: true, sensitivity: 'base' }) * fator;
}

/** Ordem dos grupos: pela chave nas datas, senão pelo nome (o "(Sem ...)" no fim). */
function compararGrupos(a, x, y) {
	if (a.natural) return comparar(x.chave, y.chave, 'asc');
	if (!x.chave !== !y.chave) return x.chave ? -1 : 1;
	return comparar(x.nome, y.nome, 'asc');
}

/** Cópia com os valores em 2 casas. */
function arredondar(o, campos) {
	const r = { ...o };
	for (const k of campos) if (r[k] !== undefined && r[k] !== null) r[k] = r2(r[k]);
	return r;
}

/**
 * Títulos do relatório com cache de 3 minutos por chave (usuário e filtros): busca, ordem e páginas não consultam de
 * novo. montar() devolve { titulos, data_referencia } ou { excedeu: true }; o grupo de cada título é preenchido aqui.
 */
async function cacheado(cache, chave, a, montar) {
	const guardado = cache.get(chave);
	if (guardado && Date.now() - guardado.em < CACHE_MS) return guardado;
	const r = await montar();
	if (r.excedeu) return r;
	for (const t of r.titulos) {
		const g = grupoDe(t, a);
		t.grupo_chave = g.chave;
		t.grupo_nome = g.nome;
		t.grupo_sub = g.sub;
	}
	const novo = { ...r, em: Date.now() };
	if (cache.size >= CACHE_MAX) cache.delete(cache.keys().next().value);
	cache.set(chave, novo);
	return novo;
}

/**
 * Resposta do GET do relatório (cfg do relatório):
 *   agrupamentos  AGRUPAMENTOS do catálogo; colunas: catálogo das colunas do analítico
 *   valores       campos de valor somados; total: o campo que dá a participação e o gráfico (ex.: total_atualizado)
 *   texto(t)      texto em que a busca procura; extraGrupo(itens): campos a mais na linha do grupo
 *   extras        campos de valor a arredondar além dos somados
 */
function responder(res, ctx, r, q, cfg) {
	if (r.excedeu) {
		return res.status(422).json({ message: `O relatório passa de ${LIMITE_TITULOS.toLocaleString('pt-BR')} títulos. Escolha um período ou mais filtros.` });
	}
	const a = cfg.agrupamentos[ctx.agrupar];
	const campos = [...cfg.valores, ...(cfg.extras || [])];
	const arr = (o) => arredondar(o, campos);

	const texto = semAcento(String(q.texto || '').trim());
	let titulos = r.titulos;
	if (texto) titulos = titulos.filter((t) => semAcento(cfg.texto(t)).includes(texto));

	const resumo = arr(somar(titulos, cfg.valores));
	const offset = Math.max(0, n(q.offset));
	const limite = q.limit === '-1' ? LIMITE_EXPORTACAO : Math.min(n(q.limit) || 50, 500);
	const grupos = agrupar(titulos, cfg.valores, cfg.extraGrupo ? (itens) => cfg.extraGrupo(itens, a) : null);
	const grafico = [...grupos].sort((x, y) => Math.abs(y[cfg.total]) - Math.abs(x[cfg.total])).slice(0, GRAFICO_MAX)
		.map((g) => ({ nome: g.nome, total: r2(g[cfg.total]) }));
	const comum = {
		tipo: ctx.tipo, agrupar: ctx.agrupar, agrupamento: a.rotulo, rateio: !!a.rateio, resumo, grafico, colunas: ctx.colunas, nome: ctx.nome,
		data_referencia: r.data_referencia, posicao: ctx.posicao || null, grupos_total: grupos.length,
		// Aviso da visibilidade (ex.: usuário sem empresa liberada), para a tela explicar a lista vazia
		...(ctx.aviso ? { aviso: ctx.aviso } : {}),
	};

	if (ctx.tipo === 'sintetico') {
		if (q.somente_total === '1') return res.json({ total: grupos.length });
		const permitidos = new Set(['nome', 'titulos', ...campos, 'participacao']);
		const campo = permitidos.has(q.ordem) ? q.ordem : null;
		const direcao = q.direcao === 'desc' ? 'desc' : 'asc';
		const base = resumo[cfg.total];
		let linhas = grupos.map((g) => ({ ...g, participacao: base ? (g[cfg.total] / base) * 100 : null }));
		linhas.sort((x, y) => (campo && campo !== 'nome' ? comparar(x[campo], y[campo], direcao) || compararGrupos(a, x, y) : (direcao === 'desc' ? -1 : 1) * compararGrupos(a, x, y)));
		linhas = linhas.slice(offset, offset + limite).map((g) => ({ ...arr(g), participacao: g.participacao === null ? null : Math.round(g.participacao * 100) / 100 }));
		return res.json({ ...comum, data: linhas, total: grupos.length });
	}

	// Analítico: os títulos na ordem dos grupos; dentro do grupo, pela coluna escolhida (padrão: vencimento)
	if (q.somente_total === '1') return res.json({ total: titulos.length });
	const ordens = new Set(Object.values(cfg.colunas).map((c) => c.ordem).filter(Boolean));
	const campo = ordens.has(q.ordem) ? q.ordem : 'vencimento';
	const direcao = q.direcao === 'desc' ? 'desc' : 'asc';
	const ordemGrupo = new Map([...grupos].sort((x, y) => compararGrupos(a, x, y)).map((g, i) => [g.chave, i]));
	const lista = [...titulos].sort((x, y) => (ordemGrupo.get(x.grupo_chave) - ordemGrupo.get(y.grupo_chave))
		|| comparar(x[campo], y[campo], direcao) || comparar(x.documento, y.documento, 'asc') || (x.codigo - y.codigo));
	const pagina = lista.slice(offset, offset + limite).map(arr);
	// Subtotais dos grupos que aparecem na página (a tela desenha a linha do grupo antes do primeiro título dele)
	const subtotais = {};
	for (const g of grupos) if (pagina.some((t) => t.grupo_chave === g.chave)) subtotais[g.chave] = arr(g);
	return res.json({ ...comum, data: pagina, total: lista.length, subtotais, ordem: campo, direcao });
}

/** Empresas liberadas ao usuário para o seletor da tela, com o nome pelo EXIBIR_NOME_FILIAL. */
async function empresasDoUsuario(req) {
	const permitidas = await filiais.permitidas(req);
	const exibir = await parametro('EXIBIR_NOME_FILIAL');
	return consultar(`SELECT FILIAL AS valor, CONCAT(FILIAL, ' - ', IFNULL(NULLIF(TRIM(${nomeEmpresa(exibir)}), ''), TRIM(e.RAZAO_SOCIAL))) AS texto
		FROM ${PRI()}.empresas e${permitidas === null ? '' : ` WHERE FILIAL IN (${permitidas.length ? permitidas.map(Number).join(',') : '-1'})`} ORDER BY FILIAL`);
}

module.exports = {
	LIMITE_TITULOS, LIMITE_LINHAS, P, PRI, PUB, FIN, consultar,
	n, r2, iso, dataValida, dataOu, br, semAcento, inteiro, valida, semData, limpo, telefone,
	parametro, nomeEmpresa, periodo, situacoesDe, filiaisDoFiltro, avancadoDe, condicaoFiliais,
	aplicarRateio, sqlPartes, camposPorParte, juntarPartes, projetoAtividade, grupoDe, somar, agrupar, comparar, compararGrupos, arredondar, cacheado, responder, empresasDoUsuario,
};
