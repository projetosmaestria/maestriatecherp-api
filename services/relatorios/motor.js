const { montar } = require('./consulta');
const { ErroRelatorio } = require('./definicao');
const graficos = require('./grafico');

/*
 * Resultado de um relatório do gerador, pronto para a tela e para a exportação.
 *
 *   colunas   [{ campo, rotulo, tipo }]                     das linhas detalhadas
 *   grupos    [{ campo, rotulo, tipo, intervalo }]
 *   totais    [{ campo, funcao, rotulo, tipo }]
 *   linhas    detalhe: [{ valores: [...], grupos: [chaves] }]
 *   subtotais [{ nivel, chaves, textos, totais, quantidade }]  na ordem de leitura: o grupo e depois os de dentro
 *   geral     { totais, quantidade }
 *   grafico   os pontos do gráfico (grafico.js) ou null
 *   parcial   true quando a prévia não traz tudo
 */

const LIMITE_PREVIA = 200;
const LIMITE_ARQUIVO = 50000;
const NUMERICOS = ['numero', 'quantidade', 'moeda', 'percentual'];
const PREFIXO_FUNCAO = { soma: '', media: 'Média de ', minimo: 'Menor ', maximo: 'Maior ' };

const numero = (v) => (v === null || v === undefined ? null : Number(v));
const minuscula = (t) => t.charAt(0).toLowerCase() + t.slice(1);

function rotuloTotal(t, campos) {
	if (t.funcao === 'contagem') return 'Quantidade';
	const r = campos[t.campo].rotulo;
	if (t.funcao === 'distintos') return campos[t.campo].distintos;
	if (t.funcao === 'razao') return r;
	return t.funcao === 'soma' ? r : PREFIXO_FUNCAO[t.funcao] + minuscula(r);
}

function textoGrupo(valor, g, campo) {
	if (valor === null || valor === undefined || valor === '') return campo.vazio || `Sem ${minuscula(campo.rotulo)}`;
	const v = String(valor);
	if (campo.tipo === 'sn') return v === 'S' ? 'Sim' : 'Não';
	if (g.intervalo === 'trimestre') { const [ano, t] = v.split('-'); return `${t}º trimestre de ${ano}`; }
	if (g.intervalo) return v.split('-').reverse().join('/');
	return v;
}

/** Ordena os subtotais dentro do grupo de cima e devolve a lista na ordem de leitura. */
function organizar(niveis, grupos, campos) {
	const porPai = niveis.map(() => new Map());
	niveis.forEach((itens, i) => itens.forEach((s) => {
		const pai = JSON.stringify(s.chaves.slice(0, i));
		if (!porPai[i].has(pai)) porPai[i].set(pai, []);
		porPai[i].get(pai).push(s);
	}));
	const comparar = (g, campo, i) => (a, b) => {
		const sentido = g.direcao === 'desc' ? -1 : 1;
		if (g.ordem === 'total') {
			const d = (a.totais[g.total] ?? -Infinity) - (b.totais[g.total] ?? -Infinity);
			if (d) return d * sentido;
			return a.textos[i].localeCompare(b.textos[i], 'pt-BR');
		}
		const [x, y] = [a.chaves[i], b.chaves[i]];
		if ((x === null) !== (y === null)) return x === null ? 1 : -1; // sem valor fica no fim
		if (campo.tipo === 'data' || campo.ordenaPelaChave) return String(x).localeCompare(String(y)) * sentido;
		if (NUMERICOS.includes(campo.tipo)) return (Number(x) - Number(y)) * sentido;
		return (a.textos[i].localeCompare(b.textos[i], 'pt-BR', { numeric: true }) || String(x).localeCompare(String(y), 'pt-BR', { numeric: true })) * sentido;
	};
	const saida = [];
	const descer = (i, chavesPai) => {
		const itens = porPai[i] && porPai[i].get(JSON.stringify(chavesPai));
		if (!itens) return;
		itens.sort(comparar(grupos[i], campos[grupos[i].campo], i));
		for (const s of itens) { saida.push(s); descer(i + 1, s.chaves); }
	};
	descer(0, []);
	return saida;
}

