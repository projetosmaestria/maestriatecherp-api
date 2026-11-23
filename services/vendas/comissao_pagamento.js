const b = require('../financeiro/baixa/banco');
const titulo = require('../financeiro/baixa/titulo');
const contasPagar = require('../financeiro/contas_pagar');

/*
 * Pagamento das comissões dos vendedores (Gerenciador de comissões; desktop VENDAS/GerencComiss.pas btnGERARClick +
 * VENDAS/ParcComis.pas) e o estorno desse pagamento (desktop FINANCEIRO/PAGAR.pas 2106-2153, exclusão do título).
 *
 * "Paga", como no desktop, quer dizer "pagamento gerado": o título foi criado no contas a pagar (financeiro.ct_pagar),
 * a comissão ficou com COMIS_PAGA = COMISSAO e DATA_PGTO = dia da geração, e cada comissão ficou ligada aos títulos
 * em financeiro.contas_comis (CONTA = título, COD_NF + VEND + ITEM = a chave da comissão; ITEM = COD_REC). Esse
 * vínculo é o que o desktop usa para estornar ao excluir o título.
 *
 *   gerar(t, dados)             cria os títulos (titulo.inserirPagar, em aberto: passam pela alçada por gatilho), liga as
 *                               comissões e marca como pagas; tudo na transação de quem chama.
 *   pagamento(t, { comissoes, titulos })   o "pagamento" completo a partir de comissões ou de títulos: todos os títulos e
 *                               todas as comissões ligados entre si (um título cobre várias notas; uma comissão pode
 *                               estar em vários títulos — parcelas). O estorno vale para o conjunto inteiro.
 *   bloqueios(t, titulos)       por que cada título não pode ser excluído (baixado, lançamento em conta, em remessa...)
 *   estornar(t, pagamento)      zera COMIS_PAGA/DATA_PGTO das comissões, apaga os vínculos e exclui os títulos
 *                               (contasPagar.excluir, a mesma exclusão do DELETE /contas_pagar).
 *
 * Correções em relação ao desktop: transação única (o desktop grava sem transação), comissão marcada pelo CODIGO da
 * linha (e não pela chave COD_NF + VEND + COD_REC), rateio por projeto/centro de custo/atividade do título a receber
 * com o valor de cada grupo (o desktop somava o valor errado e trocava projeto por centro) e cada comissão ligada só aos
 * títulos do seu grupo.
 */

const PAGA = "(CP.DATA_PGTO > '1900-01-01' OR CP.comis_paga <> 0)";
const r2 = b.r2;
const ErroBaixa = b.ErroBaixa;

/** Comissões pelo CODIGO, com o que a geração e o estorno precisam (com `travar`, FOR UPDATE). */
async function lerComissoes(t, ids, { travar = false } = {}) {
	const lista = [...new Set((ids || []).map(Number).filter((n) => n > 0))];
	if (!lista.length) return [];
	return b.consultar(`SELECT CP.CODIGO AS id, CP.COD_NF AS nota, CP.VEND AS vendedor, CP.COD_REC AS titulo, CP.BASE AS base,
			CP.COMISSAO AS comissao, CP.comis_paga AS comissao_paga, IF(CP.DATA_PGTO > '1900-01-01', DATE_FORMAT(CP.DATA_PGTO, '%Y-%m-%d'), NULL) AS data_pgto,
			CP.LIBERADO AS liberado, IF(${PAGA}, 1, 0) AS paga, IF(N.CODIGO IS NULL, 1, 0) AS orfa_nota,
			IF(CP.COD_REC > 0 AND R.CODIGO IS NULL, 1, 0) AS orfa_titulo, N.NUMERO_NF AS numero_nf, COALESCE(N.FILIAL, R.FILIAL) AS filial,
			IFNULL(R.ID_PROJETO, 0) AS projeto, IFNULL(R.ID_ATIVIDADE, 0) AS atividade, IFNULL(R.DEPART, 0) AS centro_custo
		FROM ${b.PRI()}.comis_pgto CP
		LEFT JOIN ${b.FIN()}.ct_receb R ON R.CODIGO = CP.COD_REC AND CP.COD_REC > 0
		LEFT JOIN ${b.PRI()}.cad_nf N ON N.CODIGO = CP.COD_NF
		WHERE CP.CODIGO IN (:lista) ORDER BY CP.CODIGO ${travar ? 'FOR UPDATE' : ''}`, { lista }, t);
}

