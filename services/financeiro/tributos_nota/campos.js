/*
 * Campos da alteração de tributos da nota (docs/faturamento_saida/04_alterar_tributos.md; VENDAS/AltTributos.pas), sem
 * banco: catálogo dos campos do item, o que pode ser editado em cada situação da nota, leitura do que veio da tela e as
 * dependências entre os impostos. A tela monta os campos a partir deste catálogo.
 */

const num = (v) => Number(v) || 0;
const r2 = (v) => Math.round((num(v) + Number.EPSILON) * 100) / 100;
const texto = (v) => String(v ?? '').trim();

const GRUPOS = {
	icms: 'ICMS', st: 'ICMS-ST', subtr: 'ICMS a subtrair da ST', fcp: 'FCP', fcpst: 'FCP-ST', difal: 'DIFAL', mono: 'ICMS monofásico',
	ipi: 'IPI', pis_cofins: 'PIS e COFINS', creditos: 'Créditos da entrada',
};
const REGRA = { icms: 'REGRA_ICMS', st: 'REGRA_ICMS', subtr: 'REGRA_ICMS', fcp: 'REGRA_FCP', ipi: 'REGRA_IPI', pis_cofins: 'REGRA_COFINS' };

/*
 * tabela: p = mvto_produtos, t = mvto_tributos. tipo: cst (origem + CST/CSOSN), cst2, percentual, valor (2 casas), numero
 * (até 7 casas), sn, opcao, texto. calculado: valor que o cálculo devolve (os demais são o que se digita).
 */
