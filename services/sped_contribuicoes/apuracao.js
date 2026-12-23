const regras = require('./regras');
const T = require('./tabelas');

/*
 * SPED PIS/COFINS: apuração (blocos M e 1) a partir dos registros já montados dos blocos A, C, D e F, sem banco
 * (docs/sped_contribuicoes/03_apuracao.md). O validador da Receita refaz essas contas a partir dos mesmos registros.
 *
 *   M100/M105/M110 e M500/M505/M510  créditos por tipo e alíquota, com o rateio dos créditos comuns pela receita bruta (0111)
 *   M200/M205/M210 e M600/M605/M610  contribuição do mês, com os ajustes (M215, M220), os créditos, as retenções e as deduções
 *   M400/M410 e M800/M810            receitas sem tributação, pela natureza da receita
 *   1100 e 1500                      saldo dos créditos por mês de origem; 1300 e 1700, retenções que sobraram
 *
 * Ordem do desconto: créditos de meses anteriores (o mais antigo primeiro), créditos do mês (tributada, não tributada,
 * exportação), retenções e deduções.
 */

const { n, r2, texto, cst2, REGIME } = regras;
const TRIBUTOS = [
	{ nome: 'PIS', basica: 1.65, st: 0.65, cred: 'M1', cont: 'M2', nt: 'M4', saldo: '1100', retencao: '1300' },
	{ nome: 'COFINS', basica: 7.6, st: 3, cred: 'M5', cont: 'M6', nt: 'M8', saldo: '1500', retencao: '1700' },
];
const GRUPOS = { 0: [0], 1: [1], 2: [2], 3: [0, 1], 4: [0, 2], 5: [1, 2], 6: [0, 1, 2] }; // último algarismo do CST
const dinheiro = (v) => n(v).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const mesAno = (d) => `${d.slice(5, 7)}${d.slice(0, 4)}`;
const mesBr = (d) => `${d.slice(5, 7)}/${d.slice(0, 4)}`;
const soma = (lista, f) => r2(lista.reduce((s, x) => s + f(x), 0));

/** Receitas e créditos dos registros A170, C170, C175, C501, D101, D501, F100, F120 e F130 (e dos pares da COFINS). */
function coletar(registros) {
	const receitas = [];
	const creditos = [];
	let saida = false;
	const credito = (r, trib, nat, importado) => {
		if (!nat || !regras.CST_CREDITO.has(cst2(r[`CST_${trib}`])) || !n(r[`VL_BC_${trib}`])) return;
		creditos.push({ trib, cst: cst2(r[`CST_${trib}`]), nat, base: n(r[`VL_BC_${trib}`]), aliq: n(r[`ALIQ_${trib}`]), importado });
	};
	const receita = (r, bruto, produtos) => receitas.push({
		cst: cst2(r.CST_PIS), bruto: n(bruto), cta: r.COD_CTA, produtos: produtos || [], natureza: r._natRec || '',
		PIS: { base: n(r.VL_BC_PIS), aliq: n(r.ALIQ_PIS) }, COFINS: { base: n(r.VL_BC_COFINS), aliq: n(r.ALIQ_COFINS) },
	});
	const dois = (r, nat, importado) => { credito(r, 'PIS', nat, importado); credito(r, 'COFINS', nat, importado); };
	for (const r of registros) {
		switch (r.REG) {
		case 'A100': case 'C100': saida = r.IND_OPER === '1'; break;
		case 'A170': if (saida) receita(r, r.VL_ITEM); else dois(r, r.NAT_BC_CRED, r.IND_ORIG_CRED === '1'); break;
		case 'C170': if (saida) receita(r, r.VL_ITEM, r._produtos); else dois(r, regras.NATUREZA_POR_CFOP.get(r.CFOP), String(r.CFOP).startsWith('3')); break;
		case 'C175': receita(r, r.VL_OPR, r._produtos); break;
		case 'C501': case 'D101': case 'D501': credito(r, 'PIS', r.NAT_BC_CRED, false); break;
		case 'C505': case 'D105': case 'D505': credito(r, 'COFINS', r.NAT_BC_CRED, false); break;
		case 'F100': if (r.IND_OPER === '0') dois(r, r.NAT_BC_CRED, r.IND_ORIG_CRED === '1'); else receita(r, r.VL_OPER); break;
		case 'F120': case 'F130': dois(r, r.NAT_BC_CRED, r.IND_ORIG_CRED === '1'); break;
		default:
		}
	}
	return { receitas, creditos };
}

