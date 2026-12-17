const { QueryTypes } = require('sequelize');
const db_principal = require('../../databases/sq_principal');
const bancoEmpresa = require('../../utils/banco_empresa');
const helper = require('../../utils/helper.util');
const filiais = require('../../utils/filiais_usuario');
const servico = require('../../services/estoque/extrato_produtos');
const movimentacao = require('./movimentacao_estoque');
const planilha = require('./planilha_estoque');
const filtrosPlanilha = require('./planilha_estoque_filtros');

/*
 * Compras e Estoque > Estoque > Extrato de produtos (desktop _Shared/forms_relatorio/u_relExtratoProdutos.pas, menu
 * Compras > Relatórios Gerenciais > Extrato de Produtos e o botão do cadastro de produtos; permissão 059.01). Só HTTP
 * aqui; consultas e montagem em services/estoque/extrato_produtos.js e decisões em docs/extrato_produtos/01_levantamento.md.
 *
 *   GET /extrato_produtos          modo (extrato | mapa), data_inicial e data_final (obrigatórias, AAAA-MM-DD), filial,
 *                                  setor, unidade (entrada | saida | base), tipo, ent_sai (E | S), situacao (normal |
 *                                  cancelada | todas), estoque (movimentou | nao_movimentou | ambos), custo (medio | ultimo),
 *                                  agrupar (nenhum | grupo | subgrupo), transacao (filial:codigo), serie, vendedor,
 *                                  cliente, fornecedor, produto, grupo, subgrupo, marca, cfop, pedidos (S), financeiro_real
 *                                  (S), offset e limit (blocos de setor e produto; -1 = todos, para exportar)
 *   GET /extrato_produtos/opcoes   empresas, setores, tipos, transações, séries, grupos, subgrupos, marcas, padrões,
 *                                  casas decimais, permissões e limites
 *
 * Permissões: 059.01 (Estoque > Relatórios > 059 - Movimentação de produtos/séries/lotes > Acessar) para emitir, como o
 * desktop; 009.11 para ver custos; 474.01 para ver o fornecedor das entradas e filtrar por ele (o "Exibir Fornecedor"
 * do desktop).
 */

const PERMISSAO = { codigo: '059.01', item: '059 - Movimentação de produtos/séries/lotes &gt; Acessar' };
const PERMISSAO_CUSTOS = '009.11';
const PERMISSAO_FORNECEDOR = '474.01';
const CAMINHO = 'Cadastros &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Venda e Faturamento &gt; Estoque &gt; Relatórios';
const LIMITE_PAGINA = 200;
// Exportação (limit -1): acima disso pede um filtro menor
const LIMITE_EXPORTACAO_MOVIMENTOS = 20000;
const LIMITE_EXPORTACAO_MAPA = 20000;

const PRINCIPAL = () => bancoEmpresa.banco('principal');
const consultar = (sql, replacements = {}) => db_principal.query(sql, { type: QueryTypes.SELECT, replacements });
const numero = (v) => Number(v) || 0;
const inteiro = (v) => (/^\d+$/.test(String(v ?? '').trim()) ? parseInt(v, 10) : 0);
const hoje = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'America/Sao_Paulo' });

class ErroFiltro extends Error {
	constructor(message, status = 422) { super(message); this.status = status; }
}

const corpoSemPermissao = (o_que) => ({
	message: `Você não tem permissão para ${o_que}.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHO} &gt; ${PERMISSAO.item} (${PERMISSAO.codigo})</small>`,
	permissao: PERMISSAO.codigo,
});

async function exigir(req, res) {
	if (await helper.verificarPermissao(PERMISSAO.codigo, req.userId)) return true;
	res.status(403).json(corpoSemPermissao('emitir o extrato de produtos'));
	return false;
}

