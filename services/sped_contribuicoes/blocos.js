const regras = require('./regras');
const blocoC = require('../sped_fiscal/blocoC');
const { alfanumerico, arredondar, cortar } = require('../sped_fiscal/formatar');
const { documento } = require('../sped_fiscal/bloco0');
const { isoData } = require('./documentos');

/*
 * SPED PIS/COFINS: registros dos blocos A, C e D de um estabelecimento, a partir das notas separadas por documentos.js.
 * Cada código citado (participante, item, unidade, transação) vai para o coletor do estabelecimento (0140), e a conta
 * contábil, para contas.js.
 *
 * Os campos opcionais do ICMS só saem nas notas próprias, onde o valor é o do documento; nas entradas o Guia só aceita o
 * imposto com direito a crédito, que é assunto do SPED Fiscal. IPI e ST não são informados (opcionais aqui).
 */

const { n, r2, texto } = regras;
const IND_FRT = { C: '0', F: '1', T: '2', R: '3', D: '4', S: '9' };
const IND_FRT_CTE = { C: '0', R: '0', F: '1', D: '1', T: '2', S: '9' };
const soma = (itens, campo) => r2(itens.reduce((s, i) => s + n(i[campo]), 0));
const chave44 = (v) => { const t = alfanumerico(v); return t.length === 44 ? t : ''; };
const participante = (nota, ref, reg) => ref.participante(`${nota.CLI_FOR}${nota.CODIGO_CLI_FOR}`, `${reg} nota ${nota.NUMERO_NF}`) || '';
const tipoConta = (nota) => (nota.ENT_SAI === 'E' ? 'CREDITO' : 'RECEITA');
const emitente = (nota) => (nota.ORIGEM === 'P' ? '0' : '1');
/** Naturezas escolhidas pelo usuário: opção `naturezas` = { '<código da nota>|<item>': '04' } ou { '<código da nota>': '04' }. */
const escolhida = (ctx, nota, i) => { const m = ctx.opcoes.naturezas || {}; return m[`${nota.CODIGO}|${i.it.ITEM}`] || m[nota.CODIGO]; };
const pisCofins = (i) => ({
	CST_PIS: i.cst, VL_BC_PIS: i.bcPis, ALIQ_PIS: i.aliqPis, VL_PIS: i.pis, CST_COFINS: i.cst, VL_BC_COFINS: i.bcCofins, ALIQ_COFINS: i.aliqCofins, VL_COFINS: i.cofins,
});

function montarA100({ nota, itens, ident }, ctx, ref) {
	const entrada = nota.ENT_SAI === 'E';
	const exterior = texto(nota.ESTADO_CLI_FOR || nota.UF_CADASTRO).toUpperCase() === 'EX';
	const pgto = blocoC.indPgto(nota);
	const a100 = {
		REG: 'A100', IND_OPER: entrada ? '0' : '1', IND_EMIT: emitente(nota), COD_PART: participante(nota, ref, 'A100'), COD_SIT: '00', SER: cortar(nota.SERIE_FISCAL, 20), SUB: '',
		NUM_DOC: texto(nota.NUMERO_NF), CHV_NFSE: cortar(nota.CHAVE_NFE, 60), DT_DOC: isoData(nota.DATA_EMISSAO), DT_EXE_SERV: isoData(nota.DATA_SAIDA_ENTRADA),
		VL_DOC: r2(soma(itens, 'total') - soma(itens, 'desc')), IND_PGTO: pgto === '2' ? '9' : pgto, VL_DESC: soma(itens, 'desc'), VL_BC_PIS: soma(itens, 'bcPis'), VL_PIS: soma(itens, 'pis'),
		VL_BC_COFINS: soma(itens, 'bcCofins'), VL_COFINS: soma(itens, 'cofins'), VL_PIS_RET: entrada ? '' : r2(nota.PIS_SUBTR), VL_COFINS_RET: entrada ? '' : r2(nota.COFINS_SUBTR),
		VL_ISS: r2(nota.ISSQN), _nota: nota.CODIGO,
	};
	const filhos = itens.map((i, k) => {
		const credito = i.tipo === 'CREDITO';
		if (credito) i.nat = regras.natureza({ escolhida: escolhida(ctx, nota, i), servico: i.it.NATUREZA_CREDITO, transacao: nota.NATUREZA_CREDITO, cfop: i.cfop, modelo: nota.MODELO, registro: 'A170' });
		return { REG: 'A170', NUM_ITEM: k + 1, COD_ITEM: ref.item(`S${i.it.SERVICO}`) || '', DESCR_COMPL: '', VL_ITEM: i.total, VL_DESC: i.desc,
			NAT_BC_CRED: credito ? i.nat : '', IND_ORIG_CRED: credito ? (exterior ? '1' : '0') : '', ...pisCofins(i), COD_CTA: ctx.contas.conta(tipoConta(nota), i.cfop), COD_CCUS: '' };
	});
	if (exterior && itens.some((i) => i.tipo === 'CREDITO')) ctx.bloqueios.push({ reg: 'A100', chave: ident, mensagem: 'Serviço contratado do exterior com crédito: o detalhe da importação (A120) ainda não é montado pelo MaestriaTech.' });
	return [a100, ...filhos];
}

