/*
 * Estoque de abertura da CBS (F150): regras do cálculo, sem banco (docs/sped_contribuicoes/05_estoque_abertura.md).
 * Fontes: Decreto 12.955/2026, arts. 605 a 613, e Nota Técnica EFD-Contribuições 013/2026.
 *
 * O estoque de cada produto é coberto pelas compras, da mais nova para a mais antiga, e cada compra diz se há direito e em
 * qual código da "Descrição do Estoque de Abertura". Na dúvida o valor fica sem direito e o item, para conferir.
 */

const n = (v) => Number(v) || 0;
const r2 = (v) => Math.round((n(v) + Number.EPSILON) * 100) / 100;
const r7 = (v) => Math.round(n(v) * 1e7) / 1e7;
const texto = (v) => String(v ?? '').trim();
const digitos = (v) => String(v ?? '').replace(/\D/g, '');
const FOLGA = 0.0000005;

const DATA_ESTOQUE = '2026-12-31';
const PARCELAS = 12;
const ALIQUOTA = { PIS: 1.65, COFINS: 7.6 };
const COFINS_IMPORTACAO = 9.65; // sem o adicional da Lei 10.865, art. 8º, § 21, que não gera crédito

/** Descrição do estoque: código do campo 13 do F150. Alíquota por unidade (21 e 41) não é atendida (decisão 7). */
const DESCRICOES = {
	CUMULATIVO_NACIONAL: { codigo: '1', nome: 'Regime cumulativo, nacionais' },
	CUMULATIVO_IMPORTADO: { codigo: '2', nome: 'Regime cumulativo, importados', importado: true },
	MISTO_NACIONAL: { codigo: '3', nome: 'Regime misto, nacionais' },
	MISTO_IMPORTADO: { codigo: '4', nome: 'Regime misto, importados', importado: true },
	MEDICAMENTOS: { codigo: '5', nome: 'ST ou monofásico: medicamentos' },
	VEICULOS_AUTOPECAS_PNEUS: { codigo: '6', nome: 'ST ou monofásico: veículos, autopeças, pneus e câmaras' },
	MOTOCICLETAS: { codigo: '7', nome: 'ST ou monofásico: motocicletas' },
	CIGARROS: { codigo: '8', nome: 'ST ou monofásico: cigarros' },
};
/** Descrições aceitas em cada regime de 31/12/2026. */
const MONOFASICAS = ['MEDICAMENTOS', 'VEICULOS_AUTOPECAS_PNEUS', 'MOTOCICLETAS', 'CIGARROS'];
const REGIMES = {
	CUMULATIVO: { nome: 'Cumulativo', descricoes: ['CUMULATIVO_NACIONAL', 'CUMULATIVO_IMPORTADO', ...MONOFASICAS] },
	NAO_CUMULATIVO: { nome: 'Não cumulativo', descricoes: MONOFASICAS },
	MISTO: { nome: 'Misto', descricoes: ['MISTO_NACIONAL', 'MISTO_IMPORTADO', ...MONOFASICAS] },
};

const MOTIVOS = {
	TIPO_DO_PRODUTO: 'Tipo do produto sem direito (uso, consumo ou imobilizado)', SEM_COMPRA: 'Sem compra registrada que cubra a quantidade', SEM_PROVA_TRIBUTACAO: 'A nota não mostra se a compra foi tributada',
	PESSOA_FISICA: 'Comprado de pessoa física', USO_CONSUMO_OU_ATIVO: 'Comprado para uso, consumo ou imobilizado', ALIQUOTA_ZERO: 'Comprado com alíquota zero', ISENCAO: 'Comprado com isenção',
	SUSPENSAO: 'Comprado com suspensão', NAO_INCIDENCIA: 'Comprado sem incidência', CREDITO_NORMAL: 'Já deu crédito de PIS e COFINS na compra', MONOFASICO_SEM_PREVISAO: 'ST ou monofásico fora das leis do crédito',
	SEM_CODIGO_NA_TABELA: 'A Receita ainda não tem código para este produto', IMPORTACAO_SEM_VALOR: 'Falta o PIS e a COFINS pagos na importação', INFORMAR_INSUMOS: 'Falta o custo de matéria-prima e embalagem', OUTRO: 'Outro motivo',
};

