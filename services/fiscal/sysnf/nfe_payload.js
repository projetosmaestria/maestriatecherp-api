const { limparTexto, arredondar5 } = require('./nfse_dps');
const { tipoDaNota } = require('../../../utils/notas_debito_credito');
const { cobrancaIniciada } = require('../datas_reforma');
const ibptNota = require('./ibpt_nota');
const { conferirDatas } = require('../../financeiro/rastreabilidade_nfe');

/*
 * Corpo de emissão da NFC-e (modelo 65) e da NF-e (modelo 55) para o SysNF, a partir de um faturamento do SAX (cad_nf +
 * mvto_produtos + mvto_tributos). Módulo puro (sem banco e sem HTTP). As regras de montagem seguem o desktop
 * (sax/Forms And Units/VENDAS/NFe.pas): descrição do produto pelo modelo da param_nfe, GTIN, desconto explícito ou embutido no
 * valor unitário (empresas.TIPO_DESC_TRIBUT), grupos de ICMS por CST (regime normal, 3 posições) ou CSOSN (Simples, 4 posições:
 * origem + 3 dígitos), IPI, PIS e COFINS, pagamentos pelo tipo de recebimento dos títulos, destinatário e transporte.
 * O SysNF recebe o resultado por item ("tributos" no modo informado), confere as regras da SEFAZ e assina; quem decide a
 * tributação é o SAX (mvto_tributos).
 */

const num = (v) => Number(v) || 0;
const texto = (v) => String(v ?? '').trim();
const so = (v) => String(v ?? '').replace(/\D/g, '');
const r2 = (v) => arredondar5(num(v), 2);
const cortar = (v, n) => limparTexto(v, n);
const ehPositivo = (v) => num(v) > 0;

// CFOPs aceitos pela SEFAZ na NFC-e (rejeição 725)
const CFOP_NFCE = ['5101', '5102', '5103', '5104', '5115', '5405', '5656', '5667', '5933', '5949'];
const CST_PIS_COFINS = {
	aliquota: ['01', '02'], quantidade: ['03'], naoTributado: ['04', '05', '06', '07', '08', '09'],
};
const CST_IPI_TRIBUTADO = ['00', '49', '50', '99'];
const UF_SEM_FCPST = ['SC', 'AC', 'AP', 'CE', 'PA'];
// IBS/CBS (reforma tributária): CSTs que levam o grupo gIBSCBS com base, alíquotas e valores; os demais (isenção, imunidade...)
// vão só com CST e classificação.
const CST_IBSCBS_COM_VALORES = ['000', '200', '221', '222', '510', '515', '550', '830'];
/** NT 2025.002, regra VB01-10 (SomarIBSCBSNoTotalNota do desktop): o IBS e a CBS só entram no total da nota quando começa a cobrança (01/03/2027). */
const ibsCbsNoTotal = (emissao) => cobrancaIniciada(emissao);
const MARCA_PROD = '(?:»|\\uFFFD)';

// ------------------------------------------------------------------ validação de documento

function cpfValido(v) {
	const c = so(v);
	if (c.length !== 11 || /^(\d)\1+$/.test(c)) return false;
	const dv = (n) => { let s = 0; for (let i = 0; i < n; i += 1) s += Number(c[i]) * (n + 1 - i); const r = (s * 10) % 11; return r === 10 ? 0 : r; };
	return dv(9) === Number(c[9]) && dv(10) === Number(c[10]);
}

function cnpjValido(v) {
	const c = so(v);
	if (c.length !== 14 || /^(\d)\1+$/.test(c)) return false;
	const dv = (n) => {
		const pesos = n === 12 ? [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2] : [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2];
		const s = pesos.reduce((a, p, i) => a + Number(c[i]) * p, 0);
		const r = s % 11;
		return r < 2 ? 0 : 11 - r;
	};
	return dv(12) === Number(c[12]) && dv(13) === Number(c[13]);
}

const gtinValido = (v) => {
	const c = so(v);
	if (![8, 12, 13, 14].includes(c.length)) return false;
	const soma = [...c.slice(0, -1)].reverse().reduce((a, d, i) => a + Number(d) * (i % 2 === 0 ? 3 : 1), 0);
	return (10 - (soma % 10)) % 10 === Number(c[c.length - 1]);
};

// ------------------------------------------------------------------ empresa e regime

/** CRT do SysNF a partir de empresas.REGIME_TRIBUT (S Simples, SE excesso de sublimite, demais Regime Normal). */
const crtDaEmpresa = (empresa) => ({ S: '1', SE: '2' }[texto(empresa.REGIME_TRIBUT)] || '3');
const simples = (crt) => crt === '1' || crt === '2' || crt === '4';

// ------------------------------------------------------------------ descrição do produto

