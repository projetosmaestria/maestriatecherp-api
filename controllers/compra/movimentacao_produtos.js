const { QueryTypes } = require('sequelize');
const db_principal = require('../../databases/sq_principal');
const bancoEmpresa = require('../../utils/banco_empresa');
const helper = require('../../utils/helper.util');
const filiais = require('../../utils/filiais_usuario');
const servico = require('../../services/estoque/movimentacao_produtos');
const movimentacao = require('./movimentacao_estoque');
const planilha = require('./planilha_estoque');
const filtrosPlanilha = require('./planilha_estoque_filtros');
const extrato = require('./extrato_produtos');
const {
	ErroFiltro, inteiro, simNao, dataIso, codigo, opcao, lerTransacao, lerSubgrupo, lerPaginacao, responder, hoje, paraLista,
} = require('../../utils/filtros_relatorio');

/*
 * Compras e Estoque > Estoque > Movimentação de produtos (desktop VENDAS/RELMOVIMENTACAO.pas, TRel_Movimentacao; menu
 * Compras > Relatórios Gerenciais > Movimentação de Produtos; permissão 059.01). Só HTTP aqui; consultas e montagem em
 * services/estoque/movimentacao_produtos.js e decisões em docs/movimentacao_produtos/01_levantamento.md.
 *
 *   GET /movimentacao_produtos          agrupar (nenhum | analitico | sintetico), data_inicial e data_final (obrigatórias),
 *                                       filial, setor, produto, lote, grupo, subgrupo, marca, categoria, fornecedor,
 *                                       movimento, ent_sai (E | S), estoque, situacao, transacao (filial:codigo), serie,
 *                                       unidade, custo, ordem, somente_lote (S), lotes (S), situacao_lote, offset e limit
 *   GET /movimentacao_produtos/opcoes   listas, padrões, casas decimais, permissões e limites
 *
 * Permissões: 059.01 (Estoque > Relatórios > 059 - Movimentação de produtos/séries/lotes > Acessar), como o desktop;
 * 009.11 para ver custos (o desktop mostrava o custo a todos).
 */

const PERMISSAO = extrato.PERMISSAO;
const PERMISSAO_CUSTOS = '009.11';
const CAMINHO = 'Cadastros &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Venda e Faturamento &gt; Estoque &gt; Relatórios';
const LIMITE_PAGINA = 200;
// Exportação (limit -1): acima disso pede um filtro menor
const LIMITE_EXPORTACAO_MOVIMENTOS = 20000;
const LIMITE_EXPORTACAO_PRODUTOS = 20000;
// Período máximo (o relatório lê movimento a movimento)
const MAXIMO_DIAS = 366 * 2;

const PRINCIPAL = () => bancoEmpresa.banco('principal');
const consultar = (sql, replacements = {}) => db_principal.query(sql, { type: QueryTypes.SELECT, replacements });

async function exigir(req, res) {
	if (await helper.verificarPermissao(PERMISSAO.codigo, req.userId)) return true;
	res.status(403).json({
		message: `Você não tem permissão para emitir a movimentação de produtos.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHO} &gt; ${PERMISSAO.item} (${PERMISSAO.codigo})</small>`,
		permissao: PERMISSAO.codigo,
	});
	return false;
}

const dias = (de, ate) => Math.round((Date.parse(`${ate}T00:00:00Z`) - Date.parse(`${de}T00:00:00Z`)) / 86400000);