/** cad_prod.TIPO com direito (decisão 5): matéria-prima, montagem, acabado e revenda. */
const TIPOS_COM_DIREITO = new Set([1, 3, 7, 8]);
const TIPO_ACABADO = 7;

/*
 * NCM por lei (lidas no Planalto em 23/12/2026). `certos` = o código inteiro está na lei; `conferir` = só parte dele (Ex da TIPI,
 * uso exigido no Anexo II da Lei 10.485) ou código que mudou na tabela depois da lei.
 */
const NCM = [
	// Lei 10.147, art. 1º, I, a
	{ descricao: 'MEDICAMENTOS', certos: ['3001', '3003', '3004', '3002101', '3002102', '3002103', '3002201', '3002202', '3006301', '3006302', '30029020', '30029092', '30029099', '30051010', '30066000'], conferir: ['3002'], menos: ['30039056', '30049046'] },
	// Lei 10.147, art. 1º, I, b (perfumaria e higiene): a nota técnica cita o inciso I inteiro, mas o chama de medicamentos
	{ descricao: 'MEDICAMENTOS', certos: [], conferir: ['3303', '3304', '3305', '3307', '34011190', '34012010', '96032100'] },
	// Lei 10.485: art. 1º, art. 5º, Anexo I e Anexo II
	{
		descricao: 'VEICULOS_AUTOPECAS_PNEUS',
		certos: ['7309', '731029', '76129012', '842481', '8429', '84306990', '8432', '8433', '8434', '8435', '8436', '8437', '8701', '8702', '8703', '8704', '8705', '8706', '87162000', '4011', '4013',
			'40161010', '6813', '70071100', '70072100', '70091000', '83012000', '83023000', '84073390', '84073490', '840820', '840991', '840999', '841330', '84148021', '84148022', '841520', '84212300', '84213100', '84314100', '84314200',
			'848310', '84832000', '848330', '848340', '848350', '850520', '8511', '851220', '85123000', '851240', '85129000', '85272', '853910', '85443000', '8707', '8708', '90292010', '90299010', '90303921', '90318040', '9032892', '91040000', '94012000'],
		conferir: ['40169990', '73201000', '84139100', '84818099', '85365090', '4009', '8431', '84089090', '84122110', '84122190', '84123110', '84136019', '84148019', '84149039', '84811000', '84812090', '84818092', '8483601', '85011019', '850710'],
	},
	{ descricao: 'MOTOCICLETAS', certos: ['8711'], conferir: [] }, // MP 2.158-35, art. 43 (os outros códigos dele estão na Lei 10.485)
	{ descricao: 'CIGARROS', certos: ['240220'], conferir: [] }, // Lei 9.532, art. 53
	{ descricao: null, certos: ['24021000'], conferir: [] }, // cigarrilhas (Lei 12.402): com direito, mas sem código na tabela
];

/** Grupo de ST ou monofásico do NCM: { descricao, certo } ou null. descricao nula = tem direito e não tem código. */
function grupoDoNcm(ncm) {
	const codigo = digitos(ncm);
	if (codigo.length < 4) return null;
	const comeca = (p) => codigo.startsWith(p);
	for (const g of NCM) if (!(g.menos || []).some(comeca) && g.certos.some(comeca)) return { descricao: g.descricao, certo: true };
	for (const g of NCM) if (!(g.menos || []).some(comeca) && g.conferir.some(comeca)) return { descricao: g.descricao, certo: false };
	return null;
}

const SEM_TRIBUTACAO = { '06': 'ALIQUOTA_ZERO', '07': 'ISENCAO', '08': 'NAO_INCIDENCIA', '09': 'SUSPENSAO', 70: 'NAO_INCIDENCIA', 71: 'ISENCAO', 72: 'SUSPENSAO', 73: 'ALIQUOTA_ZERO', 74: 'NAO_INCIDENCIA' };
const DIFERENCIADA = new Set(['02', '03', '04', '05', '75']); // 04 e 05: revenda monofásica e ST; 02 e 03: a venda do fabricante
const CFOP_USO = /^[123](40[67]|55[156])$/; // 1406/1407 e 1551/1556 e os de outros estados: imobilizado, uso e consumo
const CRT_SIMPLES = new Set(['1', '4']);
const importacao = (cfop) => /^3/.test(digitos(cfop));
const normal = (cst) => cst === '01' || /^(5[0-6]|6[0-6])$/.test(cst);

