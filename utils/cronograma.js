/*
 * Cálculos do cronograma (Gantt) dos projetos — gestão de projetos, etapa 4 (decisões em
 * docs/projetos/gestao_projetos_decisoes.md, "Etapa 4"). Sem acesso a banco: recebe as tarefas e as dependências já
 * lidas e devolve o resultado, para ser testado à parte (test/utils/cronograma.test.js).
 *
 * Datas: 'AAAA-MM-DD', prazos inclusivos (a tarefa de 01/12 a 03/12 dura 3 dias), defasagem em dias corridos
 * (decisão 6 da etapa 4). Tipos de dependência (predecessora P → sucessora S, defasagem d):
 *   TI término → início   S começa no dia seguinte ao fim de P (+ d)
 *   II início → início    S começa no início de P (+ d)
 *   TT término → término  S termina no fim de P (+ d)
 *   IT início → término   S termina no início de P (+ d)
 *
 * Tarefa-mãe: prazos = menor início e maior fim das subtarefas (recalculados aqui para a prévia); nunca é arrastada
 * — empurrar uma mãe sucessora empurra as subtarefas abertas dela. Concluídas e canceladas não se movem.
 */

const ABERTAS = new Set(['A', 'E', 'I', 'R']);
const DIA = 86400000;

const paraDia = (s) => (s ? Math.round(Date.parse(`${String(s).slice(0, 10)}T00:00:00Z`) / DIA) : null);
const paraData = (n) => (n === null || n === undefined ? null : new Date(n * DIA).toISOString().slice(0, 10));

/**
 * Monta o índice das tarefas: { id → { id, pai, filhos[], tipo, situacao, ini, fim (números de dia), titulo } }.
 * tarefas: [{ id, pai_id, tipo, situacao, inicio_previsto, fim_previsto, titulo }]
 */
function indexar(tarefas) {
	const mapa = new Map();
	for (const t of tarefas) {
		mapa.set(Number(t.id), {
			id: Number(t.id), pai: Number(t.pai_id) || 0, filhos: [], tipo: t.tipo || 'T', situacao: t.situacao || 'A',
			titulo: t.titulo || '', ini: paraDia(t.inicio_previsto), fim: paraDia(t.fim_previsto),
		});
	}
	for (const t of mapa.values()) if (t.pai && mapa.has(t.pai)) mapa.get(t.pai).filhos.push(t.id);
	for (const t of mapa.values()) {
		// Marco: um dia só (a data é o fim)
		if (t.tipo === 'M' && t.fim !== null) t.ini = t.fim;
		if (t.ini === null && t.fim !== null) t.ini = t.fim;
		if (t.fim === null && t.ini !== null) t.fim = t.ini;
	}
	return mapa;
}

const aberta = (t) => ABERTAS.has(t.situacao);
const temDatas = (t) => t.ini !== null && t.fim !== null;

/** Recalcula as mães (de baixo para cima) a partir das subtarefas com datas. Devolve as mães que mudaram. */
function recalcularMaes(mapa) {
	const mudaram = new Set();
	const nivel = (t) => { let n = 0; let p = t.pai; const vistos = new Set(); while (p && mapa.has(p) && !vistos.has(p)) { vistos.add(p); n++; p = mapa.get(p).pai; } return n; };
	const maes = [...mapa.values()].filter((t) => t.filhos.length).sort((a, b) => nivel(b) - nivel(a));
	for (const m of maes) {
		const filhos = m.filhos.map((f) => mapa.get(f)).filter(temDatas);
		if (!filhos.length) continue;
		const ini = Math.min(...filhos.map((f) => f.ini));
		const fim = Math.max(...filhos.map((f) => f.fim));
		if (ini !== m.ini || fim !== m.fim) { m.ini = ini; m.fim = fim; mudaram.add(m.id); }
	}
	return mudaram;
}

/** Atraso (dias) que a dependência exige da sucessora; 0 quando já está respeitada. */
function atrasoExigido(dep, p, s) {
	const d = Number(dep.defasagem_dias) || 0;
	switch (dep.tipo) {
		case 'II': return Math.max(0, p.ini + d - s.ini);
		case 'TT': return Math.max(0, p.fim + d - s.fim);
		case 'IT': return Math.max(0, p.ini + d - s.fim);
		case 'TI':
		default: return Math.max(0, p.fim + 1 + d - s.ini);
	}
}