/** Modelo da param_nfe.DESCRICAO_PROD (ex.: »D6[000]): variáveis »D3 código, »D4 cód. de barras, »D5 núm. original, »D6 descrição, ... */
function descricaoDoProduto(modelo, it) {
	const valores = {
		D3: texto(it.PRODUTO), D4: texto(it.NUM_FABRICANTE), D5: texto(it.NUM_ORIGINAL), D6: texto(it.DESCRICAO), D7: texto(it.OUTRO_COD),
		D8: texto(it.DESCRICAO_REFERENCIA), D9: texto(it.REFERENCIA), N6: texto(it.DESCR_REDUZ), W4: texto(it.PROD_CLIE), W5: texto(it.DESCR_PROD_CLIE),
		S4: texto(it.APLICACAO), X3: texto(it.COMPLEMENTO), S6: texto(it.N_MARCA),
	};
	let t = texto(modelo) || '»D6[000]';
	if (!new RegExp(`${MARCA_PROD}[A-Z]\\d`).test(t)) t = '»D6[000]';
	// »D6[030]: o número entre colchetes limita o tamanho da variável (000 = sem limite)
	t = t.replace(new RegExp(`${MARCA_PROD}([A-Z]\\d)(?:\\[(\\d+)\\])?`, 'g'), (m, k, lim) => {
		const v = valores[k] ?? '';
		return Number(lim) > 0 ? v.slice(0, Number(lim)) : v;
	});
	return cortar(t.replace(/\s+/g, ' '), 120) || cortar(it.DESCRICAO, 120);
}

// ------------------------------------------------------------------ tributos do item

/** Valores do item conforme a opção da empresa: desconto explícito (E) ou embutido no valor unitário. */
function valoresDoItem(it, desconto) {
	const fator = num(it.FATOR_QTDE) || 1;
	const qtd = num(it.QUANTIDADE) / fator;
	if (desconto === 'E') {
		const unit = fator !== 1 && qtd > 0 ? arredondar5(num(it.TOTAL) / qtd, 7) : num(it.VALOR_UNITARIO) * fator;
		return { qtd, unit, total: r2(it.TOTAL), desc: r2(it.VALOR_DESCONTO) };
	}
	if (qtd <= 0) return { qtd, unit: 0, total: 0, desc: 0 };
	const unit = Math.max(num(it.VALOR_UNITARIO) * fator - num(it.VALOR_DESCONTO) / qtd, 0);
	return { qtd, unit, total: r2(unit * qtd), desc: 0 };
}

function montarIcms(it, ctx) {
	const cst = texto(it.CST);
	const orig = cst.slice(0, 1) || '0';
	const sn = cst.length > 3;
	const codigo = sn ? cst.slice(-3) : cst.slice(-2).padStart(2, '0');
	const r = sn ? { csosn: codigo, orig } : { cst: codigo, orig };
	const aliq = num(it.ALIQ_ICMS);
	const baseIcms = num(it.T_BASE_ICMS);
	const valorIcms = num(it.T_VALOR_ICMS);
	const incid = num(it.INCI_ICMS);
	const substCredito = num(it.T_VALOR_SUBST);
	const comSt = num(it.T_BASE_SUBST) > 0 || substCredito > 0;

	const proprio = sn ? codigo === '900' : ['00', '10', '20', '51', '70', '90'].includes(codigo);
	if (proprio) {
		r.modBC = '3';
		if ((['20', '70'].includes(codigo)) || (['51', '90'].includes(codigo) && incid > 0 && incid <= 100) || (sn && incid > 0 && incid <= 100)) {
			r.pRedBC = 100 - incid <= 0 ? 100 : r2(100 - incid);
		}
		r.vBC = r2(baseIcms); r.pICMS = r2(aliq); r.vICMS = r2(valorIcms);
		if (num(it.T_VALOR_DIFER) > 0) {
			r.vICMSOp = r2(valorIcms + num(it.T_VALOR_DIFER));
			if (num(it.DIFER) > 0) r.pDif = r2(it.DIFER);
			r.vICMSDif = r2(it.T_VALOR_DIFER);
		}
		if (num(it.T_VALOR_FCP) > 0 && !['10', '30', '70'].includes(codigo)) {
			r.vBCFCP = r2(it.T_BASE_FCP || baseIcms); r.pFCP = r2(it.ALIQ_FCP); r.vFCP = r2(it.T_VALOR_FCP);
		}
	}

	const temSt = sn ? ['201', '202', '203'].includes(codigo) || (codigo === '900' && comSt) : ['10', '30', '70'].includes(codigo) || (codigo === '90' && comSt);
	if (temSt) {
		r.modBCST = texto(it.APLIC_MVA) === 'A' ? (num(it.PAUTA_SUBST) > 0 ? '5' : '0') : '4';
		if (num(it.MARG_SUBST) > 0) r.pMVAST = r2(it.MARG_SUBST);
		if (num(it.INCID_SUBST) < 100) r.pRedBCST = r2(100 - num(it.INCID_SUBST));
		r.vBCST = r2(it.T_BASE_SUBST); r.pICMSST = r2(it.ALIQ_SUBST);
		// VALOR_SUBST pode estar líquido (já descontado o ICMS próprio) ou bruto (BASE x ALIQ); só desconta o VALOR_SUBTR quando bruto
		const subtr = num(it.T_VALOR_SUBTR);
		const bruto = subtr > 0 && substCredito > 0 && substCredito >= subtr && Math.abs(substCredito - r2(num(it.T_BASE_SUBST) * num(it.ALIQ_SUBST) / 100)) <= 0.01;
		r.vICMSST = r2(bruto ? substCredito - subtr : substCredito);
		if (num(it.T_VALOR_FCP) > 0 && ctx.interestadual && !UF_SEM_FCPST.includes(ctx.ufEmpresa)) {
			r.vBCFCPST = r2(it.T_BASE_FCP); r.pFCPST = r2(it.ALIQ_FCP); r.vFCPST = r2(it.T_VALOR_FCP);
		}
	}

	const stRetido = sn ? codigo === '500' : codigo === '60';
	if (stRetido) {
		r.vBCSTRet = r2(it.T_BASE_SUBST);
		if (num(it.ALIQ_SUBST) > 0) r.pST = r2(it.ALIQ_SUBST);
		r.vICMSSTRet = r2(substCredito);
	}

	if (sn && ['101', '201', '900'].includes(codigo) && num(it.T_ALIQ_CREDICMS) > 0) {
		r.pCredSN = r2(it.T_ALIQ_CREDICMS); r.vCredICMSSN = r2(it.T_VALOR_CREDICMS);
	}
	return r;
}