/** Data AAAA-MM-DD que existe no calendário (2026-02-30 não vale). */
const dataIso = (v) => {
	const t = String(v ?? '').trim();
	if (!/^\d{4}-\d{2}-\d{2}$/.test(t)) return '';
	const d = new Date(`${t}T00:00:00Z`);
	return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === t ? t : '';
};
// Código como as buscas do front devolvem (codificado quando a empresa usa COD_HASHED)
const codigo = (v) => {
	const t = String(v ?? '').trim();
	if (!t) return 0;
	const n = Number(helper.verificarDecodificarPk(t));
	return Number.isInteger(n) && n > 0 ? n : 0;
};
const opcao = (v, lista, padrao) => {
	const t = String(v ?? '').trim().toLowerCase();
	if (!t) return padrao;
	if (!lista[t]) throw new ErroFiltro(`Valor inválido: ${t}. Use ${Object.keys(lista).join(', ')}.`);
	return t;
};
const simNao = (v) => ['S', '1', 'TRUE'].includes(String(v ?? '').trim().toUpperCase());

/** Transação "filial:codigo" (as transações são por empresa). */
function lerTransacao(v) {
	const t = String(v ?? '').trim();
	if (!t) return null;
	const r = /^(\d+):(\d+)$/.exec(t);
	if (!r) throw new ErroFiltro('Transação inválida: use filial:código.');
	return { filial: parseInt(r[1], 10), codigo: parseInt(r[2], 10) };
}

/** Subgrupo como as listas mandam ("grupo:subgrupo") ou só o código, junto do grupo. */
function lerSubgrupo(v, grupo) {
	const t = String(v ?? '').trim();
	if (!t) return { grupo, subgrupo: 0 };
	const r = /^(\d+):(\d+)$/.exec(t);
	if (r) return { grupo: parseInt(r[1], 10), subgrupo: parseInt(r[2], 10) };
	if (!inteiro(t)) throw new ErroFiltro('Subgrupo inválido.');
	return { grupo, subgrupo: inteiro(t) };
}

/** CFOP com ou sem ponto (5.102 ou 5102). */
function lerCfop(v) {
	const t = String(v ?? '').trim();
	if (!t) return '';
	const d = t.replace('.', '');
	if (!/^\d{4}$/.test(d)) throw new ErroFiltro('CFOP inválido: use quatro dígitos, como 5.102.');
	return d;
}

/** Filtros validados; os setores saem das empresas liberadas (e do setor escolhido). */
async function lerFiltros(req) {
	const q = req.query || {};
	const grupo = inteiro(q.grupo);
	const sub = lerSubgrupo(q.subgrupo, grupo);
	const f = {
		modo: opcao(q.modo, servico.MODOS, 'extrato'),
		data_inicial: dataIso(q.data_inicial),
		data_final: dataIso(q.data_final),
		filial: inteiro(q.filial),
		setor: inteiro(q.setor),
		unidade: opcao(q.unidade, servico.UNIDADES, 'entrada'),
		tipo: String(q.tipo ?? '').trim().toUpperCase(),
		ent_sai: String(q.ent_sai ?? '').trim().toUpperCase(),
		situacao: opcao(q.situacao, servico.SITUACOES, 'normal'),
		estoque: opcao(q.estoque, servico.ESTOQUE, 'movimentou'),
		custo: opcao(q.custo, servico.CUSTOS, 'medio'),
		agrupar: opcao(q.agrupar, servico.AGRUPAMENTOS, 'nenhum'),
		transacao: lerTransacao(q.transacao),
		serie: inteiro(q.serie),
		vendedor: codigo(q.vendedor),
		cliente: codigo(q.cliente),
		fornecedor: codigo(q.fornecedor),
		produto: codigo(q.produto),
		grupo: sub.grupo,
		subgrupo: sub.subgrupo,
		marca: inteiro(q.marca),
		cfop: lerCfop(q.cfop),
		pedidos: simNao(q.pedidos),
		financeiro_real: simNao(q.financeiro_real),
	};
	if (!f.data_inicial || !f.data_final) throw new ErroFiltro('Informe a data inicial e a data final do período.');
	if (f.data_inicial > f.data_final) throw new ErroFiltro('A data inicial não pode ser depois da data final.');
	if (f.tipo && !movimentacao.TIPOS[f.tipo]) throw new ErroFiltro(`Tipo de movimento inválido: ${f.tipo}.`);
	if (f.ent_sai && !['E', 'S'].includes(f.ent_sai)) throw new ErroFiltro('Entrada/saída inválida: use E ou S.');
	if (f.subgrupo && !f.grupo) throw new ErroFiltro('Escolha o grupo do subgrupo.');
	if (f.fornecedor && !(await helper.verificarPermissao(PERMISSAO_FORNECEDOR, req.userId))) {
		throw Object.assign(new ErroFiltro('', 403), { corpo: { message: 'Você não tem permissão para ver o fornecedor das entradas no extrato (474.01).', permissao: PERMISSAO_FORNECEDOR } });
	}

	const liberados = await planilha.setoresLiberados(req, f.filial);
	const setores = f.setor ? liberados.filter((s) => s.codigo === f.setor) : liberados;
	if (f.setor && !setores.length) throw new ErroFiltro('Setor inexistente ou de uma empresa não liberada para você.', 403);
	f.setores = setores.map((s) => s.codigo);
	return f;
}