const c = (grupo, tabela, coluna, tipo, rotulo, extra = {}) => ({ grupo, tabela, coluna, tipo, rotulo, ...extra });
const CAMPOS = {
	cst: c('icms', 'p', 'CST', 'cst', 'CST/CSOSN com a origem'),
	inci_icms: c('icms', 'p', 'INCI_ICMS', 'percentual', 'Incidência (%)'),
	aliq_icms: c('icms', 'p', 'ALIQ_ICMS', 'percentual', 'Alíquota (%)'),
	base_icms: c('icms', 't', 'BASE_ICMS', 'valor', 'Base', { calculado: true }),
	valor_icms: c('icms', 't', 'VALOR_ICMS', 'valor', 'Valor', { calculado: true }),
	difer: c('icms', 'p', 'DIFER', 'percentual', 'Diferimento (%)'),
	valor_difer: c('icms', 't', 'VALOR_DIFER', 'valor', 'Valor diferido', { calculado: true }),
	rec_icms: c('icms', 'p', 'REC_ICMS', 'percentual', 'ICMS recolhido (%)'),
	valor_rec_icms: c('icms', 't', 'VALOR_REC_ICMS', 'valor', 'Valor recolhido', { calculado: true }),
	ind_aliq_ecf: c('icms', 'p', 'IND_ALIQ_ECF', 'texto', 'Índice da alíquota no ECF', { maximo: 2 }),
	just_icms: c('icms', 'p', 'JUST_ICMS', 'texto', 'Justificativa do ICMS', { maximo: 1000, largo: true }),

	incid_st: c('st', 'p', 'INCID_SUBST', 'percentual', 'Incidência (%)', { maximo: 1000 }),
	marg_st: c('st', 'p', 'MARG_SUBST', 'percentual', 'MVA (%)', { maximo: 999.99 }),
	pauta_st: c('st', 'p', 'PAUTA_SUBST', 'numero', 'Pauta (R$ por unidade)'),
	aplic_mva: c('st', 'p', 'APLIC_MVA', 'opcao', 'Aplicação da MVA', { opcoes: { A: 'Soma à base', B: 'Só a MVA é a base' } }),
	aliq_st: c('st', 'p', 'ALIQ_SUBST', 'percentual', 'Alíquota (%)'),
	base_st: c('st', 't', 'BASE_SUBST', 'valor', 'Base', { calculado: true }),
	valor_mva: c('st', 't', 'VALOR_MVA', 'valor', 'Valor da MVA', { calculado: true }),
	valor_st: c('st', 't', 'VALOR_SUBST', 'valor', 'Valor', { calculado: true }),
	just_st: c('st', 'p', 'JUST_SUBST', 'texto', 'Justificativa da ST', { maximo: 1000, largo: true }),

	incid_subtr: c('subtr', 'p', 'INCID_SUBTR', 'percentual', 'Incidência (%)', { maximo: 1000 }),
	aliq_subtr: c('subtr', 'p', 'ALIQ_SUBTR', 'percentual', 'Alíquota (%)'),
	base_subtr: c('subtr', 't', 'BASE_SUBTR', 'valor', 'Base', { calculado: true }),
	valor_subtr: c('subtr', 't', 'VALOR_SUBTR', 'valor', 'Valor', { calculado: true }),

	aliq_fcp: c('fcp', 'p', 'ALIQ_FCP', 'percentual', 'Alíquota (%)'),
	base_fcp: c('fcp', 't', 'BASE_FCP', 'valor', 'Base', { calculado: true }),
	valor_fcp: c('fcp', 't', 'VALOR_FCP', 'valor', 'Valor', { calculado: true }),
	aliq_fcpst: c('fcpst', 't', 'ALIQ_FCPST', 'percentual', 'Alíquota (%)', { calculado: true }),
	base_fcpst: c('fcpst', 't', 'BASE_FCPST', 'valor', 'Base', { calculado: true }),
	valor_fcpst: c('fcpst', 't', 'VALOR_FCPST', 'valor', 'Valor', { calculado: true }),
	valor_difal: c('difal', 't', 'VL_ICMS_UF_DEST', 'valor', 'Valor', { calculado: true, tambem: 'VALOR_DIFAL' }),

	base_mono: c('mono', 'p', 'BASE_ICMS_MONOFASICO', 'numero', 'Quantidade tributada', { calculado: true }),
	aliq_mono: c('mono', 'p', 'ALIQUOTA_ICMS_MONOFASICO', 'numero', 'Alíquota (R$ por unidade)'),
	valor_mono: c('mono', 'p', 'VALOR_ICMS_MONOFASICO', 'valor', 'Valor', { calculado: true }),

	cst_ipi: c('ipi', 'p', 'CST_IPI', 'cst2', 'CST'),
	tipo_ipi: c('ipi', 'p', 'TIPO_TRIBUT_IPI', 'opcao', 'Cálculo', { opcoes: { A: 'Alíquota (%)', V: 'Valor por unidade' } }),
	aliq_ipi: c('ipi', 'p', 'ALIQ_VAL_IPI', 'numero', 'Alíquota ou valor por unidade'),
	base_ipi: c('ipi', 't', 'BASE_IPI', 'valor', 'Base', { calculado: true }),
	valor_ipi: c('ipi', 't', 'VALOR_IPI', 'valor', 'Valor', { calculado: true }),
	frete_ipi: c('ipi', 'p', 'FRETE_IPI', 'sn', 'Frete e despesas na base'),
	desconto_ipi: c('ipi', 'p', 'SUBTRAI_DESCONTO_BASE_IPI', 'sn', 'Subtrai o desconto da base'),
	just_ipi: c('ipi', 'p', 'JUST_IPI', 'texto', 'Justificativa do IPI', { maximo: 1000, largo: true }),

	cst_pis: c('pis_cofins', 'p', 'CST_PIS', 'cst2', 'CST do PIS'),
	aliq_pis: c('pis_cofins', 'p', 'ALIQ_PIS', 'percentual', 'Alíquota do PIS (%)'),
	base_pis: c('pis_cofins', 't', 'BASE_PIS', 'valor', 'Base do PIS', { calculado: true, tambemT: 'BASE_PIS_COFINS' }),
	valor_pis: c('pis_cofins', 't', 'VALOR_PIS', 'valor', 'Valor do PIS', { calculado: true }),
	cst_cofins: c('pis_cofins', 'p', 'CST_COFINS', 'cst2', 'CST da COFINS'),
	aliq_cofins: c('pis_cofins', 'p', 'ALIQ_COFINS', 'percentual', 'Alíquota da COFINS (%)'),
	base_cofins: c('pis_cofins', 't', 'BASE_COFINS', 'valor', 'Base da COFINS', { calculado: true }),
	valor_cofins: c('pis_cofins', 't', 'VALOR_COFINS', 'valor', 'Valor da COFINS', { calculado: true }),

	creditar_icms: c('creditos', 'p', 'CREDITAR_ICMS', 'sn', 'Creditar ICMS'),
	creditar_icmsst: c('creditos', 'p', 'CREDITAR_ICMSST', 'sn', 'Creditar ICMS-ST'),
	creditar_ipi: c('creditos', 'p', 'CREDITAR_IPI', 'sn', 'Creditar IPI'),
};

