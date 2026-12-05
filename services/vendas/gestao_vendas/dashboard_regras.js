const { ErroBaixa } = require('../../financeiro/baixa/banco');
const ranque = require('../ranqueamento_vendas/regras');

/*
 * Regras puras do Dashboard da Gestão de Vendas (TFRM_DashboardGestaoVendas, GESTAOVENDAS/forms_consulta/
 * u_dashboardGestaoVendas.pas): mês, dias úteis, classificação da carteira (ativos, inativos, nunca compraram, com a
 * regra da rede/grupo), médias, valor estimado, mínimo esperado e o gráfico meta × realizado.
 *
 * Diferenças do desktop (decisões de 05/12/2026):
 *   - o mês pode ser escolhido (o desktop ficava sempre no mês corrente); mês passado conta todos os dias úteis;
 *   - a carteira é classificada numa consulta só, sem as listas de códigos e sem os três UNION de cli_cont (que davam
 *     o mesmo resultado: todo cliente ativo do vendedor, com ou sem contato comprador);
 *   - o gráfico é calculado em memória (o desktop gravava em metas_analise a cada clique) e a meta vem de todas as
 *     metas ativas do mês do vendedor (a da empresa escolhida e as de todas as empresas);
 *   - o aviso "FAVOR ATUALIZAR O TELEFONE E EMAIL" vira um selo na linha e a contagem no resumo (o desktop abria uma
 *     mensagem por cliente).
 */

const texto = (v) => String(v ?? '').trim();
const p2 = (n) => String(n).padStart(2, '0');
const iso = (d) => `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`;
const exigir = (c, msg) => { if (!c) throw new ErroBaixa(422, msg); };
const r2 = (v) => Math.round((Number(v) || 0) * 100) / 100;

/** Classes da carteira (as três abas do desktop). */
const CLASSES = { A: 'Ativos', I: 'Inativos', N: 'Nunca compraram' };

/** Mês 'AAAA-MM' (o corrente quando vazio): primeiro e último dia, sem passar do mês corrente. */
function mes(valor, hoje = new Date()) {
	const atual = `${hoje.getFullYear()}-${p2(hoje.getMonth() + 1)}`;
	const m = texto(valor) || atual;
	exigir(/^\d{4}-(0[1-9]|1[0-2])$/.test(m), 'Escolha o mês no formato mês/ano.');
	exigir(m <= atual, 'Escolha o mês corrente ou um mês anterior.');
	exigir(m >= '2000-01', 'Escolha um mês a partir de 2000.');
	const [a, n] = m.split('-').map(Number);
	return { mes: m, de: `${m}-01`, ate: iso(new Date(a, n, 0)), corrente: m === atual };
}

/**
 * Dias do mês (o quadro "Mês" do desktop): dias do mês, úteis (segunda a sexta), trabalhados (úteis até hoje; o mês
 * inteiro num mês passado) e restantes.
 */
function diasDoMes(m, hoje = new Date()) {
	const total = Number(m.ate.slice(8, 10));
	const uteis = ranque.diasUteis(m.de, m.ate);
	const h = iso(hoje);
	const trabalhados = h >= m.ate ? uteis : h < m.de ? 0 : ranque.diasUteis(m.de, h);
	return { total, uteis, trabalhados, restantes: Math.max(0, uteis - trabalhados) };
}

const dataValida = (d) => {
	const s = texto(d instanceof Date ? iso(d) : d).slice(0, 10);
	return /^\d{4}-\d{2}-\d{2}$/.test(s) && s > '1900-01-01' ? s : null;
};

/**
 * Classe de cada cliente pela última compra do cadastro (como o desktop: ativo até `prazo` dias, inativo depois, nunca
 * comprou sem data) e a regra da rede/grupo: o cliente de uma rede/grupo com algum cliente ativo do mesmo vendedor
 * conta como ativo; senão, com algum inativo, como inativo. Linhas: [{ codigo, rede, ultima, dias }].
 */
