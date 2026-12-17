const helper = require('../../utils/helper.util');
const modulos = require('../../utils/modulos_cliente');
const rt = require('../../services/financeiro/relatorio_titulos');
const analise = require('../../services/financeiro/analise_centro_custo');
const receber = require('./contas_receber');
const pagamentos = require('./relatorio_pagamentos');

/*
 * Financeiro > Relatórios gerenciais > Análise por centro de custo (SAX Web): o "Análise por Centro de Custo" do menu
 * Financeiro do desktop (FINANCEIRO/forms_relatorio/u_relAnaliseFinanceira.pas e relatorioPagarRecebCentroCusto.fr3).
 * Recebimentos e pagamentos do período com o resultado (recebimentos − pagamentos), por centro de custo, plano
 * financeiro, projeto ou sem agrupamento; o título com rateio entra dividido pelas linhas do rateio.
 *
 *   GET /analise_centro_custo?tipo=analitico|sintetico&agrupar=centro_custo|plano_financeiro|projeto|nenhum
 *       &naturezas=recebimentos,pagamentos&situacao=todas|baixados|pendentes&tipo_data=lancamento|vencimento|pagamento|competencia
 *       &data_inicial=&data_final=&filial=&planos=&centros=&projetos=&nome=R|F&texto=&ordem=&direcao=&offset=&limit=
 *   GET /analise_centro_custo/opcoes   agrupamentos, naturezas liberadas, tipos de data, situações e empresas
 *
 * Permissões: o desktop não conferia nenhuma. Aqui os recebimentos pedem a 375.01 (Relatório de recebimentos) e os
 * pagamentos a 386.01 (Relatório de pagamentos), com a visibilidade das listagens de cada um; quem tem só uma vê só a
 * natureza dela (sem o resultado). O resultado fica 3 minutos em memória por usuário e filtros.
 */

const PERMISSOES = { recebimentos: '375.01', pagamentos: '386.01' };
const CAMINHO = 'Cadastros &gt; Colaboradores &gt; Busque o colaborador &gt; Permissões de Acesso &gt; Aba Financeiro &gt; Relatório Gerencial';
const MAX_MESES = 60;
const MAX_LISTA = 200;
const CACHE_MS = 3 * 60 * 1000;
const CACHE_MAX = 30;
const LIMITE_EXPORTACAO = 100000;
const cache = new Map();

const negado = () => ({
	status: 403,
	corpo: {
		message: 'Você não tem permissão para a análise por centro de custo: ela mostra os recebimentos com a permissão do Relatório de recebimentos e os pagamentos com a do Relatório de pagamentos.'
			+ `<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHO} &gt; 375 - Relatório de recebimentos (375.01) e/ou 386 - Relatório de pagamentos (386.01)</small>`,
		permissao: PERMISSOES.recebimentos,
	},
});

/** Naturezas que o usuário pode ver (pelas permissões dos relatórios de recebimentos e de pagamentos). */
async function naturezasLiberadas(req) {
	const lista = [];
	for (const [nat, codigo] of Object.entries(PERMISSOES)) {
		if (await helper.verificarPermissao(codigo, req.userId).catch(() => false)) lista.push(nat);
	}
	return lista;
}

/** Lista de códigos inteiros positivos ("1,2,3"), sem repetidos; null quando passa do limite. */
function listaDeCodigos(v) {
	const lista = [...new Set(String(v || '').split(',').map((x) => rt.inteiro(x)).filter((x) => x > 0))];
	return lista.length > MAX_LISTA ? null : lista;
}

const meses = (ini, fim) => (Number(fim.slice(0, 4)) * 12 + Number(fim.slice(5, 7))) - (Number(ini.slice(0, 4)) * 12 + Number(ini.slice(5, 7))) + 1;
const invalido = (message) => ({ erro: { status: 422, corpo: { message } } });