function montarPisCofins(it, nome) {
	const cst = texto(it[`CST_${nome}`]).padStart(2, '0');
	const r = { cst };
	if (CST_PIS_COFINS.naoTributado.includes(cst)) return r;
	const base = num(it[`T_BASE_${nome}`]) || num(it.T_BASE_PIS_COFINS);
	const valor = num(it[`T_VALOR_${nome}`]);
	const unit = num(it[`UNIT_${nome}`]);
	const aliq = num(it[`ALIQ_${nome}`]);
	if (CST_PIS_COFINS.quantidade.includes(cst) || (unit > 0 && aliq === 0 && !CST_PIS_COFINS.aliquota.includes(cst))) {
		r.qBCProd = num(it.QUANTIDADE) / (num(it.FATOR_QTDE) || 1); r.vAliqProd = unit; r[`v${nome}`] = r2(valor);
		return r;
	}
	r.vBC = r2(base); r[`p${nome}`] = aliq; r[`v${nome}`] = r2(valor);
	return r;
}

function montarIpi(it) {
	const cst = texto(it.CST_IPI).padStart(2, '0');
	if (!texto(it.CST_IPI)) return null;
	const enquadramento = so(it.ENQUADRAMENTO_LEGAL_IPI);
	const r = { cst, cEnq: enquadramento ? enquadramento.padStart(3, '0').slice(0, 3) : '999' };
	if (!CST_IPI_TRIBUTADO.includes(cst)) return r;
	if (texto(it.TIPO_TRIBUT_IPI) === 'V') {
		r.qUnid = num(it.QUANTIDADE) / (num(it.FATOR_QTDE) || 1); r.vUnid = num(it.ALIQ_VAL_IPI); r.vIPI = r2(it.T_VALOR_IPI);
	} else {
		r.vBC = r2(it.T_BASE_IPI); r.pIPI = num(it.ALIQ_VAL_IPI); r.vIPI = r2(it.T_VALOR_IPI);
	}
	return r;
}

/**
 * IBS/CBS do item (mvto_produtos_ibscbs, colunas IB_* lidas em nfe.js), como o desktop (NFe.pas, ADDNFe): só vai com CST e
 * classificação preenchidos; redução, diferimento e devolução quando houver; tributação regular quando a classificação a exige.
 */
function montarIbsCbs(it) {
	const cst = texto(it.IB_CST);
	const classificacao = texto(it.IB_CLASSIFICACAO);
	if (!cst || !classificacao) return null;
	const r = { cst, classificacao_tributaria: classificacao };
	if (!CST_IBSCBS_COM_VALORES.includes(cst)) return r;
	r.base = r2(it.IB_BASE);
	const tributo = (sufixo) => {
		const t = { aliquota: num(it[`IB_ALIQ_${sufixo}`]), valor: r2(it[`IB_VALOR_${sufixo}`]) };
		if (num(it[`IB_RED_${sufixo}`]) > 0) { t.reducao = num(it[`IB_RED_${sufixo}`]); t.aliquota_efetiva = num(it[`IB_EFET_${sufixo}`]); }
		if (num(it[`IB_DIF_${sufixo}`]) > 0) { t.diferimento = num(it[`IB_DIF_${sufixo}`]); t.valor_diferido = r2(it[`IB_VDIF_${sufixo}`]); }
		if (texto(it[`IB_DEV_${sufixo}`]) === 'S') t.valor_devolvido = r2(it[`IB_VDEV_${sufixo}`]);
		return t;
	};
	r.ibs_uf = tributo('UF');
	r.ibs_municipio = tributo('MUN');
	r.cbs = tributo('CBS');
	if (num(it.IB_EXIGE_REGULAR) > 0) {
		r.regular = {
			cst: texto(it.IB_REG_CST), classificacao_tributaria: texto(it.IB_REG_CLASSIFICACAO),
			ibs_uf: { aliquota: num(it.IB_REG_ALIQ_UF), valor: r2(it.IB_REG_VALOR_UF) },
			ibs_municipio: { aliquota: num(it.IB_REG_ALIQ_MUN), valor: r2(it.IB_REG_VALOR_MUN) },
			cbs: { aliquota: num(it.IB_REG_ALIQ_CBS), valor: r2(it.IB_REG_VALOR_CBS) },
		};
	}
	return r;
}

