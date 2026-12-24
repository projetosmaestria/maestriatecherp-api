const tributacao = require('../../fiscal/tributacao');
const tributacaoNota = require('../../fiscal/tributacao/nota');
const codigos = require('../../fiscal/tributacao/codigos');
const nucleo = require('../../financeiro/nota_nucleo');
const nucleoSaida = require('../nota_saida_nucleo');
const { conferir, ErroNotaSaida } = require('./conferencia');
const regras = require('./regras');

/*
 * POST /faturamentos/saida/previa: o que a tela mostra antes de gravar a nota de saída manual, sem gravar nada —
 * número que a nota vai receber, impostos e totais pelo serviço único de tributação, parcelas (as digitadas ou as da
 * forma de pagamento), bloqueio de venda do cliente, a lista completa dos problemas (os mesmos da gravação) e as
 * permissões que faltam.
 */

const { num, texto, arred } = regras;

/** Entrada do cálculo de impostos a partir do corpo conferido (como tributacao/nota.entradaDaNota faz com a nota gravada). */
function entradaDoCalculo(c) {
	const n = c.n;
	const entrada = { empresa_id: n.filial, transacao: num(c.tr.CODIGO), data_emissao: c.dataEmissao };
	if (n.cliFor === 'F') entrada.fornecedor_id = n.codigoCliFor; else entrada.cliente_id = n.codigoCliFor;
	if (n.consumidorFinal) entrada.consumidor_final = n.consumidorFinal;
	if (n.presenca !== null) { const p = codigos.presencaDoIndice(n.presenca); if (p !== null) entrada.presenca = p; }
	if (n.frete) entrada.frete = codigos.freteDaLetra(n.frete);
	const regrasInformadas = new Map();
	if (c.produtos.length) {
		entrada.produtos = c.produtos.map((p, i) => {
			if (p.tributosDigitados) regrasInformadas.set(i, tributacaoNota.regrasDigitadas({ REGRA_ICMS: 0, ...p.tributosDigitados }));
			return { sequencia: i + 1, produto: p.produto, quantidade: p.quantidade, valor_unitario: p.unitario, valor_produtos: p.bruto, desconto: p.desconto, ...(p.tributosGrupos ? { tributos: p.tributosGrupos } : {}), ...(p.ibscbs ? { ibscbs: p.ibscbs } : {}) };
		});
		const o = c.outrasDespesas;
		entrada.cabecalho = { frete: arred(n.valorFrete), seguro: arred(n.valorSeguro), outras: o ? arred(o.outras) : 0 };
	}
	if (c.servicos.length) {
		entrada.servicos = c.servicos.map((s, i) => ({ sequencia: i + 1, servico: s.servico, quantidade: s.quantidade, valor_unitario: s.unitario, desconto: s.desconto, status: s.situacao, ...(s.tributosDigitados ? { tributos: s.tributos } : {}) }));
		// Como a gravação (cad_nf.SUBTR_*): o ISS retido só sai do total quando pedido
		entrada.servico = { subtrair: { iss: n.subtrairIss ? 'S' : 'N', inss: 'N', irrf: 'N', csll: 'N' } };
	}
	if (c.origem) entrada.devolucao = { nota_origem: num(c.origem.CODIGO) };
	return { entrada, regrasInformadas };
}

/** IBS/CBS do item calculado no formato da tela (null sem regra); `calculo`: o completo, para a janela de digitação abrir preenchida. Pura. */
function ibsCbsDaTela(x) {
	if (!x || !(x.cst || x.classificacaoTributaria)) return null;
	const t = (v) => ({ aliquota: num(v && v.aliquotaEfetiva), valor: num(v && v.valor) });
	return { cst: texto(x.cst), classificacao: texto(x.classificacaoTributaria), base: num(x.base), ibs_estadual: t(x.ibsEstadual), ibs_municipal: t(x.ibsMunicipal), cbs: t(x.cbs), calculo: x };
}

