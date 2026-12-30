const b = require('../../financeiro/baixa/banco');
const t = require('./tabelas');

/*
 * Regras de tributação do ICMS (SAX desktop: VENDAS/CadRegraICMS.pas, permissão 034). Funções puras: conferência e
 * normalização do que a tela manda, conflito com outra regra e prioridade. Quem lê e grava é consulta.js /
 * gravacao.js; o cálculo que usa as regras fica em services/fiscal/tributacao/regras/icms.js.
 *
 * A regra vale para uma combinação de operação (tipo de transação, empresa, inversão), emitente, destinatário (com as
 * UFs), origens da mercadoria, cidades, transações, produtos (geral, condicional ou específica) e atividades (CNAE).
 * Itens em itens_regra_icms: "L" cidade (código IBGE), "T" transação (CODIGO + FILIAL) e "P" produto, classificação,
 * grupo ou CEST (o desktop grava as quatro listas com "P"; o cálculo aceita assim). UFs em itens_regra_icms_uf ("*" =
 * todas); CNAEs em regras_ativ (com o percentual de CTM).
 *
 * Os campos que o tratamento tributário não usa ficam como vieram (o desktop os mostra desligados e grava o que há
 * neles); a tela zera ao trocar o tratamento, como o desktop. Só a desoneração, o ICMS mensal e as opções de
 * importação seguem a regra do desktop de gravar "N" quando não se aplicam.
 */

const TAMANHO_DESCRICAO = 100;
const TAMANHO_TEXTO = 65000; // TEXT
const MAX_PERCENTUAL = 999.99; // DECIMAL(5,2)
const MAX_MONOFASICO = 999.9999; // DECIMAL(7,4), R$ por unidade
const MAX_PAUTA = 999999999;
const MAX_ITENS = 5000;
const FORMATO_BENEFICIO = /^([A-Z0-9]{8}|[A-Z0-9]{10})$/; // cCredPresumido da NF-e (o mesmo da nota de saída)
const SEM_TIPOS = 'N'.repeat(t.TIPOS_PRODUTO.length);

const erro = (status, mensagem, detalhes) => new b.ErroBaixa(status, mensagem, detalhes);
const texto = (v) => String(v ?? '').trim();
const inteiro = (v) => (/^\d+$/.test(String(v ?? '').trim()) ? Number(v) : 0);
const sn = (v) => (v === true || v === 'S' || v === 1 || v === '1' ? 'S' : 'N');
function numero(v) {
	if (typeof v === 'number') return Number.isFinite(v) ? v : NaN;
	const s = texto(v);
	if (!s) return 0;
	const n = Number(s.includes(',') ? s.replace(/\./g, '').replace(',', '.') : s);
	return Number.isFinite(n) ? n : NaN;
}
const arredonda = (v, casas) => Math.round((Number(v) || 0) * 10 ** casas) / 10 ** casas;
const chaves = (mapa) => Object.keys(mapa);

/** Valor de um domínio: o padrão quando não veio; anota o problema quando veio e não existe. */
function umDe(valor, validos, padrao, rotulo, problemas) {
	const v = texto(valor).toUpperCase();
	if (v === '') return padrao;
	if (validos.includes(v)) return v;
	problemas.push(`${rotulo}: valor inválido ("${v}").`);
	return padrao;
}

/** Número de 0 a `max` com `casas`; anota o problema. */
function valor(v, rotulo, problemas, { max = MAX_PERCENTUAL, casas = 2, sufixo = '%' } = {}) {
	const n = numero(v);
	if (!Number.isFinite(n) || n < 0 || n > max) {
		problemas.push(`${rotulo}: informe de 0 a ${max.toLocaleString('pt-BR')}${sufixo}.`);
		return 0;
	}
	return arredonda(n, casas);
}

/** Itens de uma lista sem repetir (código > 0). `chave` e `extra` como em regra_ibscbs. */
function itensDaLista(brutos, chave = (x) => String(x.codigo), extra = () => ({})) {
	const vistos = new Set();
	const saida = [];
	for (const x of Array.isArray(brutos) ? brutos.slice(0, MAX_ITENS) : []) {
		const objeto = typeof x === 'object' && x !== null ? x : { codigo: x };
		const codigo = inteiro(objeto.codigo);
		if (!codigo) continue;
		const item = { codigo, ...extra(objeto) };
		const k = chave(item);
		if (vistos.has(k)) continue;
		vistos.add(k);
		saida.push(item);
	}
	return saida;
}