/** Partes de um valor pelos pesos; a última com peso leva o resíduo. */
function repartir(valor, pesos) {
	const total = pesos.reduce((s, p) => s + p, 0);
	const ultimo = pesos.reduce((u, p, i) => (p > 0 ? i : u), 0);
	const partes = pesos.map((p, i) => (i === ultimo || !total ? 0 : r2((valor * p) / total)));
	partes[ultimo] = r2(valor - partes.reduce((s, p) => s + p, 0));
	return partes;
}

/** Origem do crédito (2 últimos algarismos da tabela 4.3.6). */
function origemCredito(cst, aliq, importado, basica) {
	if (cst[0] === '6') return '07';
	if (importado) return '08';
	return aliq === basica ? '01' : '02';
}

class Apuracao {
	/**
	 * ctx = { regime, rateio, dtIni, dtFin, resumo, contas, avisos, bloqueios, lancamentos, naturezas, creditosAnteriores (informados.lerCreditos),
	 *         ncm: Map(produto -> NCM), cnpjs: Map(filial -> CNPJ) }.
	 */
	constructor(ctx, registros) {
		Object.assign(this, ctx);
		Object.assign(this, coletar(registros));
		this.registrosM = [];
		this.registros1 = [];
		this.saldos = [];
		this.quadro = {};
		const b = this.resumo.receitaBruta;
		this.pesos = [b.tributada, b.naoTributada, b.exportacao];
		this.totalBruto = r2(b.tributada + b.naoTributada + b.exportacao + b.cumulativa);
		this.fatorCumulativo = this.regime === REGIME.AMBOS && this.rateio && this.totalBruto ? b.cumulativa / this.totalBruto : 0;
		this.avisados = new Set();
	}

	aviso(reg, mensagem, chave = '') { const k = `${mensagem}|${chave}`; if (!this.avisados.has(k)) { this.avisados.add(k); this.avisos.push({ reg, chave, mensagem }); } }
	bloqueio(reg, mensagem, chave = '') { const k = `B${mensagem}|${chave}`; if (!this.avisados.has(k)) { this.avisados.add(k); this.bloqueios.push({ reg, chave, mensagem }); } }
	doTipo(tipo) { return this.lancamentos.filter((l) => l.TIPO === tipo); }
	/** Lançamento do regime cumulativo? No arquivo de um regime só, vale o do arquivo. */
	cumulativo(l) { return this.regime === REGIME.CUMULATIVO || (this.regime === REGIME.AMBOS && l.CUMULATIVO === 'S'); }

	/** Divide a parte não cumulativa entre os grupos do CST: [{ grupo (1 a 3), valor }]. */
	porGrupo(cst, valor) {
		const grupos = GRUPOS[cst[1]];
		if (grupos.length === 1) return [{ grupo: grupos[0] + 1, valor }];
		if (!this.rateio) {
			this.bloqueio('M105', 'Crédito comum a mais de um tipo de receita (CST 53 a 56 ou 63 a 66) na apropriação direta: use o CST de cada receita ou o rateio proporcional.', `CST ${cst}`);
			return [{ grupo: grupos[0] + 1, valor }];
		}
		const pesos = grupos.map((g) => this.pesos[g]);
		if (!pesos.some((p) => p > 0)) this.aviso('M105', 'Crédito comum sem receita dos tipos do CST no mês: ele ficou todo no primeiro tipo.', `CST ${cst}`);
		return repartir(valor, pesos).map((v, i) => ({ grupo: grupos[i] + 1, valor: v })).filter((x) => x.valor);
	}

	/* ------------------------------------------------------------ créditos */