/** Impostos do item no formato em que a tela os digita, para as janelas abrirem com o que está valendo. Pura. */
function tributosDoItem(it) {
	const r = it && it.regras;
	if (!r || !it.icms) return null;
	const icms = r.icms || {};
	const st = it.icmsSt || {};
	const pc = r.cofins || {};
	const cst = texto(icms.cst || it.icms.cst);
	return {
		origem: cst.charAt(0),
		icms: { cst: cst.slice(1), aliquota: num(it.icms.aliquota), incidencia: num(it.icms.incidencia), aliquota_st: num(st.aliquota), margem_st: num(st.margem), incidencia_st: num(icms.incidenciaSt) },
		ipi: { cst: texto(it.ipi && it.ipi.cst), aliquota: num(it.ipi && it.ipi.aliquota), tipo: it.ipi && it.ipi.tipoTributacao === 'V' ? 'V' : 'A' },
		pis_cofins: { cst_pis: texto(pc.cstPis), aliquota_pis: num(pc.aliquotaPis), cst_cofins: texto(pc.cstCofins), aliquota_cofins: num(pc.aliquotaCofins) },
		aliquota_fcp: num(r.fcp && r.fcp.aliquota),
	};
}

/** DIFAL do item para a janela "Cálculo do DIFAL" (null = o item não tem DIFAL). Pura. */
function difalDaTela(it) {
	const d = it && it.difal;
	if (!d || !d.aplica) return null;
	return {
		base_icms: num(it.icms && it.icms.base), base: num(d.base), tipo_base: d.tipoBase, aliquota_interna: num(d.aliquotaInterna), aliquota_interestadual: num(d.aliquotaInterestadual),
		fcp_no_divisor: !!d.fcpNoDivisor, valor: num(d.valor), fcp: { base: num(d.fcp && d.fcp.base), aliquota: num(d.fcp && d.fcp.aliquota), valor: num(d.fcp && d.fcp.valor) },
	};
}

/** Serviço calculado no formato da tela (prévia): CFOP, ISS, PIS/COFINS/CSLL e IBS/CBS. Pura. */
function tributosDoServico(it) {
	if (!it) return {};
	const r = it.regras || {};
	const t = (x) => ({ cst: texto(x && x.cst), aliquota: num(x && x.aliquota), valor: num(x && x.valor) });
	const iss = it.iss || {};
	const pc = it.pisCofins || {};
	return {
		cfop: tributacaoNota.cfopComPonto((r.cfop && (r.cfop.cfopFormatado || r.cfop.cfop)) || (it.cfop && it.cfop.cfop) || ''),
		iss: { aliquota: num(iss.aliquota), base: num(iss.base), valor: num(iss.valor), reter: !!iss.reter, retido: num(iss.retido), percentual_base: num(it.percentualServico) },
		pis: t(it.pis), cofins: t(it.cofins), csll: { aliquota: num(it.csll && it.csll.aliquota), valor: num(it.csll && it.csll.valor) },
		reter_pis_cofins: !!pc.reterValor, totaliza_em_csll: !!pc.totalizaEmCsll,
		ibscbs: ibsCbsDaTela(it.ibscbs),
	};
}