/** C120: um por DI/DUIMP dos itens importados (CFOP 3) com crédito. */
function montarC120({ nota, itens, ident }, ctx) {
	const importados = itens.filter((i) => i.tipo === 'CREDITO' && i.cfop.startsWith('3'));
	if (!importados.length) return [];
	const porDoc = new Map();
	for (const d of nota.dis || []) {
		const doc = texto(d.DOCUMENTO).toUpperCase();
		if (!doc) continue;
		if (!porDoc.has(doc)) porDoc.set(doc, new Set());
		porDoc.get(doc).add(Number(d.ITEM));
	}
	if (!porDoc.size) {
		ctx.bloqueios.push({ reg: 'C120', chave: ident, mensagem: 'Importação com crédito sem o número da DI ou da DUIMP na nota.' });
		return [];
	}
	return [...porDoc].map(([doc, numeros]) => {
		const doItem = importados.filter((i) => numeros.has(Number(i.it.ITEM)));
		return { REG: 'C120', COD_DOC_IMP: /BR/.test(doc) ? '2' : '0', NUM_DOC_IMP: doc.slice(0, 15), VL_PIS_IMP: soma(doItem, 'pis'), VL_COFINS_IMP: soma(doItem, 'cofins'),
			NUM_ACDRAW: texto((doItem.find((i) => texto(i.it.CODIGO_DRAWBACK)) || { it: {} }).it.CODIGO_DRAWBACK).slice(0, 20) };
	});
}

function avisarCfopSemCredito(i, ctx) {
	if (i.tipo !== 'CREDITO' || !i.bcPis) return;
	if (regras.ehUsoConsumo(i.cfop)) ctx.avisos.push({ reg: 'C170', chave: `${i.chave}: CFOP ${i.cfop}`, mensagem: 'Material de uso e consumo com crédito: confira se ele é mesmo insumo da empresa.' });
	if (i.nat) return;
	const mensagem = regras.ehImobilizado(i.cfop)
		? 'Compra de imobilizado com CST de crédito: pelo CFOP ela não gera crédito no item. O crédito do imobilizado é informado à parte e o item deve ter o CST 98 ou 99.'
		: 'Item com CST de crédito e CFOP fora da tabela de créditos da Receita: o validador não aproveita o crédito.';
	ctx.avisos.push({ reg: 'C170', chave: `${i.chave}: CFOP ${i.cfop}`, mensagem });
}