/** Impostos recalculados quando o usuário muda um grupo (a base de um depende do valor do outro). */
const AFETA = {
	icms: ['icms', 'st', 'subtr', 'fcp', 'fcpst', 'difal', 'pis_cofins', 'mono'],
	st: ['st', 'subtr', 'fcpst'],
	subtr: ['subtr', 'st'],
	fcp: ['fcp', 'fcpst', 'st', 'difal'],
	fcpst: ['fcpst'],
	difal: ['difal'],
	mono: ['mono'],
	ipi: ['ipi', 'icms', 'st', 'subtr', 'fcp', 'fcpst', 'difal', 'pis_cofins'],
	pis_cofins: ['pis_cofins'],
	creditos: [],
};

/** Totais digitados das notas de complemento (transação L: todos; H: só ICMS), que não têm o imposto por item. */
const TOTAIS_COMPLEMENTO = {
	base_icms: ['BASE_ICMS', 'Base do ICMS', 'LH'], valor_icms: ['VALOR_ICMS', 'Valor do ICMS', 'LH'],
	base_st: ['BASE_ICMS_SUB', 'Base do ICMS-ST', 'L'], valor_st: ['VALOR_ICMS_SUB', 'Valor do ICMS-ST', 'L'],
	valor_rec_icms: ['VALOR_ICMS_REC', 'ICMS recolhido', 'L'], base_ipi: ['BASE_IPI', 'Base do IPI', 'L'], valor_ipi: ['VALOR_IPI', 'Valor do IPI', 'L'],
	base_fcp: ['BASE_FCP', 'Base do FCP', 'L'], valor_fcp: ['VALOR_FCP', 'Valor do FCP', 'L'],
	base_mono: ['BASE_ICMS_MONOFASICO', 'Base do ICMS monofásico', 'LH'], valor_mono: ['VALOR_ICMS_MONOFASICO', 'Valor do ICMS monofásico', 'LH'],
};

const sit = (nf) => texto(nf.SITUACAO_NFE).toUpperCase();
const propria = (nf) => texto(nf.ORIGEM_SERIE).toUpperCase() !== 'T';

/**
 * O que pode ser alterado na nota (decisões 3 e 4). nf: linha de cad_nf com ORIGEM_SERIE, TIPO_TRANSACAO, ENT_SAI, TRIBUT.
 * No espelho fiscal (decisão 7) valem as regras da correção do Contábil (espelho_fiscal_correcao.js): nota cancelada não
 * muda, a transmitida não é barrada, a autorizada também muda os créditos, e não há IBS/CBS (o espelho não o guarda).
 * @returns {{ pode, motivo, campos: string[], totais: string[], ibscbs, recalcular, motivo_recalcular, so_pis_cofins }}
 */
