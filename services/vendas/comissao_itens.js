const b = require('../financeiro/baixa/banco');

/*
 * Comissões por item do Gerenciador de comissões (desktop VENDAS/GerencComiss.pas "Comissões dos produtos/serviços" e
 * "... s/Pedido", ComisProdServ.pas). Edição manual do % ou do valor de cada produto/serviço, sem recalcular pela regra
 * (o motor fica para outra etapa). Decisões de 29/11/2026 (docs/comissoes/decisoes.md, seção 5):
 *
 * - Origem pela linha: se os itens da nota × vendedor (comis_ger) vieram de pedido (COD_PED > 0), edita-se o item do
 *   pedido (comis_gerorca) e a alteração vale para a cópia em todas as notas do pedido (comis_ger), com as comissões a
 *   pagar de cada nota recalculadas; senão, os itens do faturamento (comis_ger). O parâmetro COMIS_ORC não decide.
 * - Item com várias linhas (uma por título a receber em comis_ger, ou por parcela do orçamento em comis_gerorca): o novo
 *   valor é dividido entre elas na proporção da base de cada uma (o desktop gravava o valor inteiro em todas).
 * - Comissão por parcela: itens do próprio título (CONTA_RECEBER_ID = COD_REC) → só a linha do título; itens só da nota
 *   inteira → o novo total da nota é redistribuído entre as parcelas SEM pagamento gerado, na proporção da base de cada
 *   uma (as pagas ficam como estão; todas pagas → 409; o que falta pagar não pode ficar com o sinal trocado → 422); sem
 *   itens (ou itens só de outras parcelas) → só consulta.
 * - A comissão a pagar passa a ser a soma dos itens (negativa na devolução: os itens ficam positivos); quando hoje ela
 *   não bate com a soma, a tela mostra a diferença e pede confirmação.
 * - Limites: % até 100 e valor até a base do item; total de cada aba (produtos | serviços) até a base dos itens, e com
 *   LIMIT_COMIS = S até a base menos a comissão dos outros vendedores nos mesmos itens (valores absolutos).
 * - Totais do vendedor em vend_nf / vend_orca (BASE_* = base dos itens com comissão, COMIS_* = comissão) atualizados
 *   na mesma transação, como o gerador do desktop (o LIMIT_COMIS do desktop lê esses totais).
 * - Pagamento gerado em qualquer comissão afetada: nada é gravado (409), exceto nas parcelas redistribuídas (acima).
 */

const { ErroBaixa, r2 } = b;
const PAGA = "(CP.DATA_PGTO > '1900-01-01' OR CP.comis_paga <> 0)";
const TOL = 0.005;
const TIPOS = { P: 'Produto', S: 'Serviço' };

async function parametros(t) {
	const ler = async (coluna, padrao) => {
		try {
			const [p] = await b.consultar(`SELECT ${coluna} AS v FROM ${b.PRI()}.parametros LIMIT 1`, {}, t);
			return String((p && p.v) || padrao).trim().toUpperCase();
		} catch (e) { return padrao; }
	};
	return { limitar: (await ler('LIMIT_COMIS', 'S')) === 'S', bruto: (await ler('COMISSAO_VALOR_BRUTO_ITEM', 'N')) === 'S' };
}

/** Divide `total` entre as partes na proporção dos pesos (base); sem peso, em partes iguais. O resto do arredondamento vai na última. */
function proporcional(total, pesos) {
	const n = pesos.length;
	if (!n) return [];
	const abs = pesos.map((p) => Math.abs(Number(p) || 0));
	const soma = abs.reduce((s, p) => s + p, 0);
	const partes = abs.map((p) => r2(soma > 0 ? total * p / soma : total / n));
	partes[n - 1] = r2(total - partes.slice(0, -1).reduce((s, p) => s + p, 0));
	return partes;
}

const sinalNota = (entSai) => (String(entSai || '').toUpperCase() === 'E' ? -1 : 1);