const chave = (c) => `${Number(c.nota)}|${Number(c.vendedor)}|${Number(c.titulo)}`;

/**
 * O pagamento completo (fecho dos vínculos de contas_comis): parte das comissões e/ou dos títulos e junta, até não mudar
 * mais, os títulos ligados às comissões e as comissões ligadas aos títulos. Devolve { titulos: [códigos], chaves:
 * [{ nota, vendedor, titulo }], vinculos: [linhas de contas_comis], comissoes: [linhas de comis_pgto das chaves] }.
 */
async function pagamento(t, { comissoes = [], titulos = [] } = {}) {
	const chaves = new Map();
	const contas = new Set((titulos || []).map(Number).filter((n) => n > 0));
	for (const c of await lerComissoes(t, comissoes)) chaves.set(chave(c), { nota: Number(c.nota), vendedor: Number(c.vendedor), titulo: Number(c.titulo) });
	let vinculos = [];
	for (let volta = 0; volta < 20; volta++) {
		const antes = `${chaves.size}|${contas.size}`;
		const ou = [...chaves.values()].map((_, i) => `(CC.COD_NF = :n${i} AND CC.VEND = :v${i} AND CC.ITEM = :i${i})`);
		const repl = {};
		[...chaves.values()].forEach((c, i) => { repl[`n${i}`] = c.nota; repl[`v${i}`] = c.vendedor; repl[`i${i}`] = c.titulo; });
		const filtros = [];
		if (ou.length) filtros.push(...ou);
		if (contas.size) { filtros.push('CC.CONTA IN (:contas)'); repl.contas = [...contas]; }
		if (!filtros.length) break;
		vinculos = await b.consultar(`SELECT CC.CODIGO AS id, CC.CONTA AS conta, CC.COD_NF AS nota, CC.VEND AS vendedor, CC.ITEM AS titulo
			FROM ${b.FIN()}.contas_comis CC WHERE ${filtros.join(' OR ')}`, repl, t);
		for (const v of vinculos) {
			contas.add(Number(v.conta));
			chaves.set(chave(v), { nota: Number(v.nota), vendedor: Number(v.vendedor), titulo: Number(v.titulo) });
		}
		if (`${chaves.size}|${contas.size}` === antes) break;
	}
	let linhas = [];
	if (chaves.size) {
		const ou = [...chaves.values()].map((_, i) => `(CP.COD_NF = :n${i} AND CP.VEND = :v${i} AND CP.COD_REC = :i${i})`);
		const repl = {};
		[...chaves.values()].forEach((c, i) => { repl[`n${i}`] = c.nota; repl[`v${i}`] = c.vendedor; repl[`i${i}`] = c.titulo; });
		const ids = (await b.consultar(`SELECT CP.CODIGO AS id FROM ${b.PRI()}.comis_pgto CP WHERE ${ou.join(' OR ')}`, repl, t)).map((x) => x.id);
		linhas = await lerComissoes(t, ids);
	}
	// Só os títulos que de fato são pagamento de comissão (têm vínculo); os informados sem vínculo voltam em `semVinculo`
	const comVinculo = new Set(vinculos.map((v) => Number(v.conta)));
	return {
		titulos: [...contas].filter((c) => comVinculo.has(c)).sort((a, c) => a - c), chaves: [...chaves.values()], vinculos, comissoes: linhas,
		semVinculo: (titulos || []).map(Number).filter((c) => c > 0 && !comVinculo.has(c)),
	};
}

/** Títulos a pagar com o que a tela mostra antes do estorno. */
async function lerTitulos(t, codigos) {
	if (!codigos.length) return [];
	return b.consultar(`SELECT P.CODIGO AS codigo, P.DOCUMENTO AS documento, P.VALOR AS valor, P.FILIAL AS filial, P.PARCELA AS parcela,
			IF(P.VENCIMENTO > '1900-01-01', DATE_FORMAT(P.VENCIMENTO, '%Y-%m-%d'), NULL) AS vencimento, P.FORNECEDOR AS fornecedor,
			COALESCE(NULLIF(TRIM(F.NOME_FANTASIA), ''), TRIM(F.RAZAO_SOCIAL)) AS fornecedor_nome
		FROM ${b.FIN()}.ct_pagar P LEFT JOIN ${b.PUB()}.cad_forn F ON F.CODIGO = P.FORNECEDOR
		WHERE P.CODIGO IN (:codigos) ORDER BY P.VENCIMENTO, P.CODIGO`, { codigos }, t);
}