function editavel(nf, { produtos = 0, servicos = 0, espelho = false, mesFechado = '' } = {}) {
	const nada = (motivo) => ({ pode: false, motivo, campos: [], totais: [], ibscbs: false, recalcular: false, motivo_recalcular: motivo, so_pis_cofins: false });
	if (mesFechado) return nada(mesFechado);
	if (texto(nf.ERRO_GRAV) === 'S') return nada('Ocorreu um erro durante a gravação deste faturamento: ele deve ser excluído e refeito.');
	const cancelada = texto(nf.CANCELADA) === 'S' || (espelho && sit(nf) === 'C');
	if (cancelada && espelho) return nada('Nota cancelada: os tributos não são alterados no espelho.');
	if (cancelada && !propria(nf)) return nada('Faturamento cancelado: os tributos não são alterados.');
	if (!espelho && propria(nf) && ['T', 'P'].includes(sit(nf))) {
		return nada('A NF-e desta nota foi transmitida e ainda não tem a resposta da SEFAZ. Consulte a situação da SEFAZ (Mais ações) e altere os tributos depois da resposta.');
	}
	const tipo = texto(nf.TIPO_TRANSACAO).toUpperCase();
	const complemento = ['L', 'H'].includes(tipo);
	const fechada = propria(nf) && (cancelada || ['A', 'D', 'C'].includes(sit(nf)) || ['A', 'C'].includes(texto(nf.SITUACAO_NFSE).toUpperCase()));
	if (complemento) {
		if (fechada) return nada('Nota de complemento com a NF-e autorizada, denegada ou cancelada: os valores são os do XML.');
		return {
			pode: true, motivo: 'Nota de complemento: só os totais são digitados.', campos: [], ibscbs: false, so_pis_cofins: false,
			totais: Object.keys(TOTAIS_COMPLEMENTO).filter((k) => TOTAIS_COMPLEMENTO[k][2].includes(tipo)),
			recalcular: false, motivo_recalcular: 'Nota de complemento não é recalculada pelas regras.',
		};
	}
	if (!produtos) return nada('A nota não tem produtos. Os tributos dos serviços vêm da gravação da nota.');
	const chaves = Object.keys(CAMPOS);
	if (fechada) {
		const creditos = espelho && texto(nf.ENT_SAI) === 'E';
		const motivo = `A nota já foi autorizada${espelho ? ' ou denegada' : ', denegada ou cancelada'}: só o PIS${creditos ? ', a COFINS e os créditos' : ' e a COFINS'} podem ser alterados. Os demais impostos são os do XML.`;
		return {
			pode: true, motivo, so_pis_cofins: true, campos: chaves.filter((k) => CAMPOS[k].grupo === 'pis_cofins' || (creditos && CAMPOS[k].grupo === 'creditos')), totais: [], ibscbs: false,
			recalcular: false, motivo_recalcular: 'A nota já foi autorizada, denegada ou cancelada: os impostos são os do XML.',
		};
	}
	let semRecalculo = '';
	if (texto(nf.TRIBUT).toUpperCase() === 'N') semRecalculo = 'A transação desta nota não calcula tributos.';
	else if (servicos) semRecalculo = 'A nota também tem serviços, e o recálculo trocaria os tributos digitados neles. Altere os produtos um a um.';
	return {
		pode: true, motivo: '', so_pis_cofins: false, totais: [], ibscbs: !espelho,
		campos: chaves.filter((k) => CAMPOS[k].grupo !== 'creditos' || texto(nf.ENT_SAI) === 'E'),
		recalcular: !semRecalculo, motivo_recalcular: semRecalculo,
	};
}

const lerNumero = (v) => (typeof v === 'number' ? v : Number(texto(v).replace(',', '.')));

/** Valor da tela conferido pelo tipo do campo; os problemas vão para `erros`. */
function lerValor(campo, valor, onde, erros) {
	const v = texto(valor);
	const nome = `${onde}: ${GRUPOS[campo.grupo]}, ${campo.rotulo.toLowerCase()}`;
	switch (campo.tipo) {
	case 'cst':
		if (!/^\d{3,4}$/.test(v)) erros.push(`${onde}: informe o CST do ICMS com a origem (ex.: 000 ou 0102).`);
		return v;
	case 'cst2':
		if (v !== '' && !/^\d{2}$/.test(v)) erros.push(`${nome} deve ter 2 dígitos.`);
		return v;
	case 'sn':
		if (!['S', 'N'].includes(v)) erros.push(`${nome} deve ser S ou N.`);
		return v;
	case 'opcao':
		if (!campo.opcoes[v]) erros.push(`${nome}: escolha uma das opções.`);
		return v;
	case 'texto':
		if (v.length > campo.maximo) erros.push(`${nome}: use até ${campo.maximo} caracteres.`);
		return v;
	default: {
		const x = v === '' ? 0 : lerNumero(valor);
		const maximo = campo.tipo === 'percentual' ? (campo.maximo || 100) : 99999999.99;
		if (!Number.isFinite(x) || x < 0 || x > maximo) {
			erros.push(`${nome} inválido${campo.tipo === 'percentual' ? ` (de 0 a ${String(maximo).replace('.', ',')})` : ' (número maior ou igual a zero)'}.`);
			return 0;
		}
		return campo.tipo === 'numero' ? x : r2(x);
	}
	}
}

const ehNumero = (campo) => ['percentual', 'valor', 'numero'].includes(campo.tipo);
const igual = (campo, a, b) => (ehNumero(campo) ? Math.abs(num(a) - num(b)) < 0.0000001 : texto(a) === texto(b));

