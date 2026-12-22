const { cent, reais } = require('./shp_ordem_calculo');

/*
 * Shopping > Ordens de chamada de capital: o cálculo, sem banco (SAX desktop: SHOPPING/FuncoesShopping.pas,
 * ChamadaCapitalPrevia e ChamadaCapitalDefinitivo). Decisões em docs/shopping/README.md. Contas em centavos inteiros.
 *
 * Como o desktop:
 *   - valor do box = valor da ordem x coeficiente de chamada de capital, com 2 casas;
 *   - um proprietário leva o valor inteiro; vários dividem pela quota e o último fica com o resto;
 *   - a diferença entre a ordem e a soma vai inteira para o cliente dos parâmetros do sistema, numa linha dele;
 *   - um título por proprietário (opção do cadastro do fornecedor) ou por box dele, com o documento CAP<ordem>/<cliente>[/<box>].
 * Diferente do desktop:
 *   - os coeficientes dos boxes ativos precisam somar 1 (o desktop arredonda a soma para inteiro antes de conferir);
 *   - box sem proprietário e proprietário sem cliente ou com o endereço incompleto são pendências, todas listadas de uma vez;
 *   - sem o cliente da diferença na ordem, a diferença aparece e impede o definitivo;
 *   - documento repetido (dois proprietários com o mesmo cliente) ganha sufixo.
 */

