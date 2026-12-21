/*
 * Cálculo da previsão de viagem do orçamento (chamado 51693; SAX desktop: VENDAS/objetos/uCalculoPrevisaoViagem.pas e
 * uFrmPrevisaoViagemOrcamento.pas). Funções puras, sem banco: quem lê as capacidades e os tipos é consulta.js.
 *
 * Diferenças de propósito em relação ao desktop (decisões 2 e 3 de 18/12/2026):
 *   - cada produto mostra as viagens com casas decimais (3000 tubos ÷ 140 por carreta = 21,43 viagens);
 *   - as viagens de cada tipo de veículo são somadas e arredondadas para cima (21,43 + 12,82 + ... = 57,41 → 58): as
 *     sobras de produtos diferentes vão juntas na mesma viagem (o desktop fazia uma viagem de sobra por produto);
 *   - "o melhor": quando a sobra que fica para a última viagem cabe num veículo menor e mais barato (com capacidade
 *     cadastrada para todos os produtos da sobra), a sugestão é esse veículo (57 Carreta LS + 1 Truck);
 *   - a quantidade de viagens pode ser corrigida só para mais, com número inteiro (`conferirViagens`).
 *
 * Valor da viagem = distância (km do orçamento) × valor por km do tipo de veículo (o valor por km cadastrado já é o de
 * ida e volta, como no desktop: ValorUnitario = VALOR_KM × DISTANCIA_KM).
 */

const EPS = 1e-9;
const r2 = (v) => Math.round((Number(v) || 0) * 100) / 100;
const r7 = (v) => Math.round((Number(v) || 0) * 1e7) / 1e7;
const num = (v) => {
	if (typeof v === 'number') return Number.isFinite(v) ? v : 0;
	const s = String(v ?? '').trim();
	if (!s) return 0;
	const n = Number(s.includes(',') ? s.replace(/\./g, '').replace(',', '.') : s);
	return Number.isFinite(n) ? n : 0;
};

/** Valor de uma viagem: km × valor por km (2 casas). */
const valorViagem = (km, valorKm) => r2(num(km) * num(valorKm));

/**
 * Sugestão de veículos.
 * @param {object} p
 * @param {Array<{produto:number, descricao?:string, quantidade:number}>} p.produtos  itens do orçamento (repetidos são somados)
 * @param {Map<number, Array<{tipo:number, quantidade:number}>>} p.capacidades  capacidade de cada produto por tipo (unidades por viagem)
 * @param {Map<number, {tipo:number, descricao:string, valor_km:number, ativo:boolean}>} p.tipos  tipos de veículo
 * @param {number} p.km  distância do orçamento
 * @param {object} [p.escolhas]  { produto: tipo } veículo escolhido para o produto (senão, o de maior capacidade)
 * @param {boolean} [p.veiculoMenor=true]  usar o veículo menor para a sobra, quando couber e for mais barato
 * @returns {{ itens, tipos, sem_capacidade, total_viagens, valor_total }}
 */