	montarCreditos(t) {
		const bases = new Map(); // origem|aliq|nat|cst -> total
		for (const c of this.creditos.filter((x) => x.trib === t.nome)) {
			const k = [origemCredito(c.cst, c.aliq, c.importado, t.basica), c.aliq, c.nat, c.cst].join('|');
			bases.set(k, r2((bases.get(k) || 0) + c.base));
			if (c.cst[0] !== '6' && !c.importado && c.aliq !== t.basica) this.aviso('M100', 'Crédito com alíquota diferente da básica (1,65% e 7,6%): saiu como crédito de alíquota diferenciada. Confira a nota.', `${t.nome}: ${String(c.aliq).replace('.', ',')}%`);
			if (c.cst[0] === '6') this.aviso('M100', 'Crédito presumido (CST 60 a 66): saiu como "outros créditos presumidos". O da agroindústria tem outro código e é informado por ajuste.');
		}
		const linhas = new Map(); // código|aliq
		const linha = (codigo, aliq) => {
			const k = `${codigo}|${aliq}`;
			if (!linhas.has(k)) linhas.set(k, { codigo, aliq, base: 0, acrescimo: 0, reducao: 0, detalhes: [], ajustes: [] });
			return linhas.get(k);
		};
		for (const k of [...bases.keys()].sort()) {
			const [origem, aliq, nat, cst] = k.split('|');
			const total = bases.get(k);
			const cum = r2(total * this.fatorCumulativo);
			for (const { grupo, valor } of this.porGrupo(cst, r2(total - cum))) {
				const l = linha(`${grupo}${origem}`, Number(aliq));
				l.detalhes.push({ nat, cst, total, cum, nc: r2(total - cum), valor });
				l.base = r2(l.base + valor);
			}
		}
		for (const l of linhas.values()) l.credito = r2((l.base * l.aliq) / 100);
		const disponivel = (l) => r2((l.credito || 0) + l.acrescimo - l.reducao);
		const ajustar = (l, sinal, valor, a) => { l[sinal === 'ACRESCIMO' ? 'acrescimo' : 'reducao'] = r2(l[sinal === 'ACRESCIMO' ? 'acrescimo' : 'reducao'] + valor); l.ajustes.push({ sinal, valor, ...a }); };

		for (const a of this.doTipo('AJUSTE_CREDITO')) {
			const valor = r2(a[`VALOR_${t.nome}`]);
			if (!valor) continue;
			const codigo = texto(a.CODIGO_APURACAO);
			const dados = { codigo: texto(a.CODIGO_AJUSTE), doc: texto(a.DOCUMENTO), descricao: texto(a.DESCRICAO), data: a.DATA_OPERACAO || this.dtFin };
			const existentes = [...linhas.values()].filter((x) => x.codigo === codigo);
			if (a.SINAL === 'ACRESCIMO') { ajustar(existentes[0] || linha(codigo, n(a[`ALIQUOTA_${t.nome}`]) || t.basica), 'ACRESCIMO', valor, dados); continue; }
			const l = existentes.find((x) => disponivel(x) >= valor);
			if (l) ajustar(l, 'REDUCAO', valor, dados);
			else this.bloqueio(`${t.cred}10`, 'Ajuste de redução maior que o crédito do mês daquele tipo.', `${texto(a.DESCRICAO)}: ${t.nome} ${dinheiro(valor)}`);
		}

		// devolução de compra: estorna o crédito do tipo da compra; o que passar vai para os outros tipos e, por fim, é somado à contribuição
		const campo = t.nome === 'PIS' ? ['bcPis', 'aliqPis', 'pis'] : ['bcCofins', 'aliqCofins', 'cofins'];
		const sobra = [];
		if (this.regime !== REGIME.CUMULATIVO) {
			for (const d of this.agruparDevolucoes(this.resumo.devolucoesCompra, campo)) {
				if (!d.valor) { this.aviso('M100', 'Devolução de compra sem o PIS/COFINS na nota: o crédito da compra não foi estornado. Se a compra deu crédito, informe o ajuste.', `nota ${d.numero}`); continue; }
				const cst = regras.CST_CREDITO.has(d.cst) ? d.cst : '50';
				const origem = origemCredito(cst, d.aliq, d.cfop.startsWith('7'), t.basica);
				const dados = { codigo: T.AJUSTE_ESTORNO, doc: String(d.numero), descricao: `Estorno do crédito: devolução de compra, nota ${d.numero}`, data: d.data };
				for (const { grupo, valor } of this.porGrupo(cst, r2(d.valor * (1 - this.fatorCumulativo)))) {
					let resto = valor;
					const ordem = [...linhas.values()].sort((a, b) => (b.codigo === `${grupo}${origem}`) - (a.codigo === `${grupo}${origem}`) || a.codigo.localeCompare(b.codigo));
					for (const l of ordem) {
						const usa = Math.min(resto, disponivel(l));
						if (usa <= 0) continue;
						ajustar(l, 'REDUCAO', r2(usa), dados);
						resto = r2(resto - usa);
					}
					if (resto > 0) sobra.push({ ...dados, valor: resto });
				}
			}
		}
		if (sobra.length) this.aviso(`${t.cont}20`, 'Devolução de compra maior que os créditos do mês: a diferença foi somada à contribuição.', `${t.nome} ${dinheiro(soma(sobra, (x) => x.valor))}`);
		for (const l of linhas.values()) l.disponivel = disponivel(l);
		return { linhas: [...linhas.values()].filter((l) => l.base || l.ajustes.length).sort((a, b) => a.codigo.localeCompare(b.codigo) || a.aliq - b.aliq), sobra };
	}

	/** Devoluções somadas por nota, CST e alíquota. */
	agruparDevolucoes(lista, [bc, aliq, valor]) {
		const g = new Map();
		for (const d of lista) {
			const k = [d.codigo, d.cst, d[aliq]].join('|');
			if (!g.has(k)) g.set(k, { numero: d.numero, data: d.data, cst: d.cst, cfop: d.cfop, filial: d.filial, aliq: n(d[aliq]), base: 0, valor: 0 });
			const x = g.get(k);
			x.base = r2(x.base + n(d[bc]));
			x.valor = r2(x.valor + (r2((n(d[bc]) * n(d[aliq])) / 100) || n(d[valor])));
		}
		return [...g.values()];
	}