function montarItem(it, ctx) {
	const v = valoresDoItem(it, ctx.descontoExplicito ? 'E' : 'I');
	const icms = montarIcms(it, ctx);
	const pis = montarPisCofins(it, 'PIS');
	const cofins = montarPisCofins(it, 'COFINS');
	const ipi = ctx.modelo === '55' ? montarIpi(it) : null;
	// O cadastro grava 0 quando o produto não tem CEST: sem CEST válido (7 dígitos) o campo não vai
	const cest = /^\d{7}$/.test(so(it.CEST)) ? so(it.CEST) : '';
	const tributos = { modo: 'informado', icms, pis, cofins };
	if (ipi) tributos.ipi = ipi;
	if (cest) tributos.cest = cest;
	if (texto(it.CBENEF_PROD)) tributos.cbenef = texto(it.CBENEF_PROD);
	const ibsCbs = ctx.modelo === '55' ? montarIbsCbs(it) : null;
	if (ibsCbs) tributos.ibs_cbs = ibsCbs;
	// Valor aproximado dos tributos (vTotTrib): Tabela IBPT ou, com o NCM fora dela, a soma dos impostos; só na venda
	if (ctx.venda) {
		const impostos = num(icms.vICMS) + num(ipi && ipi.vIPI) + num(pis.vPIS) + num(cofins.vCOFINS) + (ctx.modelo === '55' ? num(icms.vFCP) : 0);
		const aprox = ibptNota.doItem(it, ctx.ibpt.get(ibptNota.chave(it.NCM, it.EX)), impostos);
		tributos.total_tributos = aprox.valor;
		if (aprox.ibpt) ctx.usouIbpt = true;
	} else tributos.total_tributos = 0;

	const gtin = texto(it.PRODUTO_SEM_GTIN) === 'S' ? '' : so(it.NUM_FABRICANTE);
	const item = {
		codigo: cortar(it.PRODUTO, 60),
		ean: gtinValido(gtin) ? gtin : 'SEM GTIN',
		descricao: descricaoDoProduto(ctx.modeloDescricao, it),
		ncm: so(it.NCM),
		cfop: so(it.CFOP),
		unidade: cortar(it.UNIDADE, 6) || 'UN',
		quantidade: v.qtd,
		valor_unitario: v.unit,
		valor_total: v.total,
		tributos,
	};
	if (so(it.EX)) item.extipi = so(it.EX);
	if (v.desc > 0) item.desconto = v.desc;
	if ((it.RASTREABILIDADE || []).length) item.rastreabilidade = it.RASTREABILIDADE; // grupo rastro, um por lote
	if (ctx.modelo === '55') {
		if (num(it.FRETE) > 0) item.frete = r2(it.FRETE);
		if (num(it.SEGURO) > 0) item.seguro = r2(it.SEGURO);
		if (num(it.OUTRAS_DESP) > 0) item.outros = r2(it.OUTRAS_DESP);
	} else if (num(it.OUTRAS_DESP) > 0) item.outros = r2(it.OUTRAS_DESP);
	return item;
}

// ------------------------------------------------------------------ pagamentos, cobrança, destinatário, transporte

/** tip_rece.TIPO_RECEBIMENTO já guarda o código tPag da NF-e; "<" (dinheiro no cadastro antigo) vale 01. */
const tipoPagamento = (t) => { const x = texto(t); return x === '<' ? '01' : x.padStart(2, '0'); };

/** Nota que cobra do destinatário: a normal e a de débito de multa e juros; as demais saem com tPag 90 e sem cobrança (NFe.pas). */
function levaPagamento(nf) {
	const tipo = tipoDaNota(nf);
	return tipo ? !!tipo.cobra : finalidade(nf) === '1';
}

function montarPagamentos(dados, totalNota) {
	if (dados.modelo === '55' && !levaPagamento(dados.nf)) return [{ tipo: '90', valor: 0 }];
	const linhas = (dados.pagamentos || []).filter((p) => num(p.VALOR) > 0 || tipoPagamento(p.TIPO_RECEBIMENTO) === '90');
	if (!linhas.length) return dados.modelo === '65' ? [{ tipo: '01', valor: r2(totalNota) }] : [{ tipo: '90', valor: 0 }];
	return linhas.map((p) => {
		const tipo = tipoPagamento(p.TIPO_RECEBIMENTO);
		const x = { tipo, valor: tipoPagamento(p.TIPO_RECEBIMENTO) === '90' ? 0 : r2(p.VALOR) };
		if (dados.modelo === '65' && ['03', '04'].includes(tipo)) x.tipo_integracao = '2';
		return x;
	});
}

/** tPag que valem pagamento à vista com um só título: dinheiro (01), PIX dinâmico (17) e PIX estático (20) (NFe.pas, pagamentoAVista). */
const TPAG_A_VISTA = ['01', '17', '20'];

/**
 * A cobrança (duplicatas) só vai em nota a prazo, como o desktop (NFe.pas ~l. 12438): a SEFAZ rejeita (853) o grupo de cobrança
 * em pagamento à vista. À vista = transação que gera financeiro com prazo médio da nota <= 0 (VISTA_PRAZO = 0), ou um único
 * título em dinheiro/PIX. Sem o prazo médio na nota (dado ausente) não corta, para não perder a cobrança.
 */