function sugerir({ produtos, capacidades, tipos, km, escolhas = {}, veiculoMenor = true }) {
	// Produtos somados por código, na ordem em que aparecem
	const porProduto = new Map();
	for (const p of produtos || []) {
		const codigo = Number(p.produto) || 0;
		const quantidade = num(p.quantidade);
		if (!codigo || !(quantidade > 0)) continue;
		const atual = porProduto.get(codigo) || { produto: codigo, descricao: p.descricao || '', quantidade: 0 };
		atual.quantidade += quantidade;
		if (!atual.descricao && p.descricao) atual.descricao = p.descricao;
		porProduto.set(codigo, atual);
	}

	const itens = [];
	const semCapacidade = [];
	for (const p of porProduto.values()) {
		// Só tipos ativos e com capacidade > 0, da maior para a menor capacidade
		const opcoes = (capacidades.get(p.produto) || [])
			.filter((c) => num(c.quantidade) > 0 && tipos.has(Number(c.tipo)) && tipos.get(Number(c.tipo)).ativo !== false)
			.map((c) => ({ tipo: Number(c.tipo), capacidade: num(c.quantidade), descricao: tipos.get(Number(c.tipo)).descricao }))
			.sort((a, b) => b.capacidade - a.capacidade || a.tipo - b.tipo);
		if (!opcoes.length) {
			semCapacidade.push({ produto: p.produto, descricao: p.descricao, quantidade: p.quantidade });
			continue;
		}
		const escolhido = opcoes.find((o) => o.tipo === Number(escolhas[p.produto])) || opcoes[0];
		const viagens = p.quantidade / escolhido.capacidade;
		const cheias = Math.floor(viagens + EPS);
		itens.push({
			produto: p.produto, descricao: p.descricao, quantidade: p.quantidade, tipo: escolhido.tipo, tipo_descricao: escolhido.descricao,
			capacidade: escolhido.capacidade, viagens: r2(viagens), viagens_exatas: viagens, cheias,
			sobra: Math.max(0, r7(p.quantidade - cheias * escolhido.capacidade)),
			opcoes: opcoes.map((o) => ({ tipo: o.tipo, descricao: o.descricao, capacidade: o.capacidade })),
		});
	}

	// Viagens por tipo: soma das viagens dos produtos e arredondamento para cima
	const linhas = new Map();
	const linha = (tipo) => {
		if (!linhas.has(tipo)) {
			const t = tipos.get(tipo);
			linhas.set(tipo, {
				tipo, descricao: t.descricao, valor_km: num(t.valor_km), valor_viagem: valorViagem(km, t.valor_km),
				viagens_calculadas: 0, quantidade: 0, minimo: 0, sobra_de: null,
			});
		}
		return linhas.get(tipo);
	};
	for (const tipo of [...new Set(itens.map((i) => i.tipo))]) {
		const doTipo = itens.filter((i) => i.tipo === tipo);
		const soma = doTipo.reduce((s, i) => s + i.viagens_exatas, 0);
		const l = linha(tipo);
		l.viagens_calculadas = r2(soma);
		const inteiras = Math.floor(soma + EPS);
		const fracao = soma - inteiras;
		l.quantidade = fracao > EPS ? inteiras + 1 : inteiras;
		if (fracao <= EPS || !veiculoMenor) continue;

		// Composição da última viagem: as sobras dos produtos que não completam as viagens inteiras. As maiores sobras
		// completam as viagens que se formam juntando sobras; ficam para a última as menores.
		const sobras = doTipo.filter((i) => i.sobra > EPS).map((i) => ({ ...i, fracao: i.sobra / i.capacidade }))
			.sort((a, b) => b.fracao - a.fracao);
		let completar = sobras.reduce((s, i) => s + i.fracao, 0) - fracao; // parte das sobras que vai nas viagens inteiras
		const ultima = [];
		for (const s of sobras) {
			if (completar >= s.fracao - EPS) { completar -= s.fracao; continue; }
			const resta = s.fracao - Math.max(completar, 0);
			completar = 0;
			ultima.push({ produto: s.produto, quantidade: resta * s.capacidade });
		}
		// Veículo menor e mais barato que leva a última viagem inteira (capacidade para todos os produtos dela)
		const atual = tipos.get(tipo);
		const candidatos = [...tipos.values()].filter((t) => t.tipo !== tipo && t.ativo !== false && valorViagem(km, t.valor_km) < valorViagem(km, atual.valor_km));
		let melhor = null;
		for (const t of candidatos) {
			let ocupacao = 0;
			let serve = true;
			for (const u of ultima) {
				const cap = (capacidades.get(u.produto) || []).find((c) => Number(c.tipo) === t.tipo);
				if (!cap || !(num(cap.quantidade) > 0)) { serve = false; break; }
				ocupacao += u.quantidade / num(cap.quantidade);
			}
			if (serve && ocupacao <= 1 + EPS && (!melhor || valorViagem(km, t.valor_km) < valorViagem(km, melhor.valor_km))) melhor = t;
		}
		if (melhor) {
			l.quantidade -= 1;
			const menor = linha(melhor.tipo);
			menor.quantidade += 1;
			menor.sobra_de = tipo;
		}
	}
	const lista = [...linhas.values()].filter((l) => l.quantidade > 0 || l.viagens_calculadas > 0);
	for (const l of lista) {
		l.minimo = l.quantidade;
		l.valor_total = r2(l.quantidade * l.valor_viagem);
	}
	return {
		itens: itens.map(({ viagens_exatas: _x, ...i }) => i),
		tipos: lista,
		sem_capacidade: semCapacidade,
		total_viagens: lista.reduce((s, l) => s + l.quantidade, 0),
		valor_total: r2(lista.reduce((s, l) => s + l.valor_total, 0)),
	};
}