function classificar(linhas, prazo) {
	const direta = (l) => (!dataValida(l.ultima) ? 'N' : Number(l.dias) <= prazo ? 'A' : 'I');
	const redes = new Map();
	for (const l of linhas) {
		const rede = Number(l.rede) || 0;
		if (!rede) continue;
		const c = direta(l);
		const r = redes.get(rede) || { A: false, I: false };
		if (c === 'A') r.A = true;
		if (c !== 'N') r.I = true;
		redes.set(rede, r);
	}
	const classes = new Map();
	for (const l of linhas) {
		const c = direta(l);
		const r = redes.get(Number(l.rede) || 0);
		classes.set(Number(l.codigo), c === 'A' || (r && r.A) ? 'A' : c === 'I' || (r && r.I) ? 'I' : 'N');
	}
	return classes;
}

/** Quantidade por classe. */
function contar(classes) {
	const n = { A: 0, I: 0, N: 0 };
	for (const c of classes.values()) n[c] += 1;
	return n;
}

/**
 * Médias e valor estimado (quadro "Vendas"): média por dia trabalhado, média de pedidos por dia e o estimado
 * (média × dias úteis do mês), abaixo da meta quando menor que ela.
 */
function medias({ vendas = 0, pedidos = 0, meta = 0 }, dias) {
	const mediaDia = dias.trabalhados ? r2(vendas / dias.trabalhados) : 0;
	const estimado = r2(mediaDia * dias.uteis);
	return {
		media_dia: mediaDia, media_pedidos: dias.trabalhados ? r2(pedidos / dias.trabalhados) : 0,
		estimado, meta: r2(meta), estimado_abaixo_meta: meta > 0 && estimado < meta,
	};
}

/**
 * Mínimo esperado até hoje (a venda líquida em vermelho do desktop): pela meta do vendedor com o parâmetro "proporcional
 * à meta" e meta cadastrada, senão o valor mínimo fixo; nos dois casos proporcional aos dias úteis já decorridos.
 */
function minimo({ meta = 0, p }, m, hoje = new Date()) {
	const pelaMeta = p.tipo_minimo === 'CADASTRO_METAS' && meta > 0;
	const base = pelaMeta ? meta : p.valor_minimo;
	return { valor: r2(base * ranque.fracaoDecorrida(m.de, m.ate, hoje)), pela_meta: pelaMeta };
}

/**
 * Gráfico "Faturamento por meta do vendedor": por dia do mês (até hoje no mês corrente), o faturamento acumulado e a
 * meta acumulada (meta ÷ dias do mês × dia, como o desktop). porDia: Map('AAAA-MM-DD' → venda líquida do dia).
 */
function grafico(porDia, meta, m, hoje = new Date()) {
	const total = Number(m.ate.slice(8, 10));
	const ultimo = m.corrente ? Math.min(total, hoje.getDate()) : total;
	const metaDia = total ? meta / total : 0;
	const pontos = [];
	let acumulado = 0;
	for (let d = 1; d <= ultimo; d += 1) {
		const data = `${m.mes}-${p2(d)}`;
		acumulado += Number(porDia.get(data)) || 0;
		pontos.push({ data, dia: d, realizado: r2(acumulado), meta: r2(metaDia * d) });
	}
	return pontos;
}

/** Busca da carteira (como o desktop): palavras no nome, apelido, cidade e descrição adicional; CPF/CNPJ; código. */
function palavras(valor) {
	return texto(valor).slice(0, 100).split(/\s+/).filter(Boolean).slice(0, 8);
}

/** Filtros da carteira: vendedor (já conferido), classe, texto, frota e ordem. */
const ORDENS = ['cliente', 'cidade', 'ultimo_contato', 'retorno', 'ultima_compra', 'dias_vendedor', 'recadastro'];
function ordem(valor) {
	let lista = [];
	try { lista = JSON.parse(valor || '[]'); } catch (e) { lista = []; }
	const o = Array.isArray(lista) ? lista[0] : null;
	if (!o || !ORDENS.includes(o.campo)) return { campo: 'ultimo_contato', direcao: 'asc' };
	return { campo: o.campo, direcao: o.ordem === 'desc' ? 'desc' : 'asc' };
}

/** Agora 'AAAA-MM-DD HH:MM' (para comparar com o retorno agendado). */
const agoraMinuto = (d = new Date()) => `${iso(d)} ${p2(d.getHours())}:${p2(d.getMinutes())}`;

module.exports = { agoraMinuto, CLASSES, ORDENS, mes, diasDoMes, classificar, contar, medias, minimo, grafico, palavras, ordem, dataValida, r2, iso };