/** Itens do faturamento da nota × vendedor (comis_ger), com a descrição e o total do item da nota. */
async function itensFaturamento(t, nota, vendedor, { travar = false } = {}) {
	if (travar) await b.consultar(`SELECT CODIGO FROM ${b.PRI()}.comis_ger WHERE COD_NF = :nota AND VEND = :vendedor FOR UPDATE`, { nota, vendedor }, t);
	return b.consultar(`SELECT CG.CODIGO AS codigo, CG.COD_PED AS pedido, CG.ITEM AS item, CG.TIPO AS tipo, CG.CHAVE AS chave, CG.BASE AS base,
			CG.COMISSAO AS comissao, IFNULL(CG.CONTA_RECEBER_ID, 0) AS titulo,
			COALESCE(TRIM(CPR.DESCRICAO), TRIM(CS.APLICACAO)) AS descricao, COALESCE(MP.QUANTIDADE, MS.QUANTIDADE) AS quantidade,
			COALESCE(MP.VALOR_UNITARIO, MS.VALOR_UNITARIO) AS unitario, COALESCE(MP.VALOR_DESCONTO, MS.VALOR_DESCONTO) AS desconto
		FROM ${b.PRI()}.comis_ger CG
		LEFT JOIN ${b.PRI()}.mvto_produtos MP ON CG.TIPO = 'P' AND MP.CHAVE_MVTO = CG.COD_NF AND MP.ITEM = CG.ITEM AND MP.TIPO = 'F'
		LEFT JOIN ${b.PUB()}.cad_prod CPR ON CG.TIPO = 'P' AND CPR.CODIGO = CG.CHAVE
		LEFT JOIN ${b.PRI()}.mvto_servicos MS ON CG.TIPO = 'S' AND MS.CHAVE_MVTO = CG.COD_NF AND MS.ITEM = CG.ITEM
		LEFT JOIN ${b.PUB()}.cad_serv CS ON CG.TIPO = 'S' AND CS.CODIGO = CG.CHAVE
		WHERE CG.COD_NF = :nota AND CG.VEND = :vendedor AND CG.TIPO IN ('P', 'S')
		ORDER BY CG.TIPO, CG.ITEM, CG.CODIGO`, { nota, vendedor }, t);
}

/** Itens dos pedidos (comis_gerorca) do vendedor, com a descrição e o total do item do pedido. */
async function itensPedido(t, pedidos, vendedor, { travar = false } = {}) {
	if (!pedidos.length) return [];
	if (travar) await b.consultar(`SELECT CODIGO FROM ${b.PRI()}.comis_gerorca WHERE COD_PED IN (:pedidos) AND VEND = :vendedor FOR UPDATE`, { pedidos, vendedor }, t);
	return b.consultar(`SELECT G.CODIGO AS codigo, G.COD_PED AS pedido, G.ITEM AS item, G.TIPO AS tipo, G.CHAVE AS chave, G.BASE AS base, G.COMISSAO AS comissao,
			COALESCE(TRIM(CPR.DESCRICAO), TRIM(CS.APLICACAO)) AS descricao, COALESCE(PO.QUANTIDADE, SO.QUANTIDADE) AS quantidade,
			COALESCE(PO.UNITARIO, SO.UNITARIO) AS unitario, COALESCE(PO.DESCONTO, SO.DESCONTO) AS desconto
		FROM ${b.PRI()}.comis_gerorca G
		LEFT JOIN ${b.PRI()}.pro_orca PO ON G.TIPO = 'P' AND PO.ORCAMENTO = G.COD_PED AND PO.SEQUENCIA = G.ITEM
		LEFT JOIN ${b.PUB()}.cad_prod CPR ON G.TIPO = 'P' AND CPR.CODIGO = G.CHAVE
		LEFT JOIN ${b.PRI()}.ser_orca SO ON G.TIPO = 'S' AND SO.ORCAMENTO = G.COD_PED AND SO.SEQUENCIA = G.ITEM
		LEFT JOIN ${b.PUB()}.cad_serv CS ON G.TIPO = 'S' AND CS.CODIGO = G.CHAVE
		WHERE G.COD_PED IN (:pedidos) AND G.VEND = :vendedor AND G.TIPO IN ('P', 'S')
		ORDER BY G.COD_PED, G.TIPO, G.ITEM, G.CODIGO`, { pedidos, vendedor }, t);
}

