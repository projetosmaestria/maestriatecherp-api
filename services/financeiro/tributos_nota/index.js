const crypto = require('crypto');
const principal = require('../../../databases/sq_principal');
const b = require('../../fiscal/tributacao/banco');
const { gravarTributos } = require('../../fiscal/tributacao/nota');
const { ErroCalculo } = require('../../fiscal/tributacao/contexto');
const ibscbsDigitado = require('../../fiscal/tributacao/ibscbs_digitado');
const { calcularIbsCbs } = require('../../fiscal/tributacao/calculo/ibscbs');
const { linhaIbsCbs } = require('../../vendas/pedido_impostos');
const estoque = require('../../estoque/movimento');
const C = require('./campos');
const parcelas = require('./parcelas');
const trava = require('../../contabil/fechamento_fiscal/trava');
const travaMes = require('../../contabil/fechamento_fiscal/trava_documentos');

/*
 * Gerenciador de faturamentos > Alterar tributos (033.19), no lugar de VENDAS/AltTributos.pas do desktop. Decisões 1 a 6 de
 * docs/faturamento_saida/04_alterar_tributos.md:
 *   ler        a nota para a tela: itens, totais, o que pode ser alterado e o catálogo dos campos
 *   calcular   valores dos itens com o CST e as alíquotas digitados, pelo serviço de tributação (não grava)
 *   alterar    grava os itens digitados, refaz os totais dos impostos que mudaram, o total da nota e as parcelas
 *   recalcular nota inteira pelas regras fiscais: compara e, com `gravar`, regrava
 * Nota de mês fiscal fechado (docs/contador, etapa 5) abre só para consulta, e a gravação e a comparação respondem 409.
 * Tudo numa transação: se as parcelas não podem ser refeitas, nada é gravado. O log fica com quem chama.
 *
 * Com `espelho: true` (decisão 7; 033.35, no lugar de VENDAS/uAltTributosEspelho.pas) as mesmas funções leem e gravam o
 * espelho fiscal (cad_nf_espelho, mvto_*_espelho): sem parcelas, contas a pagar nem IBS/CBS. A confirmação do SPED já
 * gerado fica com quem chama.
 */

const { num, r2, texto } = C;
const PRI = b.PRI;
const executar = (sql, replacements, transaction) => principal.query(sql, { replacements, transaction });
const { moeda } = parcelas;

class ErroTributos extends Error {
	constructor(status, message, extra = {}) {
		super(message);
		this.status = status;
		this.extra = extra;
	}
}

/* ------------------------------------------------------------------ leitura */

const COLUNAS_NOTA = ['BASE_ICMS', 'VALOR_ICMS', 'VALOR_ICMS_REC', 'BASE_ICMS_SUB', 'VALOR_ICMS_SUB', 'BASE_IPI', 'VALOR_IPI', 'BASE_FCP', 'VALOR_FCP', 'BASE_FCPST', 'VALOR_FCPST',
	'VALOR_DIFAL', 'BASE_ICMS_MONOFASICO', 'VALOR_ICMS_MONOFASICO', 'VALOR_ICMS_DESONERADO', 'PIS_DEST', 'COFINS_DEST', 'TOTAL_NF'];
const ROTULOS_NOTA = {
	BASE_ICMS: 'Base do ICMS', VALOR_ICMS: 'ICMS', VALOR_ICMS_REC: 'ICMS recolhido', BASE_ICMS_SUB: 'Base do ICMS-ST', VALOR_ICMS_SUB: 'ICMS-ST', BASE_IPI: 'Base do IPI', VALOR_IPI: 'IPI',
	BASE_FCP: 'Base do FCP', VALOR_FCP: 'FCP', BASE_FCPST: 'Base do FCP-ST', VALOR_FCPST: 'FCP-ST', VALOR_DIFAL: 'DIFAL', BASE_ICMS_MONOFASICO: 'Base do ICMS monofásico',
	VALOR_ICMS_MONOFASICO: 'ICMS monofásico', VALOR_ICMS_DESONERADO: 'ICMS desonerado', PIS_DEST: 'PIS', COFINS_DEST: 'COFINS', TOTAL_NF: 'Total da nota',
};
const COLUNAS_IBSCBS = {
	VALOR_BASE_CALCULO: 'Base do IBS/CBS', VALOR_IBS_ESTADUAL: 'IBS estadual', VALOR_IBS_MUNICIPAL: 'IBS municipal', VALOR_CBS: 'CBS',
};

/** Tabelas do espelho fiscal: as mesmas do faturamento com este sufixo. */
const sufixo = (espelho) => (espelho ? '_espelho' : '');

