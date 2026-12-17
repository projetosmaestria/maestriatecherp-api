const { QueryTypes } = require('sequelize');
const db_principal = require('../../databases/sq_principal');
const bancoEmpresa = require('../../utils/banco_empresa');
const helper = require('../../utils/helper.util');
const filiais = require('../../utils/filiais_usuario');
const servico = require('../../services/estoque/movimentacao_intervalos');
const movimentacao = require('./movimentacao_estoque');
const planilha = require('./planilha_estoque');
const filtrosPlanilha = require('./planilha_estoque_filtros');
const extrato = require('./extrato_produtos');
const {
	ErroFiltro, inteiro, dataIso, codigo, opcao, lerTransacoes, lerSubgrupo, lerPaginacao, responder, hoje, paraLista,
} = require('../../utils/filtros_relatorio');

/*
 * Compras e Estoque > Estoque > Movimentação por intervalo (desktop VENDAS/CurvaABC.pas, TForm_CurvaABC; menu Compras >
 * Relatórios Gerenciais > Movimentação de produtos por intervalo; permissão 030.01). Só HTTP aqui; consultas e montagem
 * em services/estoque/movimentacao_intervalos.js e decisões em docs/movimentacao_produtos/01_levantamento.md.
 *
 *   GET /movimentacao_intervalos          intervalos (inicio:fim,inicio:fim... em AAAA-MM-DD, até 6, em ordem e sem
 *                                         sobreposição), filial, transacoes (filial:codigo,...), produto, grupo, subgrupo,
 *                                         marca, categoria, fornecedor, identificacao, unidade, offset e limit
 *   GET /movimentacao_intervalos/opcoes   empresas, transações, listas, intervalos padrão, casas decimais e limites
 */

const PERMISSAO = { codigo: '030.01', item: '030 - Movimentação de produtos por intervalo &gt; Acessar' };
const CAMINHO = 'Cadastros &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Venda e Faturamento &gt; Estoque &gt; Relatórios';
const LIMITE_PAGINA = 200;
const LIMITE_EXPORTACAO = 20000;

const PRINCIPAL = () => bancoEmpresa.banco('principal');
const consultar = (sql, replacements = {}) => db_principal.query(sql, { type: QueryTypes.SELECT, replacements });

async function exigir(req, res) {
	if (await helper.verificarPermissao(PERMISSAO.codigo, req.userId)) return true;
	res.status(403).json({
		message: `Você não tem permissão para emitir a movimentação de produtos por intervalo.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHO} &gt; ${PERMISSAO.item} (${PERMISSAO.codigo})</small>`,
		permissao: PERMISSAO.codigo,
	});
	return false;
}

/** Intervalos "inicio:fim,inicio:fim" (ou array) com datas válidas, em ordem e sem sobreposição. */
function lerIntervalos(v) {
	const itens = (Array.isArray(v) ? v : String(v ?? '').split(',')).map((t) => String(t).trim()).filter(Boolean);
	const intervalos = itens.map((t, i) => {
		const [ini, fim] = t.split(':');
		const iv = { inicio: dataIso(ini), fim: dataIso(fim) };
		if (!iv.inicio || !iv.fim) throw new ErroFiltro(`Datas do ${i + 1}º intervalo inválidas: use AAAA-MM-DD:AAAA-MM-DD.`);
		return iv;
	});
	const erros = servico.validarIntervalos(intervalos);
	if (erros.length) throw new ErroFiltro(erros[0]);
	return intervalos;
}

/** Filtros validados; os setores são os liberados da empresa (as transações também são por empresa). */
async function lerFiltros(req) {
	const q = req.query || {};
	const grupo = inteiro(q.grupo);
	const sub = lerSubgrupo(q.subgrupo, grupo);
	const f = {
		intervalos: lerIntervalos(q.intervalos),
		filial: inteiro(q.filial),
		transacoes: lerTransacoes(q.transacoes),
		produto: codigo(q.produto),
		grupo: sub.grupo,
		subgrupo: sub.subgrupo,
		marca: inteiro(q.marca),
		categoria: inteiro(q.categoria),
		fornecedor: codigo(q.fornecedor),
		identificacao: opcao(q.identificacao, servico.IDENTIFICACOES, 'descricao'),
		unidade: opcao(q.unidade, servico.UNIDADES, 'base'),
	};
	if (f.subgrupo && !f.grupo) throw new ErroFiltro('Escolha o grupo do subgrupo.');
	const liberados = await planilha.setoresLiberados(req, f.filial);
	if (f.filial && !liberados.length) throw new ErroFiltro('Empresa inexistente ou não liberada para você.', 403);
	const filiaisLiberadas = new Set(liberados.map((s) => s.filial));
	if (f.transacoes.some((t) => !filiaisLiberadas.has(t.filial))) throw new ErroFiltro('Transação de uma empresa não liberada para você.', 403);
	f.setores = liberados.map((s) => s.codigo);
	f.setores_estoque = liberados.filter((s) => s.compoe_atual).map((s) => s.codigo);
	return f;
}