	/* ------------------------------------------------------------ contribuição */

	codigoContribuicao(cst, aliq, t) {
		if (cst === '05') return aliq === t.st ? '31' : '32';
		const cum = this.regime === REGIME.CUMULATIVO;
		if (cst === '02') return cum ? '52' : '02';
		return cum || (this.regime === REGIME.AMBOS && aliq === t.st) ? '51' : '01';
	}

	regimeDoCodigo(codigo) { return codigo === '32' && this.regime === REGIME.CUMULATIVO ? 'CUM' : T.CONTRIBUICOES[codigo]; }

	montarContribuicao(t, sobraEstorno) {
		const linhas = new Map();
		const linha = (codigo, aliq) => {
			const k = `${codigo}|${aliq}`;
			if (!linhas.has(k)) linhas.set(k, { codigo, aliq, bruto: 0, base: 0, reducaoBase: 0, acrescimo: 0, reducao: 0, ajustesBase: [], ajustes: [] });
			return linhas.get(k);
		};
		for (const r of this.receitas.filter((x) => ['01', '02', '05'].includes(x.cst))) {
			const { base, aliq } = r[t.nome];
			const l = linha(this.codigoContribuicao(r.cst, aliq, t), aliq);
			if (r.cst !== '05' || aliq) l.bruto = r2(l.bruto + r.bruto);
			l.base = r2(l.base + base);
			if (r.cst === '05' && !aliq) this.aviso(`${t.cont}10`, 'Receita com CST 05 sem PIS/COFINS (revenda com substituição tributária): confira a apuração dela no validador.');
		}
		// devolução de venda no regime cumulativo: reduz a base (tabela 4.3.18, código 02)
		const campo = t.nome === 'PIS' ? ['bcPis', 'aliqPis', 'pis'] : ['bcCofins', 'aliqCofins', 'cofins'];
		for (const d of this.agruparDevolucoes(this.resumo.devolucoesVenda, campo)) {
			if (!d.base) { this.aviso(`${t.cont}15`, 'Devolução de venda sem a base do PIS/COFINS na nota: a contribuição não foi reduzida. Se a venda foi tributada, informe o ajuste.', `nota ${d.numero}`); continue; }
			let resto = d.base;
			const ordem = [...linhas.values()].filter((l) => this.regimeDoCodigo(l.codigo) === 'CUM').sort((a, b) => (b.aliq === d.aliq) - (a.aliq === d.aliq)).filter((l) => l.aliq === d.aliq || !d.aliq);
			for (const l of ordem) {
				const usa = r2(Math.min(resto, l.base - l.reducaoBase));
				if (usa <= 0) continue;
				l.reducaoBase = r2(l.reducaoBase + usa);
				l.ajustesBase.push({ valor: usa, doc: String(d.numero), descricao: `Devolução de venda, nota ${d.numero}`, data: d.data, cnpj: this.cnpjs.get(Number(d.filial)) || '' });
				resto = r2(resto - usa);
			}
			if (resto > 0) this.aviso(`${t.cont}15`, 'Devolução de venda maior que a receita tributada do mês: o que sobrou não foi aproveitado. Informe o ajuste no mês seguinte.', `nota ${d.numero}: base de ${dinheiro(resto)}`);
		}
		for (const l of linhas.values()) l.contribuicao = r2(((l.base - l.reducaoBase) * l.aliq) / 100);
		const apurado = (l) => r2((l.contribuicao || 0) + l.acrescimo - l.reducao);
		const somar = (l, valor, a) => { l.acrescimo = r2(l.acrescimo + valor); l.ajustes.push({ sinal: 'ACRESCIMO', valor, ...a }); };

		const basicaNc = () => [...linhas.values()].find((l) => l.codigo === '01') || linha('01', t.basica);
		for (const s of sobraEstorno) somar(basicaNc(), s.valor, s);
		for (const a of this.doTipo('AJUSTE_CONTRIBUICAO')) {
			const valor = r2(a[`VALOR_${t.nome}`]);
			if (!valor) continue;
			const padrao = this.cumulativo(a) ? '51' : '01';
			const codigo = texto(a.CODIGO_APURACAO) || padrao;
			const dados = { codigo: texto(a.CODIGO_AJUSTE), doc: texto(a.DOCUMENTO), descricao: texto(a.DESCRICAO), data: a.DATA_OPERACAO || this.dtFin };
			const doCodigo = [...linhas.values()].filter((l) => l.codigo === codigo);
			if (a.SINAL === 'ACRESCIMO') { somar(doCodigo[0] || linha(codigo, codigo === '51' ? t.st : n(a[`ALIQUOTA_${t.nome}`]) || t.basica), valor, dados); continue; }
			const l = doCodigo.find((x) => apurado(x) >= valor);
			if (!l) { this.bloqueio(`${t.cont}20`, 'Ajuste de redução maior que a contribuição do mês.', `${dados.descricao}: ${t.nome} ${dinheiro(valor)}`); continue; }
			l.reducao = r2(l.reducao + valor);
			l.ajustes.push({ sinal: 'REDUCAO', valor, ...dados });
		}
		for (const l of linhas.values()) l.devida = apurado(l);
		return [...linhas.values()].sort((a, b) => a.codigo.localeCompare(b.codigo) || a.aliq - b.aliq);
	}

