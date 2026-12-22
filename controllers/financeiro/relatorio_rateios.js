const helper = require('../../utils/helper.util');
const { compilar, ErroFiltro } = require('../../utils/filtro_avancado');
const { colunasValidas, colunasPadrao } = require('../../utils/colunas_grid');
const rt = require('../../services/financeiro/relatorio_titulos');
const rateios = require('../../services/financeiro/relatorio_rateios');
const receber = require('./contas_receber');
const pagamentos = require('./relatorio_pagamentos');
const cat = require('./relatorio_rateios_filtros');

/*
 * Financeiro > Relatórios gerenciais > Relatório de rateios (SAX Web): as linhas do rateio dos títulos a receber e a
 * pagar, por plano financeiro, centro de custo, projeto, atividade, cliente/fornecedor ou empresa.
 *
 *   GET /relatorio_rateios?tipo=analitico|sintetico&agrupar=&naturezas=recebimentos,pagamentos&situacao=todas|abertos|baixados
 *       &titulos=gerados|originais|todos&filial=&cliente=&fornecedor=&tipo_data=lancamento|vencimento|pagamento
 *       &data_inicial=&data_final=&nome=R|F&avancado=&colunas=&texto=&ordem=&direcao=&offset=&limit=&somente_total=1
 *   GET /relatorio_rateios/opcoes    agrupamentos, naturezas liberadas, datas, situações e empresas
 *   GET /relatorio_rateios/filtros   catálogo do filtro avançado
 *
 * Diferenças do desktop (decisões de 22/12/2026):
 *   - o desktop exigia a 102.33 e a 115.21 juntas; aqui abre com qualquer uma, e cada permissão mostra o seu lado;
 *   - título agrupado em outro fica de fora por padrão (o desktop somava o original e o gerado);
 *   - só as empresas liberadas, com a visibilidade das listagens de Recebimentos e de Pagamentos;
 *   - o percentual não é totalizado; o título em que a soma do rateio não fecha com o valor vem marcado.
 */

const CAMINHO = 'Cadastros &gt; Colaboradores &gt; Busque o colaborador &gt; Permissões de Acesso &gt; Aba Financeiro';
const AVISO_SEM_EMPRESA = 'Seu usuário não está vinculado a nenhuma empresa, por isso nenhum título aparece. Peça a um supervisor para vincular, no cadastro do seu colaborador, as empresas que você pode acessar.';
const LIMITE_EXPORTACAO = 100000;
const cache = new Map();

const negado = () => ({
	status: 403,
	corpo: {
		message: 'Você não tem permissão para o relatório de rateios: ele mostra os recebimentos com a permissão de ratear recebimentos e os pagamentos com a de ratear pagamentos.'
			+ `<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHO} &gt; 102 - Recebimentos (102.33) e/ou 115 - Pagamentos (115.21)</small>`,
		permissao: cat.NATUREZAS.recebimentos.permissao,
	},
});
const invalido = (message) => ({ erro: { status: 422, corpo: { message } } });

/** Naturezas que o usuário pode ver (102.33 recebimentos, 115.21 pagamentos). */
async function naturezasLiberadas(req) {
	const lista = [];
	for (const [nat, c] of Object.entries(cat.NATUREZAS)) {
		if (await helper.verificarPermissao(c.permissao, req.userId).catch(() => false)) lista.push(nat);
	}
	return lista;
}

/** Condições de visibilidade de cada natureza (as das listagens de Recebimentos e de Pagamentos) e o aviso de lista vazia. */
async function acessosDe(req, naturezas) {
	const acessos = {};
	const avisos = [];
	if (naturezas.includes('recebimentos')) {
		// A permissão da tela é a 102.33 (não exige também a 102.01, como nos outros relatórios gerenciais)
		const regra = receber.condicaoAcesso({ ...(await receber.acessoRecebimentos(req)), permitido: true }, 'ct_receb').replace(/^ AND /, '');
		acessos.recebimentos = regra ? [regra] : [];
	}
	if (naturezas.includes('pagamentos')) {
		const { regras, aviso } = await pagamentos.acessoPagamentos(req);
		acessos.pagamentos = regras;
		// Os recebimentos podem continuar aparecendo: o aviso fala só dos pagamentos
		if (aviso) avisos.push(aviso.replace('nenhum título aparece', 'nenhum pagamento aparece'));
	}
	return { acessos, aviso: avisos.join(' ') || null };
}