/**
 * Item enviado pela tela → { novos: { chave: valor }, grupos: Set } só com o que mudou de verdade. Pura.
 * @param {object} atual linha do banco (colunas de mvto_produtos e mvto_tributos)
 */
function lerItem(enviado, atual, permitidos, erros, motivo = '') {
	const onde = `Item ${atual.ITEM}`;
	const novos = {};
	const grupos = new Set();
	for (const [chave, valor] of Object.entries(enviado)) {
		const campo = CAMPOS[chave];
		if (!campo) continue;
		if (!permitidos.includes(chave)) { erros.push(`${onde}: ${campo.rotulo} não pode ser alterado nesta nota. ${motivo}`.trim()); continue; }
		const novo = lerValor(campo, valor, onde, erros);
		if (igual(campo, atual[campo.coluna], novo)) continue;
		if (chave === 'cst' && texto(atual.CST) && /^\d{3,4}$/.test(novo) && texto(atual.CST)[0] !== novo[0]) erros.push(`${onde}: a origem da mercadoria (1º dígito do CST) não muda aqui.`);
		novos[chave] = novo;
		grupos.add(campo.grupo);
	}
	return { novos, grupos };
}

/** Campos digitados → colunas das duas tabelas; o imposto alterado fica sem regra (0), como no desktop. Pura. */
function colunasDoItem(novos) {
	const p = {};
	const t = {};
	for (const [chave, valor] of Object.entries(novos)) {
		const campo = CAMPOS[chave];
		(campo.tabela === 'p' ? p : t)[campo.coluna] = valor;
		if (campo.tambem) p[campo.tambem] = valor;
		if (campo.tambemT) t[campo.tambemT] = valor;
		if (REGRA[campo.grupo]) p[REGRA[campo.grupo]] = 0;
	}
	return { p, t };
}

/** Valores que não batem com base × alíquota (só avisa: há arredondamento do emissor e casos com base própria). Pura. */
function avisosDoItem(l) {
	const avisos = [];
	const br = (v) => num(v).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
	const conta = (nome, base, aliquota, valor) => {
		const certo = r2((num(base) * num(aliquota)) / 100);
		if (Math.abs(certo - num(valor)) > 0.02) avisos.push(`Item ${l.ITEM}: ${nome} de R$ ${br(valor)} é diferente da base × alíquota (R$ ${br(certo)}).`);
	};
	const cst = texto(l.CST).slice(1);
	if (!(num(l.DIFER) > 0) && cst !== '51') conta('ICMS', l.BASE_ICMS, l.ALIQ_ICMS, l.VALOR_ICMS);
	if (texto(l.TIPO_TRIBUT_IPI) !== 'V') conta('IPI', l.BASE_IPI, l.ALIQ_VAL_IPI, l.VALOR_IPI);
	conta('PIS', l.BASE_PIS, l.ALIQ_PIS, l.VALOR_PIS);
	conta('COFINS', l.BASE_COFINS, l.ALIQ_COFINS, l.VALOR_COFINS);
	conta('FCP', l.BASE_FCP, l.ALIQ_FCP, l.VALOR_FCP);
	return avisos;
}

/** Até 3 textos distintos (justificativas dos itens → JUST_ICMS/_2/_3 da nota). Pura. */
function justificativas(textos) {
	const lista = [...new Set(textos.map(texto).filter(Boolean))].slice(0, 3);
	return [0, 1, 2].map((i) => lista[i] || '');
}

/** Catálogo para a tela montar os campos na ordem. */
const catalogo = () => Object.entries(GRUPOS).map(([grupo, rotulo]) => ({
	grupo, rotulo,
	campos: Object.entries(CAMPOS).filter(([, x]) => x.grupo === grupo)
		.map(([chave, x]) => ({ chave, rotulo: x.rotulo, tipo: x.tipo, calculado: !!x.calculado, largo: !!x.largo, maximo: x.maximo || null, opcoes: x.opcoes || null })),
}));

module.exports = {
	CAMPOS, GRUPOS, AFETA, TOTAIS_COMPLEMENTO, editavel, lerValor, lerItem, colunasDoItem, avisosDoItem, justificativas, catalogo, ehNumero, igual, propria, num, r2, texto,
};