/** Comissões a pagar das notas × vendedor (as que a alteração muda), com a situação e o tipo da transação da nota. */
async function comissoesDasNotas(t, notas, vendedor, { travar = false } = {}) {
	if (!notas.length) return [];
	return b.consultar(`SELECT CP.CODIGO AS codigo, CP.COD_NF AS nota, CP.COD_REC AS titulo, CP.BASE AS base, CP.COMISSAO AS comissao,
			IF(${PAGA}, 1, 0) AS paga, IFNULL(CP.cartao_mvtos_id, 0) AS cartao, IFNULL(CP.comis_pgto_pai_id, 0) AS pai,
			N.NUMERO_NF AS numero_nf, TRIM(S.NOME) AS serie, T.ENT_SAI AS ent_sai, R.PARCELA AS parcela
		FROM ${b.PRI()}.comis_pgto CP
		LEFT JOIN ${b.PRI()}.cad_nf N ON N.CODIGO = CP.COD_NF
		LEFT JOIN ${b.PRI()}.series S ON S.CODIGO = N.SERIE
		LEFT JOIN ${b.PRI()}.transacoes T ON T.CODIGO = N.TRANSACAO AND T.FILIAL = N.FILIAL
		LEFT JOIN ${b.FIN()}.ct_receb R ON R.CODIGO = CP.COD_REC AND CP.COD_REC > 0
		WHERE CP.COD_NF IN (:notas) AND CP.VEND = :vendedor ORDER BY CP.COD_NF, CP.COD_REC, CP.CODIGO ${travar ? 'FOR UPDATE' : ''}`, { notas, vendedor }, t);
}

/** Agrupa as linhas (comis_ger ou comis_gerorca) por item: o valor do item é a soma das linhas. */
function agrupar(linhas, { pedido = false, bruto = false } = {}) {
	const mapa = new Map();
	for (const l of linhas) {
		const chave = pedido ? `${Number(l.pedido)}-${l.tipo}-${Number(l.item)}` : `${l.tipo}-${Number(l.item)}`;
		if (!mapa.has(chave)) {
			const q = l.quantidade === null || l.quantidade === undefined ? null : Number(l.quantidade);
			const bruta = q === null || l.unitario === null || l.unitario === undefined ? null : Number(l.unitario) * q;
			mapa.set(chave, {
				chave, tipo: l.tipo, tipo_texto: TIPOS[l.tipo] || l.tipo, item: Number(l.item), pedido: Number(l.pedido) || 0, codigo: Number(l.chave) || null,
				descricao: l.descricao || null, quantidade: q,
				total: bruta === null ? null : r2(bruto ? bruta : bruta - (Number(l.desconto) || 0)),
				base: 0, comissao: 0, linhas: [],
			});
		}
		const i = mapa.get(chave);
		i.base += Number(l.base) || 0;
		i.comissao += Number(l.comissao) || 0;
		i.linhas.push({ codigo: Number(l.codigo), base: Number(l.base) || 0, comissao: Number(l.comissao) || 0, titulo: Number(l.titulo) || 0 });
	}
	return [...mapa.values()].map((i) => ({ ...i, base: r2(i.base), comissao: r2(i.comissao), percentual: i.base ? Math.round(i.comissao * 10000 / i.base) / 100 : 0 }));
}

/**
 * Como a comissão a pagar de cada nota é refeita pela soma dos itens (comis_ger agrupado por título):
 *   'titulo'        só a comissão da parcela da linha (itens do próprio título)
 *   'unica'         uma comissão na nota (por faturamento ou uma parcela só)
 *   'por_titulo'    cada parcela pelos itens do seu título
 *   'proporcional'  itens da nota inteira: o total da nota entre as parcelas sem pagamento, na proporção da base
 * Devolve Map(nota -> { plano, ger: [{ titulo, base, comissao }] }).
 */
async function planoDasNotas(t, analise) {
	const ger = analise.notas.length ? await b.consultar(`SELECT COD_NF AS nota, IFNULL(CONTA_RECEBER_ID, 0) AS titulo, SUM(BASE) AS base, SUM(COMISSAO) AS comissao
		FROM ${b.PRI()}.comis_ger WHERE COD_NF IN (:notas) AND VEND = :vendedor AND TIPO IN ('P', 'S') GROUP BY COD_NF, IFNULL(CONTA_RECEBER_ID, 0)`,
	{ notas: analise.notas, vendedor: analise.vendedor }, t) : [];
	const mapa = new Map();
	for (const nota of analise.notas) {
		const todos = analise.todosAlvos.filter((c) => Number(c.nota) === nota);
		const daNota = ger.filter((g) => Number(g.nota) === nota);
		const titulos = new Set(daNota.map((g) => Number(g.titulo)));
		let plano;
		if (analise.modo === 'titulo' && nota === analise.nota) plano = 'titulo';
		else if (todos.length <= 1) plano = 'unica';
		else if (todos.every((c) => Number(c.titulo) > 0 && titulos.has(Number(c.titulo))) && !titulos.has(0)) plano = 'por_titulo';
		else plano = 'proporcional';
		mapa.set(nota, { plano, ger: daNota });
	}
	return mapa;
}