/** Filtros validados; os setores saem das empresas liberadas (e do setor escolhido). */
async function lerFiltros(req) {
	const q = req.query || {};
	const grupo = inteiro(q.grupo);
	const sub = lerSubgrupo(q.subgrupo, grupo);
	const f = {
		agrupar: opcao(q.agrupar, servico.AGRUPAMENTOS, 'analitico'),
		ordem: opcao(q.ordem, servico.ORDENS, 'descricao'),
		data_inicial: dataIso(q.data_inicial),
		data_final: dataIso(q.data_final),
		filial: inteiro(q.filial),
		setor: inteiro(q.setor),
		produto: codigo(q.produto),
		lote: String(q.lote ?? '').trim().slice(0, 60),
		grupo: sub.grupo,
		subgrupo: sub.subgrupo,
		marca: inteiro(q.marca),
		categoria: inteiro(q.categoria),
		fornecedor: codigo(q.fornecedor),
		movimento: String(q.movimento ?? '').trim().toLowerCase(),
		ent_sai: String(q.ent_sai ?? '').trim().toUpperCase(),
		estoque: opcao(q.estoque, servico.ESTOQUE, 'movimentou'),
		situacao: opcao(q.situacao, servico.SITUACOES, 'normal'),
		transacao: lerTransacao(q.transacao),
		serie: inteiro(q.serie),
		unidade: opcao(q.unidade, servico.UNIDADES, 'saida'),
		custo: opcao(q.custo, servico.CUSTOS, 'medio'),
		somente_lote: simNao(q.somente_lote),
		lotes: simNao(q.lotes),
		situacao_lote: opcao(q.situacao_lote, servico.SITUACOES_LOTE, 'ativo'),
	};
	if (!f.data_inicial || !f.data_final) throw new ErroFiltro('Informe a data inicial e a data final do período.');
	if (f.data_inicial > f.data_final) throw new ErroFiltro('A data inicial não pode ser depois da data final.');
	if (dias(f.data_inicial, f.data_final) > MAXIMO_DIAS) throw new ErroFiltro('Use um período de até 2 anos.');
	if (f.movimento && !servico.MOVIMENTOS[f.movimento]) throw new ErroFiltro(`Movimento inválido: ${f.movimento}. Use ${Object.keys(servico.MOVIMENTOS).join(', ')}.`);
	if (f.ent_sai && !['E', 'S'].includes(f.ent_sai)) throw new ErroFiltro('Entrada/saída inválida: use E ou S.');
	if (f.subgrupo && !f.grupo) throw new ErroFiltro('Escolha o grupo do subgrupo.');
	// Transação e série são da nota: só com o faturamento (no desktop ficavam desabilitadas nos outros movimentos)
	if ((f.transacao || f.serie) && f.movimento && f.movimento !== 'faturamento') throw new ErroFiltro('Transação e série valem só para o movimento Faturamento.');

	const liberados = await planilha.setoresLiberados(req, f.filial);
	const setores = f.setor ? liberados.filter((s) => s.codigo === f.setor) : liberados;
	if (f.setor && !setores.length) throw new ErroFiltro('Setor inexistente ou de uma empresa não liberada para você.', 403);
	f.setores = setores.map((s) => s.codigo);
	return f;
}

/** Cadastro (descrição, referência, código de barras, unidade exibida) de cada produto. */
async function cadastroDosProdutos(produtos, unidade) {
	const cadastro = await movimentacao.cadastro.cadastroProdutos(produtos);
	const mapa = new Map();
	for (const p of produtos) {
		const c = cadastro.get(p);
		const un = c ? movimentacao.cadastro.unidadeExibida(c, unidade) : { sigla: '', fator: 1 };
		mapa.set(p, {
			produto: p, descricao: String((c && c.descricao) || `Produto ${p}`).trim(), referencia: String((c && c.referencia) || '').trim(),
			codigo_barras: String((c && c.codigo_barras) || '').trim(), unidade: un.sigla, fator: un.fator,
		});
	}
	return mapa;
}

const semFator = ({ fator, ...resto }) => resto;

// Nome do documento dos movimentos sem nota nem movimento interno (o desktop mostrava só a chave)
const DOCUMENTO_POR_TIPO = { B: 'Balanço', I: 'Inventário', E: 'Expedição', C: 'Corretor de estoque', R: 'Requerimento', J: 'Ajuste de empenho' };
const PRODUCAO = ['P', 'PU', 'PP', 'PED', 'PSD', 'PST'];

function nomeDoDocumento(m) {
	if (m.lote_montagem) return `Lote de montagem nº ${m.lote_montagem}`;
	if (PRODUCAO.includes(m.tipo)) return m.chave ? `Produção nº ${m.chave}` : '';
	return DOCUMENTO_POR_TIPO[m.tipo] && m.chave ? `${DOCUMENTO_POR_TIPO[m.tipo]} nº ${m.chave}` : null;
}

/** Documento (nota ou movimento interno) e cliente/fornecedor; o produto de origem (ORIGEM) também é da nota. */
async function completarDocumentos(movimentos) {
	const copia = movimentos.map((m) => ({ ...m, tipo: m.tipo === 'ORIGEM' ? 'F' : m.tipo }));
	await movimentacao.documentos(copia);
	movimentos.forEach((m, i) => {
		const { documento, participante } = copia[i];
		const nome = documento && documento.tipo === 'outro' ? nomeDoDocumento(m) : null;
		m.documento = nome !== null ? { ...documento, texto: nome } : documento;
		m.participante = participante;
	});
}

/** Contexto comum da montagem das linhas de movimento. */
async function contextoDosMovimentos(f, movimentos, verCustos) {
	await completarDocumentos(movimentos);
	const [nomes, lotes] = await Promise.all([
		servico.responsaveis(movimentos),
		f.lotes ? movimentacao.lotesDosMovimentos(movimentos.map((m) => m.codigo)) : null,
	]);
	return { custo: f.custo, verCustos, tipos: movimentacao.TIPOS, nomes, lotes };
}