/** UFs do destinatário: vazia ou com "*" = todas (["*"]); senão a lista na ordem da tabela. */
function ufsDe(brutas, problemas) {
	const lista = (Array.isArray(brutas) ? brutas : []).map((u) => texto(u).toUpperCase()).filter(Boolean);
	if (!lista.length || lista.includes('*')) return ['*'];
	const invalidas = lista.filter((u) => !t.UFS.includes(u));
	if (invalidas.length) problemas.push(`UF do destinatário inválida: ${[...new Set(invalidas)].join(', ')}.`);
	return t.UFS.filter((u) => lista.includes(u));
}

/** Origens → ORIGEM_CST ("*" ou "0;1;"); gravadas → [0, 1] ou [] (todas). */
function origemCst(brutas, problemas) {
	const lista = [...new Set((Array.isArray(brutas) ? brutas : []).map((o) => texto(o)).filter((o) => o !== ''))];
	if (!lista.length || lista.includes('*')) return '*';
	if (lista.some((o) => !/^[0-8]$/.test(o))) problemas.push('Origem da mercadoria: escolha origens de 0 a 8.');
	return lista.filter((o) => /^[0-8]$/.test(o)).sort().map((o) => `${o};`).join('') || '*';
}
const origensDe = (origem) => (texto(origem) === '*' || !texto(origem) ? [] : texto(origem).split(';').filter((o) => /^[0-8]$/.test(o)).map(Number));

