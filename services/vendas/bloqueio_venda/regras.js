const b = require('../../financeiro/baixa/banco');
const { CAMPOS, MOMENTOS } = require('./campos');

/*
 * Parâmetros de bloqueio de vendas: funções puras (sem banco). Converte a linha de bloq_venda para a tela e confere e
 * normaliza o que a tela manda. Como no desktop (cbx*BloqClick): o bloqueio numa etapa liga também a mensagem.
 */

const erro = (status, mensagem, detalhes) => new b.ErroBaixa(status, mensagem, detalhes);
const sn = (v) => (v === true || v === 'S' || v === 1 || v === '1' ? 'S' : 'N');
function numero(v) {
	if (typeof v === 'number') return Number.isFinite(v) ? v : NaN;
	const s = String(v ?? '').trim();
	if (!s) return 0;
	const n = Number(s.includes(',') ? s.replace(/\./g, '').replace(',', '.') : s);
	return Number.isFinite(n) ? n : NaN;
}
const arredonda = (v, casas) => Math.round(v * 10 ** casas) / 10 ** casas;
const ROTULO_LIMPO = (c) => c.rotulo.replace(/ \((dias|R\$|%)\)$/, '');

/** Linha gravada (ou null, banco sem a linha) → { campos: { chave: valor }, momentos: { etapa: { mensagem, bloqueio } } }. */
function paraTela(linha) {
	const l = linha || {};
	const campos = Object.fromEntries(CAMPOS.map((c) => {
		const v = l[c.coluna];
		if (c.tipo === 'sn') return [c.chave, v === 'S' ? 'S' : 'N'];
		// Negativo (lixo de estouro no desktop: há banco com -1530494976 dias) não confere nada, como o 0
		const n = Math.max(Number(v) || 0, 0);
		return [c.chave, c.tipo === 'dias' ? Math.trunc(n) : arredonda(n, c.casas || 2)];
	}));
	const momentos = Object.fromEntries(MOMENTOS.map((m) => [m.chave, { mensagem: l[m.mensagem] === 'S' ? 'S' : 'N', bloqueio: l[m.bloqueio] === 'S' ? 'S' : 'N' }]));
	return { campos, momentos };
}

/**
 * Corpo da tela → colunas de bloq_venda. `colunas` = Set das colunas que o banco tem (as opcionais que faltam ficam
 * de fora). Lança ErroBaixa(422) com todos os problemas.
 */
function normalizar(d, colunas = null) {
	const p = [];
	const campos = (d && d.campos) || {};
	const momentos = (d && d.momentos) || {};
	const tem = (coluna) => !colunas || colunas.has(coluna);
	const saida = {};
	for (const c of CAMPOS) {
		if (!tem(c.coluna)) continue;
		const v = campos[c.chave];
		if (c.tipo === 'sn') { saida[c.coluna] = sn(v); continue; }
		const n = numero(v);
		if (!Number.isFinite(n) || n < 0 || n > c.max || (c.tipo === 'dias' && !Number.isInteger(n))) {
			const faixa = c.tipo === 'dias' ? `um número inteiro de dias, de 0 a ${c.max.toLocaleString('pt-BR')}` : `de 0 a ${c.max.toLocaleString('pt-BR')}${c.tipo === 'moeda' ? '' : '%'}`;
			p.push(`${ROTULO_LIMPO(c)}: informe ${faixa} (0 = não confere).`);
			continue;
		}
		saida[c.coluna] = c.tipo === 'dias' ? n : arredonda(n, c.casas || 2);
	}
	for (const m of MOMENTOS) {
		const v = momentos[m.chave] || {};
		const bloqueio = sn(v.bloqueio);
		saida[m.bloqueio] = bloqueio;
		saida[m.mensagem] = bloqueio === 'S' ? 'S' : sn(v.mensagem);
	}
	if (p.length) throw erro(422, p.join(' '), p);
	return saida;
}

module.exports = { erro, paraTela, normalizar };