async function gerar(validado, fonte, onde, consultar, { arquivo = false } = {}) {
	const { definicao, detalhe, periodo } = validado;
	const campos = fonte.campos();
	const { grupos, totais, colunas } = definicao;
	const sql = montar(validado, fonte, onde);
	const lerTotais = (l) => totais.map((_, i) => numero(l[`t${i}`]));

	const [g] = await consultar(sql.nivel(0));
	const geral = { totais: lerTotais(g), quantidade: Number(g.n) };
	const limite = arquivo ? LIMITE_ARQUIVO : LIMITE_PREVIA;
	const grande = () => new ErroRelatorio(`O relatório passa de ${LIMITE_ARQUIVO.toLocaleString('pt-BR')} linhas. Reduza o período ou use mais filtros.`);
	if (arquivo && detalhe && geral.quantidade > LIMITE_ARQUIVO) throw grande();

	const niveis = [];
	for (let n = 1; n <= grupos.length; n++) {
		const itens = await consultar(sql.nivel(n, LIMITE_ARQUIVO + 1));
		if (itens.length > LIMITE_ARQUIVO) throw grande();
		niveis.push(itens.map((l) => {
			const usados = grupos.slice(0, n);
			return {
				nivel: n, chaves: usados.map((_, i) => l[`g${i}k`]),
				textos: usados.map((x, i) => textoGrupo(l[`g${i}t`], x, campos[x.campo])), totais: lerTotais(l), quantidade: Number(l.n),
			};
		}));
	}
	let subtotais = organizar(niveis, grupos, campos);
	const tipoTotal = (t) => (['contagem', 'distintos'].includes(t.funcao) ? 'numero' : campos[t.campo].tipo);
	const grafico = graficos.dados(definicao.grafico, {
		grupos, totais, campos, primeiroNivel: subtotais.filter((s) => s.nivel === 1), rotulo: (t) => rotuloTotal(t, campos), tipoValor: tipoTotal,
		texto: (chave, g) => textoGrupo(chave, g, campos[g.campo]),
	});
	let parcial = false;

	let linhas = [];
	if (detalhe) {
		linhas = (await consultar(sql.linhas(limite))).map((l) => ({
			valores: colunas.map((c, i) => (NUMERICOS.includes(campos[c].tipo) ? numero(l[`c${i}`]) : l[`c${i}`])),
			grupos: grupos.map((_, i) => l[`g${i}k`]),
		}));
		parcial = linhas.length < geral.quantidade;
		// Com as linhas, os grupos seguem a ordem em que elas vieram do banco (a do servidor e a do Node diferem em
		// pontuação e acentos); na prévia, ficam só os grupos das linhas mostradas
		const porChave = new Map(subtotais.map((s) => [JSON.stringify(s.chaves), s]));
		const vistos = new Set(linhas.flatMap((l) => l.grupos.map((_, i) => JSON.stringify(l.grupos.slice(0, i + 1)))));
		subtotais = [...vistos].map((k) => porChave.get(k)).filter(Boolean);
	} else if (subtotais.length > limite) {
		subtotais = subtotais.slice(0, limite);
		parcial = true;
	}

	return {
		fonte: fonte.chave, periodo: periodo && { data: fonte.datas[periodo.data].rotulo, inicio: periodo.inicio, fim: periodo.fim },
		colunas: colunas.map((c) => ({ campo: c, rotulo: campos[c].rotulo, tipo: campos[c].tipo })),
		grupos: grupos.map((x) => ({ campo: x.campo, rotulo: campos[x.campo].rotulo, tipo: campos[x.campo].tipo, intervalo: x.intervalo || null })),
		totais: totais.map((t) => ({ campo: t.campo || null, funcao: t.funcao, rotulo: rotuloTotal(t, campos), tipo: tipoTotal(t) })),
		detalhe, linhas, subtotais, geral, grafico, parcial,
	};
}

module.exports = { rotuloTotal, gerar, organizar, textoGrupo, LIMITE_PREVIA, LIMITE_ARQUIVO };