async function lerNota(codigo, t = null, travar = false, espelho = false) {
	const sx = sufixo(espelho);
	if (travar) await b.consultar(`SELECT CODIGO FROM ${PRI()}.cad_nf${sx} WHERE CODIGO = :codigo FOR UPDATE`, { codigo }, t);
	const nf = await b.primeira(`SELECT nf.*, TRIM(s.NOME) SERIE_NOME, TRIM(s.ORIGEM) ORIGEM_SERIE, tr.TIPO TIPO_TRANSACAO, tr.ENT_SAI, tr.TRIBUT, tr.GERA_CREDITO, tr.TOTAL_NF TR_TOTAL_NF, e.COBRANCA_FRETE,
			(SELECT COUNT(*) FROM ${PRI()}.mvto_servicos${sx} v WHERE v.CHAVE_MVTO = nf.CODIGO) QTD_SERVICOS
		FROM ${PRI()}.cad_nf${sx} nf
		LEFT JOIN ${PRI()}.series s ON s.CODIGO = nf.SERIE
		LEFT JOIN ${PRI()}.transacoes tr ON tr.CODIGO = nf.TRANSACAO AND tr.FILIAL = nf.FILIAL
		LEFT JOIN ${PRI()}.empresas e ON e.FILIAL = nf.FILIAL
		WHERE nf.CODIGO = :codigo`, { codigo }, t);
	if (!nf) throw new ErroTributos(404, espelho ? 'Esta nota não está no espelho fiscal.' : 'Faturamento não encontrado.');
	return nf;
}

const colunasDa = (tabela) => [...new Set(Object.values(C.CAMPOS).filter((x) => x.tabela === tabela).map((x) => `${tabela}.${x.coluna}`))].join(', ');

async function lerItens(codigo, t = null, travar = false, espelho = false) {
	const sx = sufixo(espelho);
	const [itens, ibscbs] = [
		await b.consultar(`SELECT p.CODIGO, p.ITEM, p.PRODUTO, TRIM(c.DESCRICAO) DESCRICAO, TRIM(p.CFOP) CFOP, p.QUANTIDADE, p.TOTAL, p.VALOR_DESCONTO, p.ENT_SAI, p.REGRA_ICMS,
				t.CODIGO TRIBUTO, ${colunasDa('p')}, ${colunasDa('t')}
			FROM ${PRI()}.mvto_produtos${sx} p
			LEFT JOIN ${PRI()}.mvto_tributos${sx} t ON t.CHAVE_MVTO = p.CHAVE_MVTO AND t.PROD_SERV = 'P' AND t.ITEM = p.ITEM
			LEFT JOIN ${b.PUB()}.cad_prod c ON c.CODIGO = p.PRODUTO
			WHERE p.CHAVE_MVTO = :codigo AND p.TIPO = 'F' ORDER BY p.ITEM${travar ? ' FOR UPDATE' : ''}`, { codigo }, t),
		espelho ? [] : await b.consultar(`SELECT i.* FROM ${PRI()}.mvto_produtos_ibscbs i JOIN ${PRI()}.mvto_produtos p ON p.CODIGO = i.MOVIMENTO_PRODUTO_ID
			WHERE p.CHAVE_MVTO = :codigo AND p.TIPO = 'F'`, { codigo }, t),
	];
	const porMovimento = new Map(ibscbs.map((i) => [num(i.MOVIMENTO_PRODUTO_ID), i]));
	return itens.map((i) => ({ ...i, IBSCBS: porMovimento.get(num(i.CODIGO)) || null }));
}

/** Marca da leitura: a gravação recusa se a nota mudou depois que a tela abriu. */
function versao(nf, itens) {
	const dados = [COLUNAS_NOTA.map((c) => num(nf[c])), texto(nf.SITUACAO_NFE), texto(nf.CANCELADA), itens.map((i) => [
		num(i.ITEM), ...Object.values(C.CAMPOS).map((x) => (C.ehNumero(x) ? num(i[x.coluna]) : texto(i[x.coluna]))), i.IBSCBS ? Object.keys(COLUNAS_IBSCBS).map((c) => num(i.IBSCBS[c])).concat(texto(i.IBSCBS.CLASSIFICACAO_TRIBUTARIA_IBSCBS)) : null,
	])];
	return crypto.createHash('md5').update(JSON.stringify(dados)).digest('hex');
}

/** IBS/CBS gravado no item → o formato que a janela de IBS/CBS usa (ibscbs_digitado.js); null sem classificação. Pura. */
function ibscbsDaLinha(l) {
	if (!l || !texto(l.CLASSIFICACAO_TRIBUTARIA_IBSCBS)) return null;
	const parte = (s) => ({ aliquota: num(l[`ALIQUOTA_${s}`]), reducao: num(l[`REDUCAO_ALIQUOTA_${s}`]), diferimento: num(l[`DIFERIMENTO_${s}`]), devolucao: texto(l[`DEVOLUCAO_${s}`]) === 'S' ? 'S' : 'N' });
	return {
		cst: texto(l.SITUACAO_TRIBUTARIA_IBSCBS), classificacao: texto(l.CLASSIFICACAO_TRIBUTARIA_IBSCBS),
		ibs_estadual: parte('IBS_ESTADUAL'), ibs_municipal: parte('IBS_MUNICIPAL'), cbs: parte('CBS'),
		...(texto(l.CLASSIFICACAO_TRIBUT_REGULAR_ID) ? {
			regular: {
				cst: texto(l.SITUACAO_TRIBUTARIA_REGULAR_ID), classificacao: texto(l.CLASSIFICACAO_TRIBUT_REGULAR_ID),
				ibs_estadual: num(l.ALIQUOTA_IBS_ESTADUAL_REGULAR), ibs_municipal: num(l.ALIQUOTA_IBS_MUNICIPAL_REGULAR), cbs: num(l.ALIQUOTA_CBS_REGULAR),
			},
		} : {}),
	};
}