const textoNota = (c) => (c.numero_nf ? `${c.serie ? `${c.serie} ` : ''}${c.numero_nf}` : `faturamento ${c.nota}`);

/** Comissão dos outros vendedores nos mesmos itens (teto do LIMIT_COMIS). */
async function comissaoOutros(t, analise, vendedor) {
	const soma = { P: 0, S: 0 };
	if (analise.origem === 'pedido') {
		const r = await b.consultar(`SELECT G.TIPO AS tipo, G.COD_PED AS pedido, G.ITEM AS item, SUM(G.COMISSAO) AS c FROM ${b.PRI()}.comis_gerorca G
			WHERE G.COD_PED IN (:pedidos) AND G.VEND <> :vendedor AND G.TIPO IN ('P', 'S') GROUP BY G.TIPO, G.COD_PED, G.ITEM`, { pedidos: analise.pedidos, vendedor }, t);
		const chaves = new Set(analise.itens.map((i) => i.chave));
		r.filter((x) => chaves.has(`${Number(x.pedido)}-${x.tipo}-${Number(x.item)}`)).forEach((x) => { soma[x.tipo] += Number(x.c) || 0; });
	} else {
		const r = await b.consultar(`SELECT CG.TIPO AS tipo, CG.ITEM AS item, IFNULL(CG.CONTA_RECEBER_ID, 0) AS titulo, SUM(CG.COMISSAO) AS c FROM ${b.PRI()}.comis_ger CG
			WHERE CG.COD_NF = :nota AND CG.VEND <> :vendedor AND CG.TIPO IN ('P', 'S') GROUP BY CG.TIPO, CG.ITEM, IFNULL(CG.CONTA_RECEBER_ID, 0)`, { nota: analise.nota, vendedor }, t);
		const chaves = new Set(analise.itens.map((i) => i.chave));
		r.filter((x) => chaves.has(`${x.tipo}-${Number(x.item)}`) && (analise.modo !== 'titulo' || Number(x.titulo) === analise.titulo))
			.forEach((x) => { soma[x.tipo] += Number(x.c) || 0; });
	}
	return { P: r2(soma.P), S: r2(soma.S) };
}

/**
 * Tudo o que a edição por item da comissão `linha` (linha da listagem: codigo, nota, vendedor, titulo_receber, comissao,
 * ent_sai) vai ler e mudar. `travar`: dentro da transação da gravação (FOR UPDATE).
 * Devolve { origem, modo, editavel, motivo, itens, pedidos, alvos, notas, limites, diferenca, ... }.
 */