/**
 * Direito ao crédito de uma compra. compra = { cfop, pessoa ('F' | 'J'), fornecedor_simples, cst_xml, crt, cst_entrada, valor_pis,
 * valor_cofins }. Devolve { direito, descricao, motivo, conferir }; descricao nula = não entra no F150.
 */
function classificarCompra(compra, { regime, ncm }) {
	const cumulativo = regime === 'CUMULATIVO';
	const importado = importacao(compra.cfop);
	const geral = cumulativo ? (importado ? 'CUMULATIVO_IMPORTADO' : 'CUMULATIVO_NACIONAL') : null;
	const nao = (motivo, conferir = false, descricao = geral) => ({ direito: false, descricao, motivo, conferir });
	const sim = (descricao, conferir = false) => ({ direito: true, descricao, motivo: null, conferir });
	if (CFOP_USO.test(digitos(compra.cfop))) return nao('USO_CONSUMO_OU_ATIVO');
	if (importado) {
		if (!cumulativo) return nao('CREDITO_NORMAL');
		return n(compra.valor_pis) > 0 && n(compra.valor_cofins) > 0 ? sim(geral, true) : nao('IMPORTACAO_SEM_VALOR', true);
	}
	if (compra.pessoa === 'F') return nao('PESSOA_FISICA');
	const grupo = grupoDoNcm(ncm);
	const cstXml = digitos(compra.cst_xml);
	const doXml = normal(cstXml) || DIFERENCIADA.has(cstXml) || !!SEM_TRIBUTACAO[cstXml];
	const cst = doXml ? cstXml : digitos(compra.cst_entrada);
	const simples = CRT_SIMPLES.has(texto(compra.crt)) || (!texto(compra.crt) && !!compra.fornecedor_simples);
	if (SEM_TRIBUTACAO[cst]) return nao(SEM_TRIBUTACAO[cst], !!grupo);
	const doGrupo = (conferir) => (grupo.descricao ? sim(grupo.descricao, conferir || !grupo.certo) : nao('SEM_CODIGO_NA_TABELA', true));
	if (DIFERENCIADA.has(cst)) return grupo ? doGrupo(false) : nao('MONOFASICO_SEM_PREVISAO', true);
	if (normal(cst)) return cumulativo ? sim(geral) : nao('CREDITO_NORMAL');
	if (simples) return grupo ? doGrupo(true) : cumulativo ? sim(geral) : nao('CREDITO_NORMAL');
	if (grupo) return nao('SEM_PROVA_TRIBUTACAO', true, grupo.descricao || geral);
	return cumulativo ? nao('SEM_PROVA_TRIBUTACAO', true) : nao('CREDITO_NORMAL');
}

/** Devolvido ao fornecedor de cada compra: Map id_mvto → quantidade. Só liga a devolução que referencia a nota da compra. */
function devolvidas(devolucoes, compras) {
	const mapa = new Map();
	for (const d of devolucoes) {
		const notas = [d.nota_item, d.nota_cabecalho, ...(d.notas_referidas || [])].map(n).filter((x) => x > 0);
		let falta = n(d.quantidade);
		for (const c of compras.filter((x) => x.produto === d.produto && notas.includes(x.id_nota))) {
			const parte = Math.min(falta, r7(c.quantidade - n(mapa.get(c.id_mvto))));
			if (parte > 0) { mapa.set(c.id_mvto, r7(n(mapa.get(c.id_mvto)) + parte)); falta = r7(falta - parte); }
		}
	}
	return mapa;
}

/**
 * Compras que cobrem o estoque de um produto em cada empresa. estoques = [{ filial, quantidade }]; compras = [{ filial, data,
 * id_mvto, quantidade, devolvida }]. Primeiro as da própria empresa, da mais nova para a mais antiga; o que faltar sai do que
 * sobrou nas outras empresas do mesmo CNPJ (mercadoria transferida). Devolve Map filial → { usadas: [{ compra, quantidade }], falta }.
 */