const valoresIbsCbs = (l) => (l ? { base: r2(l.VALOR_BASE_CALCULO), ibs_estadual: r2(l.VALOR_IBS_ESTADUAL), ibs_municipal: r2(l.VALOR_IBS_MUNICIPAL), cbs: r2(l.VALOR_CBS), regra: num(l.REGRA_IBSCBS_ID) } : null);

const itemDaTela = (i) => ({
	item: num(i.ITEM), produto: num(i.PRODUTO), descricao: texto(i.DESCRICAO) || `Produto ${i.PRODUTO}`, cfop: texto(i.CFOP), quantidade: num(i.QUANTIDADE), total: r2(i.TOTAL), desconto: r2(i.VALOR_DESCONTO),
	digitado: !(num(i.REGRA_ICMS) > 0) && texto(i.CST).length >= 3,
	valores: Object.fromEntries(Object.entries(C.CAMPOS).map(([k, x]) => [k, C.ehNumero(x) ? num(i[x.coluna]) : texto(i[x.coluna])])),
	ibscbs: ibscbsDaLinha(i.IBSCBS), ibscbs_valores: valoresIbsCbs(i.IBSCBS),
});
const totaisDaTela = (nf) => COLUNAS_NOTA.map((c) => ({ campo: c.toLowerCase(), rotulo: ROTULOS_NOTA[c], valor: r2(nf[c]) }));

/**
 * Mês fiscal da nota fechado: a mensagem de como reabrir, ou '' (nota aberta ou que não entra na escrita fiscal).
 * No espelho, toda nota entra: vale a data da cópia, como na correção do Contábil.
 */
async function mesFechadoDaNota(nf, t = undefined, espelho = false) {
	const acao = 'alterar os tributos da nota';
	try {
		if (espelho) await trava.exigirAberto([{ filial: nf.FILIAL, data: nf.DATA_SAIDA_ENTRADA }], acao, (m) => new travaMes.ErroMesFechado(m), t);
		else await travaMes.exigirNotas(num(nf.CODIGO), acao, undefined, t);
		return '';
	} catch (e) {
		if (e instanceof travaMes.ErroMesFechado) return e.message;
		throw e;
	}
}

/** A nota para a tela de alteração. */
async function ler(codigo, { espelho = false } = {}) {
	const nf = await lerNota(codigo, null, false, espelho);
	const itens = await lerItens(codigo, null, false, espelho);
	const editavel = C.editavel(nf, { produtos: itens.length, servicos: num(nf.QTD_SERVICOS), espelho, mesFechado: await mesFechadoDaNota(nf, undefined, espelho) });
	return {
		codigo: num(nf.CODIGO), numero: num(nf.NUMERO_NF), serie: texto(nf.SERIE_NOME) || String(nf.SERIE), filial: num(nf.FILIAL), entrada: texto(nf.ENT_SAI) === 'E', espelho,
		versao: versao(nf, itens), editavel, catalogo: C.catalogo().map((g) => ({ ...g, campos: g.campos.filter((x) => editavel.campos.includes(x.chave) || !editavel.campos.length || editavel.so_pis_cofins) }))
			.filter((g) => g.campos.length && (g.grupo !== 'creditos' || texto(nf.ENT_SAI) === 'E')),
		totais: totaisDaTela(nf),
		totais_complemento: editavel.totais.map((k) => ({ chave: k, rotulo: C.TOTAIS_COMPLEMENTO[k][1], valor: r2(nf[C.TOTAIS_COMPLEMENTO[k][0]]) })),
		itens: itens.map(itemDaTela),
	};
}

/* ------------------------------------------------------------------ cálculo do que foi digitado */

const problemasDoCalculo = (e) => (Array.isArray(e.detalhes) && e.detalhes.length ? e.detalhes : [e.message]).map((d) => (typeof d === 'string' ? d : d.mensagem || d.message || '')).filter(Boolean);
async function comCalculo(fn) {
	try {
		return await fn();
	} catch (e) {
		if (!(e instanceof ErroCalculo)) throw e;
		const erros = problemasDoCalculo(e);
		throw new ErroTributos(422, `Não foi possível calcular os tributos. ${erros.join(' ')}`, { erros });
	}
}