/** Permissões, filtros, visibilidade, filtro avançado e colunas da requisição; { erro } quando algo não vale. */
async function contexto(req) {
	const liberadas = await naturezasLiberadas(req);
	if (!liberadas.length) return { erro: negado() };
	const q = req.query || {};

	const pedidas = q.naturezas ? String(q.naturezas).split(',').map((s) => s.trim()).filter((s) => cat.NATUREZAS[s]) : liberadas;
	let naturezas = liberadas.filter((nat) => pedidas.includes(nat));
	if (!naturezas.length) return invalido('Escolha recebimentos, pagamentos ou os dois.');
	// Só um cliente (ou só um fornecedor) escolhido deixa apenas a natureza dele
	const pessoas = { recebimentos: rt.inteiro(q.cliente), pagamentos: rt.inteiro(q.fornecedor) };
	if (!!pessoas.recebimentos !== !!pessoas.pagamentos) naturezas = naturezas.filter((nat) => pessoas[nat]);

	const per = rt.periodo(q);
	if (per.erro) return { erro: per.erro };
	const emp = await rt.filiaisDoFiltro(req, q);
	if (emp.erro) return { erro: emp.erro };

	const permitido = await cat.permitido(req);
	let avancado = null;
	if (q.avancado) {
		try {
			avancado = Object.fromEntries(Object.keys(cat.NATUREZAS).map((nat) => [nat, compilar(q.avancado, cat.camposDe(nat), { permitido })]));
		} catch (e) {
			if (e instanceof ErroFiltro) return invalido(e.message);
			throw e;
		}
	}

	const { acessos, aviso } = await acessosDe(req, naturezas);
	const catalogo = cat.colunas();
	const agrupar = cat.AGRUPAMENTOS[q.agrupar] && permitido(q.agrupar, cat.AGRUPAMENTOS[q.agrupar]) ? q.agrupar : 'nenhum';
	return {
		tipo: q.tipo === 'sintetico' ? 'sintetico' : 'analitico',
		agrupar, naturezas, liberadas, pessoas, avancado, acessos,
		situacao: cat.SITUACOES[q.situacao] ? q.situacao : 'todas',
		titulos: cat.TITULOS[q.titulos] ? q.titulos : 'gerados',
		tipoData: cat.TIPOS_DATA[q.tipo_data] ? q.tipo_data : 'lancamento',
		ini: per.ini, fim: per.fim, filiais: emp.lista,
		aviso: emp.lista && !emp.lista.length ? AVISO_SEM_EMPRESA : aviso,
		colunas: q.colunas ? colunasValidas(catalogo, q.colunas, permitido) : colunasPadrao(catalogo, permitido),
		nome: ['R', 'F'].includes(q.nome) ? q.nome : ((await rt.parametro('EXIBIR_NOME_CLI_FOR')) === 'F' ? 'F' : 'R'),
		usuario: rt.n(req.userId),
	};
}

/** Linhas do relatório, com cache de 3 minutos por base, usuário e filtros (busca, ordem e páginas não consultam de novo). */
function resultado(ctx, req) {
	const chave = JSON.stringify([rt.P(), ctx.usuario, ctx.agrupar, ctx.naturezas, ctx.pessoas, ctx.situacao, ctx.titulos, ctx.tipoData, ctx.ini, ctx.fim,
		ctx.filiais, ctx.nome, ctx.acessos, req.query.avancado || '']);
	return rt.cacheado(cache, chave, cat.AGRUPAMENTOS[ctx.agrupar], () => rateios.montar(ctx, ctx.acessos));
}