function pagamentoAVista(dados) {
	const nf = dados.nf || {};
	const geraFinanceiro = texto(nf.GERA_FINANCEIRO_TRANSACAO).toUpperCase() === 'S';
	const prazo = nf.PRAZO_MEDIO;
	if (geraFinanceiro && prazo !== undefined && prazo !== null && prazo !== '' && num(prazo) <= 0) return true;
	const titulos = dados.pagamentos || [];
	return titulos.length === 1 && TPAG_A_VISTA.includes(tipoPagamento(titulos[0].TIPO_RECEBIMENTO));
}

function montarCobranca(dados) {
	if (dados.modelo !== '55' || !levaPagamento(dados.nf)) return null;
	if (pagamentoAVista(dados)) return null;
	const dups = (dados.duplicatas || []).filter((d) => num(d.VALOR) > 0);
	if (!dups.length) return null;
	const total = r2(dups.reduce((a, d) => a + num(d.VALOR), 0));
	const doc = texto(dups[0].DOCUMENTO);
	const barra = doc.indexOf('/');
	return {
		fatura: { numero: cortar(barra > 0 ? doc.slice(0, barra) : doc, 60) || String(dados.nf.NUMERO_NF), valor_original: total, valor_liquido: total },
		duplicatas: dups.map((d, i) => ({
			// A SEFAZ rejeita (852) nDup fora do padrão: 3 dígitos sequenciais (001, 002...), não o número do documento
			numero: String(i + 1).padStart(3, '0'),
			vencimento: dataIso(d.VENCIMENTO),
			valor: r2(d.VALOR),
		})),
	};
}

const dataIso = (d) => (d instanceof Date ? new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10) : texto(d).slice(0, 10));

/**
 * Finalidade da NF-e a partir da transação: nota de débito (6) quando TIPO_NOTA_DEBITO está preenchido e de crédito (5) quando
 * TIPO_NOTA_CREDITO está (nfe.js os copia da transação), D devolução (4), L complementar (2), demais normal (1). Tipo fora da
 * lista é recusado em conferirDados.
 */
function finalidade(nf) {
	const tipo = tipoDaNota(nf);
	if (tipo && !tipo.desconhecido) return tipo.finalidade;
	const t = texto(nf.TIPO_TRANSACAO);
	return t === 'D' ? '4' : t === 'L' ? '2' : '1';
}

/** Endereço, documento e IE do destinatário (cliente, fornecedor ou "dados do cliente da NFC-e"), já limpos para o SysNF. */
function montarDestinatario(d, modelo, ctx = {}) {
	if (!d) return null;
	const doc = so(d.documento);
	const cnpj = doc.length === 14 ? doc : '';
	const cpf = doc.length === 11 ? doc : '';
	// NFC-e: o consumidor entra só com CPF/CNPJ e nome (sem endereço), como no exemplo do guia do SysNF
	if (modelo === '65') return { ...(cnpj ? { cnpj } : { cpf }), nome: cortar(d.nome, 60) };
	const contribuinte = texto(d.contribuinte) === 'S';
	const ie = texto(d.inscricao).replace(/[,./\-\s]/g, '').toUpperCase();
	const x = {
		...(cnpj ? { cnpj } : { cpf }),
		nome: cortar(d.nome, 60),
		endereco: {
			logradouro: cortar(d.endereco, 60), numero: cortar(d.numero, 60) || 'S/N', bairro: cortar(d.bairro, 60),
			municipio_ibge: so(d.municipio_ibge), municipio: cortar(d.municipio, 60), uf: texto(d.uf).toUpperCase(), cep: so(d.cep),
		},
	};
	if (texto(d.complemento)) x.endereco.complemento = cortar(d.complemento, 60);
	if (so(d.telefone)) x.telefone = so(d.telefone);
	if (texto(d.email)) x.email = texto(d.email).split(/[;,\s]/)[0].slice(0, 60);
	if (modelo === '55') {
		// Mesma regra do desktop (NFe.pas, E16a): não contribuinte = 9 (mesmo com CNPJ; a SEFAZ-PR recusou com 232 o isento "2" sem IE);
		// contribuinte com IE = 1; contribuinte com IE "ISENTO" ou em branco = 2
		const iePreenchida = ie && ie !== '0' && ie !== 'ISENTO';
		if (!contribuinte) {
			x.ind_ie_dest = '9';
			if (cnpj && iePreenchida) x.ie = ie.replace(/\D/g, '') || ie; // não contribuinte que tem IE no cadastro (como o desktop)
		} else if (iePreenchida) { x.ind_ie_dest = '1'; x.ie = ie.replace(/\D/g, '') || ie; } else x.ind_ie_dest = '2';
	}
	return x;
}

