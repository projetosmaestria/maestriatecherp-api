const { compilar, ErroFiltro } = require('../../utils/filtro_avancado');
const { TIPOS: GRAFICOS, SOMAVEIS } = require('./grafico');

/*
 * Definição de um relatório do gerador: validação e normalização. Só entram chaves do catálogo da fonte; nada do que
 * vem da tela vira SQL.
 *
 *   {
 *     fonte: 'contas_receber',
 *     periodo: { data: 'vencimento', tipo: 'mes_atual' | ... | 'personalizado', inicio, fim, perguntar: 'S'|'N' },
 *     filtro:  { op: 'E'|'OU', itens: [...] }                       filtro avançado (utils/filtro_avancado.js)
 *     colunas: ['cliente', 'vencimento', 'valor'],                  linhas detalhadas (sem grupos ou com detalhe = 'S')
 *     grupos:  [{ campo, intervalo: 'dia'|'mes'|'trimestre'|'ano', ordem: 'nome'|'total', total: 0, direcao: 'asc'|'desc' }],
 *     totais:  [{ campo, funcao: 'soma'|'media'|'minimo'|'maximo'|'distintos'|'razao' } | { funcao: 'contagem' }],
 *     ordem:   [{ campo, direcao }],                                ordem das linhas detalhadas
 *     detalhe: 'S' | 'N',                                           com grupos: mostra também as linhas
 *     opcoes:  { incluir_agrupados: 'S'|'N' },
 *     grafico: { tipo: 'colunas'|'barras'|'linha'|'pizza', campo, funcao } | null    o total, por grupo do primeiro nível
 *   }
 */

const MAX_COLUNAS = 30;
const MAX_GRUPOS = 3;
const MAX_TOTAIS = 10;
const MAX_ORDEM = 3;
const MAX_MESES = 24;

const FUNCOES = { soma: 'Soma', media: 'Média', minimo: 'Menor', maximo: 'Maior', contagem: 'Quantidade', distintos: 'Quantidade sem repetir', razao: 'Calculado sobre os totais' };
const INTERVALOS = { dia: 'Dia', mes: 'Mês', trimestre: 'Trimestre', ano: 'Ano' };
const PERIODOS = {
	hoje: 'Hoje', mes_atual: 'Mês atual', mes_anterior: 'Mês anterior', proximo_mes: 'Próximo mês', ultimos_7: 'Últimos 7 dias', ultimos_30: 'Últimos 30 dias',
	ultimos_90: 'Últimos 90 dias', proximos_30: 'Próximos 30 dias', ano_atual: 'Ano atual', ano_anterior: 'Ano anterior',
	ultimos_12_meses: 'Últimos 12 meses', personalizado: 'Escolher as datas',
};

/** Problemas da definição ou dos dados enviados (422), com a lista para a tela. */
class ErroRelatorio extends Error {
	constructor(erros, status = 422) {
		const lista = Array.isArray(erros) ? erros : [erros];
		super(lista.join('<br>'));
		this.erros = lista;
		this.status = status;
	}
}

/** Cálculos que o campo aceita nos totais. */
function funcoesDoCampo(c) {
	if (c.razao) return ['razao'];
	return [...(c.medida ? ['soma', 'media', 'minimo', 'maximo'].filter((f) => f !== 'soma' || c.somar !== false) : []), ...(c.distintos ? ['distintos'] : [])];
}

const lista = (v) => (Array.isArray(v) ? v : []);
const sn = (v) => (v === 'S' || v === true ? 'S' : 'N');
const tem = (obj, chave) => Object.prototype.hasOwnProperty.call(obj, String(chave));
const direcao = (v) => (String(v).toLowerCase() === 'desc' ? 'desc' : 'asc');

const iso = (d) => d.toISOString().slice(0, 10);
const utc = (a, m, d) => new Date(Date.UTC(a, m, d));
function dataIso(v) {
	const t = String(v ?? '');
	if (!/^\d{4}-\d{2}-\d{2}$/.test(t)) return '';
	const d = new Date(`${t}T00:00:00Z`);
	return !Number.isNaN(d.getTime()) && iso(d) === t ? t : '';
}

/** Início e fim do período em relação a `hoje` (AAAA-MM-DD). */
function datasDoPeriodo(periodo, hoje) {
	const [a, m, d] = hoje.split('-').map(Number);
	const mes = (n) => [iso(utc(a, m - 1 + n, 1)), iso(utc(a, m + n, 0))];
	const dias = (de, ate) => [iso(utc(a, m - 1, d + de)), iso(utc(a, m - 1, d + ate))];
	switch (periodo.tipo) {
		case 'hoje': return [hoje, hoje];
		case 'mes_atual': return mes(0);
		case 'mes_anterior': return mes(-1);
		case 'proximo_mes': return mes(1);
		case 'ultimos_7': return dias(-6, 0);
		case 'ultimos_30': return dias(-29, 0);
		case 'ultimos_90': return dias(-89, 0);
		case 'proximos_30': return dias(0, 29);
		case 'ano_atual': return [`${a}-01-01`, `${a}-12-31`];
		case 'ano_anterior': return [`${a - 1}-01-01`, `${a - 1}-12-31`];
		case 'ultimos_12_meses': return [mes(-11)[0], mes(0)[1]];
		default: return [dataIso(periodo.inicio), dataIso(periodo.fim)];
	}
}