	/* ------------------------------------------------------------ créditos de meses anteriores */

	anteriores(t) {
		const linhas = this.creditosAnteriores.linhas.filter((l) => l.tributo === t.nome && l.saldo > 0)
			.map((l) => ({ ...l, livre: l.saldo, uso: { RESSARCIMENTO: 0, COMPENSACAO: 0, OUTRA_FORMA: 0 }, usado: 0 }))
			.sort((a, b) => a.origem.localeCompare(b.origem) || a.codigo.localeCompare(b.codigo));
		for (const u of this.doTipo('USO_CREDITO')) {
			const valor = r2(u[`VALOR_${t.nome}`]);
			if (!valor) continue;
			const chave = `${t.nome}, crédito ${texto(u.CODIGO_APURACAO)} de ${u.COMPETENCIA_CREDITO ? mesBr(u.COMPETENCIA_CREDITO) : '(sem mês)'}: ${dinheiro(valor)}`;
			const l = linhas.find((x) => x.codigo === texto(u.CODIGO_APURACAO) && x.origem === u.COMPETENCIA_CREDITO);
			if (!l || l.livre < valor) { this.bloqueio(t.saldo, 'Ressarcimento ou compensação maior que o saldo daquele crédito.', chave); continue; }
			const aceitos = { RESSARCIMENTO: T.RESSARCIVEIS, COMPENSACAO: T.COMPENSAVEIS }[u.FORMA_USO];
			if (aceitos && !aceitos.has(l.codigo)) { this.bloqueio(t.saldo, 'Este tipo de crédito não aceita ressarcimento ou compensação: ele só desconta a contribuição.', chave); continue; }
			l.uso[u.FORMA_USO] = r2(l.uso[u.FORMA_USO] + valor);
			l.livre = r2(l.livre - valor);
		}
		return linhas;
	}

	/** Conforme o Guia: um registro por mês de origem com saldo ou movimento, inclusive o do próprio mês quando sobra. */
	montarSaldos(t, anteriores, doMes) {
		const reg = (o) => {
			const r = T.RESSARCIVEIS.has(o.codigo);
			const c = T.COMPENSAVEIS.has(o.codigo);
			const disponivel = r2(o.apurado - o.descontado - o.ressarcido - o.compensado);
			const saldo = r2(disponivel - o.usado - o.per - o.dcomp - o.outros);
			this.registros1.push({
				REG: t.saldo, PER_APU_CRED: mesAno(o.origem), ORIG_CRED: '01', CNPJ_SUC: '', COD_CRED: o.codigo, VL_CRED_APU: o.apurado, VL_CRED_EXT_APU: 0, VL_TOT_CRED_APU: o.apurado, VL_CRED_DESC_PA_ANT: o.descontado,
				VL_CRED_PER_PA_ANT: r ? o.ressarcido : '', VL_CRED_DCOMP_PA_ANT: c ? o.compensado : '', SD_CRED_DISP_EFD: disponivel, VL_CRED_DESC_EFD: o.usado, VL_CRED_PER_EFD: r ? o.per : '', VL_CRED_DCOMP_EFD: c ? o.dcomp : '',
				VL_CRED_TRANS: 0, VL_CRED_OUT: o.outros, SLD_CRED_FIM: saldo,
			});
			this.saldos.push({ origem: o.origem, tributo: t.nome, codigo: o.codigo, apurado: o.apurado, descontado: r2(o.descontado + o.usado), ressarcido: r2(o.ressarcido + o.per), compensado: r2(o.compensado + o.dcomp), outros: o.outros, saldo });
		};
		for (const l of anteriores) {
			// o registro não tem campo para outros usos de meses anteriores: eles saem junto com o já descontado
			reg({ origem: l.origem, codigo: l.codigo, apurado: l.apurado, descontado: r2(l.descontado + l.outros), ressarcido: l.ressarcido, compensado: l.compensado, usado: l.usado,
				per: l.uso.RESSARCIMENTO, dcomp: l.uso.COMPENSACAO, outros: l.uso.OUTRA_FORMA });
		}
		const porCodigo = new Map(); // o 1100 não separa a alíquota
		for (const l of doMes) {
			const g = porCodigo.get(l.codigo) || { apurado: 0, descontado: 0 };
			porCodigo.set(l.codigo, { apurado: r2(g.apurado + l.disponivel), descontado: r2(g.descontado + l.descontado) });
		}
		for (const [codigo, g] of porCodigo) {
			if (r2(g.apurado - g.descontado) > 0) reg({ origem: this.dtIni, codigo, ...g, ressarcido: 0, compensado: 0, usado: 0, per: 0, dcomp: 0, outros: 0 });
		}
	}

