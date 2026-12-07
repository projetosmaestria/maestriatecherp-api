const helper = require('../../utils/helper.util');
const filiais = require('../../utils/filiais_usuario');
const contasAcesso = require('../../services/financeiro/contas_acesso');
const fluxo = require('../../services/financeiro/fluxo_caixa');
const saldoContas = require('../../services/financeiro/saldo_contas');

/*
 * Financeiro > Dashboards > Dashboard Financeiro (720).
 *
 *   GET /painel_financeiro?data_inicial=&data_final=&filial=&projeto=&tipo_conta=B|&limite=&completo=S
 *
 * Não tem cálculo próprio: junta as fontes que o sistema já usa, para o painel mostrar os mesmos números das telas:
 *   - saldo das contas (anterior, entradas, saídas e final conciliados): services/financeiro/saldo_contas.js, o mesmo
 *     da listagem de Contas movimento;
 *   - recebido e pago no período: services/financeiro/fluxo_caixa.js no modo realizado (tela Fluxo de caixa);
 *   - a receber e a pagar: o mesmo serviço no modo previsto, de hoje (ou da data inicial, se for depois) até a data
 *     final, com os vencidos em aberto; nada quando o período já terminou;
 *   - registros das listas e planos financeiros: as mesmas consultas do fluxo (fluxo.listarPeriodo).
 * As contas são as do Fluxo de caixa (sem caixa e transição, só ativas): bancárias (tipo_conta=B, padrão) ou
 * bancárias e financeiras (tipo_conta vazio). Empresas: as liberadas ao usuário; contas: as liberadas em Contas do
 * colaborador.
 *
 * Permissão 720 - Dashboard Financeiro: .01 Acessar.
 */

const PERMISSAO = '720.01';
const CAMINHO = 'Cadastros &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Financeiro &gt; Dashboards &gt; 720 - Dashboard Financeiro';
const LIMITE_PADRAO = 100;
const LIMITE_COMPLETO = 5000;

const n = (v) => Number(v) || 0;
const r2 = (v) => Math.round(n(v) * 100) / 100;
const soma = (lista, campo = 'valor') => r2(lista.reduce((s, l) => s + n(l[campo]), 0));