/** O último dia aceito para um período que começa em `inicio`. */
function limiteDoPeriodo(inicio) {
	const [a, m, d] = inicio.split('-').map(Number);
	const ultimo = utc(a, m - 1 + MAX_MESES + 1, 0).getUTCDate();
	const fim = utc(a, m - 1 + MAX_MESES, Math.min(d, ultimo));
	fim.setUTCDate(fim.getUTCDate() - 1);
	return iso(fim);
}

/** Condições "perguntar ao usar" do filtro, na ordem em que aparecem. */
function perguntas(filtro) {
	const saida = [];
	const andar = (g) => lista(g && g.itens).forEach((i) => {
		if (i && Array.isArray(i.itens)) andar(i);
		else if (i && i.perguntar) saida.push(i);
	});
	andar(filtro);
	return saida;
}

/** Cópia da definição com as respostas das perguntas ({ indice: valor }) e o período informado ao abrir. */
function responder(definicao, respostas = {}, periodo = null) {
	const def = JSON.parse(JSON.stringify(definicao || {}));
	perguntas(def.filtro).forEach((c, i) => { if (respostas && respostas[i] !== undefined) c.valor = respostas[i]; });
	if (periodo && def.periodo) def.periodo = { ...def.periodo, tipo: periodo.tipo || 'personalizado', inicio: periodo.inicio, fim: periodo.fim };
	return def;
}

/**
 * Valida e normaliza. `permitido(chave, campo)` decide os campos que o usuário pode usar. Com `paraSalvar`, o que será
 * perguntado ao abrir pode ficar sem valor. Lança ErroRelatorio com todos os problemas.
 */