	/* ------------------------------------------------------------ consolidação */

	/** Abate das retenções e deduções: usa até o devido e devolve o quanto de cada uma foi usado. */
	abater(devido, lista) {
		let resto = devido;
		for (const x of lista) { x.usado = r2(Math.min(resto, x.valor)); resto = r2(resto - x.usado); }
		return r2(devido - resto);
	}

	consolidar(t) {
		const cred = this.montarCreditos(t);
		const cont = this.montarContribuicao(t, cred.sobra);
		const anteriores = this.anteriores(t);
		const nc = soma(cont.filter((l) => this.regimeDoCodigo(l.codigo) === 'NC'), (l) => l.devida);
		const cum = soma(cont.filter((l) => this.regimeDoCodigo(l.codigo) === 'CUM'), (l) => l.devida);
		let resto = nc;
		for (const l of anteriores) { l.usado = r2(Math.min(resto, l.livre)); resto = r2(resto - l.usado); }
		for (const l of cred.linhas) { l.descontado = r2(Math.min(resto, l.disponivel)); resto = r2(resto - l.descontado); }
		const descAnterior = soma(anteriores, (l) => l.usado);
		const descMes = soma(cred.linhas, (l) => l.descontado);

		const valores = (tipo, cumulativo) => this.doTipo(tipo).filter((l) => this.cumulativo(l) === cumulativo).map((l) => ({ l, valor: r2(l[`VALOR_${t.nome}`]) })).filter((x) => x.valor > 0);
		const retencoes = { NC: valores('RETENCAO', false), CUM: valores('RETENCAO', true) };
		const deducoes = { NC: valores('DEDUCAO', false), CUM: valores('DEDUCAO', true) };
		const ret = { NC: this.abater(resto, retencoes.NC), CUM: this.abater(cum, retencoes.CUM) };
		const ded = { NC: this.abater(r2(resto - ret.NC), deducoes.NC), CUM: this.abater(r2(cum - ret.CUM), deducoes.CUM) };
		const pagar = { NC: r2(resto - ret.NC - ded.NC), CUM: r2(cum - ret.CUM - ded.CUM) };
		const sobraDed = [...deducoes.NC, ...deducoes.CUM].filter((x) => x.usado < x.valor);
		if (sobraDed.length) this.aviso(`${t.cont}00`, 'Dedução maior que a contribuição do mês: a diferença não foi aproveitada.', `${t.nome} ${dinheiro(soma(sobraDed, (x) => x.valor - x.usado))}`);

		this.escreverCreditos(t, cred.linhas);
		const m = this.registrosM;
		m.push({
			REG: `${t.cont}00`, VL_TOT_CONT_NC_PER: nc, VL_TOT_CRED_DESC: descMes, VL_TOT_CRED_DESC_ANT: descAnterior, VL_TOT_CONT_NC_DEV: resto, VL_RET_NC: ret.NC, VL_OUT_DED_NC: ded.NC, VL_CONT_NC_REC: pagar.NC,
			VL_TOT_CONT_CUM_PER: cum, VL_RET_CUM: ret.CUM, VL_OUT_DED_CUM: ded.CUM, VL_CONT_CUM_REC: pagar.CUM, VL_TOT_CONT_REC: r2(pagar.NC + pagar.CUM),
		});
		if (pagar.NC) m.push({ REG: `${t.cont}05`, NUM_CAMPO: '08', COD_REC: T.CODIGO_DARF[t.nome].NC, VL_DEBITO: pagar.NC });
		if (pagar.CUM) m.push({ REG: `${t.cont}05`, NUM_CAMPO: '12', COD_REC: T.CODIGO_DARF[t.nome].CUM, VL_DEBITO: pagar.CUM });
		this.escreverContribuicao(t, cont);
		this.escreverNaoTributadas(t);
		this.montarSaldos(t, anteriores, cred.linhas);
		this.escreverRetencoes(t, retencoes);
		const saldoCreditos = soma(this.saldos.filter((s) => s.tributo === t.nome), (s) => s.saldo);
		this.quadro[t.nome] = { contribuicaoNaoCumulativa: nc, contribuicaoCumulativa: cum, creditosDoMes: soma(cred.linhas, (l) => l.disponivel), creditosDescontados: descMes, creditosAnteriores: descAnterior,
			retencoes: r2(ret.NC + ret.CUM), deducoes: r2(ded.NC + ded.CUM), aPagar: r2(pagar.NC + pagar.CUM), saldoCreditos };
	}