/** Itens enviados pela tela, conferidos: [{ atual, novos, grupos, ibscbs }] só com os que mudaram. */
async function conferirItens(corpo, itens, editavel, t = null) {
	const erros = [];
	const porItem = new Map(itens.map((i) => [num(i.ITEM), i]));
	const vistos = new Set();
	const lidos = [];
	for (const enviado of Array.isArray(corpo.itens) ? corpo.itens : []) {
		const n = num(enviado && enviado.item);
		const atual = porItem.get(n);
		if (!atual) { erros.push(`Item ${texto(enviado && enviado.item) || '?'}: não existe nesta nota.`); continue; }
		if (vistos.has(n)) { erros.push(`Item ${n}: enviado mais de uma vez.`); continue; }
		vistos.add(n);
		const { novos, grupos } = C.lerItem(enviado, atual, editavel.campos, erros, editavel.motivo);
		let ibscbs = null;
		if (enviado.ibscbs !== undefined && enviado.ibscbs !== null) {
			if (!editavel.ibscbs) erros.push(`Item ${n}: o IBS/CBS não pode ser alterado nesta nota. ${editavel.motivo}`.trim());
			else {
				const r = ibscbsDigitado.ler(enviado.ibscbs, `Item ${n}`);
				erros.push(...r.erros);
				ibscbs = r.digitado;
			}
		}
		if (Object.keys(novos).length || ibscbs) lidos.push({ atual, novos, grupos, ibscbs });
	}
	const digitados = lidos.filter((l) => l.ibscbs);
	if (digitados.length) erros.push(...await ibscbsDigitado.completar(digitados.map((l) => ({ digitado: l.ibscbs, rotulo: `Item ${l.atual.ITEM}` })), { transaction: t }));
	if (erros.length) throw new ErroTributos(422, erros.join(' '), { erros });
	return lidos;
}

/** IBS/CBS do item com o ICMS que ficou: base = total − desconto − ICMS, como no cálculo da nota (calculo/item.js). */
function calcularIbsCbsDoItem(l, valorIcms) {
	const i = l.atual;
	const linha = i.IBSCBS || {};
	const r = calcularIbsCbs({
		base: num(i.TOTAL) - num(i.VALOR_DESCONTO) - num(valorIcms), regra: l.ibscbs,
		devolvido: { ibsEstadual: num(linha.VALOR_DEVOLUCAO_IBS_ESTADUAL), ibsMunicipal: num(linha.VALOR_DEVOLUCAO_IBS_MUNICIPAL), cbs: num(linha.VALOR_DEVOLUCAO_CBS) },
	});
	return { ...linhaIbsCbs(r), REGRA_IBSCBS_ID: l.mantemRegra ? (num(linha.REGRA_IBSCBS_ID) || null) : null };
}

/** ICMS alterado num item com IBS/CBS gravado: a base do IBS/CBS muda junto, com o mesmo CST e as mesmas alíquotas. */
async function acompanharIbsCbs(lidos, avisos, t) {
	for (const l of lidos.filter((x) => !x.ibscbs && x.novos.valor_icms !== undefined && x.atual.IBSCBS)) {
		const valor = ibscbsDaLinha(l.atual.IBSCBS);
		if (!valor) continue;
		const { digitado } = ibscbsDigitado.ler(valor);
		const erros = digitado ? await ibscbsDigitado.completar([{ digitado, rotulo: `Item ${l.atual.ITEM}` }], { transaction: t }) : ['inválido'];
		if (erros.length) { avisos.push(`Item ${l.atual.ITEM}: o IBS/CBS gravado não pôde ser recalculado com o novo ICMS. Abra o IBS/CBS do item e confira.`); continue; }
		l.ibscbs = digitado;
		l.mantemRegra = true;
	}
}

/**
 * Valores dos itens com o que foi digitado, pelo serviço de tributação. Só mudam os impostos que dependem do que o usuário
 * alterou: os demais ficam como estão na nota (podem ser os do documento do fornecedor).
 */
async function calcular(codigo, corpo, { espelho = false } = {}) {
	const nf = await lerNota(codigo, null, false, espelho);
	const itens = await lerItens(codigo, null, false, espelho);
	const editavel = C.editavel(nf, { produtos: itens.length, servicos: num(nf.QTD_SERVICOS), espelho });
	if (!editavel.pode) throw new ErroTributos(422, editavel.motivo);
	if (texto(nf.TRIBUT).toUpperCase() === 'N') throw new ErroTributos(422, 'A transação desta nota não calcula tributos: digite as bases e os valores.');
	const lidos = await conferirItens(corpo, itens, editavel);
	if (!lidos.length) return { itens: [], avisos: [] };
	const colunas = new Map(lidos.map((l) => [num(l.atual.ITEM), { ...C.colunasDoItem(l.novos).p, REGRA_ICMS: 0, CST: l.novos.cst || texto(l.atual.CST) || '000' }]));
	const { previsto, avisos } = await comCalculo(() => gravarTributos(codigo, { espelho, somenteCalcular: true, colunasProdutos: colunas }));
	const saida = [];
	for (const l of lidos) {
		const n = num(l.atual.ITEM);
		const p = previsto.produtos.find((x) => x.item === n);
		const afetados = new Set([...l.grupos].flatMap((g) => C.AFETA[g]));
		const valores = {};
		for (const [k, x] of Object.entries(C.CAMPOS)) {
			if (!p || !x.calculado || !afetados.has(x.grupo) || !editavel.campos.includes(k)) continue;
			const v = (x.tabela === 'p' ? p.colunas : p.tributos)[x.coluna];
			if (v !== undefined) valores[k] = x.tipo === 'numero' ? num(v) : r2(v);
		}
		l.novos = { ...l.novos, ...valores };
		saida.push({ l, n, valores });
	}
	await acompanharIbsCbs(lidos, avisos);
	return {
		itens: saida.map(({ l, n, valores }) => ({
			item: n, valores, ...(l.ibscbs ? { ibscbs_valores: valoresIbsCbs(calcularIbsCbsDoItem(l, l.novos.valor_icms !== undefined ? l.novos.valor_icms : l.atual.VALOR_ICMS)) } : {}),
		})),
		// Falta de regra fiscal não importa aqui: os impostos do item são os digitados
		avisos: [...new Set(avisos)].filter((a) => !/^Sem regra/i.test(a)),
	};
}