function responder(res, ctx, r, q) {
	if (r.excedeu) {
		return res.status(422).json({ message: `O relatório passa de ${rt.LIMITE_TITULOS.toLocaleString('pt-BR')} linhas. Escolha um período ou mais filtros.` });
	}
	const a = cat.AGRUPAMENTOS[ctx.agrupar];
	const texto = rt.semAcento(String(q.texto || '').trim());
	const linhas = texto ? r.titulos.filter((t) => rt.semAcento([t.pessoa_nome, t.pessoa_sub, t.documento, t.codigo, t.plano_financeiro_nome, t.centro_custo_nome, t.projeto_nome].join(' ')).includes(texto)) : r.titulos;

	const resumo = Object.fromEntries(ctx.naturezas.map((nat) => [nat, rateios.somar(linhas.filter((t) => t.natureza === nat))]));
	const grupos = rateios.agrupar(linhas, ctx.agrupar, resumo);
	if (q.somente_total === '1') return res.json({ total: ctx.tipo === 'sintetico' ? grupos.length : linhas.length });

	const direcao = q.direcao === 'desc' ? 'desc' : 'asc';
	const offset = Math.max(0, rt.n(q.offset));
	const limite = String(q.limit) === '-1' ? LIMITE_EXPORTACAO : Math.min(rt.n(q.limit) || 50, 500);
	const comum = {
		tipo: ctx.tipo, agrupar: ctx.agrupar, agrupamento: a.rotulo, naturezas: ctx.naturezas, liberadas: ctx.liberadas,
		resumo, grupos_total: grupos.length, colunas: ctx.colunas, nome: ctx.nome, ...(ctx.aviso ? { aviso: ctx.aviso } : {}),
	};
	if (ctx.tipo === 'sintetico') {
		return res.json({ ...comum, data: rateios.ordenarGrupos(grupos, q.ordem, direcao, a).slice(offset, offset + limite), total: grupos.length });
	}
	const { lista, campo } = rateios.ordenarLinhas(linhas, grupos, q.ordem, direcao);
	const pagina = lista.slice(offset, offset + limite);
	// Subtotais dos grupos da página (a tela desenha a linha do grupo antes da primeira linha dele)
	const naPagina = new Set(pagina.map(rateios.chaveGrupo));
	const subtotais = Object.fromEntries(grupos.filter((g) => naPagina.has(g.id)).map((g) => [g.id, g]));
	return res.json({ ...comum, data: pagina, total: lista.length, subtotais, ordem: campo, direcao });
}

module.exports.listar = async function (req, res) {
	try {
		const ctx = await contexto(req);
		if (ctx.erro) return res.status(ctx.erro.status).json(ctx.erro.corpo);
		return responder(res, ctx, await resultado(ctx, req), req.query || {});
	} catch (erro) {
		console.error('Erro em relatorio_rateios:', erro);
		res.status(500).json({ message: 'Erro ao montar o relatório de rateios.' });
	}
};

/** Responde com o que `montar` devolver, só para quem tem ao menos uma das permissões. */
const comPermissao = (montar, mensagem) => async function (req, res) {
	try {
		const liberadas = await naturezasLiberadas(req);
		if (!liberadas.length) {
			const e = negado();
			return res.status(e.status).json(e.corpo);
		}
		res.json(await montar(req, liberadas));
	} catch (erro) {
		console.error('Erro em relatorio_rateios:', erro);
		res.status(500).json({ message: mensagem });
	}
};

const lista = (o) => Object.entries(o).map(([valor, x]) => ({ valor, texto: x.rotulo || x }));

module.exports.opcoes = comPermissao(async (req, liberadas) => {
	const [empresas, projeto, nome] = await Promise.all([rt.empresasDoUsuario(req), cat.projetoAtivo(), rt.parametro('EXIBIR_NOME_CLI_FOR')]);
	const hoje = new Date();
	return {
		naturezas: lista(cat.NATUREZAS).filter((x) => liberadas.includes(x.valor)),
		agrupamentos: cat.agrupamentosPublicos(projeto),
		tipos_data: lista(cat.TIPOS_DATA),
		situacoes: lista(cat.SITUACOES),
		titulos: lista(cat.TITULOS),
		empresas,
		nome_exibido: nome === 'F' ? 'F' : 'R',
		// Como o desktop: do primeiro dia do mês até hoje, pelo lançamento
		padroes: { data_inicial: rt.iso(new Date(hoje.getFullYear(), hoje.getMonth(), 1)), data_final: rt.iso(hoje), tipo_data: 'lancamento' },
	};
}, 'Erro ao carregar as opções do relatório.');

module.exports.filtros = comPermissao((req) => cat.catalogo(req), 'Erro ao carregar os filtros avançados.');

// Para os testes
module.exports._interno = { contexto, acessosDe, naturezasLiberadas, responder, cache };