function hojeLocal() {
	const d = new Date();
	return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function primeiroDoMes(hoje) {
	return `${hoje.slice(0, 8)}01`;
}

function ultimoDoMes(hoje) {
	const d = new Date(Number(hoje.slice(0, 4)), Number(hoje.slice(5, 7)), 0);
	return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/** Texto do banco: algumas colunas (ex.: histórico do cheque emitido) chegam como Buffer em latin1. */
const texto = (v) => (Buffer.isBuffer(v) ? v.toString('latin1') : String(v || '')).trim();

/** Linha das listas "A receber" e "A pagar", no mesmo formato para títulos, cheques e cartões. */
function linhaLista(origem, l) {
	l = Object.fromEntries(Object.entries(l).map(([k, v]) => [k, Buffer.isBuffer(v) ? texto(v) : v]));
	return {
		origem,
		codigo: l.codigo,
		documento: l.documento || l.numero || '',
		parcela: l.parcela || null,
		pessoa: l.pessoa_nome || l.emitente || l.cartao_nome || l.conta_nome || '',
		detalhe: origem === 'Cartão' ? [l.conta_nome, l.parcela ? `parcela ${l.parcela}` : ''].filter(Boolean).join(' · ') : (l.plano_nome || l.historico || ''),
		filial: l.filial || null,
		vencimento: l.vencimento || l.data,
		data: l.data,
		valor: r2(l.valor),
		atrasado: Boolean(l.atrasado),
	};
}

/** Soma por plano financeiro: os 10 maiores e "Outros". */
function porPlano(linhas) {
	const mapa = new Map();
	for (const l of linhas) {
		const chave = n(l.plano);
		const atual = mapa.get(chave) || { id: chave, nome: String(l.plano_nome || '').trim() || 'Sem plano financeiro', valor: 0 };
		atual.valor += n(l.valor);
		mapa.set(chave, atual);
	}
	const lista = [...mapa.values()].map((p) => ({ ...p, valor: r2(p.valor) })).filter((p) => p.valor).sort((a, b) => b.valor - a.valor);
	if (lista.length <= 11) return lista;
	return [...lista.slice(0, 10), { id: null, nome: `Outros (${lista.length - 10} planos)`, valor: soma(lista.slice(10)) }];
}

async function montar(req) {
	const q = req.query || {};
	const hoje = hojeLocal();
	const valida = (v) => /^\d{4}-\d{2}-\d{2}$/.test(String(v || ''));
	let ini = valida(q.data_inicial) ? q.data_inicial : primeiroDoMes(hoje);
	let fim = valida(q.data_final) ? q.data_final : ultimoDoMes(hoje);
	if (fim < ini) [ini, fim] = [fim, ini];

	const filiaisLiberadas = await filiais.permitidas(req);
	const comuns = {
		data_inicial: ini,
		data_final: fim,
		filiais: /^\d+$/.test(String(q.filial || '')) ? String(q.filial) : '',
		projeto: q.projeto,
		tipo_conta: q.tipo_conta === undefined ? 'B' : String(q.tipo_conta),
	};
	const condicao = await contasAcesso.condicao(req, 'c.CODIGO');
	const limite = q.completo === 'S' ? LIMITE_COMPLETO : Math.min(Math.max(parseInt(q.limite, 10) || LIMITE_PADRAO, 1), 500);

	// Realizado: recebido e pago no período, contas e saldo
	const fReal = fluxo.lerFiltros({ ...comuns, modo: 'realizado', saldo_inicial: 'conciliado' }, { hoje, filiaisLiberadas });
	const real = await fluxo.calcular(fReal, condicao);
	const contas = real.contas.filter((c) => c.selecionada);
	const codigos = contas.map((c) => c.codigo);

	// Previsto: de hoje (ou da data inicial, se for depois) até a data final, com os vencidos
	const previstoDe = ini > hoje ? ini : hoje;
	const temPrevisto = fim >= hoje;
	const fPrev = temPrevisto
		? fluxo.lerFiltros({ ...comuns, data_inicial: previstoDe, modo: 'previsto', saldo_inicial: 'nenhum', atrasados: 'S' }, { hoje, filiaisLiberadas })
		: null;

	const [saldos, prev, recebidos, pagos, receber, chequesReceber, cartoes, pagar, chequesEmitidos] = await Promise.all([
		saldoContas.movimentoConciliado(codigos, { inicio: ini, fim }),
		fPrev ? fluxo.calcular(fPrev, condicao) : null,
		fluxo.listarPeriodo(fReal, 'receber', condicao),
		fluxo.listarPeriodo(fReal, 'pagar', condicao),
		fPrev ? fluxo.listarPeriodo(fPrev, 'receber', condicao) : [],
		fPrev ? fluxo.listarPeriodo(fPrev, 'cheques_receb', condicao) : [],
		fPrev ? fluxo.listarPeriodo(fPrev, 'cartoes', condicao, codigos) : [],
		fPrev ? fluxo.listarPeriodo(fPrev, 'pagar', condicao) : [],
		fPrev ? fluxo.listarPeriodo(fPrev, 'cheques_emit', condicao) : [],
	]);

	const contasSaida = contas.map((c) => ({
		codigo: c.codigo, nome: c.nome, tipo: c.tipo, tipo_nome: c.tipo_nome, filial: c.filial,
		banco: c.banco, agencia: c.agencia, numero: c.numero,
		...(saldos[c.codigo] || { saldo_anterior: 0, entradas: 0, saidas: 0, saldo: 0 }),
	}));
	const saldoInicial = soma(contasSaida, 'saldo_anterior');
	const saldoFinal = soma(contasSaida, 'saldo');

	const ordenar = (a, b) => (a.atrasado === b.atrasado ? String(a.data).localeCompare(String(b.data)) || n(b.valor) - n(a.valor) : a.atrasado ? -1 : 1);
	const listaReceber = [
		...receber.map((l) => linhaLista('Título', l)),
		...chequesReceber.map((l) => linhaLista('Cheque', l)),
		...cartoes.map((l) => linhaLista('Cartão', l)),
	].sort(ordenar);
	const listaPagar = [
		...pagar.map((l) => linhaLista('Título', l)),
		...chequesEmitidos.map((l) => linhaLista('Cheque', l)),
	].sort(ordenar);
	const resumirLista = (lista) => ({
		quantidade: lista.length,
		valor: soma(lista),
		vencidos: soma(lista.filter((l) => l.atrasado)),
		linhas: lista.slice(0, limite),
	});

	const t = real.totais;
	const aReceber = prev ? r2(prev.totais.total_credito) : 0;
	const aPagar = prev ? r2(prev.totais.total_debito) : 0;

	// Série por dia: realizado (recebido e pago) e previsto (a receber e a pagar; os vencidos ficam fora da série)
	const dias = new Map();
	const dia = (d) => {
		if (!dias.has(d)) dias.set(d, { data: d, recebido: 0, pago: 0, a_receber: 0, a_pagar: 0 });
		return dias.get(d);
	};
	for (const l of real.linhas) Object.assign(dia(l.data), { recebido: l.total_credito, pago: l.total_debito });
	for (const l of prev ? prev.linhas : []) Object.assign(dia(l.data), { a_receber: l.total_credito, a_pagar: l.total_debito });

	return {
		data_inicial: ini,
		data_final: fim,
		hoje,
		tipo_conta: fReal.tipo_conta,
		previsto: temPrevisto ? { de: previstoDe, ate: fim } : null,
		resumo: {
			saldo_inicial: saldoInicial,
			recebido: r2(t.total_credito),
			pago: r2(t.total_debito),
			resultado: r2(t.total_credito - t.total_debito),
			entradas_contas: soma(contasSaida, 'entradas'),
			saidas_contas: soma(contasSaida, 'saidas'),
			saldo_final: saldoFinal,
			a_receber: aReceber,
			a_pagar: aPagar,
			vencidos_receber: prev && prev.atrasados ? r2(prev.atrasados.total_credito) : 0,
			vencidos_pagar: prev && prev.atrasados ? r2(prev.atrasados.total_debito) : 0,
			previsao_saldo: r2(saldoFinal + aReceber - aPagar),
			composicao: {
				titulos_recebidos: r2(t.receber),
				cartoes_creditados: r2(t.cartoes),
				cheques_compensados: r2(t.cheques_receb),
				titulos_pagos: r2(t.pagar),
				cheques_emitidos_compensados: r2(t.cheques_emit),
			},
		},
		contas: contasSaida,
		serie: [...dias.values()].sort((a, b) => a.data.localeCompare(b.data)).map((d) => ({
			data: d.data, recebido: r2(d.recebido), pago: r2(d.pago), a_receber: r2(d.a_receber), a_pagar: r2(d.a_pagar),
		})),
		a_receber: resumirLista(listaReceber),
		a_pagar: resumirLista(listaPagar),
		planos_recebidos: porPlano(recebidos),
		planos_pagos: porPlano(pagos),
	};
}

module.exports.consultar = async function (req, res) {
	try {
		if (!(await helper.verificarPermissao(PERMISSAO, req.userId))) {
			return res.status(403).json({ message: `Você não tem permissão para ver o Dashboard Financeiro.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHO} &gt; Marcar Acessar (${PERMISSAO})</small>` });
		}
		res.json(await montar(req));
	} catch (erro) {
		if (erro && erro.status) return res.status(erro.status).json({ message: erro.message });
		console.error('Erro em painel_financeiro:', erro);
		res.status(500).json({ message: 'Erro ao montar o Dashboard Financeiro.' });
	}
};

module.exports._interno = { porPlano, linhaLista };