async function analisar(t, linha, { travar = false } = {}) {
	const nota = Number(linha.nota);
	const vendedor = Number(linha.vendedor);
	const titulo = Number(linha.titulo_receber) || 0;
	const p = await parametros(t);
	const ger = await itensFaturamento(t, nota, vendedor, { travar });
	const pedidos = [...new Set(ger.filter((g) => Number(g.pedido) > 0).map((g) => Number(g.pedido)))];
	const origem = pedidos.length ? 'pedido' : 'faturamento';
	const r = { codigo: Number(linha.codigo), nota, vendedor, titulo, origem, pedidos, modo: null, editavel: true, motivo: null, itens: [], alvos: [], notas: [nota], limitar: p.limitar };
	const parar = (motivo) => Object.assign(r, { editavel: false, motivo });

	if (!ger.length) {
		parar('Esta comissão não tem os itens (produtos e serviços) registrados: ajuste pelo valor da comissão ("Ajustar % / valor" no Mais ações).');
	} else if (origem === 'pedido') {
		r.modo = 'pedido';
		// Só os itens do pedido que esta nota copiou; a alteração vale para a cópia deles em todas as notas
		const daNota = new Set(ger.filter((g) => Number(g.pedido) > 0).map((g) => `${Number(g.pedido)}-${g.tipo}-${Number(g.item)}`));
		const orca = (await itensPedido(t, pedidos, vendedor, { travar })).filter((g) => daNota.has(`${Number(g.pedido)}-${g.tipo}-${Number(g.item)}`));
		r.itens = agrupar(orca, { pedido: true, bruto: p.bruto });
		if (!r.itens.length) parar('Os itens do pedido desta comissão não foram encontrados: ajuste pelo valor da comissão ("Ajustar % / valor" no Mais ações).');
		// Cópias dos itens nas notas (comis_ger) — todas as notas que a alteração muda
		const copias = await b.consultar(`SELECT CG.CODIGO AS codigo, CG.COD_NF AS nota, CG.COD_PED AS pedido, CG.ITEM AS item, CG.TIPO AS tipo, CG.BASE AS base,
				IFNULL(CG.CONTA_RECEBER_ID, 0) AS titulo
			FROM ${b.PRI()}.comis_ger CG WHERE CG.COD_PED IN (:pedidos) AND CG.VEND = :vendedor AND CG.TIPO IN ('P', 'S') ${travar ? 'FOR UPDATE' : ''}`, { pedidos, vendedor }, t);
		const chaves = new Set(r.itens.map((i) => i.chave));
		r.copias = copias.filter((c) => chaves.has(`${Number(c.pedido)}-${c.tipo}-${Number(c.item)}`));
		r.notas = [...new Set([nota, ...r.copias.map((c) => Number(c.nota))])];
		r.alvos = await comissoesDasNotas(t, r.notas, vendedor, { travar });
	} else if (titulo > 0) {
		const doTitulo = ger.filter((g) => Number(g.titulo) === titulo);
		const daNota = await comissoesDasNotas(t, [nota], vendedor, { travar });
		if (doTitulo.length) {
			r.modo = 'titulo';
			r.itens = agrupar(doTitulo, { bruto: p.bruto });
			r.alvos = daNota.filter((c) => Number(c.titulo) === titulo);
			if (r.alvos.length > 1) parar('Esta parcela tem a comissão dividida (por transação de cartão ou por baixa parcial): ajuste pelo valor de cada comissão ("Ajustar % / valor" no Mais ações).');
		} else if (ger.every((g) => Number(g.titulo) === 0)) {
			// Itens só da nota inteira: as parcelas recebem o novo total na proporção da base
			r.modo = 'nota';
			r.itens = agrupar(ger, { bruto: p.bruto });
			r.alvos = daNota;
		} else {
			r.modo = 'consulta';
			r.itens = agrupar(ger, { bruto: p.bruto });
			r.alvos = daNota.filter((c) => Number(c.codigo) === r.codigo);
			parar('Os itens desta nota estão registrados por outras parcelas, não por esta: aqui eles aparecem só para consulta. Ajuste pelo valor da comissão ("Ajustar % / valor" no Mais ações).');
		}
	} else {
		r.modo = 'nota';
		r.itens = agrupar(ger, { bruto: p.bruto });
		r.alvos = await comissoesDasNotas(t, [nota], vendedor, { travar });
	}
	if (!r.alvos.some((c) => Number(c.codigo) === r.codigo)) {
		r.alvos.unshift({ codigo: r.codigo, nota, titulo, base: Number(linha.base_efetiva ?? linha.base) || 0, comissao: Number(linha.comissao) || 0, paga: Number(linha.paga) || 0, ent_sai: linha.ent_sai, numero_nf: linha.numero_nf, serie: linha.serie });
	}
	// Parcelas da nota com itens só da nota inteira: as pagas ficam como estão e o total vai para as outras (decisão 4)
	r.todosAlvos = r.alvos;
	r.planos = r.itens.length ? await planoDasNotas(t, r) : new Map();
	const proporcional = (c) => (r.planos.get(Number(c.nota)) || {}).plano === 'proporcional';
	r.mantidas = r.alvos.filter((c) => Number(c.paga) === 1 && proporcional(c));
	const pagas = r.alvos.filter((c) => Number(c.paga) === 1 && !proporcional(c));
	const notasTodasPagas = [...r.planos.entries()].filter(([n, x]) => x.plano === 'proporcional'
		&& r.alvos.filter((c) => Number(c.nota) === n).every((c) => Number(c.paga) === 1));
	if (r.editavel && pagas.length) {
		parar(`O pagamento já foi gerado para ${pagas.length === 1 && Number(pagas[0].codigo) === r.codigo ? 'esta comissão' : `a(s) comissão(ões) ${pagas.map((c) => `${c.codigo} (${textoNota(c)})`).join(', ')}`}: estorne o pagamento antes de alterar os itens.`);
	} else if (r.editavel && notasTodasPagas.length) {
		const textos = notasTodasPagas.map(([n]) => textoNota(r.alvos.find((c) => Number(c.nota) === n)));
		parar(`O pagamento já foi gerado para todas as parcelas ${textos.length === 1 && notasTodasPagas[0][0] === nota ? 'desta nota' : `de ${textos.join(', ')}`}: não há parcela para receber a alteração. Estorne o pagamento antes de alterar os itens.`);
	}
	r.pagas = [...pagas, ...(r.editavel ? [] : r.mantidas)].map((c) => Number(c.codigo));
	if (r.editavel) r.alvos = r.alvos.filter((c) => Number(c.paga) !== 1);
	else r.mantidas = [];

	// Limites por aba (valores absolutos; a devolução fica positiva nos itens)
	const outros = r.itens.length ? await comissaoOutros(t, r, vendedor) : { P: 0, S: 0 };
	r.limites = {};
	for (const tipo of ['P', 'S']) {
		const base = r2(r.itens.filter((i) => i.tipo === tipo).reduce((s, i) => s + Math.abs(i.base), 0));
		r.limites[tipo] = { base, outros: outros[tipo], teto: r2(p.limitar ? Math.max(base - Math.abs(outros[tipo]), 0) : base) };
	}

	// Diferença entre a comissão a pagar de hoje e a soma dos itens (a gravação troca pela soma)
	const sinal = sinalNota(linha.ent_sai !== undefined ? linha.ent_sai : (r.todosAlvos.find((c) => Number(c.codigo) === r.codigo) || {}).ent_sai);
	r.sinal = sinal;
	const somaItens = r2(sinal * r.itens.reduce((s, i) => s + i.comissao, 0));
	const doEscopo = r.modo === 'titulo' || r.modo === 'consulta' ? r.todosAlvos.filter((c) => Number(c.codigo) === r.codigo)
		: r.todosAlvos.filter((c) => Number(c.nota) === nota);
	const atual = r2(doEscopo.reduce((s, c) => s + Number(c.comissao), 0));
	r.diferenca = r.itens.length && Math.abs(atual - somaItens) > 0.01 ? { comissao_atual: atual, soma_itens: somaItens } : null;
	return r;
}