	/* ------------------------------------------------------------ registros */

	escreverCreditos(t, linhas) {
		const P = t.nome;
		for (const l of linhas) {
			this.registrosM.push({
				REG: `${t.cred}00`, COD_CRED: l.codigo, IND_CRED_ORI: '0', [`VL_BC_${P}`]: l.base, [`ALIQ_${P}`]: l.aliq, VL_CRED: l.credito || 0, VL_AJUS_ACRES: l.acrescimo, VL_AJUS_REDUC: l.reducao, VL_CRED_DIF: 0,
				VL_CRED_DISP: l.disponivel, IND_DESC_CRED: l.descontado === l.disponivel ? '0' : '1', VL_CRED_DESC: l.descontado, SLD_CRED: r2(l.disponivel - l.descontado),
			});
			for (const d of l.detalhes) {
				this.registrosM.push({ REG: `${t.cred}05`, NAT_BC_CRED: d.nat, [`CST_${P}`]: d.cst, [`VL_BC_${P}_TOT`]: d.total, [`VL_BC_${P}_CUM`]: this.regime === REGIME.AMBOS ? d.cum : '', [`VL_BC_${P}_NC`]: d.nc, [`VL_BC_${P}`]: d.valor,
					DESC_CRED: d.nat === '13' ? 'Outras operações com direito a crédito' : '' });
			}
			for (const a of l.ajustes) this.registrosM.push(this.ajuste(`${t.cred}10`, a));
		}
	}

	ajuste(reg, a) { return { REG: reg, IND_AJ: a.sinal === 'ACRESCIMO' ? '1' : '0', VL_AJ: a.valor, COD_AJ: a.codigo, NUM_DOC: a.doc, DESCR_AJ: a.descricao, DT_REF: a.data }; }

	escreverContribuicao(t, linhas) {
		const P = t.nome;
		for (const l of linhas) {
			this.registrosM.push({
				REG: `${t.cont}10`, COD_CONT: l.codigo, VL_REC_BRT: l.bruto, VL_BC_CONT: l.base, [`VL_AJUS_ACRES_BC_${P}`]: 0, [`VL_AJUS_REDUC_BC_${P}`]: l.reducaoBase, VL_BC_CONT_AJUS: r2(l.base - l.reducaoBase), [`ALIQ_${P}`]: l.aliq,
				VL_CONT_APUR: l.contribuicao || 0, VL_AJUS_ACRES: l.acrescimo, VL_AJUS_REDUC: l.reducao, VL_CONT_DIFER: 0, VL_CONT_DIFER_ANT: 0, VL_CONT_PER: l.devida,
			});
			for (const a of l.ajustesBase) {
				this.registrosM.push({ REG: `${t.cont}15`, IND_AJ_BC: '0', VL_AJ_BC: a.valor, COD_AJ_BC: T.AJUSTE_BASE_DEVOLUCAO, NUM_DOC: a.doc, DESCR_AJ_BC: a.descricao, DT_REF: a.data, COD_CTA: this.contas.conta('RECEITA', ''), CNPJ: a.cnpj, INFO_COMPL: '' });
			}
			for (const a of l.ajustes) this.registrosM.push(this.ajuste(`${t.cont}20`, a));
		}
	}

	/** Natureza da receita pelo CST e pelo começo mais longo do NCM; '' = não informada. */
	naturezaReceita(cst, ncm) {
		const lista = this.naturezas.filter((x) => cst2(x.CST) === cst && ncm.startsWith(texto(x.NCM))).sort((a, b) => texto(b.NCM).length - texto(a.NCM).length);
		return lista.length ? texto(lista[0].NATUREZA) : '';
	}