function montarTransporte(dados) {
	const nf = dados.nf;
	const mod = { C: '0', F: '1', T: '2' }[texto(nf.FRETE)] || '9';
	const t = { modalidade: mod };
	if (mod === '9') return t;
	const tr = dados.transportadora;
	if (tr && so(tr.CNPJ)) {
		t.transportadora = { [so(tr.CNPJ).length === 14 ? 'cnpj' : 'cpf']: so(tr.CNPJ), nome: cortar(tr.RAZAO_SOCIAL, 60) };
		if (texto(tr.CONTRIB) === 'S' && so(tr.INSCRICAO)) t.transportadora.ie = so(tr.INSCRICAO).slice(0, 14);
		if (texto(tr.ENDERECO_COMPLETO)) t.transportadora.endereco = cortar(tr.ENDERECO_COMPLETO, 60);
		if (texto(tr.MUNICIPIO)) t.transportadora.municipio = cortar(tr.MUNICIPIO, 60);
		if (texto(tr.ESTADO)) t.transportadora.uf = texto(tr.ESTADO).toUpperCase();
	}
	const placa = texto(nf.PLACA_VEICULO).replace(/[^A-Za-z0-9]/g, '').toUpperCase();
	if (placa.length >= 6 && texto(nf.ESTADO_VEICULO)) {
		t.veiculo = { placa, uf: texto(nf.ESTADO_VEICULO).toUpperCase() };
		if (texto(nf.RNTC_VEICULO)) t.veiculo.rntc = texto(nf.RNTC_VEICULO);
	}
	const vol = {};
	if (num(nf.QUANTIDADE) > 0) vol.quantidade = Math.trunc(num(nf.QUANTIDADE));
	if (texto(nf.ESPECIE)) vol.especie = cortar(nf.ESPECIE, 60);
	if (texto(nf.MARCA)) vol.marca = cortar(nf.MARCA, 60);
	if (texto(nf.NUMERO)) vol.numeracao = cortar(nf.NUMERO, 60);
	if (num(nf.PESO_LIQUIDO) > 0) vol.peso_liquido = num(nf.PESO_LIQUIDO);
	if (num(nf.PESO_BRUTO) > 0) vol.peso_bruto = num(nf.PESO_BRUTO);
	if (Object.keys(vol).length) t.volumes = [vol];
	return t;
}

/** Informações complementares: observações do faturamento, dados adicionais 1 a 5 e total dos tributos, como o desktop (infCpl), sem acentos. */
function informacoesComplementares(nf, tributos = '') {
	const partes = [nf.OBSERVACOES, nf.DADOS1, nf.DADOS2, nf.DADOS3, nf.DADOS4, nf.DADOS5, tributos].map((p) => String(p ?? '').replace(/\r?\n/g, ' ').trim()).filter(Boolean);
	return limparTexto([...new Set(partes)].join(' | '), 5000);
}

// ------------------------------------------------------------------ totais e conferência local

function totais(itens, modelo, emissao = new Date()) {
	const s = (f) => itens.reduce((a, i) => a + f(i), 0);
	const icms = (i) => i.tributos.icms;
	const prod = s((i) => i.valor_total);
	const desc = s((i) => num(i.desconto));
	const outros = s((i) => num(i.outros) + num(i.frete) + num(i.seguro));
	const st = modelo === '55' ? s((i) => num(icms(i).vICMSST) + num(icms(i).vFCPST)) : 0;
	const ipi = modelo === '55' ? s((i) => num(i.tributos.ipi && i.tributos.ipi.vIPI)) : 0;
	const ibsCbs = modelo === '55' ? s((i) => { const x = i.tributos.ibs_cbs; return x && x.base !== undefined ? num(x.ibs_uf.valor) + num(x.ibs_municipio.valor) + num(x.cbs.valor) : 0; }) : 0;
	const total = r2(prod - desc + outros + st + ipi);
	// totalNota = vNFTot: o que os pagamentos somam (a partir de 01/03/2027 com o IBS e a CBS)
	return { produtos: r2(prod), desconto: r2(desc), total, ibsCbs: r2(ibsCbs), totalNota: ibsCbs > 0 && ibsCbsNoTotal(emissao) ? r2(total + ibsCbs) : total };
}