/** Valida os valores pedidos ({ chave, comissao | percentual }) contra os limites; devolve { novos: Map(chave -> valor), erros }. */
function validar(analise, pedidos) {
	const erros = [];
	const porChave = new Map(analise.itens.map((i) => [i.chave, i]));
	const novos = new Map();
	(Array.isArray(pedidos) ? pedidos : []).forEach((x, n) => {
		const item = porChave.get(String(x && x.chave));
		if (!item) { erros.push(`Linha ${n + 1}: item não encontrado nesta comissão.`); return; }
		const nome = `${item.tipo_texto} ${item.item}${item.descricao ? ` (${item.descricao})` : ''}`;
		let valor = x.comissao === undefined || x.comissao === null || x.comissao === '' ? null : Number(x.comissao);
		if (valor === null && x.percentual !== undefined && x.percentual !== null && x.percentual !== '') {
			const perc = Number(x.percentual);
			if (!Number.isFinite(perc) || perc < 0 || perc > 100) { erros.push(`${nome}: o % deve ficar entre 0 e 100.`); return; }
			valor = r2(Math.abs(item.base) * perc / 100);
		}
		if (valor === null || !Number.isFinite(valor)) { erros.push(`${nome}: informe o % ou o valor da comissão.`); return; }
		if (valor < 0) { erros.push(`${nome}: a comissão não pode ser negativa (na devolução o sinal é aplicado na comissão a pagar).`); return; }
		if (valor > Math.abs(item.base) + TOL) { erros.push(`${nome}: a comissão (${b.moeda(valor)}) não pode passar da base do item (${b.moeda(Math.abs(item.base))}).`); return; }
		novos.set(item.chave, r2(valor));
	});
	for (const tipo of ['P', 'S']) {
		const itens = analise.itens.filter((i) => i.tipo === tipo);
		if (!itens.length) continue;
		const total = r2(itens.reduce((s, i) => s + (novos.has(i.chave) ? novos.get(i.chave) : Math.abs(i.comissao)), 0));
		const lim = analise.limites[tipo];
		if (total > lim.teto + TOL) {
			erros.push(analise.limitar && lim.outros
				? `${tipo === 'P' ? 'Produtos' : 'Serviços'}: o total de comissão (${b.moeda(total)}) passa do máximo disponível (${b.moeda(lim.teto)} = base ${b.moeda(lim.base)} menos ${b.moeda(lim.outros)} dos outros vendedores).`
				: `${tipo === 'P' ? 'Produtos' : 'Serviços'}: o total de comissão (${b.moeda(total)}) passa da base dos itens (${b.moeda(lim.teto)}).`);
		}
	}
	return { novos, erros };
}