function lerPaginacao(q = {}) {
	const pedido = q.limit === undefined ? 50 : parseInt(q.limit, 10);
	const limit = Number.isFinite(pedido) && pedido > 0 ? Math.min(pedido, LIMITE_PAGINA) : -1;
	return { limit, offset: limit > 0 ? Math.max(parseInt(q.offset, 10) || 0, 0) : 0 };
}

async function responder(res, rotina, padrao) {
	try {
		await rotina();
	} catch (erro) {
		if (erro instanceof ErroFiltro) return res.status(erro.status).json(erro.corpo || { message: erro.message, erros: [erro.message] });
		console.error(padrao, erro);
		return res.status(500).json({ message: padrao });
	}
	return undefined;
}

/** Dados de cadastro e unidade exibida de cada produto da página. */
async function cadastroDosProdutos(produtos, unidade) {
	const [cadastro, extras] = await Promise.all([
		movimentacao.cadastro.cadastroProdutos(produtos),
		servico.complementosDoCadastro(produtos),
	]);
	const mapa = new Map();
	for (const codigoProduto of produtos) {
		const c = cadastro.get(codigoProduto);
		const un = c ? movimentacao.cadastro.unidadeExibida(c, unidade) : { sigla: '', fator: 1 };
		mapa.set(codigoProduto, {
			descricao: String((c && c.descricao) || `Produto ${codigoProduto}`).trim(), referencia: String((c && c.referencia) || '').trim(),
			codigo_barras: String((c && c.codigo_barras) || '').trim(), unidade: un.sigla, fator: un.fator,
			...(extras.get(codigoProduto) || { grupo_nome: '', subgrupo_nome: '', marca_nome: '', custo_medio: 0, ult_custo: 0 }),
		});
	}
	return mapa;
}

/** Identificação do bloco (setor e produto) com o cadastro; custos atuais só com a 009.11. */
function identificacao(bloco, cad, verCustos) {
	const id = {
		filial: bloco.filial, setor: bloco.setor, setor_nome: bloco.setor_nome, produto: bloco.produto,
		descricao: cad.descricao, referencia: cad.referencia, codigo_barras: cad.codigo_barras, unidade: cad.unidade, fator: cad.fator,
		grupo: bloco.grupo, grupo_nome: cad.grupo_nome, subgrupo: bloco.subgrupo, subgrupo_nome: cad.subgrupo_nome, marca_nome: cad.marca_nome,
	};
	if (verCustos) {
		id.custo_medio_atual = Math.round(cad.custo_medio * cad.fator * 10000) / 10000;
		id.ult_custo_atual = Math.round(cad.ult_custo * cad.fator * 10000) / 10000;
	}
	return id;
}

/** Extrato da página: movimentos com documento e saldo, pedidos a entregar. */
async function montarExtrato(f, pagina, ctx) {
	const movimentos = await servico.movimentosDosBlocos(f, pagina);
	await movimentacao.documentos(movimentos);
	const [saldos, reais, pedidos] = await Promise.all([
		servico.saldos(f, pagina),
		f.financeiro_real ? servico.valoresReais(movimentos.filter((m) => m.tipo === 'F').map((m) => ({ pedido: m.pedido, produto: m.produto }))) : null,
		f.pedidos ? servico.pedidosAEntregar(f, pagina) : new Map(),
	]);
	const porBloco = new Map();
	for (const m of movimentos) {
		// Fornecedor das entradas só com a 474.01 (no desktop, "Exibir Fornecedor")
		if (m.tipo === 'F' && m.ent_sai === 'E' && !ctx.verFornecedor) m.participante = '';
		const k = servico.chave(m.setor, m.produto);
		if (!porBloco.has(k)) porBloco.set(k, []);
		porBloco.get(k).push(m);
	}
	return pagina.map((b) => {
		const k = servico.chave(b.setor, b.produto);
		const cad = ctx.cadastro.get(b.produto);
		return servico.montarBlocoExtrato(identificacao(b, cad, ctx.verCustos), porBloco.get(k) || [], {
			fator: cad.fator, saldo: saldos.get(k), pedidos: pedidos.get(k) || [], custo: f.custo, verCustos: ctx.verCustos, reais, tipos: movimentacao.TIPOS,
		});
	});
}