/** Subtarefas abertas com datas de uma mãe (todos os níveis); a própria tarefa quando não tem subtarefas. */
function folhasAbertas(mapa, id) {
	const t = mapa.get(id);
	if (!t) return [];
	if (!t.filhos.length) return aberta(t) && temDatas(t) ? [t] : [];
	return t.filhos.flatMap((f) => folhasAbertas(mapa, f));
}

/**
 * Prévia do deslocamento: muda a tarefa `tarefaId` para `inicio`–`fim` e empurra as sucessoras que deixariam de
 * respeitar a dependência (nunca puxa para trás). Devolve:
 *   { erros: [], alteracoes: [{ id, titulo, inicio_antes, fim_antes, inicio, fim, motivo, papel: 'movida'|'sucessora'|'mae' }] }
 * dependencias: [{ tarefa_id (sucessora), predecessora_id, tipo, defasagem_dias }]
 */
function simular(tarefas, dependencias, tarefaId, inicio, fim) {
	const mapa = indexar(tarefas);
	const alvo = mapa.get(Number(tarefaId));
	const erros = [];
	if (!alvo) return { erros: ['Tarefa não encontrada no projeto.'], alteracoes: [], avisos: [] };
	if (alvo.filhos.length) erros.push('A tarefa tem subtarefas: os prazos dela vêm das subtarefas. Mude as subtarefas.');
	if (!aberta(alvo)) erros.push('Tarefa concluída ou cancelada não muda de prazo no cronograma.');
	let ini = paraDia(inicio);
	let fimN = paraDia(fim);
	if (alvo.tipo === 'M') { ini = fimN = fimN ?? ini; }
	if (ini === null || fimN === null || Number.isNaN(ini) || Number.isNaN(fimN)) erros.push('Informe o início e o fim.');
	else if (fimN < ini) erros.push('O fim não pode ser antes do início.');
	if (erros.length) return { erros, alteracoes: [], avisos: [] };

	const antes = new Map([...mapa.values()].map((t) => [t.id, { ini: t.ini, fim: t.fim }]));
	const motivo = new Map();
	alvo.ini = ini;
	alvo.fim = fimN;
	motivo.set(alvo.id, { papel: 'movida', texto: 'Arrastada no cronograma' });

	const porPredecessora = new Map();
	for (const d of dependencias) {
		const p = Number(d.predecessora_id);
		if (!porPredecessora.has(p)) porPredecessora.set(p, []);
		porPredecessora.get(p).push({ ...d, tarefa_id: Number(d.tarefa_id), predecessora_id: p });
	}

	// Fila de tarefas cujas datas mudaram: confere as sucessoras delas (e das mães, que mudam junto)
	const fila = [alvo.id];
	let voltas = 0;
	const limite = (mapa.size + 1) * (dependencias.length + 1) * 2 + 100;
	while (fila.length && voltas++ < limite) {
		for (const m of recalcularMaes(mapa)) { if (!motivo.has(m)) motivo.set(m, { papel: 'mae', texto: 'Prazo calculado das subtarefas' }); fila.push(m); }
		const id = fila.shift();
		const p = mapa.get(id);
		if (!p || !temDatas(p)) continue;
		for (const dep of porPredecessora.get(id) || []) {
			const s = mapa.get(dep.tarefa_id);
			if (!s || !temDatas(s)) continue;
			const atraso = atrasoExigido(dep, p, s);
			if (atraso <= 0) continue;
			const folhas = folhasAbertas(mapa, s.id);
			if (!folhas.length) continue; // concluída/cancelada (ou mãe sem subtarefa aberta): não se move
			for (const f of folhas) {
				f.ini += atraso;
				f.fim += atraso;
				if (!motivo.has(f.id) || motivo.get(f.id).papel === 'mae') {
					motivo.set(f.id, { papel: 'sucessora', texto: `Depende de ${p.id} - ${p.titulo}`, predecessora: p.id });
				}
				fila.push(f.id);
			}
			if (s.filhos.length) fila.push(s.id);
		}
	}
	recalcularMaes(mapa);

	const alteracoes = [];
	for (const t of mapa.values()) {
		const a = antes.get(t.id);
		if (a.ini === t.ini && a.fim === t.fim) continue;
		const m = motivo.get(t.id) || { papel: 'mae', texto: 'Prazo calculado das subtarefas' };
		alteracoes.push({
			id: t.id, titulo: t.titulo, papel: m.papel, motivo: m.texto, predecessora: m.predecessora || null,
			inicio_antes: paraData(a.ini), fim_antes: paraData(a.fim), inicio: paraData(t.ini), fim: paraData(t.fim),
			dias: a.fim === null ? null : t.fim - a.fim,
		});
	}
	const ordem = { movida: 0, sucessora: 1, mae: 2 };
	alteracoes.sort((x, y) => ordem[x.papel] - ordem[y.papel] || (paraDia(x.inicio) - paraDia(y.inicio)) || x.id - y.id);
	// Avisos (não impedem): a tarefa movida ficou antes do que alguma predecessora dela permite
	const avisos = [];
	for (const dep of dependencias.filter((d) => Number(d.tarefa_id) === alvo.id)) {
		const p = mapa.get(Number(dep.predecessora_id));
		if (p && temDatas(p) && atrasoExigido(dep, p, alvo) > 0) {
			avisos.push(`A predecessora ${p.id} - ${p.titulo} termina ou começa depois do que esta data permite (${dep.tipo}). A tarefa movida não é ajustada sozinha.`);
		}
	}
	return { erros: [], alteracoes, avisos };
}