/** Recalcula as comissões a pagar das notas pela soma dos itens (comis_ger), na mesma transação. Devolve os códigos alterados. */
async function recalcularComissoes(t, analise) {
	const alteradas = [];
	const planos = await planoDasNotas(t, analise);
	const gravar = async (c, base, comissao) => {
		const n = await b.executar(`UPDATE ${b.PRI()}.comis_pgto CP SET ${base === null ? '' : 'CP.BASE = :base, '}CP.COMISSAO = :comissao WHERE CP.CODIGO = :codigo AND NOT ${PAGA}`,
			{ codigo: Number(c.codigo), base: base === null ? 0 : r2(base), comissao: r2(comissao) }, t);
		if (!n && (Math.abs(Number(c.comissao) - comissao) > 0.001 || (base !== null && Math.abs(Number(c.base) - base) > 0.001))) {
			throw new ErroBaixa(409, `A comissão ${c.codigo} mudou ou teve o pagamento gerado enquanto os itens eram gravados. Nada foi gravado; abra de novo.`);
		}
		alteradas.push(Number(c.codigo));
	};
	for (const nota of analise.notas) {
		const alvos = analise.alvos.filter((c) => Number(c.nota) === nota);
		if (!alvos.length) continue;
		const sinal = nota === analise.nota ? analise.sinal : sinalNota(alvos[0].ent_sai);
		const { plano, ger: daNota } = planos.get(nota) || { plano: 'unica', ger: [] };
		const porTitulo = new Map(daNota.map((g) => [Number(g.titulo), g]));
		if (plano === 'titulo') {
			const g = porTitulo.get(analise.titulo) || { base: 0, comissao: 0 };
			await gravar(alvos.find((c) => Number(c.codigo) === analise.codigo), sinal * Number(g.base), sinal * Number(g.comissao));
		} else if (plano === 'unica') {
			const tot = daNota.reduce((s, g) => ({ base: s.base + Number(g.base), comissao: s.comissao + Number(g.comissao) }), { base: 0, comissao: 0 });
			await gravar(alvos[0], sinal * tot.base, sinal * tot.comissao);
		} else if (plano === 'por_titulo') {
			for (const c of alvos) { const g = porTitulo.get(Number(c.titulo)); await gravar(c, sinal * Number(g.base), sinal * Number(g.comissao)); }
		} else {
			// Itens da nota inteira: o novo total da nota, menos o já pago nas parcelas com pagamento gerado (que ficam
			// como estão), vai para as parcelas sem pagamento, na proporção da base de cada uma (a base fica como está)
			const total = r2(sinal * daNota.reduce((s, g) => s + Number(g.comissao), 0));
			const pago = r2((analise.mantidas || []).filter((c) => Number(c.nota) === nota).reduce((s, c) => s + Number(c.comissao), 0));
			const resto = r2(total - pago);
			if (resto * sinal < -TOL) {
				throw new ErroBaixa(422, `${textoNota(alvos[0])}: a nova comissão da nota (${b.moeda(Math.abs(total))}) fica menor que a já paga nas parcelas com pagamento gerado (${b.moeda(Math.abs(pago))}). Nada foi gravado; reduza menos ou estorne o pagamento.`);
			}
			const partes = proporcional(resto, alvos.map((c) => c.base));
			for (let i = 0; i < alvos.length; i++) await gravar(alvos[i], null, partes[i]);
		}
	}
	return alteradas;
}

/** Totais do vendedor na nota (vend_nf) e no pedido (vend_orca), como o gerador do desktop. */
async function atualizarTotais(t, analise, vendedor) {
	const soma = (tabela, chave) => `UPDATE ${b.PRI()}.${tabela.destino} D JOIN (SELECT ${chave} AS k,
			SUM(IF(TIPO = 'P' AND COMISSAO > 0, BASE, 0)) AS bp, SUM(IF(TIPO = 'P', COMISSAO, 0)) AS cp,
			SUM(IF(TIPO = 'S' AND COMISSAO > 0, BASE, 0)) AS bs, SUM(IF(TIPO = 'S', COMISSAO, 0)) AS cs
		FROM ${b.PRI()}.${tabela.origem} WHERE ${chave} IN (:lista) AND VEND = :vendedor GROUP BY ${chave}) X ON X.k = D.${tabela.k}
		SET D.BASE_PROD = ROUND(X.bp, 2), D.COMIS_PROD = ROUND(X.cp, 2), D.BASE_SERV = ROUND(X.bs, 2), D.COMIS_SERV = ROUND(X.cs, 2)
		WHERE D.VENDEDOR = :vendedor`;
	await b.executar(soma({ destino: 'vend_nf', origem: 'comis_ger', k: 'COD_NF' }, 'COD_NF'), { lista: analise.notas, vendedor }, t);
	if (analise.origem === 'pedido') await b.executar(soma({ destino: 'vend_orca', origem: 'comis_gerorca', k: 'ORCAMENTO' }, 'COD_PED'), { lista: analise.pedidos, vendedor }, t);
}