function cobrir(estoques, compras) {
	const fila = [...compras].sort((a, b) => b.data.localeCompare(a.data) || b.id_mvto - a.id_mvto).map((compra) => ({ compra, saldo: r7(n(compra.quantidade) - n(compra.devolvida)) }));
	const mapa = new Map(estoques.map((e) => [e.filial, { usadas: [], falta: n(e.quantidade) }]));
	for (const propria of [true, false]) {
		for (const { filial } of estoques) {
			const alvo = mapa.get(filial);
			for (const f of fila) {
				if (alvo.falta <= FOLGA) break;
				if ((f.compra.filial === filial) !== propria || f.saldo <= FOLGA) continue;
				const quantidade = Math.min(alvo.falta, f.saldo);
				alvo.usadas.push({ compra: f.compra, quantidade: r7(quantidade) });
				f.saldo = r7(f.saldo - quantidade);
				alvo.falta = r7(alvo.falta - quantidade);
			}
		}
	}
	return mapa;
}

/** Divide o valor pelas quantidades, com o resíduo do arredondamento na última parte. */
function dividir(valor, quantidades) {
	const total = quantidades.reduce((t, q) => t + q, 0);
	let resto = r2(valor);
	return quantidades.map((q, i) => { const parte = i === quantidades.length - 1 ? resto : r2((valor * q) / total); resto = r2(resto - parte); return parte; });
}

/** Base e crédito da linha. Nacional: 1,65% e 7,6% da base. Importado: o que foi pago na importação. */
function completar(linha) {
	const base = Math.max(0, r2(linha.valor_estoque - linha.valor_sem_direito - n(linha.valor_devolvido)));
	if (linha.origem_compra === 'IMPORTACAO') return { ...linha, valor_base: base, ...(base > 0 ? {} : { valor_pis: 0, valor_cofins: 0 }) };
	return { ...linha, valor_base: base, aliquota_pis: ALIQUOTA.PIS, aliquota_cofins: ALIQUOTA.COFINS, valor_pis: r2((base * ALIQUOTA.PIS) / 100), valor_cofins: r2((base * ALIQUOTA.COFINS) / 100) };
}

/** PIS e COFINS pagos na importação, na proporção da quantidade em estoque e sem o adicional da COFINS. */
function pagoNaImportacao({ compra, quantidade }) {
	const parte = n(compra.quantidade) > 0 ? quantidade / n(compra.quantidade) : 0;
	const aliquota = n(compra.aliquota_cofins);
	const semAdicional = aliquota > COFINS_IMPORTACAO && aliquota <= COFINS_IMPORTACAO + 1 ? COFINS_IMPORTACAO : aliquota;
	return { pis: n(compra.valor_pis) * parte, cofins: n(compra.valor_cofins) * parte * (aliquota > 0 ? semAdicional / aliquota : 1), aliquota_pis: n(compra.aliquota_pis), aliquota_cofins: semAdicional };
}

/**
 * Linhas de um produto do inventário: uma por origem da compra (o decreto pede nacionais e importados separados).
 * item = { filial, produto, tipo, ncm, quantidade, custo }; cobertura = saída de cobrir; insumos = custo sugerido por unidade.
 */