/** Por que os títulos não podem ser excluídos (mesma regra do DELETE /contas_pagar). Map código → [motivos]. */
function bloqueios(t, codigos) {
	return contasPagar.bloqueiosExclusao(codigos, t);
}

/**
 * Só a parte das comissões do estorno (o DELETE /contas_pagar exclui os títulos por conta própria): zera COMIS_PAGA e
 * DATA_PGTO das comissões do pagamento e apaga os vínculos dos títulos. Devolve quantas comissões mudaram.
 */
async function estornarComissoes(t, pag) {
	let comissoes = 0;
	for (const c of pag.chaves) {
		// Como o desktop: pela chave da comissão (COD_NF + VEND + COD_REC), que é o que contas_comis guarda
		comissoes += await b.executar(`UPDATE ${b.PRI()}.comis_pgto SET comis_paga = 0, DATA_PGTO = '0000-00-00'
			WHERE COD_NF = :nota AND VEND = :vendedor AND COD_REC = :titulo`, c, t);
	}
	if (pag.titulos.length) await b.executar(`DELETE FROM ${b.FIN()}.contas_comis WHERE CONTA IN (:contas)`, { contas: pag.titulos }, t);
	return comissoes;
}

/** Estorna o pagamento inteiro (resultado de `pagamento`): comissões voltam a "sem pagamento" e os títulos são excluídos. */
async function estornar(t, pag) {
	const comissoes = await estornarComissoes(t, pag);
	const excluidos = pag.titulos.length ? await contasPagar.excluir(pag.titulos, t) : 0;
	return { comissoes, titulos: excluidos };
}

// ---------- geração ----------

const dataIso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
function somarDias(iso, dias) {
	const d = new Date(`${iso}T12:00:00`);
	d.setDate(d.getDate() + dias);
	return dataIso(d);
}

/** Divide `total` em `n` parcelas de 2 casas; a última leva a diferença. */
function dividir(total, n) {
	const parte = Math.floor((total / n) * 100) / 100;
	const lista = Array.from({ length: n }, () => parte);
	lista[n - 1] = r2(total - parte * (n - 1));
	return lista;
}

/**
 * Grupos do rateio (opção "dividir as parcelas por" do desktop): sem `dividir`, um grupo só com tudo; com projeto,
 * atividade e/ou centro de custo, um grupo por combinação do título a receber de cada comissão.
 */
function grupos(comissoes, criterios = []) {
	const usa = (c) => criterios.includes(c) || (c === 'projeto' && criterios.includes('atividade'));
	const mapa = new Map();
	for (const c of comissoes) {
		const g = { projeto: usa('projeto') ? Number(c.projeto) || 0 : null, atividade: usa('atividade') ? Number(c.atividade) || 0 : null, centro_custo: usa('centro_custo') ? Number(c.centro_custo) || 0 : null };
		const k = `${g.projeto}|${g.atividade}|${g.centro_custo}`;
		if (!mapa.has(k)) mapa.set(k, { ...g, comissoes: [], total: 0 });
		const item = mapa.get(k);
		item.comissoes.push(c);
		item.total = r2(item.total + Number(c.comissao));
	}
	return [...mapa.values()];
}

/**
 * Parcelas de cada grupo: as informadas (`parcelas`, só sem rateio) ou geradas por quantidade, dias até a primeira e
 * intervalo, como o GeraParcelas do desktop (vencimento = hoje + dias + intervalo × (n − 1)).
 */
function montarParcelas(grupo, dados, hoje) {
	if (Array.isArray(dados.parcelas) && dados.parcelas.length) {
		return dados.parcelas.map((p, i) => ({
			numero: i + 1, valor: r2(p.valor), vencimento: String(p.vencimento || '').slice(0, 10),
			documento: String(p.documento || dados.documento || '').trim(), tipo_pagamento: Number(p.tipo_pagamento ?? dados.tipo_pagamento) || 0,
		}));
	}
	const n = Math.max(1, Math.min(60, parseInt(dados.quantidade, 10) || 1));
	const dias = Math.max(0, parseInt(dados.dias_primeira, 10) || 0);
	const intervalo = Math.max(0, dados.intervalo === undefined ? 30 : parseInt(dados.intervalo, 10) || 0);
	return dividir(grupo.total, n).map((valor, i) => ({
		numero: i + 1, valor, vencimento: somarDias(hoje, dias + intervalo * i),
		documento: String(dados.documento || '').trim(), tipo_pagamento: Number(dados.tipo_pagamento) || 0,
	}));
}