function montarC100(doc, ctx, ref) {
	const { nota, itens, ident } = doc;
	const entrada = nota.ENT_SAI === 'E';
	const nfce = nota.MODELO === '65';
	const propria = nota.ORIGEM === 'P';
	const chave = chave44(nota.CHAVE_NFE);
	const eletronica = ['55', '65'].includes(nota.MODELO);
	const icms = (i) => propria && !i.servico && n(i.it.VALOR_ICMS) > 0;
	const totalIcms = (campo) => r2(itens.filter(icms).reduce((s, i) => s + r2(i.it[campo]), 0));
	const calculado = r2(itens.reduce((s, i) => s + i.total - i.desc + i.frete + i.seguro + i.outras + (i.servico ? 0 : n(i.it.VALOR_IPI) + n(i.it.VALOR_SUBST) + n(i.it.VALOR_FCPST)), 0));
	const total = r2(nota.TOTAL_NF) || calculado;
	if (Math.abs(total - calculado) > 0.05) ctx.avisos.push({ reg: 'C100', chave: `${ident}: ${total.toFixed(2)} x ${calculado.toFixed(2)}`, mensagem: 'Total da nota diferente da soma dos itens: no arquivo vai o total da nota.' });
	const c100 = {
		REG: 'C100', IND_OPER: entrada ? '0' : '1', IND_EMIT: emitente(nota), COD_PART: nfce ? '' : participante(nota, ref, 'C100'), COD_MOD: nota.MODELO, COD_SIT: blocoC.situacao(nota, '2023-01-01', {}).codSit,
		SER: eletronica ? (chave ? chave.slice(22, 25) : texto(nota.SERIE_FISCAL).slice(0, 3) || '000') : texto(nota.SERIE_FISCAL).slice(0, 3), NUM_DOC: Number(nota.NUMERO_NF), CHV_NFE: eletronica ? chave : '',
		DT_DOC: isoData(nota.DATA_EMISSAO), DT_E_S: isoData(nota.DATA_SAIDA_ENTRADA), VL_DOC: total, IND_PGTO: blocoC.indPgto(nota), VL_DESC: soma(itens, 'desc'), VL_ABAT_NT: 0, VL_MERC: soma(itens, 'total'),
		IND_FRT: IND_FRT[texto(nota.FRETE).toUpperCase()] || '9', VL_FRT: soma(itens, 'frete'), VL_SEG: soma(itens, 'seguro'), VL_OUT_DA: soma(itens, 'outras'),
		VL_BC_ICMS: propria ? totalIcms('BASE_ICMS') : '', VL_ICMS: propria ? totalIcms('VALOR_ICMS') : '', VL_BC_ICMS_ST: '', VL_ICMS_ST: '', VL_IPI: '',
		VL_PIS: nfce ? '' : soma(itens, 'pis'), VL_COFINS: nfce ? '' : soma(itens, 'cofins'), VL_PIS_ST: '', VL_COFINS_ST: '', _nota: nota.CODIGO,
	};
	if (nfce) return [c100, ...montarC175(itens, ctx)];
	ref.natureza(nota.TRANSACAO);
	const filhos = itens.map((i, k) => {
		const { unid, qtd } = i.servico ? { unid: 'UN', qtd: n(i.it.QUANTIDADE) || 1 } : blocoC.unidadeDoc(i.it);
		if (i.tipo === 'CREDITO') i.nat = regras.NATUREZA_POR_CFOP.get(i.cfop) || '';
		avisarCfopSemCredito(i, ctx);
		const comIcms = icms(i);
		return {
			REG: 'C170', NUM_ITEM: k + 1, COD_ITEM: ref.item(i.servico ? `S${i.it.SERVICO}` : `P${i.it.PRODUTO}`, unid) || '', DESCR_COMPL: '', QTD: arredondar(qtd, 5) || '', UNID: unid,
			VL_ITEM: i.total, VL_DESC: i.desc, IND_MOV: i.servico ? '1' : '0', CST_ICMS: comIcms ? blocoC.normalizarCst(i.it.CST).cst : '', CFOP: i.cfop, COD_NAT: texto(nota.TRANSACAO),
			VL_BC_ICMS: comIcms ? r2(i.it.BASE_ICMS) : '', ALIQ_ICMS: comIcms ? r2(i.it.ALIQ_ICMS) : '', VL_ICMS: comIcms ? r2(i.it.VALOR_ICMS) : '',
			...pisCofins(i), COD_CTA: ctx.contas.conta(tipoConta(nota), i.cfop), _produtos: i.servico ? [] : [[Number(i.it.PRODUTO), i.total]],
		};
	});
	return [c100, ...montarC120(doc, ctx), ...filhos];
}

/** C175: NFC-e resumida por CFOP, CST e alíquotas. */
function montarC175(itens, ctx) {
	const grupos = new Map();
	for (const i of itens) {
		const k = [i.cfop, i.cst, i.aliqPis, i.aliqCofins].join('|');
		if (!grupos.has(k)) grupos.set(k, { i, itens: [] });
		grupos.get(k).itens.push(i);
	}
	return [...grupos.keys()].sort().map((k) => {
		const { i, itens: lista } = grupos.get(k);
		const g = { ...i, bcPis: soma(lista, 'bcPis'), pis: soma(lista, 'pis'), bcCofins: soma(lista, 'bcCofins'), cofins: soma(lista, 'cofins') };
		g.pis = r2((g.bcPis * g.aliqPis) / 100);
		g.cofins = r2((g.bcCofins * g.aliqCofins) / 100);
		return { REG: 'C175', CFOP: i.cfop, VL_OPR: soma(lista, 'total'), VL_DESC: soma(lista, 'desc'), ...pisCofins(g), COD_CTA: ctx.contas.conta('RECEITA', i.cfop), INFO_COMPL: '',
			_produtos: lista.map((x) => [Number(x.it.PRODUTO), x.total]) };
	});
}