function montarItem(item, cobertura, { regime, insumos = null }) {
	const valor = r2(n(item.quantidade) * n(item.custo));
	const comum = { filial: item.filial, produto: item.produto, ncm: digitos(item.ncm).slice(0, 8), tipo_produto: n(item.tipo), custo: n(item.custo), custo_insumos: null, valor_devolvido: 0 };
	const geral = regime === 'CUMULATIVO' ? 'CUMULATIVO_NACIONAL' : null;
	const inteiro = (motivo, situacao, extra = {}) => [completar({ ...comum, origem_compra: 'MERCADO_INTERNO', quantidade: n(item.quantidade), valor_inventario: valor, valor_estoque: valor, valor_sem_direito: valor, descricao_estoque: geral, motivo, situacao, compras: [], ...extra })];
	if (!TIPOS_COM_DIREITO.has(n(item.tipo))) return inteiro('TIPO_DO_PRODUTO', 'SUGERIDO');
	const { usadas, falta } = cobertura;
	if (!usadas.length && n(item.tipo) === TIPO_ACABADO) {
		if (!geral) return inteiro('CREDITO_NORMAL', 'SUGERIDO');
		const sugerido = n(insumos) > 0 ? Math.min(n(insumos), n(item.custo)) : null;
		return inteiro('INFORMAR_INSUMOS', 'CONFERIR', { custo_insumos: sugerido });
	}
	if (!usadas.length) return inteiro('SEM_COMPRA', geral || grupoDoNcm(item.ncm) ? 'CONFERIR' : 'SUGERIDO');

	const partes = usadas.map((u) => ({ ...u, origem: importacao(u.compra.cfop) ? 'IMPORTACAO' : 'MERCADO_INTERNO', ...classificarCompra(u.compra, { regime, ncm: item.ncm }) }));
	if (falta > FOLGA) partes.push({ compra: null, quantidade: falta, origem: partes.some((p) => p.origem === 'MERCADO_INTERNO') ? 'MERCADO_INTERNO' : 'IMPORTACAO', direito: false, descricao: null, motivo: 'SEM_COMPRA', conferir: partes.some((p) => p.descricao) });
	const valores = dividir(valor, partes.map((p) => p.quantidade));
	partes.forEach((p, i) => { p.valor = valores[i]; });
	const maior = (lista, chave) => {
		const soma = new Map();
		for (const p of lista) if (p[chave]) soma.set(p[chave], n(soma.get(p[chave])) + p.valor);
		return [...soma].sort((a, b) => b[1] - a[1]).map(([k]) => k)[0] || null;
	};
	return ['MERCADO_INTERNO', 'IMPORTACAO'].map((origem) => partes.filter((p) => p.origem === origem)).filter((l) => l.length).map((lista) => {
		const descricao = maior(lista.filter((p) => p.direito), 'descricao') || maior(lista, 'descricao');
		// Um produto só vai para um código: o que tiver outra descrição fica sem direito até alguém conferir
		const fora = lista.filter((p) => !p.direito || p.descricao !== descricao);
		const misturado = fora.some((p) => p.direito);
		const soma = (l, campo) => r2(l.reduce((t, p) => t + p[campo], 0));
		const linha = {
			...comum, origem_compra: lista[0].origem, quantidade: r7(lista.reduce((t, p) => t + p.quantidade, 0)), valor_inventario: soma(lista, 'valor'), valor_estoque: soma(lista, 'valor'), valor_sem_direito: soma(fora, 'valor'),
			descricao_estoque: descricao, motivo: fora.length ? maior(fora, 'motivo') || 'OUTRO' : null, situacao: misturado || lista.some((p) => p.conferir) ? 'CONFERIR' : 'SUGERIDO',
			compras: lista.filter((p) => p.compra).map((p) => ({ nota: p.compra.id_nota, numero: n(p.compra.numero), chave: texto(p.compra.chave), filial: p.compra.filial, data: p.compra.data, fornecedor: n(p.compra.fornecedor), item: p.compra.item, cfop: digitos(p.compra.cfop), cst_xml: texto(p.compra.cst_xml), cst_entrada: texto(p.compra.cst_entrada), quantidade: p.quantidade, valor: p.valor, motivo: p.motivo })),
		};
		if (linha.origem_compra === 'IMPORTACAO') {
			const pagos = lista.filter((p) => !fora.includes(p)).map(pagoNaImportacao);
			Object.assign(linha, { valor_pis: r2(pagos.reduce((t, p) => t + p.pis, 0)), valor_cofins: r2(pagos.reduce((t, p) => t + p.cofins, 0)), aliquota_pis: pagos.length ? pagos[0].aliquota_pis : 0, aliquota_cofins: pagos.length ? pagos[0].aliquota_cofins : 0 });
		}
		return completar(linha);
	});
}

/**
 * Contas do F150 de uma descrição: uma parte por par de alíquotas, com { aliquota_pis, aliquota_cofins, valor_estoque, base, base_mensal,
 * pis_mensal, cofins_mensal }. Nacional: a base é a do estoque. Importado: o crédito é o valor pago, e o arquivo só aceita base x
 * alíquota, então a base é o que foi pago dividido pelas alíquotas (base_pis e base_cofins servem para conferir). Item sem direito
 * soma no valor do estoque da maior parte. Sem base não há registro.
 */