/** Problemas que impedem a emissão, em português (lista vazia = pode emitir). */
function conferirDados(dados) {
	const e = [];
	const { nf, empresa, modelo } = dados;
	const nome = modelo === '55' ? 'NF-e' : 'NFC-e';
	if (!(num(nf.NUMERO_NF) > 0)) e.push(`O faturamento não tem número de ${nome}.`);
	if (!so(dados.serieNumero)) e.push('A série do faturamento precisa ser numérica.');
	if (!cnpjValido(empresa.CNPJ)) e.push('O CNPJ da empresa é inválido.');
	if (!so(empresa.INSCRICAO)) e.push('A inscrição estadual da empresa não está preenchida.');
	if (!/^[A-Za-z]{2}$/.test(texto(empresa.ESTADO)) || !(num(empresa.COD_CIDADE_IBGE) > 0)) e.push('A UF e o código IBGE do município da empresa precisam estar preenchidos.');
	const tipoNota = tipoDaNota(nf);
	if (tipoNota && tipoNota.desconhecido) e.push(`A transação tem um tipo de nota de ${tipoNota.especie === 'DEBITO' ? 'débito' : 'crédito'} que o MaestriaTech não conhece (${tipoNota.tipo}): a nota não pode ser emitida.`);
	else if (tipoNota && modelo !== '55') e.push(`A transação é de nota de ${tipoNota.especie === 'DEBITO' ? 'débito' : 'crédito'} (${tipoNota.descricao}), que só existe na NF-e (modelo 55).`);
	if (modelo === '55' && !texto(nf.NATUREZA)) e.push('O faturamento não tem a natureza da operação (transação).');
	if (modelo === '55') {
		const fin = finalidade(nf);
		if (['2', '4'].includes(fin) && !(dados.referencias || []).length) e.push(fin === '4' ? 'Devolução exige a nota referenciada (chave de 44 dígitos) no faturamento.' : 'NF-e complementar exige a nota referenciada (chave de 44 dígitos) no faturamento.');
		if (['5', '6'].includes(fin)) {
			const sem = dados.itens.map((it, i) => (texto(it.IB_CST) && texto(it.IB_CLASSIFICACAO) ? 0 : i + 1)).filter(Boolean);
			if (sem.length) e.push(`A nota de ${fin === '6' ? 'débito' : 'crédito'} exige o IBS/CBS calculado em todos os itens (falta no item ${sem.join(', ')}): confira a regra de IBS/CBS da transação.`);
		}
		const semChave = (dados.pagamentosAntecipados || []).filter((x) => so(x.chave).length !== 44);
		if (fin === '1' && semChave.length) e.push(`A nota de débito de pagamento antecipado ${semChave.map((x) => x.nota).join(', ')} referenciada por esta nota ainda não foi autorizada (sem chave): emita-a antes.`);
		const d = dados.destinatario;
		if (!d || !(cpfValido(d.documento) || cnpjValido(d.documento))) e.push('O destinatário precisa ter CPF ou CNPJ válido.');
		else {
			if (!texto(d.nome)) e.push('O destinatário não tem nome.');
			if (texto(d.pais) && Number(d.pais) !== 1058) e.push('Destinatário no exterior ainda não é suportado nesta integração.');
			for (const [k, rot] of [['endereco', 'endereço'], ['bairro', 'bairro'], ['municipio_ibge', 'código IBGE do município'], ['uf', 'UF'], ['cep', 'CEP']]) {
				if (!texto(d[k])) e.push(`O destinatário não tem ${rot}.`);
			}
		}
	} else if (dados.destinatario && !(cpfValido(dados.destinatario.documento) || cnpjValido(dados.destinatario.documento))) {
		e.push('O CPF/CNPJ do consumidor informado na NFC-e é inválido.');
	}
	if (!dados.itens.length) e.push('O faturamento não tem produtos.');
	dados.itens.forEach((it, i) => {
		const rot = `Item ${i + 1} (produto ${it.PRODUTO})`;
		if (so(it.NCM).length !== 8) e.push(`${rot}: NCM com 8 dígitos não informado na classificação fiscal do produto.`);
		if (so(it.CFOP).length !== 4) e.push(`${rot}: CFOP inválido.`);
		else if (modelo === '65' && !CFOP_NFCE.includes(so(it.CFOP))) e.push(`${rot}: o CFOP ${so(it.CFOP)} não é aceito na NFC-e (${CFOP_NFCE.join(', ')}).`);
		if (!texto(it.CST)) e.push(`${rot}: sem CST/CSOSN do ICMS.`);
		if (so(it.CEST).replace(/0/g, '') && so(it.CEST).length !== 7) e.push(`${rot}: CEST ${so(it.CEST)} inválido (são 7 dígitos; deixe em branco se o produto não tem).`);
		if (!texto(it.CST_PIS) || !texto(it.CST_COFINS)) e.push(`${rot}: sem CST de PIS/COFINS.`);
		if (!(num(it.QUANTIDADE) > 0)) e.push(`${rot}: quantidade inválida.`);
		e.push(...conferirDatas(it.RASTREABILIDADE, { rotulo: rot, hoje: dados.hoje }));
		const cst = texto(it.CST);
		if (cst.length > 3 && !simples(dados.crt)) e.push(`${rot}: CSOSN ${cst} (Simples Nacional) em empresa de Regime Normal.`);
		if (cst && cst.length <= 3 && simples(dados.crt)) e.push(`${rot}: CST ${cst} em empresa do Simples Nacional (use CSOSN).`);
	});
	return e;
}

/** Confere os pagamentos contra o total que o SysNF vai somar dos itens (evita rejeição 865/866 depois de gastar o número). */
function conferirPagamentos(corpo, modelo) {
	const t = totais(corpo.itens, modelo);
	const pag = corpo.pagamentos.reduce((a, p) => a + num(p.valor), 0);
	if (corpo.pagamentos.every((p) => p.tipo === '90')) return [];
	return Math.abs(r2(pag) - t.totalNota) > 0.01 ? [`Os pagamentos (R$ ${r2(pag).toFixed(2)}) diferem do total da nota calculado pelos itens (R$ ${t.totalNota.toFixed(2)}${t.totalNota !== t.total ? ', com o IBS e a CBS' : ''}). Confira os títulos do faturamento.`] : [];
}

// ------------------------------------------------------------------ corpo de emissão