/** Permissões, filtros e empresas da requisição; { erro } quando algo não vale. */
async function contexto(req) {
	const liberadas = await naturezasLiberadas(req);
	if (!liberadas.length) return { erro: negado() };
	const q = req.query || {};

	const pedidas = q.naturezas ? String(q.naturezas).split(',').map((s) => s.trim()).filter((s) => analise.NATUREZAS[s]) : liberadas;
	const naturezas = liberadas.filter((nat) => pedidas.includes(nat));
	if (!naturezas.length) return invalido('Escolha recebimentos, pagamentos ou os dois.');

	if (!rt.dataValida(q.data_inicial) || !rt.dataValida(q.data_final)) return invalido('Informe a data inicial e a final.');
	if (q.data_final < q.data_inicial) return invalido('A data final é anterior à inicial.');
	if (meses(q.data_inicial, q.data_final) > MAX_MESES) return invalido(`Escolha um período de até ${MAX_MESES / 12} anos.`);

	const filtros = { planos: listaDeCodigos(q.planos), centros: listaDeCodigos(q.centros), projetos: listaDeCodigos(q.projetos) };
	if (Object.values(filtros).some((l) => l === null)) return invalido(`Escolha até ${MAX_LISTA} planos, centros de custo ou projetos.`);

	const emp = await rt.filiaisDoFiltro(req, q);
	if (emp.erro) return { erro: emp.erro };

	const projetoAtivo = await modulos.ativo('projeto').catch(() => false);
	let agrupar = analise.AGRUPAMENTOS[q.agrupar] ? q.agrupar : 'centro_custo';
	if (agrupar === 'projeto' && !projetoAtivo) agrupar = 'centro_custo';
	if (!projetoAtivo) filtros.projetos = [];

	const nomeParametro = await rt.parametro('EXIBIR_NOME_CLI_FOR');
	return {
		tipo: q.tipo === 'sintetico' ? 'sintetico' : 'analitico',
		agrupar,
		naturezas,
		liberadas,
		situacao: analise.SITUACOES[q.situacao] ? q.situacao : 'todas',
		tipoData: analise.TIPOS_DATA[q.tipo_data] ? q.tipo_data : 'lancamento',
		ini: q.data_inicial,
		fim: q.data_final,
		filiais: emp.lista,
		filtros,
		nome: ['R', 'F'].includes(q.nome) ? q.nome : (nomeParametro === 'F' ? 'F' : 'R'),
		usuario: rt.n(req.userId),
	};
}

/** Condições de visibilidade de cada natureza pedida (as das listagens de Contas a receber e de Pagamentos). */
async function acessosDe(req, ctx) {
	const acessos = {};
	if (ctx.naturezas.includes('recebimentos')) {
		// A permissão da tela é a 375 (como o Relatório de recebimentos, não exige a 102.01)
		const acesso = { ...(await receber.acessoRecebimentos(req)), permitido: true };
		const regra = receber.condicaoAcesso(acesso, 'ct_receb').replace(/^ AND /, '');
		acessos.recebimentos = regra ? [regra] : [];
	}
	if (ctx.naturezas.includes('pagamentos')) acessos.pagamentos = (await pagamentos.acessoPagamentos(req)).regras;
	return acessos;
}

/** Análise montada (sem paginação), com cache de 3 minutos por usuário, base e filtros. */
async function analiseCacheada(req, ctx) {
	const acessos = await acessosDe(req, ctx);
	const chave = JSON.stringify([rt.P(), ctx.usuario, ctx.agrupar, ctx.naturezas, ctx.situacao, ctx.tipoData, ctx.ini, ctx.fim, ctx.filiais, ctx.filtros, ctx.nome, acessos]);
	const guardado = cache.get(chave);
	if (guardado && Date.now() - guardado.em < CACHE_MS) return guardado;
	const r = await analise.montar(ctx, acessos);
	if (r.excedeu) return r;
	const novo = { ...r, em: Date.now() };
	if (cache.size >= CACHE_MAX) cache.delete(cache.keys().next().value);
	cache.set(chave, novo);
	return novo;
}