/**
 * Viagens informadas pela tela conferidas com a sugestão: inteiras e nunca abaixo do mínimo de cada tipo (só correção
 * para mais). Tipo fora da sugestão pode entrar (ex.: mais uma carreta), desde que exista e esteja ativo.
 * Devolve { viagens: [{ tipo, descricao, quantidade, valor_viagem, valor_total }], erros }.
 */
function conferirViagens(sugestao, informadas, tipos, km) {
	const erros = [];
	const porTipo = new Map();
	for (const v of informadas || []) {
		const tipo = Number(v.tipo || v.tipo_veiculo_id) || 0;
		const quantidade = num(v.quantidade);
		if (!tipo) continue;
		if (!Number.isInteger(quantidade) || quantidade < 0) {
			erros.push(`A quantidade de viagens de ${(tipos.get(tipo) || {}).descricao || `tipo ${tipo}`} precisa ser um número inteiro.`);
			continue;
		}
		porTipo.set(tipo, (porTipo.get(tipo) || 0) + quantidade);
	}
	const viagens = [];
	for (const s of sugestao.tipos) {
		const q = porTipo.has(s.tipo) ? porTipo.get(s.tipo) : s.quantidade;
		if (q < s.minimo) erros.push(`${s.descricao}: o mínimo é ${s.minimo} viage${s.minimo === 1 ? 'm' : 'ns'} (a quantidade só pode ser corrigida para mais).`);
		porTipo.delete(s.tipo);
		if (q > 0) viagens.push({ tipo: s.tipo, descricao: s.descricao, quantidade: q, valor_viagem: s.valor_viagem, valor_total: r2(q * s.valor_viagem) });
	}
	for (const [tipo, q] of porTipo) {
		if (!q) continue;
		const t = tipos.get(tipo);
		if (!t || t.ativo === false) { erros.push(`Tipo de veículo ${tipo} não existe ou está inativo.`); continue; }
		const vv = valorViagem(km, t.valor_km);
		viagens.push({ tipo, descricao: t.descricao, quantidade: q, valor_viagem: vv, valor_total: r2(q * vv) });
	}
	return { viagens, erros };
}

/**
 * Rateio do frete CIF nos produtos, como o desktop (sbPrevisaoViagemClick): proporcional ao total bruto de cada item
 * sem o frete; o último recebe a diferença. Devolve o frete unitário de cada item (7 casas), na ordem recebida.
 * @param {Array<{quantidade:number, bruto:number}>} itens  bruto = quantidade × unitário sem frete
 */
function ratear(itens, total) {
	const valor = r2(total);
	if (!itens.length || !(valor > 0)) return itens.map(() => 0);
	const base = itens.reduce((s, i) => s + num(i.bruto), 0);
	let rateado = 0;
	return itens.map((i, n) => {
		let parte;
		if (n === itens.length - 1) parte = r2(valor - rateado);
		else {
			parte = base > 0 ? r2(valor * (num(i.bruto) / base)) : r2(valor / itens.length);
			rateado = r2(rateado + parte);
		}
		return num(i.quantidade) > 0 ? r7(parte / num(i.quantidade)) : 0;
	});
}