function partesDoArquivo(descricao, linhas) {
	const importado = !!(DESCRICOES[descricao] || {}).importado;
	const mapa = new Map();
	let semDireito = 0;
	for (const l of linhas) {
		if (!(n(l.valor_base) > 0)) { semDireito += n(l.valor_estoque); continue; }
		const [pis, cofins] = importado ? [n(l.aliquota_pis), n(l.aliquota_cofins)] : [ALIQUOTA.PIS, ALIQUOTA.COFINS];
		const k = `${pis}|${cofins}`;
		if (!mapa.has(k)) mapa.set(k, { aliquota_pis: pis, aliquota_cofins: cofins, valor_estoque: 0, base: 0, pago_pis: 0, pago_cofins: 0 });
		const p = mapa.get(k);
		p.valor_estoque += n(l.valor_estoque);
		p.base += n(l.valor_base);
		p.pago_pis += n(l.valor_pis);
		p.pago_cofins += n(l.valor_cofins);
	}
	const partes = [...mapa.values()].map(({ pago_pis, pago_cofins, ...p }) => {
		const divide = (valor, aliquota) => (aliquota > 0 ? r2((valor / aliquota) * 100) : 0);
		const extra = importado ? { base_pis: divide(pago_pis, p.aliquota_pis), base_cofins: divide(pago_cofins, p.aliquota_cofins) } : {};
		const base = importado ? divide(pago_pis + pago_cofins, p.aliquota_pis + p.aliquota_cofins) : r2(p.base);
		const base_mensal = r2(base / PARCELAS);
		return { ...p, ...extra, valor_estoque: r2(p.valor_estoque), base, base_mensal, pis_mensal: r2((base_mensal * p.aliquota_pis) / 100), cofins_mensal: r2((base_mensal * p.aliquota_cofins) / 100) };
	}).sort((a, b) => b.base - a.base);
	if (partes.length) partes[0].valor_estoque = r2(partes[0].valor_estoque + semDireito);
	return partes;
}

/**
 * Totais por descrição, com as contas do F150: a base do mês é 1/12, arredondada, e o crédito é a parcela do mês vezes 12. Por
 * isso ele pode diferir em centavos da soma dos itens (nos importados, do que foi pago). Linha sem descrição fica fora do arquivo.
 */
function resumir(linhas) {
	const grupos = Object.keys(DESCRICOES).map((descricao) => {
		const lista = linhas.filter((l) => l.descricao_estoque === descricao);
		const soma = (campo) => r2(lista.reduce((t, l) => t + n(l[campo]), 0));
		const g = { descricao, codigo: DESCRICOES[descricao].codigo, nome: DESCRICOES[descricao].nome, itens: lista.length, valor_estoque: soma('valor_estoque'), valor_base: soma('valor_base') };
		g.valor_sem_direito = r2(g.valor_estoque - g.valor_base);
		const partes = partesDoArquivo(descricao, lista);
		for (const campo of ['base_mensal', 'pis_mensal', 'cofins_mensal']) g[campo] = r2(partes.reduce((t, p) => t + p[campo], 0));
		g.credito_mensal = r2(g.pis_mensal + g.cofins_mensal);
		g.credito = r2(g.credito_mensal * PARCELAS);
		return g;
	}).filter((g) => g.itens);
	const total = (lista, campo) => r2(lista.reduce((t, g) => t + n(g[campo]), 0));
	const fora = linhas.filter((l) => !l.descricao_estoque);
	return {
		grupos, itens: linhas.length, conferir: linhas.filter((l) => l.situacao === 'CONFERIR').length, valor_inventario: total(linhas, 'valor_inventario'), valor_base: total(grupos, 'valor_base'),
		credito_mensal: total(grupos, 'credito_mensal'), credito: total(grupos, 'credito'), valor_devolvido: total(linhas, 'valor_devolvido'), fora_do_arquivo: { itens: fora.length, valor: total(fora, 'valor_estoque') },
	};
}

module.exports = { DATA_ESTOQUE, PARCELAS, ALIQUOTA, DESCRICOES, REGIMES, MOTIVOS, TIPOS_COM_DIREITO, TIPO_ACABADO, n, r2, r7, texto, digitos, grupoDoNcm, classificarCompra, devolvidas, cobrir, dividir, completar, montarItem, partesDoArquivo, resumir };