/* ------------------------------------------------------------------ totais */

const DO_PRODUTO = "t.PROD_SERV = 'P'";
// ICMS-ST: sem os itens com a ST retida antes (CST 60 e CSOSN 500), como o desktop
const COM_ST = `${DO_PRODUTO} AND RIGHT(TRIM(p.CST), 2) <> '60' AND RIGHT(TRIM(p.CST), 3) <> '500'`;
const soma = (coluna, condicao = DO_PRODUTO) => `SUM(IF(${condicao}, ${coluna}, 0))`;
const TOTAIS = {
	icms: { BASE_ICMS: soma('t.BASE_ICMS'), VALOR_ICMS: soma('t.VALOR_ICMS'), VALOR_ICMS_REC: soma('t.VALOR_REC_ICMS') },
	st: { BASE_ICMS_SUB: soma('t.BASE_SUBST', COM_ST), VALOR_ICMS_SUB: soma('t.VALOR_SUBST', COM_ST) },
	fcp: { BASE_FCP: soma('t.BASE_FCP'), VALOR_FCP: soma('t.VALOR_FCP') },
	fcpst: { BASE_FCPST: soma('t.BASE_FCPST'), VALOR_FCPST: soma('t.VALOR_FCPST') },
	difal: { VALOR_DIFAL: soma('t.VL_ICMS_UF_DEST') },
	mono: { BASE_ICMS_MONOFASICO: soma('p.BASE_ICMS_MONOFASICO'), VALOR_ICMS_MONOFASICO: soma('p.VALOR_ICMS_MONOFASICO') },
	ipi: { BASE_IPI: soma('t.BASE_IPI'), VALOR_IPI: soma('t.VALOR_IPI') },
	// Produtos e serviços, como a alteração do desktop grava
	pis_cofins: { PIS_DEST: 'SUM(t.VALOR_PIS)', COFINS_DEST: 'SUM(t.VALOR_COFINS)' },
};
// O CST decide se a ST do item entra no total: mudar o ICMS refaz também a ST
const gruposDosTotais = (grupos) => [...new Set([...grupos].flatMap((g) => (g === 'icms' ? ['icms', 'st'] : [g])))].filter((g) => TOTAIS[g]);
/** Parte do total da nota que vem dos impostos dos itens (calculo/item.js: PIS, COFINS e FCP-ST só com a marca da regra). */
const PARTE_DO_TOTAL = [soma('t.VALOR_IPI'), TOTAIS.st.VALOR_ICMS_SUB, soma('t.VALOR_REC_ICMS'), soma('t.VALOR_FCPST', `${DO_PRODUTO} AND p.SOMAR_FCP_TOTAL_NOTA_FISCAL = 'S'`),
	soma('t.VALOR_PIS', `${DO_PRODUTO} AND p.SOMAR_PIS_TOTAL_NOTA_FISCAL = 'S'`), soma('t.VALOR_COFINS', `${DO_PRODUTO} AND p.SOMAR_COFINS_TOTAL_NOTA_FISCAL = 'S'`)].join(' + ');

async function somar(codigo, expressoes, t, espelho = false) {
	const sx = sufixo(espelho);
	return b.primeira(`SELECT ${Object.entries(expressoes).map(([c, e]) => `ROUND(COALESCE(${e}, 0), 2) ${c}`).join(', ')} FROM ${PRI()}.mvto_tributos${sx} t
		LEFT JOIN ${PRI()}.mvto_produtos${sx} p ON p.CHAVE_MVTO = t.CHAVE_MVTO AND p.ITEM = t.ITEM AND p.TIPO = 'F' AND t.PROD_SERV = 'P'
		WHERE t.CHAVE_MVTO = :codigo`, { codigo }, t);
}

const gravarNota = (codigo, colunas, t, espelho = false) => (Object.keys(colunas).length
	? executar(`UPDATE ${PRI()}.cad_nf${sufixo(espelho)} SET ${Object.keys(colunas).map((c) => `${c} = :${c}`).join(', ')} WHERE CODIGO = :codigo`, { ...colunas, codigo }, t) : null);

/* ------------------------------------------------------------------ gravação */

async function avisosDaNota(t, antes, depois) {
	const avisos = [];
	if (Math.abs(num(antes.TOTAL_NF) - num(depois.TOTAL_NF)) >= 0.005 && !['', 'NAO_GERAR'].includes(texto(antes.GERA_CREDITO))) {
		avisos.push('A transação desta nota lança crédito ou título com o total da nota, e esse lançamento não muda: confira-o.');
	}
	const espelho = await b.primeira(`SELECT CODIGO FROM ${PRI()}.cad_nf_espelho WHERE CODIGO = :c LIMIT 1`, { c: num(antes.CODIGO) }, t);
	if (espelho) avisos.push('A nota também está no espelho fiscal, que não muda aqui: atualize-a em Contábil > Espelho fiscal.');
	return avisos;
}

