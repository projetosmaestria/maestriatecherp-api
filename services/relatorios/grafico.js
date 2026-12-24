/*
 * Dados do gráfico de um relatório: um ponto por grupo do primeiro nível, no total escolhido. Sai dos subtotais completos,
 * antes do corte da prévia, para o gráfico valer o relatório inteiro.
 *
 *   { tipo, rotulo, tipo_valor, grupo, pontos: [{ texto, valor, outros? }], nota }
 *
 * Com grupos demais, ficam os maiores na ordem do relatório e o resto vira "Outros" (só em soma e quantidade: média, maior
 * ou "sem repetir" não se somam). Datas ficam em ordem, com zero nos dias ou meses sem registro, e, sem caber, valem as mais
 * recentes.
 */

const TIPOS = { colunas: 'Colunas', barras: 'Barras', linha: 'Linha', pizza: 'Pizza' };
const MAXIMO = { colunas: 20, barras: 20, linha: 20, pizza: 6 };
const MAXIMO_DATAS = 92;
const SOMAVEIS = ['soma', 'contagem'];

const n = (v) => Number(v).toLocaleString('pt-BR');

/** A data seguinte no intervalo do grupo, no formato da chave: 2026-12-24, 2026-12, 2026-4 (trimestre) ou 2026. */
function seguinte(chave, intervalo) {
	const [a, b, d] = String(chave).split('-').map(Number);
	const dois = (v) => String(v).padStart(2, '0');
	if (intervalo === 'dia') return new Date(Date.UTC(a, b - 1, d + 1)).toISOString().slice(0, 10);
	if (intervalo === 'mes') return b === 12 ? `${a + 1}-01` : `${a}-${dois(b + 1)}`;
	if (intervalo === 'trimestre') return b === 4 ? `${a + 1}-1` : `${a}-${b + 1}`;
	return String(a + 1);
}

/** Inclui, com zero, as datas sem registro entre a primeira e a última. O período vai até 24 meses; o limite só evita laço sem fim. */
function preencher(pontos, grupo, texto) {
	const comData = pontos.filter((p) => !p.semData);
	if (comData.length < 2) return pontos;
	const porChave = new Map(comData.map((p) => [String(p.chave), p]));
	const chaves = [...porChave.keys()].sort();
	const ultima = chaves[chaves.length - 1];
	const saida = [];
	for (let c = chaves[0], i = 0; i < 1000; c = seguinte(c, grupo.intervalo), i++) {
		saida.push(porChave.get(c) || { texto: texto(c, grupo), valor: 0, chave: c });
		porChave.delete(c);
		if (c === ultima) break;
	}
	if (porChave.size) return pontos; // datas fora do esperado (ex.: ano 0206): melhor mostrar como vieram
	if (grupo.direcao === 'desc') saida.reverse();
	return [...saida, ...pontos.filter((p) => p.semData)];
}

function dados(grafico, { grupos, totais, primeiroNivel, campos, rotulo, tipoValor, texto }) {
	if (!grafico || !grupos.length) return null;
	const indice = totais.findIndex((t) => t.funcao === grafico.funcao && (t.campo || null) === (grafico.campo || null));
	if (indice < 0) return null;
	const campo = campos[grupos[0].campo];
	const notas = [];
	let pontos = primeiroNivel.map((s) => ({ texto: s.textos[0], valor: s.totais[indice], semData: campo.tipo === 'data' && !s.chaves[0], chave: s.chaves[0] }))
		.filter((p) => p.valor !== null && p.valor !== undefined);

	if (grafico.tipo === 'pizza') {
		const negativos = pontos.filter((p) => p.valor < 0).length;
		pontos = pontos.filter((p) => p.valor > 0);
		if (negativos) notas.push(`${n(negativos)} ${negativos === 1 ? 'grupo com valor negativo não aparece' : 'grupos com valor negativo não aparecem'} no gráfico`);
	}

	const data = campo.tipo === 'data' && grafico.tipo !== 'pizza';
	if (data && grupos[0].ordem !== 'total' && SOMAVEIS.includes(grafico.funcao)) pontos = preencher(pontos, grupos[0], texto);
	const maximo = data ? MAXIMO_DATAS : MAXIMO[grafico.tipo];
	if (pontos.length > maximo && data) {
		const recentes = new Set([...pontos].filter((p) => !p.semData).sort((a, b) => String(b.chave).localeCompare(String(a.chave))).slice(0, maximo));
		pontos = pontos.filter((p) => recentes.has(p));
		notas.push(`O gráfico mostra as ${n(maximo)} datas mais recentes`);
	} else if (pontos.length > maximo) {
		const somavel = SOMAVEIS.includes(grafico.funcao);
		const quantos = somavel ? maximo - 1 : maximo;
		const maiores = new Set([...pontos].sort((a, b) => b.valor - a.valor).slice(0, quantos));
		const resto = pontos.filter((p) => !maiores.has(p));
		pontos = pontos.filter((p) => maiores.has(p));
		if (somavel) pontos.push({ texto: `Outros (${n(resto.length)})`, valor: Math.round(resto.reduce((s, p) => s + p.valor, 0) * 1e4) / 1e4, outros: true });
		else notas.push(`O gráfico mostra os ${n(quantos)} maiores`);
	}
	return {
		tipo: grafico.tipo, rotulo: rotulo(totais[indice]), tipo_valor: tipoValor(totais[indice]), grupo: campo.rotulo,
		pontos: pontos.map((p) => ({ texto: p.texto, valor: p.valor, ...(p.outros ? { outros: true } : {}) })), nota: notas.join('. '),
	};
}

module.exports = { dados, TIPOS, SOMAVEIS };