/** Pares de registros de crédito (C501/C505, D101/D105, D501/D505): primeiro todos os do PIS, depois os da COFINS. */
function paresCredito(regPis, regCofins, nota, itens, ctx, extra = () => ({})) {
	const grupos = new Map();
	for (const i of itens.filter((x) => x.tipo === 'CREDITO')) {
		const k = [i.cst, i.nat, i.aliqPis, i.aliqCofins, i.ind || '', i.cfop].join('|');
		if (!grupos.has(k)) grupos.set(k, []);
		grupos.get(k).push(i);
	}
	const pis = [];
	const cofins = [];
	for (const lista of grupos.values()) {
		const [i] = lista;
		const comum = { VL_ITEM: r2(soma(lista, 'total') - soma(lista, 'desc')), NAT_BC_CRED: i.nat, COD_CTA: ctx.contas.conta(tipoConta(nota), i.cfop), ...extra(i) };
		const [bcPis, bcCofins] = [soma(lista, 'bcPis'), soma(lista, 'bcCofins')];
		pis.push({ REG: regPis, ...comum, CST_PIS: i.cst, VL_BC_PIS: bcPis, ALIQ_PIS: i.aliqPis, VL_PIS: r2((bcPis * i.aliqPis) / 100) });
		cofins.push({ REG: regCofins, ...comum, CST_COFINS: i.cst, VL_BC_COFINS: bcCofins, ALIQ_COFINS: i.aliqCofins, VL_COFINS: r2((bcCofins * i.aliqCofins) / 100) });
	}
	return [...pis, ...cofins];
}

/** Totais do documento iguais à soma dos registros filhos. */
function comTotais(pai, filhos) {
	for (const campo of ['VL_PIS', 'VL_COFINS']) pai[campo] = soma(filhos, campo);
	return [pai, ...filhos];
}

const totalNota = (nota, itens) => r2(nota.TOTAL_NF) || r2(soma(itens, 'total') - soma(itens, 'desc'));

function montarC500({ nota, itens }, ctx, ref) {
	for (const i of itens) if (i.tipo === 'CREDITO') i.nat = regras.natureza({ escolhida: escolhida(ctx, nota, i), servico: i.it.NATUREZA_CREDITO, transacao: nota.NATUREZA_CREDITO, cfop: i.cfop, modelo: nota.MODELO, registro: 'C501' });
	const c500 = {
		REG: 'C500', COD_PART: participante(nota, ref, 'C500'), COD_MOD: nota.MODELO, COD_SIT: '00', SER: texto(nota.SERIE_FISCAL).slice(0, 4), SUB: '', NUM_DOC: Number(nota.NUMERO_NF),
		DT_DOC: isoData(nota.DATA_EMISSAO), DT_ENT: isoData(nota.DATA_SAIDA_ENTRADA), VL_DOC: totalNota(nota, itens), VL_ICMS: r2(nota.VALOR_ICMS), COD_INF: '',
		VL_PIS: 0, VL_COFINS: 0, CHV_DOCE: ['55', '66'].includes(nota.MODELO) ? chave44(nota.CHAVE_NFE) : '', _nota: nota.CODIGO,
	};
	return comTotais(c500, paresCredito('C501', 'C505', nota, itens, ctx));
}

/** Natureza do frete e do crédito: 0 venda (07), 2 compra (a do bem comprado). */
function classificarFrete(nota, i, ctx, ident) {
	const transacao = nota.NATUREZA_CREDITO ? regras.cst2(nota.NATUREZA_CREDITO) : '';
	let ind = i.indNatFrt || '';
	if (!/^[0-59]$/.test(ind)) {
		if (transacao === '07') ind = '0';
		else if (transacao === '14') ind = '9';
		else {
			ind = '2';
			ctx.avisos.push({ reg: 'D100', chave: ident, mensagem: 'Frete com crédito sem dizer se é de compra ou de venda: ele saiu como frete de compra.' });
		}
	}
	const padrao = ['0', '1'].includes(ind) ? '07' : ind === '9' && transacao === '14' ? '14' : (/^[12]353$/.test(i.cfop) ? '01' : '02');
	return { ind, nat: regras.natureza({ escolhida: escolhida(ctx, nota, i) || padrao, cfop: i.cfop, registro: 'D101' }) };
}