/** Condições: operação, emitente, destinatário, UFs, origens, cidades, transações, produtos e atividades. */
function condicoes(d, p) {
	const emit = d.emitente || {};
	const dest = d.destinatario || {};
	const inverter = sn(d.inverter);
	const colunas = {
		FILIAL: inteiro(d.empresa), TIPO_TRANS: umDe(d.tipo_transacao, chaves(t.TRANSACOES), '*', 'Tipo de transação', p),
		UF_EMIT: umDe(emit.uf, ['*', ...t.UFS], '*', 'UF do emitente', p),
		REGIME_EMIT: umDe(emit.regime, chaves(t.REGIMES_EMITENTE), 'N', 'Regime do emitente', p),
		SUFR_EMIT: umDe(emit.suframa, chaves(t.SIM_NAO), '*', 'SUFRAMA do emitente', p),
		ATIV_EMIT: umDe(emit.atividade, chaves(t.ATIVIDADES), '*', 'Tipo de empresa do emitente', p),
		INVERTER_DESTINATARIO_EMITENTE: inverter,
		// Na operação invertida o consumidor final fica indiferente (ckbInverterUFEmitenteDestinatarioClick)
		CONSUM_FINAL: inverter === 'S' ? '*' : umDe(dest.consumidor_final, chaves(t.SIM_NAO), '*', 'Consumidor final', p),
		CONTRIB: umDe(dest.contribuinte, chaves(t.SIM_NAO), '*', 'Contribuinte', p),
		SUFR_DEST: umDe(dest.suframa, chaves(t.SIM_NAO), '*', 'SUFRAMA do destinatário', p),
		ATIV_DEST: umDe(dest.atividade, chaves(t.ATIVIDADES), '*', 'Tipo de empresa do destinatário', p),
		REGIME_DEST: umDe(dest.regime, chaves(t.REGIMES_DESTINATARIO), '*', 'Regime do destinatário', p),
		ORIGEM_CST: origemCst(d.origens, p),
	};
	const ufs = ufsDe(dest.ufs, p);
	// UF_DEST do cabeçalho: a UF quando há uma só, "*" quando várias ou todas (só ordena no cálculo)
	colunas.UF_DEST = ufs.length === 1 ? ufs[0] : '*';
	const itens = [];

	const local = d.localidades || {};
	colunas.APLIC_LOCAL = umDe(local.tipo, chaves(t.APLICACOES_LOCAL), 'G', 'Aplicação nas cidades', p);
	if (colunas.APLIC_LOCAL === 'E') {
		const lidas = itensDaLista(local.itens);
		if (!lidas.length) p.push('Cidades: inclua ao menos uma cidade (aplicação específica).');
		lidas.forEach((x) => itens.push({ tipo: 'L', codigo: x.codigo, filial: 0, pauta: 0 }));
	}

	const trans = d.transacoes || {};
	colunas.APLIC_TRANS = umDe(trans.tipo, chaves(t.APLICACOES_TRANSACAO), 'G', 'Aplicação nas transações', p);
	if (colunas.APLIC_TRANS === 'E') {
		const lidas = itensDaLista(trans.itens, (x) => `${x.codigo}/${x.filial}`, (x) => ({ filial: inteiro(x.filial) }));
		if (!lidas.length) p.push('Transações: inclua ao menos uma transação (aplicação específica).');
		if (lidas.some((x) => !x.filial)) p.push('Transações: informe a empresa de cada transação.');
		if (colunas.FILIAL && lidas.some((x) => x.filial && x.filial !== colunas.FILIAL)) p.push(`Transações: a regra é da empresa ${colunas.FILIAL}; todas as transações precisam ser dela.`);
		lidas.forEach((x) => itens.push({ tipo: 'T', codigo: x.codigo, filial: x.filial, pauta: 0 }));
	}

	const prod = d.produtos || {};
	colunas.APLIC_PROD = umDe(prod.tipo, chaves(t.APLICACOES_PRODUTO), 'G', 'Aplicação nos produtos', p);
	// Fora da específica o desktop grava a lista "Produtos" (cmbTipoAplicProd.ItemIndex := 2)
	colunas.SUBAPLIC_PROD = colunas.APLIC_PROD === 'E' ? umDe(prod.lista, chaves(t.LISTAS_PRODUTO), 'P', 'Lista de produtos', p) : 'P';
	if (colunas.APLIC_PROD === 'E') {
		const lista = colunas.SUBAPLIC_PROD;
		const lidas = itensDaLista(prod.itens, (x) => String(x.codigo), (x) => ({ pauta: lista === 'P' ? numero(x.pauta) : 0 }));
		if (!lidas.length) p.push(`Produtos: inclua ao menos um item em ${t.LISTAS_PRODUTO[lista].toLowerCase()} (aplicação específica).`);
		if (lidas.some((x) => !Number.isFinite(x.pauta) || x.pauta < 0 || x.pauta > MAX_PAUTA)) p.push('Produtos: informe uma pauta válida (ou deixe zero).');
		lidas.forEach((x) => itens.push({ tipo: 'P', codigo: x.codigo, filial: 0, pauta: Number.isFinite(x.pauta) ? arredonda(x.pauta, 7) : 0 }));
	}
	const cond = prod.condicional || {};
	const condicional = colunas.APLIC_PROD === 'C';
	const tipos = Array.isArray(cond.tipos) ? cond.tipos : [];
	Object.assign(colunas, {
		GRUPO: condicional ? inteiro(cond.grupo) : 0, SUBGRUPO: condicional ? inteiro(cond.subgrupo) : 0, MARCA: condicional ? inteiro(cond.marca) : 0,
		CLASS_FISCAL: condicional ? inteiro(cond.classificacao_fiscal) : 0,
		TIPO_PROD: condicional ? t.TIPOS_PRODUTO.map((_, i) => (tipos[i] === true || tipos[i] === 'S' ? 'S' : 'N')).join('') : SEM_TIPOS,
	});
	if (condicional && colunas.TIPO_PROD === SEM_TIPOS) p.push('Produtos (condicional): marque ao menos um tipo de produto.');
	if (colunas.SUBGRUPO && !colunas.GRUPO) p.push('Produtos (condicional): escolha o grupo do subgrupo.');

	const ativ = d.atividades || {};
	colunas.APLIC_ATIVIDADE = umDe(ativ.tipo, chaves(t.APLICACOES_ATIVIDADE), 'G', 'Aplicação nas atividades', p);
	let atividades = [];
	if (colunas.APLIC_ATIVIDADE === 'E') {
		atividades = itensDaLista(ativ.itens, (x) => String(x.codigo), (x) => ({ ctm: numero(x.ctm) }));
		if (!atividades.length) p.push('Atividades: inclua ao menos um CNAE (aplicação específica).');
		if (atividades.some((x) => !Number.isFinite(x.ctm) || x.ctm < 0 || x.ctm > MAX_PERCENTUAL)) p.push('Atividades: informe um percentual de CTM válido (ou deixe zero).');
		atividades = atividades.map((x) => ({ codigo: x.codigo, ctm: Number.isFinite(x.ctm) ? arredonda(x.ctm, 2) : 0 }));
	}
	return { colunas, itens, ufs, atividades };
}