function corpoEmpresa(dados) {
	const e = dados.empresa;
	return {
		uf: texto(e.ESTADO).toUpperCase(),
		numero: String(Math.trunc(num(dados.nf.NUMERO_NF))),
		serie: String(Number(so(dados.serieNumero)) || 1),
		crt: dados.crt,
		empresa_cnpj: so(e.CNPJ), empresa_ie: so(e.INSCRICAO), empresa_nome: cortar(e.RAZAO_SOCIAL, 60),
		...(texto(e.NOME_FANTASIA) ? { empresa_fantasia: cortar(e.NOME_FANTASIA, 60) } : {}),
		endereco_logradouro: cortar(e.ENDERECO, 60), endereco_numero: cortar(e.NUMERO, 60) || 'S/N', ...(texto(e.COMPLEMENTO) ? { endereco_complemento: cortar(e.COMPLEMENTO, 60) } : {}),
		endereco_bairro: cortar(e.BAIRRO, 60), endereco_municipio: cortar(dados.municipioEmpresa || e.CIDADE, 60), endereco_municipio_codigo: String(so(e.COD_CIDADE_IBGE)),
		endereco_uf: texto(e.ESTADO).toUpperCase(), endereco_cep: so(e.CEP),
	};
}

/**
 * Corpo de emissão. dados: { modelo: '55'|'65', nf, empresa, param, crt, serieNumero, destinatario, itens, pagamentos, duplicatas,
 * transportadora, referencias, municipioEmpresa, ibpt (linhas da Tabela IBPT dos NCMs dos itens) }.
 */
function montarCorpo(dados) {
	const modelo = dados.modelo;
	const ufDest = texto(dados.destinatario && dados.destinatario.uf).toUpperCase();
	const ctx = {
		modelo, ufEmpresa: texto(dados.empresa.ESTADO).toUpperCase(), interestadual: modelo === '55' && !!ufDest && ufDest !== texto(dados.empresa.ESTADO).toUpperCase(),
		descontoExplicito: texto(dados.empresa.TIPO_DESC_TRIBUT) === 'E', modeloDescricao: dados.param && dados.param.DESCRICAO_PROD,
		venda: ibptNota.ehVenda(dados.nf), ibpt: ibptNota.indexar(dados.ibpt), usouIbpt: false,
	};
	const itens = dados.itens.map((it) => montarItem(it, ctx));
	const t = totais(itens, modelo);
	const corpo = { ...corpoEmpresa(dados), itens };

	if (modelo === '65') {
		corpo.indFinal = '1';
		const pres = texto(dados.nf.INDICADOR_PRESENCA);
		corpo.indPres = ['1', '4', '5'].includes(pres) ? pres : '1';
		corpo.tpEmis = '1';
		const d = montarDestinatario(dados.destinatario, '65');
		if (d) corpo.destinatario = d;
		corpo.pagamentos = montarPagamentos(dados, t.total);
		return { corpo, totais: t };
	}

	const fin = finalidade(dados.nf);
	corpo.natureza_operacao = cortar(dados.nf.NATUREZA, 60);
	corpo.finalidade = Number(fin);
	const tipoNota = tipoDaNota(dados.nf);
	if (fin === '6') corpo.tipo_nota_debito = tipoNota.codigo; // tpNFDebito
	if (fin === '5') corpo.tipo_nota_credito = tipoNota.codigo; // tpNFCredito
	corpo.tipo_operacao = texto(dados.nf.ENT_SAI_TRANSACAO) === '0' ? 0 : 1;
	const d = montarDestinatario(dados.destinatario, '55');
	corpo.destinatario = d;
	corpo.indFinal = texto(dados.nf.PARA_CONSUMO) === 'S' || (d && d.cpf) ? 1 : 0;
	corpo.indPres = ['2', '3'].includes(fin) ? 0 : 1;
	if ((dados.referencias || []).length) corpo.referencias = dados.referencias.map((chave) => ({ chave }));
	// Notas de débito de pagamento antecipado que esta venda abate (gPagAntecipado), fora do NFref
	const antecipados = (dados.pagamentosAntecipados || []).map((x) => so(x.chave)).filter((c) => c.length === 44);
	if (fin === '1' && antecipados.length) corpo.pagamentos_antecipados = antecipados;
	corpo.transporte = montarTransporte(dados);
	const cobranca = montarCobranca(dados);
	if (cobranca) corpo.cobranca = cobranca;
	corpo.pagamentos = montarPagamentos(dados, t.total);
	const soma = (f) => r2(itens.reduce((a, i) => a + num(f(i.tributos)), 0));
	const compl = informacoesComplementares(dados.nf, ibptNota.observacao({
		empresa: dados.empresa, consumidorFinal: dados.destinatario && dados.destinatario.consumidor_final, totalNota: t.total, usouIbpt: ctx.usouIbpt,
		tributos: soma((x) => x.total_tributos), pis: soma((x) => x.pis.vPIS), cofins: soma((x) => x.cofins.vCOFINS),
	}));
	if (compl) corpo.informacoes_complementares = compl;
	return { corpo, totais: t };
}

module.exports = {
	CFOP_NFCE, CST_IBSCBS_COM_VALORES, ibsCbsNoTotal, montarIbsCbs, cpfValido, cnpjValido, gtinValido, crtDaEmpresa, simples, descricaoDoProduto, valoresDoItem, montarIcms, montarPisCofins, montarIpi, montarItem,
	montarPagamentos, montarCobranca, montarDestinatario, montarTransporte, informacoesComplementares, finalidade, totais, conferirDados, conferirPagamentos, montarCorpo,
};