async function montar(corpo, { req } = {}) {
	const n = regras.normalizar(corpo);
	const hoje = nucleo.hojeLocal();
	const r = await conferir(n, { req, hoje });
	const { c } = r;
	const erros = [...r.erros];
	const avisos = [...r.avisos];

	const numero = c.serie ? nucleo.regraNumero({ numAuto: c.serie.NUM_AUTO, ultNf: c.serie.ULT_NF, informado: n.numeroNf }) : null;
	if (numero && numero.erro) erros.push(numero.erro);

	// Impostos e totais (só leitura)
	let calculo = null;
	const itens = [];
	if (c.tr && c.dest && (c.produtos.length || c.servicos.length)) {
		try {
			const { entrada, regrasInformadas } = entradaDoCalculo(c);
			calculo = await tributacao.calcular(entrada, { req, incluirRegras: true, regrasInformadas });
			avisos.push(...(calculo.avisos || []));
		} catch (e) {
			if (!(e instanceof tributacao.ErroCalculo)) throw e;
			if (e.status === 404) throw new ErroNotaSaida(404, e.message, e.detalhes || [e.message]);
			erros.push(...(e.detalhes && e.detalhes.length ? e.detalhes : [e.message]).map((x) => `Impostos: ${x}`));
		}
	}
	const itensP = (calculo && calculo.produtos && calculo.produtos.itens) || [];
	c.produtos.forEach((p, i) => {
		const it = itensP[i] || {};
		const cfopRegra = (it.regras && it.regras.cfop && (it.regras.cfop.cfopFormatado || it.regras.cfop.cfop)) || (it.cfop && it.cfop.cfop) || '';
		itens.push({
			numero: p.numero, produto: p.produto, cfop: texto(p.cfop) || tributacaoNota.cfopComPonto(cfopRegra), quantidade: p.quantidade, unitario: p.unitario,
			desconto: p.desconto, total: arred(p.bruto - p.desconto), unidade: p.unid ? p.unid.sigla : '', setor: p.setor || 0,
			icms: num(it.icms && it.icms.valor), st: num(it.icmsSt && it.icmsSt.valor), ipi: num(it.ipi && it.ipi.valor),
			// Para as ações do item na tela (etapa 2b): CST do ICMS pela regra e o IBS/CBS calculado
			cst: texto((it.regras && it.regras.icms && it.regras.icms.cst) || (it.icms && it.icms.cst) || ''),
			ibscbs: ibsCbsDaTela(it.ibscbs),
			tributos: tributosDoItem(it), difal: difalDaTela(it), situacao: p.situacao, efeito_situacao: { ...p.regraSituacao, estoque: p.movimenta },
		});
	});
	erros.push(...regras.conferirDrawback(c.produtos.map((p, i) => ({ numero: p.numero, drawback: p.drawback, cfop: itens[i] && itens[i].cfop }))));
	const total = calculo && calculo.total ? arred(num(calculo.total.total) + num(n.adicional)) : 0;
	const pt = (calculo && calculo.produtos && calculo.produtos.totais) || {};
	const itensS = (calculo && calculo.servicos && calculo.servicos.itens) || [];
	const st = (calculo && calculo.servicos && calculo.servicos.totais) || {};
	const totais = {
		produtos: arred(c.produtos.reduce((s, p) => s + p.bruto, 0)), desconto: arred([...c.produtos, ...c.servicos].reduce((s, x) => s + x.desconto, 0)),
		servicos: arred(c.servicos.reduce((s, x) => s + x.bruto, 0)), frete: arred(n.valorFrete), seguro: arred(n.valorSeguro),
		outras_despesas: c.outrasDespesas ? arred(c.outrasDespesas.outras) : 0, icms: num(pt.icms), st: num(pt.icmsSt), ipi: num(pt.ipi),
		adicional_financeiro: arred(n.adicional), total,
		iss: num(st.iss), iss_retido: num(st.issRetido), retencoes: num(st.retencoes && st.retencoes.total),
	};

	// Parcelas (as digitadas ou as da forma) e a soma
	let parcelas = [];
	if (c.geraFinanceiro && total > 0) {
		const aCobrar = regras.totalDasParcelas(total, {
			totalNf: c.tr.TOTAL_NF, produtosLiquido: totais.produtos - c.produtos.reduce((s, p) => s + p.desconto, 0), servicosLiquido: totais.servicos - c.servicos.reduce((s, x) => s + x.desconto, 0),
		});
		const tipo = c.dest && c.dest.tipo === 'C' ? num(c.dest.tipoRecebimento) : 0;
		const geradas = c.formaReg ? regras.parcelasDaForma({
			total: aCobrar, forma: c.formaReg, base: c.dataEmissao, cobrancaFrete: c.empresa && c.empresa.COBRANCA_FRETE,
			extras: { frete: n.valorFrete, seguro: n.valorSeguro, outras: totais.outras_despesas, st: totais.st, ipi: totais.ipi },
			tipo,
		}) : [];
		parcelas = n.parcelas && n.parcelas.length ? n.parcelas.map((p) => ({ ...p, tipo: p.tipo || tipo })) : geradas;
		erros.push(...regras.parcelasSemTipo(parcelas, c.receber));
		const soma = arred(parcelas.reduce((s, p) => s + p.valor, 0));
		if (parcelas.length && Math.abs(soma - aCobrar) >= 0.01) erros.push(`A soma das parcelas (R$ ${soma.toFixed(2).replace('.', ',')}) é diferente do total a cobrar da nota (R$ ${aCobrar.toFixed(2).replace('.', ',')}).`);
		if (n.parcelas && n.parcelas.length && c.receber && c.formaReg && regras.parcelasAlteradas(parcelas, geradas)) {
			const p = regras.PERMISSOES.vencimentos;
			if (!(await require('./conferencia').pode(p, req))) r.faltando.push({ ...p, acao: 'alterar os vencimentos ou valores das parcelas da forma de pagamento' });
		}
	}

	// Bloqueio de venda do cliente (sem liberar na prévia)
	let credito = null;
	const aprovados = c.produtos.filter(regras.aprovado);
	const servicosAprovados = c.servicos.filter(regras.aprovado);
	// Como no desktop, o bloqueio de venda só confere os itens aprovados (cortesia, garantia e repasse direto não)
	if (c.dest && c.dest.tipo === 'C' && c.tipo === 'V') {
		try {
			const cr = await nucleoSaida.conferirCredito({
				entrada: { pedido: 0, cliente: c.dest.codigo, redeGrupo: num(c.dest.redeGrupo), centroCusto: n.depart, empresa: n.filial, formaPagamento: num(c.forma), vendedores: c.vendedores,
					itens: aprovados.map((p) => ({ produto: p.produto, tabela: p.tabela || c.tabela, permuta: 'N' })), total, descontoProdutosPct: 0, descontoServicosPct: 0, servicos: servicosAprovados.map((s) => s.servico), soGrupo: !aprovados.length && !servicosAprovados.length },
				req, permissao: regras.PERMISSOES.liberarVenda, liberar: false,
			});
			credito = cr ? { bloqueado: false, aviso: !!cr.aviso, motivos: cr.motivos || [] } : null;
			avisos.push(...nucleoSaida.avisosCredito(cr));
		} catch (e) {
			if (!(e instanceof nucleoSaida.ErroCredito)) throw e;
			credito = { bloqueado: true, motivos: e.extra.motivos, pode_liberar: e.extra.pode_liberar, permissao: e.extra.permissao };
		}
	}

	return {
		pode_gravar: !erros.length && !r.faltando.length && !(credito && credito.bloqueado && !credito.pode_liberar),
		erros, avisos,
		permissoes_faltando: r.faltando.map((p) => ({ codigo: p.codigo, nome: p.nome, acao: p.acao })),
		numero: numero ? { numero: numero.numero, editavel: ['2', '3'].includes(texto(c.serie.NUM_AUTO) || '0'), obrigatorio: texto(c.serie.NUM_AUTO) === '3' } : null,
		tipo: c.tipo ? { codigo: c.tipo, nome: regras.TIPOS[c.tipo] || '' } : null,
		exportacao: c.exportacao, transmitir_automatico: !!(c.tr && regras.sn(c.tr.TRANSMITE_SEFAZ_AUTOMATICAMENTE)),
		vendedores: c.vendedores, forma_pagamento: c.forma || 0, tabela: c.tabela || 0,
		itens,
		servicos: c.servicos.map((s, i) => {
			const t = tributosDoServico(itensS[i]);
			return { numero: s.numero, servico: s.servico, quantidade: s.quantidade, unitario: s.unitario, desconto: s.desconto, total: arred(s.bruto - s.desconto), ...t, cfop: s.cfop || t.cfop || '', situacao: s.situacao, efeito_situacao: { cobra: s.regraSituacao.cobra, comissao: s.regraSituacao.comissao } };
		}),
		totais, parcelas: parcelas.map((p) => ({ parcela: p.parcela, valor: p.valor, vencimento: p.vencimento, tipo: p.tipo, historico: regras.historicoDaParcela(n.historicos, p.parcela) })), credito,
	};
}

module.exports = { montar, entradaDoCalculo, ibsCbsDaTela, tributosDoServico, tributosDoItem, difalDaTela };
