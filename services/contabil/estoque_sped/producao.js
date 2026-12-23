/*
 * Bloco K com a produção: contas sem banco (docs/sped_fiscal/bloco_k.md, "Produção").
 *
 * Cada ordem de produção (e cada produto de um lote de montagem) com movimento no mês vira um K230, com a quantidade que
 * entrou de fato no estoque, e o consumo por dia e produto vira o K235. Início = o da ordem ou o primeiro movimento, o que
 * vier antes; conclusão = o término ou o último movimento, o que vier depois, só quando a ordem está encerrada até o fim do
 * mês. Quem não atende às regras do arquivo fica de fora com o motivo, para a tela mostrar.
 */
const { n } = require('./regras');

const r6 = (v) => { const x = Math.round((n(v) + Math.sign(n(v)) * 1e-9) * 1e6) / 1e6; return x === 0 ? 0 : x; };
const LEIAUTES_PRODUCAO = ['SIMPLIFICADO', 'COMPLETO'];
const PRODUZIDOS = ['03', '04']; // K230
const MOVIMENTADOS = ['00', '01', '02', '03', '04', '05', '10']; // K235 e K220: o intermediário (06) não é escriturado
const MOTIVOS = {
	TIPO_DO_PRODUTO: 'O produto não é acabado nem em processo',
	SEM_ENTRADA: 'Encerrada sem entrada do produto no estoque',
	SEM_CONSUMO: 'Sem consumo de componentes',
};
const menor = (datas) => datas.filter(Boolean).sort()[0] || null;
const maior = (datas) => datas.filter(Boolean).sort().pop() || null;
const somar = (lista) => r6(lista.reduce((t, m) => t + n(m.quantidade), 0));

/**
 * Uma ordem. o = { origem, documento, produto, inicio, termino, encerrada, movimentos: [{ tipo, produto, data, quantidade
 * (+ entrada, − saída) }] até o fim do mês }. Devolve null se não há o que informar no mês.
 */
function montarOrdem(o, { tipos, ini, fim, leiaute }) {
	const entradas = o.movimentos.filter((m) => m.tipo === 'P' && m.produto === o.produto);
	const saidas = o.movimentos.filter((m) => m.tipo !== 'P');
	const datas = [...entradas, ...saidas].map((m) => m.data);
	const inicio = menor([o.inicio, ...datas]);
	const conclusao = o.encerrada ? maior([o.termino, ...datas]) : null;
	const concluida = !!conclusao && conclusao <= fim;
	if (!inicio || inicio > fim || (conclusao && conclusao < ini)) return null;

	const quantidade = somar(entradas.filter((m) => m.data >= ini));
	const porDia = new Map();
	for (const m of saidas) {
		if (m.data < ini || m.produto === o.produto || !MOVIMENTADOS.includes(tipos.get(m.produto))) continue;
		const k = `${m.data}|${m.produto}`;
		if (!porDia.has(k)) porDia.set(k, { data: m.data, produto: m.produto, tipo_item: tipos.get(m.produto), quantidade: 0 });
		porDia.get(k).quantidade -= m.quantidade;
	}
	const consumos = [...porDia.values()].map((c) => ({ ...c, quantidade: r6(c.quantidade) })).filter((c) => c.quantidade > 0)
		.sort((a, b) => a.data.localeCompare(b.data) || a.produto - b.produto);

	const tipo = tipos.get(o.produto) || '';
	const completo = leiaute === 'COMPLETO';
	let motivo = null;
	if (!PRODUZIDOS.includes(tipo)) motivo = 'TIPO_DO_PRODUTO';
	else if (concluida && somar(entradas) <= 0) motivo = 'SEM_ENTRADA';
	else if (completo && inicio >= ini && !consumos.length && quantidade > 0) motivo = 'SEM_CONSUMO'; // o K235 é obrigatório na ordem iniciada no mês
	// Nada produzido no mês: o simplificado dispensa; no completo só interessa se houve consumo ou se a ordem terminou
	if (quantidade <= 0 && motivo !== 'SEM_ENTRADA' && (!completo || (!consumos.length && !concluida))) return null;
	return { origem: o.origem, documento: String(o.documento), produto: o.produto, tipo_item: tipo, inicio, fim: concluida ? conclusao : null, quantidade: Math.max(0, quantidade), motivo, consumos };
}