	/** Receitas sem tributação por CST e conta, abertas pela natureza (a falta dela bloqueia). */
	separarNaoTributadas() {
		if (this.naoTributadas) return this.naoTributadas;
		const grupos = new Map();
		const faltas = new Map();
		for (const r of this.receitas.filter((x) => T.CST_SEM_TRIBUTACAO.has(x.cst))) {
			const k = `${r.cst}|${r.cta}`;
			if (!grupos.has(k)) grupos.set(k, { cst: r.cst, cta: r.cta, total: 0, naturezas: new Map() });
			const g = grupos.get(k);
			for (const [produto, valor] of r.produtos.length ? r.produtos : [[0, r.bruto]]) {
				const ncm = texto(this.ncm.get(produto));
				const nat = r.natureza || this.naturezaReceita(r.cst, ncm);
				g.total = r2(g.total + valor);
				if (nat) g.naturezas.set(nat, r2((g.naturezas.get(nat) || 0) + valor));
				else faltas.set(`${r.cst}|${ncm}`, r2((faltas.get(`${r.cst}|${ncm}`) || 0) + valor));
			}
		}
		this.resumo.naturezasFaltando = [...faltas].map(([k, valor]) => ({ cst: k.slice(0, 2), ncm: k.slice(3), valor })).sort((a, b) => b.valor - a.valor);
		for (const f of this.resumo.naturezasFaltando) this.bloqueio('M410', 'Falta a natureza da receita sem tributação: informe a do CST e do NCM.', `CST ${f.cst}${f.ncm ? `, NCM ${f.ncm}` : ''}: ${dinheiro(f.valor)}`);
		this.naoTributadas = [...grupos.values()].filter((g) => g.total).sort((a, b) => a.cst.localeCompare(b.cst) || String(a.cta).localeCompare(String(b.cta)));
		return this.naoTributadas;
	}

	escreverNaoTributadas(t) {
		for (const g of this.separarNaoTributadas()) {
			this.registrosM.push({ REG: `${t.nt}00`, [`CST_${t.nome}`]: g.cst, VL_TOT_REC: g.total, COD_CTA: g.cta, DESC_COMPL: '' });
			for (const nat of [...g.naturezas.keys()].sort()) this.registrosM.push({ REG: `${t.nt}10`, NAT_REC: nat, VL_REC: g.naturezas.get(nat), COD_CTA: g.cta, DESC_COMPL: '' });
		}
	}

	/** Retenção que passou do devido: um registro por natureza, com o saldo. */
	escreverRetencoes(t, retencoes) {
		const grupos = new Map();
		for (const [regime, lista] of Object.entries(retencoes)) {
			for (const x of lista) {
				const base = T.RETENCOES[x.l.NATUREZA_RETENCAO] || '99';
				const nat = regime === 'CUM' && this.regime === REGIME.AMBOS ? (base === '99' ? '59' : `5${base[1]}`) : base;
				const g = grupos.get(nat) || { valor: 0, usado: 0 };
				grupos.set(nat, { valor: r2(g.valor + x.valor), usado: r2(g.usado + x.usado) });
			}
		}
		for (const nat of [...grupos.keys()].sort()) {
			const g = grupos.get(nat);
			const saldo = r2(g.valor - g.usado);
			if (!saldo) continue;
			this.registros1.push({ REG: t.retencao, IND_NAT_RET: nat, PR_REC_RET: mesAno(this.dtIni), VL_RET_APU: g.valor, VL_RET_DED: g.usado, VL_RET_PER: 0, VL_RET_DCOMP: 0, SLD_RET: saldo });
			this.aviso(t.retencao, 'Retenção maior que a contribuição do mês: a sobra saiu no arquivo como saldo, mas não passa sozinha para o mês seguinte. Peça a restituição ou informe o ajuste.', `${t.nome} ${dinheiro(saldo)}`);
		}
	}

	conferirSaldoAnterior() {
		const { arquivo } = this.creditosAnteriores;
		if (this.regime === REGIME.CUMULATIVO && !arquivo) return;
		if (!arquivo) { this.aviso('1100', 'Não há saldo de créditos de meses anteriores: se a empresa tem saldo, informe o saldo inicial antes de gerar.'); return; }
		const [a, m] = this.dtIni.split('-').map(Number);
		const anterior = m === 1 ? `${a - 1}-12-01` : `${a}-${String(m - 1).padStart(2, '0')}-01`;
		if (arquivo !== anterior) this.bloqueio('1100', 'O saldo de créditos não chegou até o mês anterior: gere os arquivos dos meses que faltam, em ordem.', `último saldo: ${mesBr(arquivo)}`);
	}

	calcular() {
		this.conferirSaldoAnterior();
		for (const t of TRIBUTOS) this.consolidar(t);
		const ordem = ['1100', '1300', '1500', '1700'];
		this.registros1.sort((a, b) => ordem.indexOf(a.REG) - ordem.indexOf(b.REG));
		this.resumo.apuracao = this.quadro;
		return { M: this.registrosM, 1: this.registros1, saldos: this.saldos, quadro: this.quadro };
	}
}

/** Apura o mês. Ver o construtor para o ctx. */
const apurar = (ctx, registros) => new Apuracao(ctx, registros).calcular();

module.exports = { apurar, coletar, repartir };
