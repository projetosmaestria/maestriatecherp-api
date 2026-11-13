const { compilar, ErroFiltro } = require('./filtro_avancado');

/*
 * Filtro avançado aplicado em memória, para as listagens calculadas na API (ex.: Compras > Necessidade de compra,
 * em que falta, consumo e cobertura só existem depois da conta). Mesmas regras de utils/filtro_avancado.js: a
 * definição é validada por compilar() (campo do catálogo, operador do tipo, valor, permissão) e cada condição é
 * avaliada sobre o registro com o `valor(registro)` do campo no catálogo. Nada do que vem da tela vira código.
 *
 *   const filtro = avaliador(definicao, catalogo, { permitido });   // lança ErroFiltro (422) se inválida
 *   lista.filter(filtro)
 *
 * Catálogo: o mesmo formato do filtro avançado, com `valor: (registro) => valor` em cada campo (o `sql` só serve para
 * a validação de compilar() e pode ser um texto qualquer). Texto compara sem diferenciar maiúsculas, minúsculas e
 * acentos (como a colação do MySQL); lista compara números (ou texto com valorTexto); data em AAAA-MM-DD.
 */

const semAcento = (t) => String(t ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();
const numeroValido = (v) => {
	if (v === null || v === undefined || v === '') return null;
	const t = String(v).trim();
	const n = typeof v === 'number' ? v : Number(t.includes(',') ? t.replace(/\./g, '').replace(',', '.') : t);
	return Number.isFinite(n) ? n : null;
};
const hojeIso = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'America/Sao_Paulo' });
const somarDias = (iso, dias) => {
	const d = new Date(`${iso}T12:00:00Z`);
	d.setUTCDate(d.getUTCDate() + dias);
	return d.toISOString().slice(0, 10);
};
const dataDe = (v) => {
	const t = String(v ?? '').slice(0, 10);
	return /^\d{4}-\d{2}-\d{2}$/.test(t) && t > '1900-01-01' ? t : null;
};

function avaliador(definicao, catalogo, { permitido = () => true } = {}) {
	compilar(definicao, catalogo, { permitido }); // valida (lança ErroFiltro)
	const def = typeof definicao === 'string' ? JSON.parse(definicao) : definicao;

	function grupo(g) {
		const itens = (Array.isArray(g.itens) ? g.itens : []).map((i) => (i && Array.isArray(i.itens) ? grupo(i) : condicao(i))).filter(Boolean);
		if (!itens.length) return null;
		return g.op === 'OU' ? (r) => itens.some((f) => f(r)) : (r) => itens.every((f) => f(r));
	}

	function condicao(c) {
		if (!c || typeof c !== 'object') return null;
		const campo = catalogo[c.campo];
		if (typeof campo.valor !== 'function') throw new ErroFiltro(`O campo "${campo.rotulo}" não pode ser usado nesta tela.`);
		const ler = (r) => campo.valor(r, c.parametro);
		const especial = campo.especiais && campo.especiais[c.operador];
		if (especial) {
			if (typeof especial.valor !== 'function') throw new ErroFiltro(`Operador inválido para "${campo.rotulo}".`);
			return (r) => !!especial.valor(r);
		}
		const op = c.operador;
		const v = c.valor;
		if (op === 'sim') return (r) => ler(r) === 'S';
		if (op === 'nao') return (r) => ler(r) !== 'S';
		if (op === 'vazio' || op === 'preenchido') {
			const vazio = (r) => {
				const x = ler(r);
				if (campo.tipo === 'data') return !dataDe(x);
				if (campo.tipo === 'texto') return !String(x ?? '').trim();
				return x === null || x === undefined || x === '' || Number(x) === 0;
			};
			return op === 'vazio' ? vazio : (r) => !vazio(r);
		}
		if (campo.tipo === 'texto') {
			const t = semAcento(Array.isArray(v) ? v[0] : v).slice(0, 100);
			const txt = (r) => semAcento(ler(r));
			return {
				contem: (r) => txt(r).includes(t), nao_contem: (r) => !txt(r).includes(t), comeca: (r) => txt(r).startsWith(t),
				termina: (r) => txt(r).endsWith(t), igual: (r) => txt(r) === t, diferente: (r) => txt(r) !== t,
			}[op];
		}
		if (campo.tipo === 'numero') {
			const x = (r) => numeroValido(ler(r)) ?? 0;
			if (op === 'entre') {
				const [a, b] = v.map(numeroValido);
				const [min, max] = [Math.min(a, b), Math.max(a, b)];
				return (r) => { const y = numeroValido(ler(r)); return y !== null && y >= min && y <= max; };
			}
			const n = numeroValido(Array.isArray(v) ? v[0] : v);
			return {
				igual: (r) => x(r) === n, diferente: (r) => x(r) !== n, maior: (r) => x(r) > n, maior_igual: (r) => x(r) >= n,
				menor: (r) => x(r) < n, menor_igual: (r) => x(r) <= n,
			}[op];
		}
		if (campo.tipo === 'data') {
			const x = (r) => dataDe(ler(r));
			if (op === 'ultimos_dias') { const limite = somarDias(hojeIso(), -parseInt(Array.isArray(v) ? v[0] : v, 10)); return (r) => !!x(r) && x(r) >= limite; }
			if (op === 'mais_de_dias') { const limite = somarDias(hojeIso(), -parseInt(Array.isArray(v) ? v[0] : v, 10)); return (r) => !!x(r) && x(r) < limite; }
			if (op === 'entre') { const [a, b] = [...v].sort(); return (r) => !!x(r) && x(r) >= a && x(r) <= b; }
			const d = Array.isArray(v) ? v[0] : v;
			return { igual: (r) => x(r) === d, antes: (r) => !!x(r) && x(r) < d, depois: (r) => !!x(r) && x(r) > d }[op];
		}
		if (campo.tipo === 'lista') {
			const lista = (Array.isArray(v) ? v : [v]).map((y) => String(y).trim()).filter((y) => y !== '');
			const valores = new Set(campo.valorTexto ? lista.map((y) => y.slice(0, 40)) : lista.map((y) => parseInt(y, 10)).filter(Number.isFinite));
			const em = (r) => {
				const x = ler(r);
				const xs = Array.isArray(x) ? x : [x];
				return xs.some((y) => valores.has(campo.valorTexto ? String(y ?? '') : Number(y)));
			};
			return op === 'em' ? em : (r) => !em(r);
		}
		throw new ErroFiltro(`Operador inválido para "${campo.rotulo}".`);
	}

	return grupo(def || {}) || (() => true);
}

module.exports = { avaliador };
