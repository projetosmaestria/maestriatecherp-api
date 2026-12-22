const { limparTexto } = require('../../sped_fiscal/formatar');
const { UF_IBGE } = require('../../vendas/mdfe_tabelas');
const { r2, n } = require('./regras');
const { ALIQUOTA_FECOP, totaisDoProduto, linhaDaCompra, ratear, r3 } = require('./regras_pr');
const { VERSAO, LEIAUTE, ACEITOS, partesDoTipo } = require('./adrc_leiaute');

/*
 * Monta o arquivo ADRC-ST do Paraná, sem banco (docs/sped_fiscal/adrc_st.md). As contas são as da apuração (regras_pr.js),
 * então o campo X04 do registro 9000 é o total apurado. A conferência com as regras do manual está em adrc_validar.js.
 */

const RESPONSAVEL = { REMETENTE_DIRETO: 1, REMETENTE_INDIRETO: 2, PROPRIO_DECLARANTE: 3 };
const TIPO_GUIA = { GNRE: 1, GR_PR: 2 };
const FIM = '\r\n';
const algarismos = (v) => String(v ?? '').replace(/\D/g, '');
const somar = (lista, valor) => lista.reduce((t, x) => t + valor(x), 0);

/** Texto só com os caracteres do Anexo II; o que não está nele vira o equivalente (² → 2, º → o) ou espaço. */
function textoAceito(valor, tamanho) {
	const trocado = [...limparTexto(valor)].map((c) => {
		if (ACEITOS.has(c)) return c;
		const simples = c.normalize('NFKD').replace(/[\u0300-\u036f]/g, '');
		return simples && [...simples].every((x) => ACEITOS.has(x)) ? simples : ' ';
	}).join('');
	return trocado.replace(/ +/g, ' ').trim().slice(0, tamanho).trim();
}

function formatarCampo(valor, tipo) {
	if (valor === null || valor === undefined || valor === '') return '';
	const { letra, tamanho, casas } = partesDoTipo(tipo);
	if (letra === 'C') return textoAceito(valor, tamanho);
	if (letra === 'D') { const [a, m, d] = String(valor).slice(0, 10).split('-'); return `${d}${m}${a}`; }
	if (letra === 'M') { const [a, m] = String(valor).split('-'); return `${m}${a}`; }
	return casas ? n(valor).toFixed(casas).replace('.', ',') : String(valor).trim();
}
const linhaDe = (r) => [r.REG, ...LEIAUTE[r.REG].map(([campo, tipo]) => formatarCampo(r[campo], tipo))].join('|');

/** Campos comuns do documento. O emitente sai da chave de acesso. */
function documento(x, unidade) {
	const chave = algarismos(x.chave);
	return { DT_DOC: x.data, CST_CSOSN: x.cst, CHAVE: chave, N_NF: x.numero, CNPJ_EMIT: chave.slice(6, 20), UF_EMIT: UF_IBGE[chave.slice(0, 2)] || '', CFOP: algarismos(x.cfop), N_ITEM: x.item, UNID_ITEM: unidade };
}
const porEmissao = (a, b) => (a.data < b.data ? -1 : a.data > b.data ? 1 : n(a.numero) - n(b.numero) || n(a.item) - n(b.item));

/**
 * Linhas das devoluções (1120 e 1320). valores(item) = o que o item tem devolvido, já arredondado: { quantidade, ... }. Cada
 * item reparte o dele entre as devoluções que o abatem, para a soma das linhas ser a mesma do totalizador. Uma linha de
 * devolução que abate dois itens da mesma origem sai uma vez só (a chave e o item não podem se repetir no arquivo) e
 * referencia o item de maior quantidade.
 */