/** Lotes do movimento na situação escolhida (ativos/inativos) quando a tela pede os lotes. */
async function filtrarLotesPorSituacao(f, lotes) {
	if (!lotes || f.situacao_lote === 'todos') return lotes;
	const codigos = [...new Set([...lotes.values()].flat().map((l) => l.lote_serie))];
	if (!codigos.length) return lotes;
	const linhas = await consultar(`SELECT CODIGO codigo FROM ${bancoEmpresa.banco('publico')}.lotes_series
		WHERE CODIGO IN (:codigos) AND ${f.situacao_lote === 'ativo' ? "ATIVO <> 'N'" : "ATIVO = 'N'"}`, { codigos });
	const validos = new Set(linhas.map((l) => Number(l.codigo)));
	return new Map([...lotes].map(([mvto, lista]) => [mvto, lista.filter((l) => validos.has(l.lote_serie))]));
}

/** Analítico da página: um bloco por produto com saldo anterior, movimentos, saldo acumulado e totais. */
async function montarAnalitico(f, produtos, cadastro, verCustos) {
	const movimentos = await servico.movimentosDosProdutos(f, produtos);
	const [ctx, saldos] = await Promise.all([contextoDosMovimentos(f, movimentos, verCustos), servico.saldos(f, produtos)]);
	ctx.lotes = await filtrarLotesPorSituacao(f, ctx.lotes);
	const porProduto = new Map(produtos.map((p) => [p, []]));
	for (const m of movimentos) porProduto.get(m.produto).push(m);
	return produtos.map((p) => {
		const cad = cadastro.get(p);
		const lista = porProduto.get(p);
		return servico.montarProdutoAnalitico(semFator(cad), lista, {
			...ctx, fator: cad.fator, saldo: saldos.get(p),
		});
	});
}

/** Lista sem agrupar: uma linha por movimento, com o produto. */
async function montarLista(f, movimentos, verCustos) {
	const produtos = [...new Set(movimentos.map((m) => m.produto))];
	const [cadastro, ctx] = await Promise.all([cadastroDosProdutos(produtos, f.unidade), contextoDosMovimentos(f, movimentos, verCustos)]);
	ctx.lotes = await filtrarLotesPorSituacao(f, ctx.lotes);
	return movimentos.map((m) => {
		const cad = cadastro.get(m.produto);
		const { linha } = servico.linhaDoMovimento(m, { ...ctx, fator: cad.fator });
		return { ...semFator(cad), ...linha };
	});
}

/** Sintético da página: uma linha por produto. */
async function montarSintetico(f, produtos, cadastro, verCustos) {
	const totais = await servico.totaisDosProdutos(f, produtos);
	return produtos.map((p) => {
		const cad = cadastro.get(p);
		return servico.montarLinhaSintetica(semFator(cad), { fator: cad.fator, totais: totais.get(p), verCustos });
	});
}

/** Confere o tamanho da exportação (limit -1). */
function conferirExportacao(f, totais) {
	const porMovimento = f.agrupar !== 'sintetico';
	if (porMovimento && totais.movimentos > LIMITE_EXPORTACAO_MOVIMENTOS) {
		throw new ErroFiltro(`O filtro tem ${totais.movimentos.toLocaleString('pt-BR')} movimentos. Exporte no máximo ${LIMITE_EXPORTACAO_MOVIMENTOS.toLocaleString('pt-BR')}: escolha um período menor ou mais filtros.`);
	}
	if (!porMovimento && totais.produtos > LIMITE_EXPORTACAO_PRODUTOS) {
		throw new ErroFiltro(`O filtro tem ${totais.produtos.toLocaleString('pt-BR')} produtos. Exporte no máximo ${LIMITE_EXPORTACAO_PRODUTOS.toLocaleString('pt-BR')}: use mais filtros.`);
	}
}