const p2 = (n) => String(n).padStart(2, '0');
const iso = (d) => `${d.getUTCFullYear()}-${p2(d.getUTCMonth() + 1)}-${p2(d.getUTCDate())}`;
const dataDe = (texto) => new Date(`${String(texto).slice(0, 10)}T00:00:00Z`);
const fimDoMes = (ano, mes) => new Date(Date.UTC(ano, mes + 1, 0)).getUTCDate();
/** Mesmo dia `meses` depois (o dia que não existe no mês vira o último dia, como o IncMonth do Delphi). */
function somarMeses(d, meses) {
	const alvo = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + meses, 1));
	alvo.setUTCDate(Math.min(d.getUTCDate(), fimDoMes(alvo.getUTCFullYear(), alvo.getUTCMonth())));
	return alvo;
}

/**
 * Parcelas do frete, como geraParcelas do desktop.
 * @param {object} p  { total, base (AAAA-MM-DD), quantidade, dias_primeira, formato: DIA_VENCIMENTO|INTERVALO_PARCELAS, dia_intervalo, tipo_recebimento }
 * DIA_VENCIMENTO: vencimento no dia `dia_intervalo` de cada mês, começando `dias_primeira` meses depois da data base
 * (com 0 e a data base já passada do dia, começa no mês seguinte). INTERVALO_PARCELAS: data base + dias_primeira dias e,
 * depois, a cada `dia_intervalo` dias. Valor igual em todas; o último leva a diferença.
 */
function gerarParcelas({ total, base, quantidade, dias_primeira: diasPrimeira = 0, formato = 'INTERVALO_PARCELAS', dia_intervalo: intervalo = 0, tipo_recebimento: tipoRecebimento = 0 }) {
	const valor = r2(total);
	const qtd = Math.max(parseInt(quantidade, 10) || 0, 0);
	if (!(valor > 0) || !qtd || !/^\d{4}-\d{2}-\d{2}/.test(String(base || ''))) return [];
	const dataBase = dataDe(base);
	const cada = r2(valor / qtd);
	const parcelas = [];
	let primeira;
	let dias = Math.max(parseInt(diasPrimeira, 10) || 0, 0);
	const passo = Math.max(parseInt(intervalo, 10) || 0, 0);
	if (formato === 'DIA_VENCIMENTO') {
		const dia = Math.min(Math.max(passo, 1), 31);
		if (dias === 0 && dataBase.getUTCDate() > Math.min(dia, fimDoMes(dataBase.getUTCFullYear(), dataBase.getUTCMonth()))) dias = 1;
		primeira = somarMeses(dataBase, dias);
	} else {
		primeira = new Date(dataBase.getTime() + dias * 86400000);
	}
	let soma = 0;
	for (let n = 1; n <= qtd; n++) {
		let venc;
		if (formato === 'DIA_VENCIMENTO') {
			const mes = somarMeses(new Date(Date.UTC(primeira.getUTCFullYear(), primeira.getUTCMonth(), 1)), n - 1);
			const dia = Math.min(Math.max(passo, 1), fimDoMes(mes.getUTCFullYear(), mes.getUTCMonth()));
			venc = new Date(Date.UTC(mes.getUTCFullYear(), mes.getUTCMonth(), dia));
		} else {
			venc = new Date(primeira.getTime() + passo * (n - 1) * 86400000);
		}
		const v = n < qtd ? cada : r2(valor - soma);
		soma = r2(soma + v);
		parcelas.push({ parcela: n, vencimento: iso(venc), valor: v, tipo_recebimento: Number(tipoRecebimento) || 0 });
	}
	return parcelas;
}

module.exports = { r2, r7, num, valorViagem, sugerir, conferirViagens, ratear, gerarParcelas };