function linhasDevolvidas(itens, devolucoes, valores) {
	const linhas = new Map();
	for (const item of itens) {
		const total = valores(item);
		if (!(total.quantidade > 0)) continue;
		const partes = devolucoes.flatMap((d) => d.ligacoes.filter((l) => l.id_mvto === item.id_mvto).map((l) => ({ d, quantidade: l.quantidade })));
		const pesos = partes.map((p) => p.quantidade);
		const rateio = Object.fromEntries(Object.entries(total).map(([campo, v]) => [campo, ratear(v, pesos, campo === 'quantidade' ? r3 : r2)]));
		partes.forEach(({ d }, i) => {
			const linha = linhas.get(d.id_mvto) || { devolucao: d, origem: item, maior: 0, ...Object.fromEntries(Object.keys(total).map((c) => [c, 0])) };
			if (rateio.quantidade[i] > linha.maior) Object.assign(linha, { origem: item, maior: rateio.quantidade[i] });
			for (const campo of Object.keys(total)) linha[campo] = (campo === 'quantidade' ? r3 : r2)(linha[campo] + rateio[campo][i]);
			linhas.set(d.id_mvto, linha);
		});
	}
	return [...linhas.values()].filter((l) => l.quantidade > 0).sort((a, b) => porEmissao(a.devolucao, b.devolucao));
}

/**
 * Registros de um produto. p = { cod, gtin, ncm, cest, descricao, unidade, aliquota (sem o Fecop), vendas, compras,
 * devolucoesVenda, devolucoesCompra }; documento = { id_mvto, data, cst, chave, numero, cfop, item, unitario, ... }.
 */
function registrosDoProduto(p, empresa) {
	const vendas = [...p.vendas].sort(porEmissao);
	const compras = [...p.compras].sort(porEmissao);
	const t = totaisDoProduto(vendas, compras);
	const fecop = compras.some((c) => n(c.valor_fcp_st) > 0);
	const icmsDevolvido = (v) => (n(v.quantidade) > 0 ? r2((n(v.icms_destacado) * n(v.quantidade_devolvida)) / n(v.quantidade)) : 0);
	const registros = [
		{
			REG: '1000', IND_FECOP: fecop ? 1 : 0, COD_ITEM: p.cod, COD_BARRAS: p.gtin, COD_ANP: '', NCM: p.ncm, CEST: p.cest, DESCR_ITEM: p.descricao, UNID_ITEM: p.unidade, ALIQ_ICMS_ITEM: r2(n(p.aliquota) + (fecop ? ALIQUOTA_FECOP : 0)),
			ALIQ_FECOP: fecop ? ALIQUOTA_FECOP : '', QTD_TOT_ENTRADA: t.entrada, QTD_TOT_SAIDA: t.saida,
		},
		{ REG: '1100', QTD_TOT_ENTRADA: t.entrada, MENOR_VL_UNIT_ITEM: Math.min(...compras.map((c) => r2(c.unitario))), VL_BC_ICMSST_UNIT_MED: t.base_media, VL_TOT_ICMS_SUPORT_ENTR: t.suportado, VL_UNIT_MED_ICMS_SUPORT_ENTR: t.imposto_medio },
	];
	for (const c of compras) {
		const l = linhaDaCompra(c);
		registros.push({ REG: '1110', ...documento(c, p.unidade), COD_RESP_RET: RESPONSAVEL[c.responsavel], CNPJ_DEST: empresa.cnpj, UF_DEST: 'PR', QTD_ENTRADA: l.quantidade, VL_UNIT_ITEM: r2(c.unitario), VL_BC_ICMS_ST: l.base, VL_ICMS_SUPORT_ENTR: l.suportado });
		if (c.guia) registros.push({ REG: '1115', TP_GUIA: TIPO_GUIA[c.guia.tipo], NUM_IDENT: algarismos(c.guia.numero).padStart(16, '0'), DT_DOC: c.guia.emissao, DT_PAG: c.guia.pagamento, COD_ARRECAD: algarismos(c.guia.codigo).padStart(6, '0'), VL_RECOL: r2(c.guia.valor) });
	}
	const devolvidoNaCompra = (c) => { const l = linhaDaCompra(c); return { quantidade: l.devolvida, base: l.base_devolvida, suportado: l.suportado_devolvido }; };
	for (const l of linhasDevolvidas(compras, p.devolucoesCompra, devolvidoNaCompra)) {
		registros.push({
			REG: '1120', ...documento(l.devolucao, p.unidade), CNPJ_DEST: l.devolucao.doc_dest, UF_DEST: l.devolucao.uf_dest, QTD_DEVOLVIDA: l.quantidade, VL_UNIT_ITEM: r2(l.devolucao.unitario),
			VL_BC_ICMS_ST: l.base, VL_ICMS_SUPORT_ENTR: l.suportado, CHAVE_REF: algarismos(l.origem.chave), N_ITEM_REF: l.origem.item,
		});
	}
	registros.push({
		REG: '1300', QTD_TOT_SAIDA: t.saida, VL_TOT_ICMS_EFETIVO: r2(somar(vendas, (v) => r2(v.icms_destacado)) - somar(vendas, icmsDevolvido)), VL_CONFRONTO_ICMS_ENTRADA: t.confronto, RESULT_RECUPERAR_RESSARCIR: t.confronto,
		APUR_ICMSST_RECUPERAR_RESSARCIR: t.recuperar, APUR_FECOP_RESSARCIR: t.fecop,
	});
	for (const v of vendas) registros.push({ REG: '1310', ...documento(v, p.unidade), CNPJ_CPF_DEST: v.doc_dest, UF_DEST: v.uf_dest, QTD_SAIDA: r3(v.quantidade), VL_UNIT_ITEM: r2(v.unitario), VL_ICMS_EFET: r2(v.icms_destacado) });
	// Quem recebe a devolução é a própria empresa, mesmo quando ela emite a nota de entrada (regra I09d-10)
	for (const l of linhasDevolvidas(vendas, p.devolucoesVenda, (v) => ({ quantidade: r3(v.quantidade_devolvida), icms: icmsDevolvido(v) }))) {
		registros.push({ REG: '1320', ...documento(l.devolucao, p.unidade), CNPJ_CPF_DEST: empresa.cnpj, UF_DEST: 'PR', QTD_DEVOLVIDA: l.quantidade, VL_UNIT_ITEM: r2(l.devolucao.unitario), VL_ICMS_EFET: l.icms, CHAVE_REF: algarismos(l.origem.chave), N_ITEM_REF: l.origem.item });
	}
	return { registros, totais: t };
}