/**
 * Crédito presumido (benefício fiscal da UF) da regra: código e percentual, os dois ou nenhum. Não é o "ICMS presumido"
 * da subtração do ST (ALIQ_SUBTR/INCID_SUBTR). Vai no item da nota (CODIGO_ e PERCENTUAL_CREDITO_PRESUMIDO).
 */
function creditoPresumido(d, p) {
	const c = d.credito_presumido || {};
	const codigo = texto(c.codigo).toUpperCase();
	const percentual = valor(c.percentual, 'Percentual do crédito presumido', p, { max: 100 });
	if (codigo && !FORMATO_BENEFICIO.test(codigo)) p.push('Crédito presumido: o código do benefício deve ter 8 ou 10 letras e números, sem espaço.');
	if (codigo && !(percentual > 0)) p.push('Crédito presumido: informe o percentual (maior que zero).');
	if (!codigo && percentual > 0) p.push('Crédito presumido: informe o código do benefício.');
	return { CODIGO_CREDITO_PRESUMIDO: codigo || null, PERCENTUAL_CREDITO_PRESUMIDO: codigo ? percentual : null };
}

/** ICMS, ICMS/ST, presumido, DIFAL e dados adicionais, conferidos pelo tratamento tributário (btnGravarClick). */
function tributacao(d, regime, ufEmitente, p) {
	const icms = d.icms || {};
	const st = d.st || {};
	const pres = d.presumido || {};
	const difal = d.difal || {};
	const trat = t.tratamento(regime, icms.tratamento);
	if (!trat) {
		const lista = t.usaCsosn(regime) ? 'CSOSN (Simples Nacional)' : 'CST (regime normal)';
		p.push(texto(icms.tratamento) ? `O tratamento ${texto(icms.tratamento)} não é um ${lista}; escolha um da lista.` : `Escolha o ${lista}.`);
	}
	const usa = (campo) => !!trat && trat.campos.includes(campo);
	const importacao = ufEmitente === 'EX';
	const mensal = usa('mensal') && sn(icms.mensal) === 'S';
	const colunas = {
		TRAT_TRIBUT: trat ? trat.codigo : '00',
		IND_ALIQ_ECF: texto(icms.indice_ecf).toUpperCase().slice(0, 2),
		// Com o ICMS mensal do Simples a alíquota vem da tabela mensal (cbIcmsMensalClick zera a alíquota)
		ALIQ_ICMS: mensal ? 0 : valor(icms.aliquota, 'Alíquota do ICMS', p),
		USAR_REGRA_MESAL: mensal ? 1 : 0,
		REC_ICMS: valor(icms.recolhido, 'ICMS recolhido', p),
		INCID_ICMS: valor(icms.incidencia, 'Incidência do ICMS', p),
		DIFER: valor(icms.diferimento, 'Diferimento do ICMS', p, { max: 100 }),
		JUST_ICMS: texto(icms.justificativa),
		CREDITAR_ICMS: sn(icms.creditar ?? 'S'),
		SUBTRAI_DESCONTO_BASE_ICMS: sn(icms.subtrai_desconto ?? 'S'),
		SOMA_FRETE_BASE_ICMS: sn(icms.frete_base ?? 'S'),
		USAR_DESONERACAO: usa('desoneracao') ? sn(icms.desoneracao) : 'N',
		ALIQUOTA_ICMS_MONOFASICO: valor(icms.monofasico, 'Alíquota do ICMS monofásico', p, { max: MAX_MONOFASICO, casas: 4, sufixo: ' (R$ por unidade)' }),
		// Opções de importação só com o emitente do exterior (cmbUFemitenteChange)
		SOMA_PIS_BASE_ICMS: importacao ? sn(icms.pis_base) : 'N', SOMA_COFINS_BASE_ICMS: importacao ? sn(icms.cofins_base) : 'N',
		SOMA_II_BASE_ICMS: importacao ? sn(icms.ii_base) : 'N', CALCULO_IMPORTACAO_BASE_ICMS: importacao ? sn(icms.calculo_importacao) : 'N',
		CALCULO_IMPORTACAO_TOTAL_NF: importacao && sn(icms.calculo_importacao) === 'S' ? sn(icms.total_nf_base) : 'N',
		ALIQ_SUBST: valor(st.aliquota, 'Alíquota do ICMS/ST', p),
		INCID_SUBST: valor(st.incidencia, 'Incidência do ICMS/ST', p),
		MARG_SUBST: valor(st.mva, 'M.V.A.', p),
		APLIC_MVA: umDe(st.aplicacao_mva, chaves(t.APLICACOES_MVA), 'A', 'Aplicação da M.V.A.', p),
		JUST_SUBST: texto(st.justificativa),
		CREDITAR_ICMSST: sn(st.creditar ?? 'S'),
		SOMAR_TOTAL_IPI_BASE_ICMSST: sn(st.soma_ipi),
		BASE_CALCULO_ALIQUOTA_ICMSST: umDe(st.base, chaves(t.BASES_ST), 'UNICA', 'Base do ICMS/ST', p),
		SOMAR_FCP_BASE_CALCULO_ICMSST: sn(st.soma_fcp),
		CTM: umDe(st.calculo, chaves(t.CALCULOS_ST), 'M', 'Cálculo do ST', p),
		ALIQ_SUBTR: valor(pres.aliquota, 'Alíquota do ICMS presumido', p),
		INCID_SUBTR: valor(pres.incidencia, 'Incidência do ICMS presumido', p),
		SOMAR_IPI_BASE_ICMS_PRESUMIDO: sn(pres.soma_ipi),
		CALCULAR_ALIQUOTA_DIFAL: sn(difal.calcular),
		ALIQUOTA_DIFAL: valor(difal.aliquota, 'Alíquota do DIFAL', p),
		INCIDENCIA_DIFAL: valor(difal.incidencia ?? 100, 'Incidência do DIFAL', p),
		BASE_CALCULO_ALIQUOTA_DIFAL: umDe(difal.base, chaves(t.BASES_DIFAL), 'UNICA', 'Base do DIFAL', p),
		DADOS_ADICIONAIS: texto(d.dados_adicionais),
	};
	for (const [c, rotulo] of [['JUST_ICMS', 'A justificativa do ICMS'], ['JUST_SUBST', 'A justificativa do ICMS/ST'], ['DADOS_ADICIONAIS', 'Os dados adicionais']]) {
		if (colunas[c].length > TAMANHO_TEXTO) p.push(`${rotulo} vai até ${TAMANHO_TEXTO.toLocaleString('pt-BR')} caracteres.`);
	}
	// Conferência do desktop: só nos tratamentos que tributam (fora de 40/41/50/51/60/61/90/102/500/900)
	if (trat && !t.SEM_CONFERENCIA.includes(trat.codigo)) {
		if (usa('incidencia') && !(colunas.INCID_ICMS > 0)) p.push('Informe a incidência do ICMS (maior que zero).');
		if (usa('st') && !(colunas.INCID_SUBST > 0)) p.push('Informe a incidência do ICMS/ST (maior que zero).');
		if (usa('st') && colunas.APLIC_MVA === 'B' && !(colunas.MARG_SUBST > 0)) p.push('Com a M.V.A. aplicada como a própria base, informe a M.V.A. (maior que zero).');
	}
	return colunas;
}