/** GET /movimentacao_produtos */
async function index(req, res) {
	await responder(res, async () => {
		if (!(await exigir(req, res))) return;
		const f = await lerFiltros(req);
		const paginacao = lerPaginacao(req.query, LIMITE_PAGINA);
		const [verCustos, casas] = await Promise.all([helper.verificarPermissao(PERMISSAO_CUSTOS, req.userId), planilha.casasDecimais(f.filial)]);
		const produtos = f.setores.length ? await servico.listarProdutos(f) : [];
		const totais = { produtos: produtos.length, movimentos: produtos.reduce((s, p) => s + p.movimentos, 0) };
		if (paginacao.limit <= 0) conferirExportacao(f, totais);
		if (verCustos && produtos.length) {
			const gerais = await servico.totaisGerais(f);
			Object.assign(totais, { custo_entradas: gerais.custo_entradas, custo_saidas: gerais.custo_saidas });
		}

		let data;
		if (f.agrupar === 'nenhum') {
			const movimentos = produtos.length ? await servico.paginaDeMovimentos(f, paginacao) : [];
			data = await montarLista(f, movimentos, verCustos);
		} else {
			const fatia = (paginacao.limit > 0 ? produtos.slice(paginacao.offset, paginacao.offset + paginacao.limit) : produtos).map((p) => p.produto);
			const cadastro = await cadastroDosProdutos(fatia, f.unidade);
			data = f.agrupar === 'sintetico' ? await montarSintetico(f, fatia, cadastro, verCustos) : await montarAnalitico(f, fatia, cadastro, verCustos);
		}
		res.json({
			total: f.agrupar === 'nenhum' ? totais.movimentos : totais.produtos,
			totais,
			data,
			contexto: {
				agrupar: f.agrupar, unidade: f.unidade, custo: f.custo, lotes: f.lotes, ver_custos: !!verCustos, casas,
				filtro_de_nota: servico.temFiltroDeNota(f),
			},
		});
	}, 'Não foi possível montar a movimentação de produtos agora. Tente novamente.');
}

/** Como o parâmetro CONTR_LOTE_SERIE nomeia o controle (L lote, S série, outro série/lote). */
async function nomeDoControleDeLote() {
	const [p] = await consultar(`SELECT CONTR_LOTE_SERIE c FROM ${PRINCIPAL()}.parametros LIMIT 1`).catch(() => []);
	const c = String((p && p.c) || '').trim().toUpperCase();
	if (c === 'L') return 'Lote';
	if (c === 'S') return 'Série';
	return 'Série/lote';
}

/** GET /movimentacao_produtos/opcoes */
async function opcoes(req, res) {
	await responder(res, async () => {
		if (!(await exigir(req, res))) return;
		const condFilial = await filiais.condicao(req, 'FILIAL');
		const [setores, ts, listas, casas, verCustos, empresas, controleLote] = await Promise.all([
			planilha.setoresLiberados(req, 0), extrato.transacoesESeries(req), filtrosPlanilha.listas(), planilha.casasDecimais(0),
			helper.verificarPermissao(PERMISSAO_CUSTOS, req.userId),
			consultar(`SELECT FILIAL codigo, COALESCE(NULLIF(TRIM(NOME_FANTASIA), ''), NOME_REDUZ, RAZAO_SOCIAL) nome FROM ${PRINCIPAL()}.empresas
				WHERE COALESCE(ATIVO, 'S') <> 'N'${condFilial} ORDER BY FILIAL`).catch(() => []),
			nomeDoControleDeLote(),
		]);
		const dia = hoje();
		res.json({
			empresas: empresas.map((e) => ({ codigo: Number(e.codigo), nome: e.nome })),
			setores: setores.map(({ codigo: cod, nome, filial, empresa, ativo }) => ({ codigo: cod, nome, filial, empresa, ativo })),
			movimentos: paraLista(servico.MOVIMENTOS),
			transacoes: ts.transacoes, series: ts.series,
			grupos: listas.grupo, subgrupos: listas.subgrupo, marcas: listas.marca, categorias: listas.categoria,
			agrupamentos: paraLista(servico.AGRUPAMENTOS), ordens: paraLista(servico.ORDENS), unidades: paraLista(servico.UNIDADES),
			situacoes: paraLista(servico.SITUACOES), estoque: paraLista(servico.ESTOQUE), custos: paraLista(servico.CUSTOS),
			situacoes_lote: paraLista(servico.SITUACOES_LOTE),
			controle_lote: controleLote,
			padroes: {
				agrupar: 'analitico', ordem: 'descricao', data_inicial: `${dia.slice(0, 8)}01`, data_final: dia, unidade: 'saida',
				situacao: 'normal', estoque: 'movimentou', custo: 'medio', situacao_lote: 'ativo',
			},
			casas,
			permissoes: { custos: !!verCustos },
			limites: { pagina: LIMITE_PAGINA, exportacao_movimentos: LIMITE_EXPORTACAO_MOVIMENTOS, exportacao_produtos: LIMITE_EXPORTACAO_PRODUTOS, dias: MAXIMO_DIAS },
		});
	}, 'Não foi possível carregar as opções da tela.');
}

module.exports = { index, opcoes, lerFiltros, LIMITE_EXPORTACAO_MOVIMENTOS, LIMITE_EXPORTACAO_PRODUTOS };