/**
 * dados = { mes: 'AAAA-MM', finalidade: 'ORIGINAL' | 'SUBSTITUTO', empresa: { cnpj, ie, nome }, produtos }. Devolve { texto,
 * linhas, valor (X04), fecop (X07) }.
 */
function montar({ mes, finalidade, empresa, produtos }) {
	const partes = produtos.map((p) => registrosDoProduto(p, empresa));
	const valor = r2(somar(partes, (p) => p.totais.recuperar));
	const fecop = r2(somar(partes, (p) => p.totais.fecop));
	const bloco1 = partes.flatMap((p) => p.registros);
	const registros = [
		{ REG: '0000', COD_VERSAO: VERSAO, MES_ANO: mes, CNPJ: empresa.cnpj, IE: empresa.ie, NOME: empresa.nome, CD_FIN: finalidade === 'SUBSTITUTO' ? 1 : 0, OPCAO_R1300: 0 }, // 0 = recuperação em conta gráfica
		...bloco1,
		{ REG: '1999', QTD_LIN: bloco1.length + 2 }, // conta o 0000 e o próprio 1999 (regra R02-10 e exemplos do Apêndice I)
		{ REG: '9000', REG1200_ICMSST_RECUPERAR_RESSARCIR: 0, REG1200_ICMSST_COMPLEMENTAR: 0, REG1300_ICMSST_RECUPERAR_RESSARCIR: valor, REG1400_ICMSST_RECUPERAR_RESSARCIR: 0, REG1500_ICMSST_RECUPERAR_RESSARCIR: 0, REG9000_FECOP_RESSARCIR: fecop, REG9000_FECOP_COMPLEMENTAR: 0 },
		{ REG: '9999', QTD_LIN: bloco1.length + 4 },
	];
	return { texto: registros.map((r) => linhaDe(r) + FIM).join(''), linhas: registros.length, valor, fecop };
}

module.exports = { montar, textoAceito };