/** Resposta: resumo e grupos sempre; no analítico, a página das partes com os subtotais dos grupos que aparecem nela. */
function responder(res, ctx, r, q) {
	if (r.excedeu) {
		return res.status(422).json({ message: `A análise passa de ${rt.LIMITE_TITULOS.toLocaleString('pt-BR')} títulos. Escolha um período menor ou mais filtros.` });
	}
	const a = analise.AGRUPAMENTOS[ctx.agrupar];
	const texto = rt.semAcento(String(q.texto || '').trim());
	let titulos = r.titulos;
	if (texto) titulos = titulos.filter((t) => rt.semAcento(`${t.pessoa_nome} ${t.documento} ${t.grupo_nome} ${t.codigo}`).includes(texto));
	const grupos = texto ? analise.agrupar(titulos, r.naturezas) : r.grupos;
	const resumo = texto ? (() => {
		const o = {};
		for (const nat of r.naturezas) o[nat] = analise.somar(titulos.filter((t) => t.natureza === nat));
		o.resultado = analise.resultado(o.recebimentos, o.pagamentos);
		return o;
	})() : r.resumo;

	const comum = {
		tipo: ctx.tipo, agrupar: ctx.agrupar, agrupamento: a.rotulo, naturezas: r.naturezas, liberadas: ctx.liberadas,
		situacao: ctx.situacao, tipo_data: ctx.tipoData, data_inicial: ctx.ini, data_final: ctx.fim,
		resumo, grupos_total: grupos.length,
	};
	const offset = Math.max(0, rt.n(q.offset));
	const limite = String(q.limit) === '-1' ? LIMITE_EXPORTACAO : Math.min(rt.n(q.limit) || 50, 500);

	if (ctx.tipo === 'sintetico') {
		return res.json({ ...comum, data: grupos.slice(offset, offset + limite), total: grupos.length });
	}
	const lista = analise.ordenar(titulos, grupos, q.ordem, q.direcao);
	const pagina = lista.slice(offset, offset + limite).map((t) => ({ ...t, valor: rt.r2(t.valor), valor_pago: rt.r2(t.valor_pago) }));
	// Subtotal de cada natureza + grupo que aparece na página (a tela desenha a linha do grupo antes da primeira parte dele)
	const subtotais = {};
	for (const t of pagina) {
		const k = `${t.natureza}|${t.grupo_chave}`;
		if (subtotais[k]) continue;
		const g = grupos.find((x) => x.chave === t.grupo_chave);
		subtotais[k] = { nome: t.grupo_nome, ...(g && g[t.natureza] ? g[t.natureza] : analise.somar([])) };
	}
	return res.json({ ...comum, data: pagina, total: lista.length, subtotais });
}

module.exports.listar = async function (req, res) {
	try {
		const ctx = await contexto(req);
		if (ctx.erro) return res.status(ctx.erro.status).json(ctx.erro.corpo);
		return responder(res, ctx, await analiseCacheada(req, ctx), req.query || {});
	} catch (erro) {
		console.error('Erro em analise_centro_custo:', erro);
		res.status(500).json({ message: 'Erro ao montar a análise por centro de custo.' });
	}
};

module.exports.opcoes = async function (req, res) {
	try {
		const liberadas = await naturezasLiberadas(req);
		if (!liberadas.length) {
			const e = negado();
			return res.status(e.status).json(e.corpo);
		}
		const [empresas, projeto] = await Promise.all([rt.empresasDoUsuario(req), modulos.ativo('projeto').catch(() => false)]);
		const hoje = new Date();
		const ini = new Date(hoje.getFullYear(), hoje.getMonth(), 1);
		const fim = new Date(hoje.getFullYear(), hoje.getMonth() + 1, 0);
		res.json({
			naturezas: liberadas.map((valor) => ({ valor, texto: analise.NATUREZAS[valor].rotulo })),
			agrupamentos: Object.entries(analise.AGRUPAMENTOS).filter(([, a]) => !a.modulo || projeto).map(([valor, a]) => ({ valor, texto: a.rotulo })),
			tipos_data: Object.entries(analise.TIPOS_DATA).map(([valor, t]) => ({ valor, texto: t.rotulo })),
			situacoes: Object.entries(analise.SITUACOES).map(([valor, texto]) => ({ valor, texto })),
			empresas,
			projeto,
			padroes: { data_inicial: rt.iso(ini), data_final: rt.iso(fim), agrupar: 'centro_custo', tipo_data: 'lancamento', situacao: 'todas' },
			limites: { meses: MAX_MESES, lista: MAX_LISTA },
		});
	} catch (erro) {
		console.error('Erro em analise_centro_custo/opcoes:', erro);
		res.status(500).json({ message: 'Erro ao carregar as opções da análise.' });
	}
};

// Para os testes
module.exports._interno = { contexto, acessosDe, responder, naturezasLiberadas, listaDeCodigos, cache };