const exibir = (campo, v) => (campo.tipo === 'valor' ? moeda(v) : C.ehNumero(campo) ? num(v).toLocaleString('pt-BR', { maximumFractionDigits: 7 }) : campo.opcoes ? campo.opcoes[texto(v)] || texto(v) : texto(v));

/** Diferença antes → depois dos itens e da nota, para o log e a resposta. */
function diferencas(nfAntes, nfDepois, itensAntes, itensDepois) {
	const totais = COLUNAS_NOTA.filter((c) => Math.abs(num(nfAntes[c]) - num(nfDepois[c])) >= 0.005)
		.map((c) => ({ campo: c.toLowerCase(), rotulo: ROTULOS_NOTA[c], antes: moeda(nfAntes[c]), depois: moeda(nfDepois[c]) }));
	const depoisPorItem = new Map(itensDepois.map((i) => [num(i.ITEM), i]));
	const itens = itensAntes.map((a) => {
		const d = depoisPorItem.get(num(a.ITEM)) || a;
		const mudancas = Object.entries(C.CAMPOS).filter(([, x]) => (x.tipo === 'valor' ? Math.abs(num(a[x.coluna]) - num(d[x.coluna])) >= 0.005 : !C.igual(x, a[x.coluna], d[x.coluna])))
			.map(([k, x]) => ({ campo: k, rotulo: x.grupo === 'pis_cofins' || x.grupo === 'creditos' ? x.rotulo : `${C.GRUPOS[x.grupo]} · ${x.rotulo}`, antes: exibir(x, a[x.coluna]), depois: exibir(x, d[x.coluna]) }));
		if (texto(a.CFOP) !== texto(d.CFOP)) mudancas.push({ campo: 'cfop', rotulo: 'CFOP', antes: texto(a.CFOP), depois: texto(d.CFOP) });
		const ia = a.IBSCBS || {};
		const id = d.IBSCBS || {};
		const cst = (l) => (texto(l.CLASSIFICACAO_TRIBUTARIA_IBSCBS) ? `${texto(l.SITUACAO_TRIBUTARIA_IBSCBS)} / ${texto(l.CLASSIFICACAO_TRIBUTARIA_IBSCBS)}` : '');
		if (cst(ia) !== cst(id)) mudancas.push({ campo: 'ibscbs_cst', rotulo: 'CST e classificação do IBS/CBS', antes: cst(ia), depois: cst(id) });
		for (const [c, rotulo] of Object.entries(COLUNAS_IBSCBS)) {
			if (Math.abs(num(ia[c]) - num(id[c])) >= 0.005) mudancas.push({ campo: `ibscbs_${c.toLowerCase()}`, rotulo, antes: moeda(ia[c]), depois: moeda(id[c]) });
		}
		return { item: num(a.ITEM), descricao: texto(a.DESCRICAO), mudancas };
	}).filter((i) => i.mudancas.length);
	return { totais, itens };
}

/** Diferenças → { antes, depois, rotulos } da auditoria. Pura. */
function paraLog(dif) {
	const linhas = [...dif.totais.map((x) => [x.campo, `${x.rotulo}${x.campo === 'total_nf' ? '' : ' da nota'}`, x]), ...dif.itens.flatMap((i) => i.mudancas.map((x) => [`item_${i.item}_${x.campo}`, `Item ${i.item} · ${x.rotulo}`, x]))];
	const montar = (f) => Object.fromEntries(linhas.map(([k, rotulo, x]) => [k, f(rotulo, x)]));
	return { antes: montar((_, x) => x.antes), depois: montar((_, x) => x.depois), rotulos: montar((rotulo) => rotulo) };
}

function conferirVersao(corpo, nf, itens) {
	if (!texto(corpo.versao)) throw new ErroTributos(422, 'Abra a nota de novo antes de gravar.');
	if (corpo.versao !== versao(nf, itens)) throw new ErroTributos(409, 'A nota mudou depois que você abriu esta tela. Nada foi gravado: recarregue a página e refaça a alteração.', { recarregar: true });
}

async function garantirTributo(t, codigo, i, espelho) {
	if (num(i.TRIBUTO)) return;
	// No espelho o código da linha é o do faturamento: quem a cria é a cópia da nota
	if (espelho) throw new ErroTributos(422, `Item ${i.ITEM}: sem a linha de tributos no espelho. Use "Atualizar do faturamento" em Contábil > Espelho fiscal e abra a nota de novo.`);
	await executar(`INSERT INTO ${PRI()}.mvto_tributos (CHAVE_MVTO, PROD_SERV, ITEM, ENT_SAI, PRODUTO) VALUES (:codigo, 'P', :item, :entSai, :produto)`,
		{ codigo, item: num(i.ITEM), entSai: texto(i.ENT_SAI) || 'S', produto: num(i.PRODUTO) }, t);
}