function validar(definicao, fonte, { permitido = () => true, paraSalvar = false, hoje }) {
	let d = definicao;
	if (typeof d === 'string') { try { d = JSON.parse(d); } catch (e) { d = null; } }
	if (!d || typeof d !== 'object' || Array.isArray(d)) throw new ErroRelatorio('Relatório inválido.');
	const erros = [];
	const campos = fonte.campos();
	const campo = (chave, onde) => {
		if (!tem(campos, chave)) { erros.push(`Campo desconhecido em ${onde}: ${String(chave).slice(0, 40)}.`); return null; }
		if (!permitido(chave, campos[chave])) { erros.push(`Você não tem permissão para usar "${campos[chave].rotulo}" em ${onde}.`); return null; }
		return campos[chave];
	};

	// Período (a fonte sem datas mostra a posição atual, ex.: Estoque)
	const p = d.periodo || {};
	const semPeriodo = !Object.keys(fonte.datas).length;
	const periodo = semPeriodo ? null : { data: String(p.data || ''), tipo: String(p.tipo || ''), perguntar: sn(p.perguntar), inicio: '', fim: '' };
	if (!semPeriodo && !tem(fonte.datas, periodo.data)) erros.push('Escolha a data do período.');
	if (semPeriodo) { /* nada a conferir */ } else if (!tem(PERIODOS, periodo.tipo)) erros.push('Escolha o período.');
	else {
		const [inicio, fim] = datasDoPeriodo({ ...p, tipo: periodo.tipo }, hoje);
		if (!inicio || !fim) {
			if (!(paraSalvar && periodo.perguntar === 'S')) erros.push('Informe a data inicial e a data final do período.');
		} else if (inicio > fim) erros.push('A data inicial do período é maior que a final.');
		else if (fim > limiteDoPeriodo(inicio)) erros.push(`O período pode ter até ${MAX_MESES} meses.`);
		else { periodo.inicio = inicio; periodo.fim = fim; }
	}

	// Grupos
	const grupos = [];
	if (lista(d.grupos).length > MAX_GRUPOS) erros.push(`O relatório aceita até ${MAX_GRUPOS} níveis de grupos.`);
	for (const g of lista(d.grupos).slice(0, MAX_GRUPOS)) {
		const c = campo(g && g.campo, 'grupos');
		if (!c) continue;
		if (c.agrupa === false) { erros.push(`"${c.rotulo}" não pode ser usado como grupo.`); continue; }
		const intervalo = c.tipo === 'data' ? (tem(INTERVALOS, g.intervalo) ? g.intervalo : 'mes') : null;
		if (grupos.some((x) => x.campo === g.campo && x.intervalo === intervalo)) { erros.push(`"${c.rotulo}" está repetido nos grupos.`); continue; }
		grupos.push({ campo: g.campo, ...(intervalo ? { intervalo } : {}), ordem: g.ordem === 'total' ? 'total' : 'nome', total: Number(g.total) || 0, direcao: direcao(g.direcao) });
	}

	// Totais
	const totais = [];
	if (lista(d.totais).length > MAX_TOTAIS) erros.push(`O relatório aceita até ${MAX_TOTAIS} totais.`);
	for (const t of lista(d.totais).slice(0, MAX_TOTAIS)) {
		const funcao = t && t.funcao;
		if (!tem(FUNCOES, funcao)) { erros.push('Escolha o cálculo de cada total.'); continue; }
		if (funcao === 'contagem') { if (!totais.some((x) => x.funcao === 'contagem')) totais.push({ funcao }); continue; }
		const c = campo(t.campo, 'totais');
		if (!c) continue;
		const aceitas = funcoesDoCampo(c);
		if (!aceitas.length) { erros.push(`"${c.rotulo}" não pode ser totalizado.`); continue; }
		if (funcao === 'soma' && c.medida && c.somar === false) { erros.push(`"${c.rotulo}" não pode ser somado. Use média, menor ou maior.`); continue; }
		if (!aceitas.includes(funcao)) { erros.push(`"${c.rotulo}" não aceita o cálculo "${FUNCOES[funcao]}".`); continue; }
		if (!totais.some((x) => x.campo === t.campo && x.funcao === funcao)) totais.push({ campo: t.campo, funcao });
	}

	// Colunas e ordem das linhas
	const detalhe = !grupos.length || sn(d.detalhe) === 'S';
	const colunas = [];
	const ordem = [];
	if (detalhe) {
		if (lista(d.colunas).length > MAX_COLUNAS) erros.push(`O relatório aceita até ${MAX_COLUNAS} colunas.`);
		for (const chave of [...new Set(lista(d.colunas))].slice(0, MAX_COLUNAS)) if (campo(chave, 'colunas')) colunas.push(chave);
		if (!lista(d.colunas).length) erros.push('Escolha ao menos uma coluna.');
		for (const o of lista(d.ordem).slice(0, MAX_ORDEM)) {
			if (o && campo(o.campo, 'ordem') && !ordem.some((x) => x.campo === o.campo)) ordem.push({ campo: o.campo, direcao: direcao(o.direcao) });
		}
	} else if (!totais.length) erros.push('Escolha ao menos um total para o relatório agrupado.');
	for (const g of grupos) {
		if (g.ordem !== 'total') { delete g.total; continue; }
		if (detalhe) erros.push('Com as linhas detalhadas, os grupos são ordenados pelo nome.');
		else if (!Number.isInteger(g.total) || g.total < 0 || g.total >= totais.length) erros.push('Escolha o total que ordena o grupo.');
	}

	// Gráfico: aponta para um dos totais, pelo campo e o cálculo
	let grafico = null;
	if (d.grafico && d.grafico.tipo) {
		const { tipo, funcao } = d.grafico;
		const alvo = totais.find((t) => t.funcao === funcao && (t.campo || null) === (d.grafico.campo || null));
		if (!tem(GRAFICOS, tipo)) erros.push('Escolha um tipo de gráfico da lista.');
		else if (!grupos.length) erros.push('O gráfico precisa de ao menos um grupo.');
		else if (!alvo) erros.push('Escolha o total do gráfico.');
		else if (tipo === 'pizza' && !SOMAVEIS.includes(funcao)) erros.push('O gráfico de pizza mostra partes de um todo: use um total de soma ou a quantidade de registros.');
		else grafico = { tipo, campo: alvo.campo || null, funcao };
	}

	// Filtro
	let filtro = null;
	let compilado = null;
	const temFiltro = d.filtro && lista(d.filtro.itens).length;
	if (temFiltro) {
		filtro = d.filtro;
		try {
			compilado = compilar(filtro, fonte.filtros(), { permitido, aceitarPerguntas: paraSalvar });
		} catch (e) {
			if (!(e instanceof ErroFiltro)) throw e;
			erros.push(e.message);
		}
	}

	const opcoes = {};
	for (const chave of Object.keys(fonte.opcoes || {})) opcoes[chave] = sn((d.opcoes || {})[chave]);
	if (erros.length) throw new ErroRelatorio([...new Set(erros)]);

	// O período relativo é guardado sem as datas, para valer no dia em que o relatório for aberto
	const gravar = periodo && { ...periodo };
	if (periodo && periodo.tipo !== 'personalizado') { delete gravar.inicio; delete gravar.fim; }
	return {
		definicao: { fonte: fonte.chave, periodo: gravar, filtro, colunas, grupos, totais, ordem, detalhe: grupos.length && detalhe ? 'S' : 'N', opcoes, grafico },
		periodo, compilado, detalhe,
	};
}

module.exports = { GRAFICOS, funcoesDoCampo, validar, responder, perguntas, datasDoPeriodo, limiteDoPeriodo, ErroRelatorio, FUNCOES, INTERVALOS, PERIODOS, MAX_COLUNAS, MAX_GRUPOS, MAX_TOTAIS, MAX_MESES };