/** Mapa da página: uma linha por setor e produto. */
async function montarMapa(f, pagina, ctx) {
	const produtos = [...new Set(pagina.map((b) => b.produto))];
	const [saldos, totais, vendas, ultimas, precos] = await Promise.all([
		servico.saldos(f, pagina), servico.totaisDosBlocos(f, pagina), servico.vendasDosBlocos(f, pagina),
		servico.ultimasEntradas(f, produtos), servico.precosTabelaPadrao(produtos),
	]);
	const reais = f.financeiro_real ? await servico.valoresReais(vendas) : null;
	return pagina.map((b) => {
		const k = servico.chave(b.setor, b.produto);
		const cad = ctx.cadastro.get(b.produto);
		return servico.montarLinhaMapa(identificacao(b, cad, ctx.verCustos), {
			fator: cad.fator, saldo: saldos.get(k), totais: totais.get(k), vendas: vendas.filter((v) => v.setor === b.setor && v.produto === b.produto),
			reais, ultima: ultimas.get(b.produto), precoTabela: precos.get(b.produto), verCustos: ctx.verCustos,
		});
	});
}

/** GET /extrato_produtos */
async function index(req, res) {
	await responder(res, async () => {
		if (!(await exigir(req, res))) return;
		const f = await lerFiltros(req);
		const paginacao = lerPaginacao(req.query);
		const [verCustos, verFornecedor, casas] = await Promise.all([
			helper.verificarPermissao(PERMISSAO_CUSTOS, req.userId),
			helper.verificarPermissao(PERMISSAO_FORNECEDOR, req.userId),
			planilha.casasDecimais(f.filial),
		]);
		const blocos = f.setores.length ? await servico.listarBlocos(f) : [];
		const totais = {
			blocos: blocos.length, produtos: new Set(blocos.map((b) => b.produto)).size, movimentos: blocos.reduce((s, b) => s + b.movimentos, 0),
		};
		if (paginacao.limit <= 0) {
			const excesso = f.modo === 'mapa' ? totais.blocos > LIMITE_EXPORTACAO_MAPA : totais.movimentos > LIMITE_EXPORTACAO_MOVIMENTOS;
			if (excesso) {
				const limite = f.modo === 'mapa' ? `${LIMITE_EXPORTACAO_MAPA.toLocaleString('pt-BR')} linhas` : `${LIMITE_EXPORTACAO_MOVIMENTOS.toLocaleString('pt-BR')} movimentos`;
				throw new ErroFiltro(`O filtro tem ${totais.movimentos.toLocaleString('pt-BR')} movimentos em ${totais.blocos.toLocaleString('pt-BR')} produtos/setores. Exporte no máximo ${limite}: escolha um período menor ou mais filtros.`);
			}
		}
		const pagina = paginacao.limit > 0 ? blocos.slice(paginacao.offset, paginacao.offset + paginacao.limit) : blocos;
		const cadastro = await cadastroDosProdutos([...new Set(pagina.map((b) => b.produto))], f.unidade);
		const ctx = { cadastro, verCustos, verFornecedor };
		const data = f.modo === 'mapa' ? await montarMapa(f, pagina, ctx) : await montarExtrato(f, pagina, ctx);
		res.json({
			total: totais.blocos,
			totais,
			data,
			contexto: {
				modo: f.modo, unidade: f.unidade, custo: f.custo, agrupar: f.agrupar, pedidos: f.pedidos, financeiro_real: f.financeiro_real,
				ver_custos: !!verCustos, ver_fornecedor: !!verFornecedor, casas, filtro_de_nota: servico.temFiltroDeNota(f),
			},
		});
	}, 'Não foi possível montar o extrato de produtos agora. Tente novamente.');
}