/**
 * Lote de montagem → uma "ordem" por produto montado. O consumo do SAX Web leva o item no número (item × 1000 + sequência);
 * o do desktop não: só dá para ligar quando o lote tem um produto só. O que sobra é contado em semItem.
 */
function separarLote(lote) {
	const produtoDoItem = new Map(lote.movimentos.filter((m) => m.tipo === 'P').map((m) => [m.item, m.produto]));
	const produtos = [...new Set(produtoDoItem.values())];
	const doConsumo = (m) => (m.item >= 1000 && produtoDoItem.get(Math.floor(m.item / 1000))) || (produtos.length === 1 ? produtos[0] : null);
	const consumos = lote.movimentos.filter((m) => m.tipo !== 'P').map((m) => ({ ...m, montado: doConsumo(m) }));
	return {
		semItem: consumos.filter((m) => !m.montado).length,
		ordens: produtos.map((produto) => ({
			origem: 'MONTAGEM', documento: `LM${lote.codigo}`, produto, inicio: null, termino: lote.termino, encerrada: lote.encerrada,
			movimentos: [...lote.movimentos.filter((m) => m.tipo === 'P' && m.produto === produto), ...consumos.filter((m) => m.montado === produto)],
		})),
	};
}

/** { producoes, avisos } do mês. ordens e lotes vêm de leitura.lerProducao; contagens são o que ela deixou de fora. */
function montarProducao({ ordens, lotes, contagens = {}, tipos, ini, fim, leiaute }) {
	const separados = lotes.map(separarLote);
	const todas = [...ordens.map((o) => ({ ...o, origem: 'ORDEM', documento: o.codigo })), ...separados.flatMap((s) => s.ordens)];
	const producoes = todas.map((o) => montarOrdem(o, { tipos, ini, fim, leiaute })).filter(Boolean);
	const avisos = [];
	const fora = (motivo) => producoes.filter((p) => p.motivo === motivo).length;
	const avisar = (total, texto) => { if (total) avisos.push(`${total.toLocaleString('pt-BR')} ${texto}`); };
	avisar(fora('SEM_ENTRADA'), 'ordem(ns) encerrada(s) sem entrada do produto no estoque ficaram de fora do arquivo.');
	avisar(fora('SEM_CONSUMO'), 'ordem(ns) sem consumo de componentes ficaram de fora: o leiaute completo exige o consumo.');
	avisar(fora('TIPO_DO_PRODUTO'), 'ordem(ns) ficaram de fora porque o produto não é acabado nem em processo. Se for o caso, informe o "Tipo no SPED" no cadastro do produto e apure de novo.');
	const noMes = (m) => m.data >= ini;
	avisar(ordens.reduce((t, o) => t + o.movimentos.filter((m) => m.tipo === 'P' && m.produto !== o.produto && noMes(m)).length, 0), 'entrada(s) de retalho ou subproduto de ordens não são informadas como produção, como manda o Guia do SPED.');
	avisar(ordens.reduce((t, o) => t + o.movimentos.filter((m) => m.tipo !== 'P' && m.produto === o.produto && noMes(m)).length, 0), 'consumo(s) do próprio produto da ordem não vão no arquivo.');
	const semTipo = new Set(todas.flatMap((o) => o.movimentos.filter((m) => m.tipo !== 'P' && m.produto !== o.produto && noMes(m) && !MOVIMENTADOS.includes(tipos.get(m.produto))).map((m) => m.produto)));
	avisar(semTipo.size, 'componente(s) consumido(s) não vão no arquivo pelo tipo do produto (uso e consumo, máquina ou ferramenta, produto intermediário, serviço...). Se for o caso, informe o "Tipo no SPED" no cadastro do produto e apure de novo.');
	avisar(separados.reduce((t, s) => t + s.semItem, 0), 'componente(s) de lote de montagem com mais de um produto, feito no MaestriaTech desktop, não puderam ser ligados ao produto montado.');
	avisar(n(contagens.semOrdem), 'movimento(s) de produção apontam para ordem que não existe mais e ficaram de fora.');
	avisar(n(contagens.outraEmpresa), 'movimento(s) de ordens desta empresa foram feitos em setor de outra empresa, ou que não existe mais, e ficaram de fora.');
	return { producoes, avisos };
}

module.exports = { r6, LEIAUTES_PRODUCAO, PRODUZIDOS, MOVIMENTADOS, MOTIVOS, montarOrdem, separarLote, montarProducao };