/**
 * Regra conferida e normalizada a partir do corpo da tela. Lança ErroBaixa(422) com todos os problemas.
 * Devolve { colunas (regras_icms, sem CODIGO e DATA_REGRA), itens: [{ tipo, codigo, filial, pauta }], ufs, atividades }.
 */
function normalizar(d) {
	const p = [];
	const descricao = texto(d.descricao);
	if (!descricao) p.push('Informe a descrição.');
	if (descricao.length > TAMANHO_DESCRICAO) p.push(`A descrição vai até ${TAMANHO_DESCRICAO} caracteres.`);
	const cond = condicoes(d, p);
	const colunas = { DESCRICAO: descricao, ...cond.colunas, ...tributacao(d, cond.colunas.REGIME_EMIT, cond.colunas.UF_EMIT, p), ...creditoPresumido(d, p) };
	if (p.length) throw erro(422, p.join(' '), [...new Set(p)]);
	return { colunas, itens: cond.itens, ufs: cond.ufs, atividades: cond.atividades };
}

// Condições que, iguais, fazem duas regras disputarem a mesma venda (as do filtro do cálculo)
const CHAVE_CONFLITO = ['FILIAL', 'TIPO_TRANS', 'UF_EMIT', 'REGIME_EMIT', 'SUFR_EMIT', 'ATIV_EMIT', 'INVERTER_DESTINATARIO_EMITENTE', 'UF_DEST', 'CONSUM_FINAL',
	'CONTRIB', 'SUFR_DEST', 'ATIV_DEST', 'REGIME_DEST', 'ORIGEM_CST', 'APLIC_LOCAL', 'APLIC_TRANS', 'APLIC_PROD', 'APLIC_ATIVIDADE'];