/**
 * Folga e caminho crítico (dias corridos), pelas datas previstas atuais. Para cada tarefa, o fim mais tarde (LF)
 * começa no fim do projeto e é reduzido pelas sucessoras (e pela mãe: a subtarefa não passa do fim mais tarde dela).
 * Folga = LF − fim; crítica = aberta, com datas e folga ≤ 0 (só tarefas sem subtarefas e marcos).
 * Devolve Map id → { folga, critica }.
 */
function caminhoCritico(tarefas, dependencias) {
	const mapa = indexar(tarefas);
	recalcularMaes(mapa);
	const comDatas = [...mapa.values()].filter(temDatas);
	const resultado = new Map();
	if (!comDatas.length) return resultado;
	const fimProjeto = Math.max(...comDatas.map((t) => t.fim));
	const lf = new Map(comDatas.map((t) => [t.id, fimProjeto]));
	const deps = dependencias.map((d) => ({ ...d, tarefa_id: Number(d.tarefa_id), predecessora_id: Number(d.predecessora_id) }))
		.filter((d) => lf.has(d.tarefa_id) && lf.has(d.predecessora_id));
	const dur = (t) => t.fim - t.ini;
	let mudou = true;
	let voltas = 0;
	const limite = comDatas.length + deps.length + 5;
	while (mudou && voltas++ < limite * 2) {
		mudou = false;
		const reduzir = (id, valor) => { if (valor < lf.get(id)) { lf.set(id, valor); mudou = true; } };
		for (const d of deps) {
			const p = mapa.get(d.predecessora_id);
			const s = mapa.get(d.tarefa_id);
			const lfS = lf.get(s.id);
			const lsS = lfS - dur(s);
			const g = Number(d.defasagem_dias) || 0;
			switch (d.tipo) {
				case 'II': reduzir(p.id, lsS - g + dur(p)); break;
				case 'TT': reduzir(p.id, lfS - g); break;
				case 'IT': reduzir(p.id, lfS - g + dur(p)); break;
				case 'TI':
				default: reduzir(p.id, lsS - 1 - g);
			}
		}
		for (const t of comDatas) if (t.pai && lf.has(t.pai)) reduzir(t.id, lf.get(t.pai));
	}
	for (const t of comDatas) {
		const folga = lf.get(t.id) - t.fim;
		resultado.set(t.id, { folga, critica: aberta(t) && !t.filhos.length && folga <= 0 });
	}
	return resultado;
}

/** Dias (números) entre duas datas inclusivas, como 'AAAA-MM-DD'. */
function dias(inicio, fim) {
	const a = paraDia(inicio);
	const b = paraDia(fim);
	const lista = [];
	if (a === null || b === null) return lista;
	for (let d = a; d <= b; d++) lista.push(paraData(d));
	return lista;
}

module.exports = { simular, caminhoCritico, indexar, recalcularMaes, atrasoExigido, paraDia, paraData, dias, ABERTAS };