async function gravarIbsCbs(t, l, valorIcms) {
	const linha = calcularIbsCbsDoItem(l, valorIcms);
	const atual = l.atual.IBSCBS;
	const cols = Object.keys(linha);
	if (atual) await executar(`UPDATE ${PRI()}.mvto_produtos_ibscbs SET ${cols.map((c) => `${c} = :${c}`).join(', ')} WHERE ID = :id`, { ...linha, id: num(atual.ID) }, t);
	else await executar(`INSERT INTO ${PRI()}.mvto_produtos_ibscbs (MOVIMENTO_PRODUTO_ID, ${cols.join(', ')}) VALUES (:mov, ${cols.map((c) => `:${c}`).join(', ')})`, { ...linha, mov: num(l.atual.CODIGO) }, t);
}

/** Justificativas da nota: as dos itens (ICMS e ST; IPI), até 3 distintas de cada, só quando a de algum item mudou. */
function justificativasDaNota(lidos, itens) {
	const mudou = (...chaves) => lidos.some((l) => chaves.some((k) => l.novos[k] !== undefined));
	const cab = {};
	if (mudou('just_icms', 'just_st')) [cab.JUST_ICMS, cab.JUST_ICMS_2, cab.JUST_ICMS_3] = C.justificativas(itens.flatMap((i) => [i.JUST_ICMS, i.JUST_SUBST]));
	if (mudou('just_ipi')) [cab.JUST_IPI_1, cab.JUST_IPI_2, cab.JUST_IPI_3] = C.justificativas(itens.map((i) => i.JUST_IPI));
	return cab;
}

/** Colunas do item (CST, alíquotas, justificativas...): no faturamento, pelo serviço de estoque; no espelho, direto na cópia. */
const gravarColunasDoItem = (t, codigo, item, campos, espelho) => (espelho
	? executar(`UPDATE ${PRI()}.mvto_produtos_espelho SET ${Object.keys(campos).map((c) => `${c} = :${c}`).join(', ')} WHERE CHAVE_MVTO = :codigo AND ITEM = :item AND TIPO = 'F'`, { ...campos, codigo, item }, t)
	: estoque.atualizarFiscalItemFaturamento({ faturamento: codigo, item, campos }, { transaction: t }));

class SoComparar extends Error {}

/**
 * Abre a transação, trava a nota, confere a versão e entrega o que as gravações precisam. Sem `gravar`, faz a mesma
 * gravação e desfaz a transação: o antes e depois mostrado é exatamente o que seria gravado, com as parcelas.
 */
async function comNota(codigo, corpo, { gravar, espelho }, gravacao) {
	let resultado = null;
	try {
		await principal.transaction(async (t) => {
			const nf = await lerNota(codigo, t, true, espelho);
			const mesFechado = await mesFechadoDaNota(nf, t, espelho);
			if (mesFechado) throw new ErroTributos(409, mesFechado, { mes_fechado: true });
			const itens = await lerItens(codigo, t, true, espelho);
			const editavel = C.editavel(nf, { produtos: itens.length, servicos: num(nf.QTD_SERVICOS), espelho });
			if (!editavel.pode) throw new ErroTributos(422, editavel.motivo);
			conferirVersao(corpo, nf, itens);
			resultado = await gravacao({ t, nf, itens, editavel });
			if (!gravar) throw new SoComparar();
		});
	} catch (e) {
		if (!(e instanceof SoComparar)) throw e;
	}
	return resultado;
}

/** Fim comum: parcelas (o impedimento recusa a gravação; na comparação, só é informado), avisos e diferenças. */
async function concluir({ t, codigo, nf, itens, avisos, gravar, espelho, permitirTotal = true }) {
	const depois = await lerNota(codigo, t, false, espelho);
	const itensDepois = await lerItens(codigo, t, false, espelho);
	const plano = permitirTotal && !espelho ? await parcelas.planejar(t, nf, depois, { travar: true }) : { acao: 'nenhuma', mensagem: '', titulos: [] };
	const impedimento = plano.acao === 'impedida' ? plano.mensagem : '';
	if (impedimento && gravar) throw new ErroTributos(409, impedimento);
	if (plano.acao === 'avisar') avisos.push(plano.mensagem);
	const logs = gravar && plano.acao === 'refazer' ? await parcelas.gravar(t, plano) : [];
	if (!espelho) avisos.push(...await avisosDaNota(t, nf, depois));
	return { nota: nf, diferencas: diferencas(nf, depois, itens, itensDepois), parcelas: plano.titulos, avisos: [...new Set(avisos)], impedimento, logs };
}

/**
 * Grava o que foi digitado. corpo: { versao, itens: [{ item, <campo>: valor, ibscbs? }], totais?: { <campo>: valor } }.
 * Sem `gravar`, só o antes e depois.
 * @returns {{ nota, diferencas, parcelas, avisos, impedimento, logs }} logs = auditoria dos títulos (gravar depois do commit)
 */