const CONDICIONAL = ['GRUPO', 'SUBGRUPO', 'MARCA', 'CLASS_FISCAL'];

/**
 * Conflito entre a regra nova e outra: as duas valeriam para a mesma venda com a mesma prioridade e o cálculo ficaria
 * sempre com a de menor código. Mesmas condições (inclusive o UF_DEST do cabeçalho, que desempata a UF da lista
 * contra "várias"), alguma UF em comum ("*" cruza com todas), na condicional os mesmos filtros e algum tipo em comum, e
 * em cada lista específica algum item em comum. O desktop comparava também o crédito do ICMS e do ICMS/ST, que não
 * entram na escolha da regra, e não conferia o "todas as UFs". `outra` = { colunas, itens, ufs, atividades }.
 */
function conflito(nova, outra) {
	const a = nova.colunas;
	const o = outra.colunas;
	const igual = (k) => String(a[k] ?? '') === String(o[k] ?? '');
	if (!CHAVE_CONFLITO.every(igual)) return [];
	const ufs = nova.ufs.includes('*') ? outra.ufs : outra.ufs.includes('*') ? nova.ufs : nova.ufs.filter((u) => outra.ufs.includes(u));
	if (!ufs.length) return [];
	const emComum = [ufs.includes('*') ? 'todas as UFs' : `UF ${ufs.join(', ')}`];
	if (a.APLIC_PROD === 'C') {
		if (!CONDICIONAL.every(igual)) return [];
		if (![...a.TIPO_PROD].some((x, i) => x === 'S' && String(o.TIPO_PROD || '')[i] === 'S')) return [];
		emComum.push('as mesmas condições de produto');
	}
	const cruza = (tipo, chave = (x) => String(x.codigo)) => {
		const deles = new Set(outra.itens.filter((x) => x.tipo === tipo).map(chave));
		return nova.itens.some((x) => x.tipo === tipo && deles.has(chave(x)));
	};
	if (a.APLIC_LOCAL === 'E') { if (!cruza('L')) return []; emComum.push('cidades'); }
	if (a.APLIC_TRANS === 'E') { if (!cruza('T', (x) => `${x.codigo}/${x.filial || 0}`)) return []; emComum.push('transações'); }
	if (a.APLIC_PROD === 'E') {
		if (!igual('SUBAPLIC_PROD') || !cruza('P')) return [];
		emComum.push(t.LISTAS_PRODUTO[a.SUBAPLIC_PROD].toLowerCase());
	}
	if (a.APLIC_ATIVIDADE === 'E') {
		const deles = new Set(outra.atividades.map((x) => x.codigo));
		if (!nova.atividades.some((x) => deles.has(x.codigo))) return [];
		emComum.push('atividades');
	}
	return emComum;
}

/** Prioridade pelos produtos, como a grid do desktop: 1 específica, 2 condicional, 3 geral. */
const prioridade = (colunas) => ({ E: 1, C: 2 }[colunas.APLIC_PROD] || 3);

module.exports = { CHAVE_CONFLITO, SEM_TIPOS, erro, inteiro, numero, origensDe, normalizar, conflito, prioridade };