/** Identificação e unidade exibida de cada produto. */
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

/** GET /movimentacao_intervalos */
async function index(req, res) {
	await responder(res, async () => {
		if (!(await exigir(req, res))) return;
		const f = await lerFiltros(req);
		const paginacao = lerPaginacao(req.query, LIMITE_PAGINA);
		const produtos = f.setores.length ? await servico.listarProdutos(f) : [];
		if (paginacao.limit <= 0 && produtos.length > LIMITE_EXPORTACAO) {
			throw new ErroFiltro(`O filtro tem ${produtos.length.toLocaleString('pt-BR')} produtos. Exporte no máximo ${LIMITE_EXPORTACAO.toLocaleString('pt-BR')}: use mais filtros.`);
		}
		const fatia = paginacao.limit > 0 ? produtos.slice(paginacao.offset, paginacao.offset + paginacao.limit) : produtos;
		const [cadastro, quantidades, estoques, casas, totais] = await Promise.all([
			cadastroDosProdutos(fatia, f.unidade), servico.quantidadesDosProdutos(f, fatia), servico.estoquesAtuais(f.setores_estoque, fatia),
			planilha.casasDecimais(f.filial), produtos.length ? servico.totaisGerais(f) : null,
		]);
		const vazio = f.intervalos.map(() => ({ entradas: 0, saidas: 0 }));
		const data = fatia.map((p) => {
			const { fator, ...cad } = cadastro.get(p);
			return servico.montarLinha(cad, { fator, quantidades: quantidades.get(p) || vazio, estoque: estoques.get(p) });
		});
		res.json({
			total: produtos.length,
			// Totais do filtro inteiro na unidade base (os produtos podem ter unidades diferentes)
			totais_base: totais,
			data,
			contexto: { intervalos: f.intervalos, identificacao: f.identificacao, unidade: f.unidade, casas },
		});
	}, 'Não foi possível montar a movimentação por intervalo agora. Tente novamente.');
}

/** GET /movimentacao_intervalos/opcoes */
async function opcoes(req, res) {
	await responder(res, async () => {
		if (!(await exigir(req, res))) return;
		const condFilial = await filiais.condicao(req, 'FILIAL');
		const [ts, listas, casas, empresas] = await Promise.all([
			extrato.transacoesESeries(req), filtrosPlanilha.listas(), planilha.casasDecimais(0),
			consultar(`SELECT FILIAL codigo, COALESCE(NULLIF(TRIM(NOME_FANTASIA), ''), NOME_REDUZ, RAZAO_SOCIAL) nome FROM ${PRINCIPAL()}.empresas
				WHERE COALESCE(ATIVO, 'S') <> 'N'${condFilial} ORDER BY FILIAL`).catch(() => []),
		]);
		res.json({
			empresas: empresas.map((e) => ({ codigo: Number(e.codigo), nome: e.nome })),
			transacoes: ts.transacoes,
			grupos: listas.grupo, subgrupos: listas.subgrupo, marcas: listas.marca, categorias: listas.categoria,
			identificacoes: paraLista(servico.IDENTIFICACOES), unidades: paraLista(servico.UNIDADES),
			padroes: { intervalos: servico.intervalosPadrao(hoje()), identificacao: 'descricao', unidade: 'base' },
			casas,
			limites: { pagina: LIMITE_PAGINA, exportacao: LIMITE_EXPORTACAO, intervalos: servico.MAXIMO_INTERVALOS },
		});
	}, 'Não foi possível carregar as opções da tela.');
}

module.exports = { index, opcoes, lerFiltros, lerIntervalos, PERMISSAO, LIMITE_EXPORTACAO };