async function alterar(codigo, corpo, { gravar = true, espelho = false } = {}) {
	return comNota(codigo, corpo, { gravar, espelho }, async ({ t, nf, itens, editavel }) => {
		const avisos = [];
		const cab = {};
		let total = num(nf.TOTAL_NF);
		if (editavel.totais.length) {
			const erros = [];
			for (const [k, v] of Object.entries(corpo.totais || {})) {
				if (!editavel.totais.includes(k)) { erros.push('Este total não pode ser alterado nesta nota.'); continue; }
				const [coluna, rotulo] = C.TOTAIS_COMPLEMENTO[k];
				const novo = C.lerValor({ grupo: 'icms', rotulo, tipo: 'valor' }, v, 'Totais', erros);
				if (Math.abs(num(nf[coluna]) - novo) < 0.005) continue;
				cab[coluna] = novo;
				if (['VALOR_ICMS_SUB', 'VALOR_ICMS_REC', 'VALOR_IPI'].includes(coluna)) total += novo - num(nf[coluna]);
			}
			if (erros.length) throw new ErroTributos(422, erros.join(' '), { erros });
			if (Object.keys(cab).length) await gravarNota(codigo, { ...cab, TOTAL_NF: r2(total) }, t, espelho);
			return concluir({ t, codigo, nf, itens, avisos, gravar, espelho });
		}

		const lidos = await conferirItens(corpo, itens, editavel, t);
		if (!lidos.length) return { nota: nf, diferencas: { totais: [], itens: [] }, parcelas: [], avisos, impedimento: '', logs: [] };
		if (editavel.ibscbs) await acompanharIbsCbs(lidos, avisos, t);
		const parteAntes = num((await somar(codigo, { PARTE: PARTE_DO_TOTAL }, t, espelho)).PARTE);
		const grupos = new Set();
		for (const l of lidos) {
			const { p, t: tributos } = C.colunasDoItem(l.novos);
			l.grupos.forEach((g) => grupos.add(g));
			if (Object.keys(p).length) await gravarColunasDoItem(t, codigo, num(l.atual.ITEM), p, espelho);
			if (Object.keys(tributos).length) {
				await garantirTributo(t, codigo, l.atual, espelho);
				await executar(`UPDATE ${PRI()}.mvto_tributos${sufixo(espelho)} SET ${Object.keys(tributos).map((c) => `${c} = :${c}`).join(', ')} WHERE CHAVE_MVTO = :codigo AND ITEM = :item AND PROD_SERV = 'P'`,
					{ ...tributos, codigo, item: num(l.atual.ITEM) }, t);
			}
			if (l.ibscbs) await gravarIbsCbs(t, l, l.novos.valor_icms !== undefined ? l.novos.valor_icms : l.atual.VALOR_ICMS);
			const depois = { ...l.atual, ...p, ...tributos };
			avisos.push(...C.avisosDoItem(depois));
			if (l.novos.cst !== undefined && (texto(l.atual.CST).slice(1) !== l.novos.cst.slice(1))) avisos.push(`Item ${l.atual.ITEM}: o CST do ICMS mudou. Confira o CFOP${texto(l.atual.CFOP) ? ` ${texto(l.atual.CFOP)}` : ''} do item em ${espelho ? 'Contábil > Espelho fiscal > Corrigir' : 'Visualizar'}.`);
			Object.assign(l, { depois });
		}
		const alvo = gruposDosTotais(grupos);
		if (alvo.length) Object.assign(cab, Object.fromEntries(Object.entries(await somar(codigo, Object.assign({}, ...alvo.map((g) => TOTAIS[g])), t, espelho)).map(([c, v]) => [c, r2(v)])));
		// NF-e autorizada: o total é o do XML
		if (!editavel.so_pis_cofins) {
			const diferenca = num((await somar(codigo, { PARTE: PARTE_DO_TOTAL }, t, espelho)).PARTE) - parteAntes;
			if (Math.abs(diferenca) >= 0.005) cab.TOTAL_NF = r2(total + diferenca);
		}
		const porItem = new Map(lidos.map((l) => [num(l.atual.ITEM), l.depois]));
		Object.assign(cab, justificativasDaNota(lidos, itens.map((i) => porItem.get(num(i.ITEM)) || i)));
		await gravarNota(codigo, cab, t, espelho);
		return concluir({ t, codigo, nf, itens, avisos, gravar, espelho, permitirTotal: !editavel.so_pis_cofins });
	});
}

/** Nota inteira pelas regras fiscais (decisão 2), inclusive os itens digitados. Sem `gravar`, só o antes e depois. */
async function recalcular(codigo, corpo, { gravar = false, espelho = false } = {}) {
	return comNota(codigo, corpo, { gravar, espelho }, async ({ t, nf, itens, editavel }) => {
		if (!editavel.recalcular) throw new ErroTributos(422, editavel.motivo_recalcular);
		const r = await comCalculo(() => gravarTributos(codigo, { transaction: t, ignorarDigitados: true, ...(espelho ? { espelho } : {}) }));
		// PIS e COFINS da nota: a soma dos itens (o serviço grava só os dos serviços), como na alteração
		await gravarNota(codigo, await somar(codigo, TOTAIS.pis_cofins, t, espelho), t, espelho);
		const avisos = [...(r.avisos || [])];
		if (!C.propria(nf)) avisos.push('Nota de terceiros: os valores do documento do fornecedor são trocados pelos das regras fiscais.');
		return concluir({ t, codigo, nf, itens, avisos, gravar, espelho });
	});
}

module.exports = { ler, calcular, alterar, recalcular, paraLog, versao, ibscbsDaLinha, gruposDosTotais, diferencas, ErroTributos };