function montarD100({ nota, itens, ident }, ctx, ref) {
	for (const i of itens) if (i.tipo === 'CREDITO') Object.assign(i, classificarFrete(nota, i, ctx, ident));
	const eletronico = ['57', '63', '67'].includes(nota.MODELO);
	const total = totalNota(nota, itens);
	const d100 = {
		REG: 'D100', IND_OPER: '0', IND_EMIT: emitente(nota), COD_PART: participante(nota, ref, 'D100'), COD_MOD: nota.MODELO, COD_SIT: '00', SER: texto(nota.SERIE_FISCAL).slice(0, 4), SUB: '',
		NUM_DOC: Number(nota.NUMERO_NF), CHV_CTE: eletronico ? chave44(nota.CHAVE_NFE) : '', DT_DOC: isoData(nota.DATA_EMISSAO), DT_A_P: isoData(nota.DATA_SAIDA_ENTRADA),
		TP_CTE: ['57', '67'].includes(nota.MODELO) ? '0' : '', CHV_CTE_REF: '', VL_DOC: total, VL_DESC: soma(itens, 'desc'), IND_FRT: IND_FRT_CTE[texto(nota.FRETE).toUpperCase()] || '9', VL_SERV: total,
		VL_BC_ICMS: r2(nota.BASE_ICMS), VL_ICMS: r2(nota.VALOR_ICMS), VL_NT: 0, COD_INF: '', COD_CTA: ctx.contas.conta('CREDITO', itens[0].cfop), _nota: nota.CODIGO,
	};
	return [d100, ...paresCredito('D101', 'D105', nota, itens, ctx, (i) => ({ IND_NAT_FRT: i.ind }))];
}

function montarD500({ nota, itens }, ctx, ref) {
	for (const i of itens) if (i.tipo === 'CREDITO') i.nat = regras.natureza({ escolhida: escolhida(ctx, nota, i), servico: i.it.NATUREZA_CREDITO, transacao: nota.NATUREZA_CREDITO, cfop: i.cfop, modelo: nota.MODELO, registro: 'D501' });
	const total = totalNota(nota, itens);
	const d500 = {
		REG: 'D500', IND_OPER: '0', IND_EMIT: emitente(nota), COD_PART: participante(nota, ref, 'D500'), COD_MOD: nota.MODELO, COD_SIT: '00', SER: texto(nota.SERIE_FISCAL).slice(0, 4), SUB: '',
		NUM_DOC: Number(nota.NUMERO_NF), DT_DOC: isoData(nota.DATA_EMISSAO), DT_A_P: isoData(nota.DATA_SAIDA_ENTRADA), VL_DOC: total, VL_DESC: soma(itens, 'desc'), VL_SERV: total, VL_SERV_NT: '', VL_TERC: '', VL_DA: '',
		VL_BC_ICMS: r2(nota.BASE_ICMS), VL_ICMS: r2(nota.VALOR_ICMS), COD_INF: '', VL_PIS: 0, VL_COFINS: 0, _nota: nota.CODIGO,
	};
	return comTotais(d500, paresCredito('D501', 'D505', nota, itens, ctx));
}

const MONTADORES = { A100: montarA100, C100: montarC100, C500: montarC500, D100: montarD100, D500: montarD500 };

/** Registros A, C e D do estabelecimento, cada bloco com o x010 dele. */
function montar(empresa, grupos, ctx, ref, acumular) {
	const cnpj = documento(empresa.CNPJ, 14);
	const doBloco = (abertura, regs) => {
		const linhas = [];
		for (const reg of regs) {
			for (const doc of grupos[reg]) {
				linhas.push(...MONTADORES[reg](doc, ctx, ref));
				acumular(reg, doc);
			}
		}
		return linhas.length ? [abertura, ...linhas] : [];
	};
	return {
		A: doBloco({ REG: 'A010', CNPJ: cnpj }, ['A100']),
		C: doBloco({ REG: 'C010', CNPJ: cnpj, IND_ESCRI: '2' }, ['C100', 'C500']),
		D: doBloco({ REG: 'D010', CNPJ: cnpj }, ['D100', 'D500']),
	};
}

module.exports = { montar };