const COEFICIENTES = 7;
const soma = (lista, f) => lista.reduce((t, x) => t + f(x), 0);
const somaCoeficientes = (boxes) => Number(soma(boxes, (b) => Number(b.coeficiente) || 0).toFixed(COEFICIENTES));
const pad = (n, casas) => String(n).padStart(casas, '0');
const fmt = (v) => (Number(v) || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/**
 * Prévia da ordem.
 * @param {object} p
 * @param {number} p.valor valor da ordem
 * @param {number} p.clienteDiferenca cliente que recebe a diferença de centavos (0 = nenhum)
 * @param {Array} p.boxes boxes ativos: { box, nome, coeficiente, socios: [{ codigo, nome, quota, cliente, agrupar, falta: [campos do endereço] }] }
 * @returns {{ linhas, soma_coeficientes, diferenca, ajuste, total_calculado, pendencias, avisos }} valores em reais; `ajuste`:
 *   o que foi para o cliente da diferença; `diferenca`: o que sobrou sem dono. Pendências impedem o definitivo; avisos não.
 */
function calcularPrevia({ valor, clienteDiferenca = 0, boxes }) {
	const linhas = [];
	const pendencias = [];
	const avisos = [];
	const semDados = new Set();
	let semDono = 0;
	const coeficientes = somaCoeficientes(boxes);
	if (coeficientes !== 1) pendencias.push({ tipo: 'coeficiente', soma: coeficientes });

	for (const b of boxes) {
		if (!(Number(b.coeficiente) > 0)) continue;
		const total = cent((Number(valor) || 0) * Number(b.coeficiente));
		if (!total) continue;
		const socios = b.socios || [];
		if (!socios.length) {
			semDono += total;
			pendencias.push({ tipo: 'sem_dono', box: b.box, nome: b.nome, valor: reais(total) });
			continue;
		}
		const quotas = Number(soma(socios, (s) => Number(s.quota) || 0).toFixed(2));
		if (Math.abs(quotas - 100) > 0.001) avisos.push({ tipo: 'quota', box: b.box, nome: b.nome, soma: quotas });
		let acumulado = 0;
		socios.forEach((s, i) => {
			const parte = i === socios.length - 1 ? total - acumulado : cent(reais(total) * (Number(s.quota) || 0) / 100);
			acumulado += parte;
			// Quotas acima de 100% deixariam o último com valor negativo
			if (parte < 0) { pendencias.push({ tipo: 'quota_acima', box: b.box, nome: b.nome, soma: quotas }); return; }
			if (!parte) return;
			linhas.push({ box: b.box, box_nome: b.nome, coeficiente: Number(b.coeficiente), proprietario: s.codigo, proprietario_nome: s.nome, cliente: s.cliente || 0, quota: Number(s.quota) || 0, agrupar: !!s.agrupar, calculado: parte });
			if (semDados.has(s.codigo)) return;
			if (!(s.cliente > 0)) { semDados.add(s.codigo); pendencias.push({ tipo: 'sem_cliente', proprietario: s.codigo, nome: s.nome }); }
			else if ((s.falta || []).length) { semDados.add(s.codigo); pendencias.push({ tipo: 'endereco', proprietario: s.codigo, nome: s.nome, cliente: s.cliente, falta: s.falta }); }
		});
	}

	// Com a soma dos coeficientes errada, a diferença não é de arredondamento: não vai para ninguém
	let diferenca = cent(valor) - semDono - soma(linhas, (l) => l.calculado);
	let ajuste = 0;
	if (diferenca && coeficientes === 1 && clienteDiferenca > 0) {
		const dele = linhas.find((l) => l.cliente === clienteDiferenca && l.calculado + diferenca > 0);
		if (dele) {
			dele.calculado += diferenca;
			ajuste = diferenca;
			avisos.push({ tipo: 'ajuste', valor: reais(ajuste), box: dele.box, nome: dele.box_nome, proprietario: dele.proprietario, proprietario_nome: dele.proprietario_nome });
			diferenca = 0;
		}
	}
	return {
		linhas: linhas.map((l) => ({ ...l, calculado: reais(l.calculado) })), soma_coeficientes: coeficientes, diferenca: reais(diferenca), ajuste: reais(ajuste),
		total_calculado: reais(soma(linhas, (l) => l.calculado)), pendencias, avisos,
	};
}

const porNome = (a, b) => String(a.box_nome).localeCompare(String(b.box_nome), 'pt-BR', { numeric: true });

/** Títulos do definitivo, em ordem de proprietário: um por proprietário que agrupa, um por box dos demais. */
function montarTitulos(linhas) {
	const grupos = [];
	for (const codigo of [...new Set(linhas.map((l) => l.proprietario))].sort((a, b) => a - b)) {
		const dele = linhas.filter((l) => l.proprietario === codigo).sort(porNome);
		if (dele[0].agrupar) grupos.push(dele);
		else dele.forEach((l) => grupos.push([l]));
	}
	return grupos.map((g) => ({
		linhas: g, proprietario: g[0].proprietario, proprietario_nome: g[0].proprietario_nome, cliente: g[0].cliente, agrupado: !!g[0].agrupar,
		// O desktop grava 0 no box do título agrupado, mesmo quando o proprietário só tem um box
		box: g[0].agrupar ? 0 : g[0].box, boxes: g.map((l) => l.box), box_nomes: g.map((l) => l.box_nome),
		quota: g.every((l) => l.quota === g[0].quota) ? g[0].quota : 0, valor: reais(soma(g, (l) => cent(l.calculado))),
	}));
}

/** Documento do título, como o desktop; o que já existe em `usados` ganha -2, -3... e entra no conjunto. */
function documento({ ordem, cliente, box }, usados) {
	const base = `CAP${pad(ordem, 3)}/${pad(cliente, 4)}${box > 0 ? `/${pad(box, 4)}` : ''}`;
	let numero = base;
	for (let i = 2; usados.has(numero); i += 1) numero = `${base}-${i}`;
	usados.add(numero);
	return numero;
}

/** Histórico do título, como o desktop: os boxes com o valor de cada um, em 3 colunas quando agrupa. */
function historico({ ordem, descricao, agrupado, linhas }) {
	const nomes = linhas.map((l) => `${l.box_nome} (R$${fmt(l.calculado)})`);
	const inicio = `Chamada Capital ${pad(ordem, 3)}-${descricao} \rImóveis: `;
	if (!agrupado) return inicio + nomes.join('\r');
	const altura = Math.ceil(nomes.length / 3);
	const colunas = (i) => [0, 1, 2].map((c) => (nomes[i + c * altura] || '').padEnd(25)).join(' ').trimEnd();
	return `${inicio}\r${Array.from({ length: altura }, (_, i) => colunas(i)).join('\r\n')}`;
}

/** Assinatura das linhas: prévia gravada e cálculo de agora são iguais quando as assinaturas são. */
const assinatura = (linhas) => linhas.map((l) => [l.box, l.proprietario, l.cliente, cent(l.calculado)].join('|')).sort().join(';');

module.exports = { calcularPrevia, somaCoeficientes, montarTitulos, documento, historico, assinatura, fmt };