/** Transações ativas (desktop: ATIVA <> N) e séries das empresas liberadas. */
async function transacoesESeries(req) {
	const condFilial = await filiais.condicao(req, 'FILIAL');
	const [transacoes, series] = await Promise.all([
		consultar(`SELECT FILIAL filial, CODIGO codigo, TRIM(NOME) nome, ENT_SAI ent_sai FROM ${PRINCIPAL()}.transacoes
			WHERE ATIVA <> 'N'${condFilial} ORDER BY FILIAL, NOME`).catch(() => []),
		consultar(`SELECT FILIAL filial, CODIGO codigo, TRIM(NOME) nome FROM ${PRINCIPAL()}.series WHERE 1 = 1${condFilial} ORDER BY FILIAL, NOME`).catch(() => []),
	]);
	return {
		transacoes: transacoes.map((t) => ({ valor: `${numero(t.filial)}:${numero(t.codigo)}`, filial: numero(t.filial), codigo: numero(t.codigo), nome: t.nome || `Transação ${t.codigo}`, ent_sai: t.ent_sai || '' })),
		series: series.map((s) => ({ codigo: numero(s.codigo), filial: numero(s.filial), nome: s.nome || `Série ${s.codigo}` })),
	};
}

const paraLista = (objeto) => Object.entries(objeto).map(([valor, texto]) => ({ valor, texto }));

/** GET /extrato_produtos/opcoes */
async function opcoes(req, res) {
	await responder(res, async () => {
		if (!(await exigir(req, res))) return;
		const condFilial = await filiais.condicao(req, 'FILIAL');
		const [setores, ts, listas, casas, verCustos, verFornecedor, empresas] = await Promise.all([
			planilha.setoresLiberados(req, 0), transacoesESeries(req), filtrosPlanilha.listas(), planilha.casasDecimais(0),
			helper.verificarPermissao(PERMISSAO_CUSTOS, req.userId), helper.verificarPermissao(PERMISSAO_FORNECEDOR, req.userId),
			consultar(`SELECT FILIAL codigo, COALESCE(NULLIF(TRIM(NOME_FANTASIA), ''), NOME_REDUZ, RAZAO_SOCIAL) nome FROM ${PRINCIPAL()}.empresas
				WHERE COALESCE(ATIVO, 'S') <> 'N'${condFilial} ORDER BY FILIAL`).catch(() => []),
		]);
		const dia = hoje();
		res.json({
			empresas: empresas.map((e) => ({ codigo: numero(e.codigo), nome: e.nome })),
			setores: setores.map(({ codigo: cod, nome, filial, empresa, ativo }) => ({ codigo: cod, nome, filial, empresa, ativo })),
			tipos: Object.entries(movimentacao.TIPOS).map(([cod, nome]) => ({ valor: cod, texto: nome })),
			transacoes: ts.transacoes, series: ts.series,
			grupos: listas.grupo, subgrupos: listas.subgrupo, marcas: listas.marca,
			modos: paraLista(servico.MODOS), unidades: paraLista(servico.UNIDADES), situacoes: paraLista(servico.SITUACOES),
			estoque: paraLista(servico.ESTOQUE), custos: paraLista(servico.CUSTOS), agrupamentos: paraLista(servico.AGRUPAMENTOS),
			padroes: {
				modo: 'extrato', data_inicial: `${dia.slice(0, 8)}01`, data_final: dia, unidade: 'entrada', situacao: 'normal',
				estoque: 'movimentou', custo: 'medio', agrupar: 'nenhum',
			},
			casas,
			permissoes: { custos: !!verCustos, fornecedor: !!verFornecedor },
			limites: { pagina: LIMITE_PAGINA, exportacao_movimentos: LIMITE_EXPORTACAO_MOVIMENTOS, exportacao_mapa: LIMITE_EXPORTACAO_MAPA },
		});
	}, 'Não foi possível carregar as opções da tela.');
}

module.exports = { index, opcoes, lerFiltros, lerPaginacao, ErroFiltro, PERMISSAO, LIMITE_EXPORTACAO_MOVIMENTOS, LIMITE_EXPORTACAO_MAPA };