/**
 * Gera o pagamento (dados já validados pelo controller): { comissoes (linhas de lerComissoes, travadas), vendedor,
 * filial, fornecedor, plano, centro_custo, projeto, atividade, serie, competencia, historico, documento, parcelas |
 * quantidade/dias_primeira/intervalo, tipo_pagamento, dividir: ['projeto'|'atividade'|'centro_custo'] }.
 * Devolve { titulos: [{ codigo, valor, vencimento, documento, projeto, centro_custo }], comissoes: [ids] }.
 */
async function gerar(t, dados) {
	const hoje = b.agora().data;
	const lista = grupos(dados.comissoes, dados.dividir || []);
	const criados = [];
	for (const g of lista) {
		// Grupo do rateio só com devoluções (total ≤ 0) não gera título: o controller recusa antes (422)
		if (!(g.total > 0)) throw new ErroBaixa(422, 'Um dos grupos do rateio ficou com total zero ou negativo (devoluções). Gere sem dividir as parcelas.');
		const parcelas = montarParcelas(g, dados, hoje);
		const doGrupo = [];
		for (const p of parcelas) {
			const sufixo = parcelas.length > 1 ? `/${p.numero}` : '';
			const documento = `${(p.documento || `COMIS ${dados.vendedor}`).slice(0, 30 - sufixo.length)}${sufixo}`;
			const codigo = await titulo.inserirPagar(t, {
				filial: dados.filial, documento, fornecedor: dados.fornecedor, valor: p.valor, data: p.vencimento, lancamento: hoje,
				historico: dados.historico, plano: dados.plano,
				centro: g.centro_custo !== null ? g.centro_custo : dados.centro_custo,
				projeto: g.projeto !== null ? g.projeto : dados.projeto, atividade: g.atividade !== null ? g.atividade : dados.atividade,
				tipoPagamento: p.tipo_pagamento, competencia: dados.competencia, serie: dados.serie, parcela: p.numero,
			});
			doGrupo.push({ codigo: Number(codigo), valor: p.valor, vencimento: p.vencimento, documento });
		}
		// Cada comissão do grupo ligada a cada título do grupo (desktop: todas as comissões × todos os títulos)
		const vistas = new Set();
		for (const c of g.comissoes) {
			if (vistas.has(chave(c))) continue;
			vistas.add(chave(c));
			for (const tit of doGrupo) {
				await b.executar(`INSERT INTO ${b.FIN()}.contas_comis (CONTA, COD_NF, VEND, ITEM) VALUES (:conta, :nota, :vendedor, :titulo)`,
					{ conta: tit.codigo, nota: Number(c.nota), vendedor: Number(c.vendedor), titulo: Number(c.titulo) }, t);
			}
		}
		criados.push(...doGrupo.map((x) => ({ ...x, projeto: g.projeto, atividade: g.atividade, centro_custo: g.centro_custo })));
	}
	const ids = dados.comissoes.map((c) => Number(c.id));
	const marcadas = await b.executar(`UPDATE ${b.PRI()}.comis_pgto SET comis_paga = COMISSAO, DATA_PGTO = :hoje
		WHERE CODIGO IN (:ids) AND NOT (DATA_PGTO > '1900-01-01' OR comis_paga <> 0)`, { hoje, ids }, t);
	if (marcadas !== ids.length) throw new ErroBaixa(409, 'Alguma comissão foi paga por outro usuário enquanto o pagamento era gerado. Nada foi gravado; atualize a lista.');
	return { titulos: criados, comissoes: ids, data: hoje };
}

/** Valores do log de auditoria das comissões no formato da tela: R$ 1.234,56 e dd/mm/aaaa (data vazia ou do desktop zerada fica vazia). */
const reaisLog = (v) => `R$ ${(Math.round((Number(v) || 0) * 100) / 100).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const dataLog = (d) => {
	const t = d instanceof Date ? d.toISOString().slice(0, 10) : String(d || '').slice(0, 10);
	return /^\d{4}-\d{2}-\d{2}$/.test(t) && t > '1900-01-01' ? t.split('-').reverse().join('/') : '';
};

module.exports = { lerComissoes, pagamento, lerTitulos, bloqueios, estornar, estornarComissoes, gerar, grupos, dividir, montarParcelas, PAGA, ErroBaixa, reaisLog, dataLog };