/**
 * Grava os itens (na transação `t`, com a análise feita com travar = true). `novos`: Map(chave -> comissão do item).
 * Devolve { alteradas: [códigos de comis_pgto], itens: [{ chave, antes, depois }] }.
 */
async function gravar(t, analise, novos) {
	const vendedor = analise.vendedor;
	const mudados = [];
	for (const item of analise.itens) {
		if (!novos.has(item.chave)) continue;
		// Edição manual: só a comissão (número). Recalcular pela regra (comissao_itens_regra.js): { comissao, base,
		// linhas: Map(código da linha -> { base, comissao }) } — a base também muda e cada linha recebe a do seu título.
		const novo = novos.get(item.chave);
		const valor = typeof novo === 'object' ? novo.comissao : novo;
		const base = typeof novo === 'object' && novo.base !== undefined && novo.base !== null ? r2(novo.base) : null;
		const porLinha = (typeof novo === 'object' && novo.linhas) || new Map();
		const mudaBase = base !== null && Math.abs(base - Math.abs(item.base)) >= 0.001;
		if (Math.abs(valor - Math.abs(item.comissao)) < 0.001 && !mudaBase) continue;
		const tabela = analise.origem === 'pedido' ? 'comis_gerorca' : 'comis_ger';
		const pesos = item.linhas.map((l) => l.base);
		const partes = proporcional(valor, pesos);
		const bases = base === null ? null : proporcional(base, pesos);
		for (let i = 0; i < item.linhas.length; i++) {
			const exata = porLinha.get(item.linhas[i].codigo);
			const c = exata ? exata.comissao : partes[i];
			if (base === null) await b.executar(`UPDATE ${b.PRI()}.${tabela} SET COMISSAO = :c WHERE CODIGO = :codigo`, { c, codigo: item.linhas[i].codigo }, t);
			else await b.executar(`UPDATE ${b.PRI()}.${tabela} SET BASE = :base, COMISSAO = :c WHERE CODIGO = :codigo`, { c, base: exata ? exata.base : bases[i], codigo: item.linhas[i].codigo }, t);
		}
		if (analise.origem === 'pedido') {
			// A cópia do item em cada nota do pedido recebe o novo valor (dividido entre as linhas da nota pela base)
			const copias = analise.copias.filter((c) => `${Number(c.pedido)}-${c.tipo}-${Number(c.item)}` === item.chave);
			for (const nota of [...new Set(copias.map((c) => Number(c.nota)))]) {
				const daNota = copias.filter((c) => Number(c.nota) === nota);
				const p = proporcional(valor, daNota.map((c) => c.base));
				const pb = base === null ? null : proporcional(base, daNota.map((c) => c.base));
				for (let i = 0; i < daNota.length; i++) {
					if (pb) await b.executar(`UPDATE ${b.PRI()}.comis_ger SET BASE = :base, COMISSAO = :c WHERE CODIGO = :codigo`, { c: p[i], base: pb[i], codigo: daNota[i].codigo }, t);
					else await b.executar(`UPDATE ${b.PRI()}.comis_ger SET COMISSAO = :c WHERE CODIGO = :codigo`, { c: p[i], codigo: daNota[i].codigo }, t);
				}
			}
		}
		mudados.push({ chave: item.chave, item, antes: r2(Math.abs(item.comissao)), depois: valor, base_antes: r2(Math.abs(item.base)), base_depois: base === null ? r2(Math.abs(item.base)) : base });
	}
	const alteradas = await recalcularComissoes(t, analise);
	await atualizarTotais(t, analise, vendedor);
	return { alteradas, itens: mudados };
}

module.exports = { analisar, validar, gravar, proporcional, agrupar, parametros, textoNota, planoDasNotas, TIPOS, r2 };
