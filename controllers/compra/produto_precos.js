const { QueryTypes } = require('sequelize');
const publico = require('../../databases/sq_publico');
const helper = require('../../utils/helper.util');
const precos = require('../../services/precos');

/*
 * Bloco de preços do cadastro de produtos (tela Produtos do SAX Web), como a aba "Definição de preços" do desktop
 * (CadProdutos.pas): uma tabela de preço por vez, escolhida numa busca (há bases com mais de 50 tabelas), o demonstrativo
 * do cálculo (custo médio → margem adicional → ponto de equilíbrio → lucro → preço de venda → desconto máximo → preço
 * mínimo, com LBV e LBC) e a simulação das edições. O cálculo é o do serviço único (services/precos/produto.js); a
 * gravação vai junto com o produto (PUT /produto/:id, campo `precos_edicoes`), pela mesma função.
 *
 *   GET  /produto/:id/precos                       tabelas do usuário com o preço do produto (busca e páginas);
 *                                                  ?cliente= acrescenta o preço para o cliente (009.22, precosDoCliente)
 *   GET  /produto/:id/precos/:tabela               demonstrativo da tabela como está gravada
 *   POST /produto/:id/precos/:tabela/simular       demonstrativo com as edições da tela (não grava)
 *
 * Tabelas do usuário: supervisor e acesso restrito veem todas as ativas; os demais só as liberadas em Colaboradores >
 * Tabelas de preço do colaborador (tabprecos_vendedor), como BuscaTabelasPrecosProduto do desktop.
 * Permissões (Cadastros > Produtos > 009 - Cadastro): custos, LBV, LBC, margens e ponto de equilíbrio só com a 009.11;
 * alterar preços com a 009.17 (aba Custos/Preços do desktop) ou a 009.22; o que depende do custo também exige a 009.11.
 */

const PERMISSAO = { custos: '009.11', precos: '009.22', precosGuia: '009.17' };
const CAMINHO = 'Cadastros &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Venda e Faturamento &gt; Cadastros &gt; Produtos &gt; 009 - Cadastro';

const consultar = (sql, replacements, transaction) => publico.query(sql, { replacements, type: QueryTypes.SELECT, transaction });
const num = (v) => Number(v) || 0;
const dataIso = (v) => {
	if (!v) return '';
	const t = v instanceof Date ? `${v.getFullYear()}-${String(v.getMonth() + 1).padStart(2, '0')}-${String(v.getDate()).padStart(2, '0')}` : String(v).slice(0, 10);
	return /^\d{4}-\d{2}-\d{2}$/.test(t) && t > '1900-01-01' ? t : '';
};

const codigoProduto = (id) => (String(id) === 'novo' ? 0 : Number(helper.verificarDecodificarPk(id)) || 0);
const todasAsTabelas = (req) => helper.ehSupervisor(req.supervisor) || !!req.restrito;

async function permissoes(req) {
	const [custos, guia, precosProduto] = await Promise.all([
		helper.verificarPermissao(PERMISSAO.custos, req.userId),
		helper.verificarPermissao(PERMISSAO.precosGuia, req.userId),
		helper.verificarPermissao(PERMISSAO.precos, req.userId),
	]);
	return { custos: !!custos, alterar: !!(guia || precosProduto) };
}

/** Condição SQL das tabelas que o usuário pode ver (tabprecos_vendedor para quem não é supervisor). */
function condicaoUsuario(req, alias = 'tp') {
	if (todasAsTabelas(req)) return { sql: '', repl: {} };
	return { sql: ` AND ${alias}.CODIGO IN (SELECT tv.COD_TABELA FROM tabprecos_vendedor tv WHERE tv.VENDEDOR = :usuario)`, repl: { usuario: Number(req.userId) || 0 } };
}

/** A tabela existe, está ativa e o usuário pode vê-la. */
async function tabelaDoUsuario(req, tabela, transaction) {
	const c = condicaoUsuario(req);
	const [t] = await consultar(`SELECT tp.CODIGO codigo FROM tab_precos tp WHERE tp.CODIGO = :tabela AND tp.ATIVO = 'S'${c.sql}`, { tabela: Number(tabela) || 0, ...c.repl }, transaction);
	return !!t;
}

/** Tira do demonstrativo o que revela o custo (sem a 009.11). */
function ocultarCustos(d) {
	const nulo = (o, campos) => campos.forEach((c) => { o[c] = null; });
	nulo(d, ['custo', 'ult_custo', 'ponto_equilibrio']);
	nulo(d.margem_adicional, ['valor', 'custo']);
	nulo(d.lucro, ['valor', 'lbv', 'lbc']);
	nulo(d.margem_total, ['valor', 'venda', 'custo']);
	nulo(d.promocao, ['lbv', 'lbc']);
	d.abaixo_equilibrio = false;
	d.promocao.abaixo_equilibrio = false;
	d.custos_ocultos = true;
	return d;
}

/** Resposta do demonstrativo de uma tabela: dados da tabela, cálculo e o que a tela pode fazer. */
async function resposta(dados, e, { req, perm, alterados = [] }) {
	const t = dados.tabela;
	const tabela = Number(t.CODIGO);
	const [base, dependentes, niveis, margens] = await Promise.all([
		num(t.TABELA_BASE_ID) ? consultar('SELECT CODIGO codigo, TRIM(DESCRICAO) nome FROM tab_precos WHERE CODIGO = :c', { c: num(t.TABELA_BASE_ID) }) : [],
		consultar("SELECT CODIGO codigo, TRIM(DESCRICAO) nome FROM tab_precos WHERE TABELA_BASE_ID = :t AND ATIVO = 'S' ORDER BY DESCRICAO", { t: tabela }),
		consultar(`SELECT TRIM(n.SIGLA) sigla, a.LBV_PADRAO lbv FROM tab_precos_niveis a JOIN niveis n ON n.CODIGO = a.NIVEL
			WHERE a.TAB_PRECO = :t AND a.LBV_PADRAO > 0`, { t: tabela }).catch(() => []),
		consultar(`SELECT TRIM(cm.DESCRICAO) nome, IF(COALESCE(mp.PERCENTUAL, 0) > 0, mp.PERCENTUAL, cm.PERC) perc
			FROM margem_prod mp LEFT JOIN comp_margem cm ON cm.CODIGO = mp.MARGEM
			WHERE mp.PRODUTO = :p AND mp.TABELA = :t AND COALESCE(mp.PROMOCAO, 'N') <> 'S' ORDER BY cm.DESCRICAO`, { p: dados.ctx.produto.codigo, t: tabela }).catch(() => []),
	]);
	const demo = precos.produto.demonstrativo(e);
	if (!perm.custos) ocultarCustos(demo);
	return {
		tabela: {
			codigo: tabela, nome: String(t.DESCRICAO || '').trim(), padrao: t.PADRAO === 'S', ajuste_custo: e.ajusteTabela,
			ajuste_desconto: e.ajusteDesc, base: base[0] || null, dependentes,
			reajuste_base: base[0] ? { tipo: t.TIPO_REAJUSTE_TABELA_BASE || 'PERCENTUAL', valor: num(t.VALOR_REAJUSTE_TABELA_BASE), percentual: num(t.PERCENTUAL_REAJUSTE_TABELA_BASE) } : null,
		},
		sem_preco: !!e.virtual,
		demonstrativo: demo,
		alterados,
		lbv_niveis: Object.fromEntries(niveis.map((n) => [String(n.sigla).charAt(0), num(n.lbv)])),
		margens: margens.map((m) => ({ nome: m.nome, perc: num(m.perc) })),
		ajustes_custo: precos.produto.AJUSTES_CUSTO,
		pode_alterar: perm.alterar,
		custos_ocultos: !perm.custos,
		todas_as_tabelas: todasAsTabelas(req),
	};
}

/** Edições válidas da tela: campos conhecidos; sem a 009.11, as que dependem do custo são recusadas. */
function conferirEdicoes(lista, perm) {
	if (lista === undefined || lista === null) return { edicoes: [], erro: null };
	if (!Array.isArray(lista)) return { edicoes: [], erro: 'Edições de preço inválidas.' };
	const edicoes = lista.filter((x) => x && precos.produto.CAMPOS[x.campo]).map((x) => ({ campo: x.campo, valor: x.valor, unidade: x.unidade }));
	if (!perm.custos && edicoes.some((x) => precos.produto.CAMPOS[x.campo].custo)) return { edicoes, erro: 'custos' };
	return { edicoes, erro: null };
}

function semPermissao(res, acao, funcoes) {
	return res.status(403).json({
		message: `Você não tem permissão para ${acao}. Peça ao administrador para liberar:${funcoes.map((f) => `<br><small>${CAMINHO} &gt; Marcar ${f}</small>`).join('<br><small>ou</small>')}`,
	});
}

const SEM_ALTERAR = ['Acessar a guia Custos Preços (009.17)', 'Preços/promoções do produto (009.22)'];
const SEM_CUSTOS = ['Visualizar custos (009.11)'];

const SEM_PRECO_CLIENTE = ['Preços/promoções do produto (009.22)'];

/**
 * Preços por cliente (menu "Mais ações" da listagem de produtos, 009.22), como ppPrecosPorClienteClick do desktop
 * (TabPrecosProd.pas): o preço do produto em cada tabela listada para o cliente escolhido, calculado pelo serviço único
 * (precos.venda: índice, acréscimo e desconto do cliente, fator do cliente e desconto do produto para ele), na unidade
 * base do preço (a de FATOR_VAL 1), sem forma de pagamento. Devolve { dados, precos: Map(tabela → cálculo), tabelas:
 * Set(tabelas do cliente) } ou { erro }.
 */
async function precosDoCliente(req, produto, valorCliente, linhas) {
	if (!await helper.verificarPermissao(PERMISSAO.precos, req.userId)) {
		return { erro: { status: 403, message: `Você não tem permissão para ver os preços do produto por cliente. Peça ao administrador para liberar:<br><small>${CAMINHO} &gt; Marcar ${SEM_PRECO_CLIENTE[0]}</small>` } };
	}
	const cliente = Number(helper.verificarDecodificarPk(valorCliente)) || 0;
	const [c] = cliente ? await consultar("SELECT CODIGO codigo, TRIM(NOME) nome, TRIM(APELIDO) apelido FROM cad_clie WHERE CODIGO = :cliente", { cliente }) : [];
	if (!c) return { erro: { status: 404, message: 'Cliente não encontrado.' } };
	const [tabCliente, [unid], empresa] = await Promise.all([
		consultar('SELECT COD_TABELA tabela, PADRAO padrao FROM tabprecos_cliente WHERE CLIENTE = :cliente', { cliente }).catch(() => []),
		consultar('SELECT ITEM item FROM unid_prod WHERE PRODUTO = :produto ORDER BY ABS(IFNULL(NULLIF(FATOR_VAL, 0), 1) - 1) < 0.0000001 DESC, PADR_SAI = \'S\' DESC, ITEM LIMIT 1', { produto }),
		require('../../utils/parametros_cliente').empresaDoLogin(),
	]);
	const tabelas = linhas.map((l) => Number(l.tabela));
	const ctx = await precos.venda.carregar({
		filial: empresa && empresa.filial, cliente,
		produtos: tabelas.map((tabela) => ({ produto, tabela, itemUnid: unid ? unid.item : undefined })),
	});
	const mapa = new Map();
	for (const tabela of tabelas) {
		const r = ctx.produto({ produto, tabela, itemUnid: unid ? unid.item : undefined });
		mapa.set(tabela, {
			sem_preco: r.sem_preco, unitario: r.unitario, desconto_perc: r.desconto_perc,
			final: Math.round(r.unitario * (1 - (r.desconto_perc / 100)) * 1e7) / 1e7,
			promocao: !!r.promocao, unidade: r.unidade ? r.unidade.sigla : '', origem: (r.origem || []).map((o) => o.texto),
		});
	}
	const padrao = tabCliente.find((t) => t.padrao === 'S');
	return {
		dados: { codigo: helper.verificarCodificarPk(c.codigo), nome: c.nome || '', apelido: c.apelido || '', tabela_padrao: padrao ? Number(padrao.tabela) : null, tabelas: tabCliente.map((t) => Number(t.tabela)) },
		precos: mapa, tabelas: new Set(tabCliente.map((t) => Number(t.tabela))),
	};
}

/** GET /produto/:id/precos — tabelas do usuário com o preço do produto (offset, limit, texto; cliente = preços por cliente, 009.22). */
module.exports.listar = async function (req, res) {
	try {
		const codigo = codigoProduto(req.params.id);
		const perm = await permissoes(req);
		const c = condicaoUsuario(req);
		const texto = String(req.query.texto || '').trim();
		const limit = Math.min(100, Math.max(1, parseInt(req.query.limit, 10) || 10));
		const offset = Math.max(0, parseInt(req.query.offset, 10) || 0);
		let filtro = '';
		const repl = { codigo, ...c.repl, limit, offset };
		if (texto) {
			filtro = ' AND (tp.DESCRICAO LIKE :texto OR tp.CODIGO = :numero)';
			repl.texto = `%${texto}%`;
			repl.numero = /^\d+$/.test(texto) ? Number(texto) : -1;
		}
		const where = `WHERE tp.ATIVO = 'S'${c.sql}${filtro}`;
		const [[total], linhas] = await Promise.all([
			consultar(`SELECT COUNT(*) total FROM tab_precos tp ${where}`, repl),
			consultar(`SELECT tp.CODIGO tabela, TRIM(tp.DESCRICAO) nome, tp.PADRAO padrao, COALESCE(tp.TABELA_BASE_ID, 0) base,
					pt.CODIGO linha, pt.PRECO preco, pt.LBV lbv, pt.PROMOCAO promocao, pt.VALID_PROM valid_prom, pt.PROMOCIONAL_MARCADO promocional
				FROM tab_precos tp
				LEFT JOIN prod_tabprecos pt ON pt.TABELA = tp.CODIGO AND pt.PRODUTO = :codigo AND pt.LIG_PROD_REFERENCIA = 0
				${where} ORDER BY tp.PADRAO = 'S' DESC, tp.DESCRICAO, tp.CODIGO LIMIT :limit OFFSET :offset`, repl),
		]);
		const hoje = dataIso(new Date());
		const cliente = req.query.cliente !== undefined && req.query.cliente !== '' ? await precosDoCliente(req, codigo, req.query.cliente, linhas) : null;
		if (cliente && cliente.erro) return res.status(cliente.erro.status).json({ message: cliente.erro.message });
		res.json({
			total: Number(total.total) || 0,
			...(cliente ? { cliente: cliente.dados } : {}),
			data: linhas.map((l) => {
				const validade = dataIso(l.valid_prom);
				const promocaoAtiva = l.promocional === 'S' && num(l.promocao) > 0 && (!validade || validade >= hoje);
				return {
					tabela: Number(l.tabela), nome: l.nome, padrao: l.padrao === 'S', dependente: num(l.base) > 0, tem_preco: !!l.linha,
					preco: num(l.preco), lbv: perm.custos && l.linha ? num(l.lbv) : null,
					promocao: num(l.promocao), validade_promocao: validade, promocao_ativa: promocaoAtiva,
					...(cliente ? { preco_cliente: cliente.precos.get(Number(l.tabela)) || null, tabela_do_cliente: cliente.tabelas.has(Number(l.tabela)) } : {}),
				};
			}),
		});
	} catch (erro) {
		console.log(erro);
		res.status(500).send({ erro: erro.message || erro });
	}
};

/** Lê produto + tabela conferindo a visibilidade; responde 404/403 e devolve null quando não pode. */
async function carregarDoPedido(req, res) {
	const codigo = codigoProduto(req.params.id);
	const tabela = Number(req.params.tabela) || 0;
	if (!codigo) { res.status(404).json({ message: 'Produto não encontrado.' }); return null; }
	if (!await tabelaDoUsuario(req, tabela)) {
		res.status(404).json({ message: 'Tabela de preço não encontrada, inativa ou não liberada para você (Colaboradores > Tabelas de preço).' });
		return null;
	}
	const dados = await precos.produto.carregar(codigo, tabela);
	if (!dados) { res.status(404).json({ message: 'Produto não encontrado.' }); return null; }
	return dados;
}

/** GET /produto/:id/precos/:tabela — demonstrativo da tabela como está gravada. */
module.exports.ler = async function (req, res) {
	try {
		const dados = await carregarDoPedido(req, res);
		if (!dados) return;
		const perm = await permissoes(req);
		const e = precos.produto.estado(dados.ctx, { tabela: Number(req.params.tabela), unidades: dados.unidades, modo: dados.modo });
		res.json(await resposta(dados, e, { req, perm }));
	} catch (erro) {
		console.log(erro);
		res.status(500).send({ erro: erro.message || erro });
	}
};

/** POST /produto/:id/precos/:tabela/simular — demonstrativo com as edições da tela (não grava). */
module.exports.simular = async function (req, res) {
	try {
		const dados = await carregarDoPedido(req, res);
		if (!dados) return;
		const perm = await permissoes(req);
		const { edicoes, erro } = conferirEdicoes((req.body || {}).edicoes, perm);
		if (erro === 'custos') return semPermissao(res, 'calcular o preço pelas margens (LBV, LBC e margem adicional)', SEM_CUSTOS);
		if (erro) return res.status(422).json({ message: erro });
		const i = precos.produto.estado(dados.ctx, { tabela: Number(req.params.tabela), unidades: dados.unidades, modo: dados.modo });
		const f = precos.produto.aplicar(i, edicoes);
		res.json(await resposta(dados, f, { req, perm, alterados: precos.produto.alterados(i, f) }));
	} catch (erro) {
		console.log(erro);
		res.status(500).send({ erro: erro.message || erro });
	}
};

/**
 * Confere as edições de preço do corpo do PUT /produto/:id (antes da transação): lista válida, tabelas liberadas e as
 * permissões. Devolve { lista, erro: { status, message } | null }.
 */
async function conferirGravacao(req, corpo) {
	if (corpo === undefined || corpo === null) return { lista: [], erro: null };
	if (!Array.isArray(corpo)) return { lista: [], erro: { status: 422, message: 'Edições de preço inválidas.' } };
	const perm = await permissoes(req);
	const lista = [];
	for (const item of corpo) {
		const tabela = Number(item && item.tabela) || 0;
		const { edicoes, erro } = conferirEdicoes(item && item.edicoes, perm);
		if (!edicoes.length && !erro) continue;
		if (!perm.alterar) return { lista, erro: { status: 403, acao: 'alterar preços de produtos', funcoes: SEM_ALTERAR } };
		if (erro === 'custos') return { lista, erro: { status: 403, acao: 'calcular o preço pelas margens (LBV, LBC e margem adicional)', funcoes: SEM_CUSTOS } };
		if (erro) return { lista, erro: { status: 422, message: erro } };
		if (!await tabelaDoUsuario(req, tabela)) return { lista, erro: { status: 422, message: `Tabela de preço ${tabela} não encontrada, inativa ou não liberada para você.` } };
		lista.push({ tabela, edicoes });
	}
	return { lista, erro: null };
}

/** Grava as edições conferidas (dentro da transação do produto). */
async function gravar(codigo, lista, { transaction, usuario }) {
	const [saida] = await consultar("SELECT CODIGO codigo FROM unid_prod WHERE PRODUTO = :codigo AND PADR_SAI = 'S' LIMIT 1", { codigo }, transaction);
	const resultado = [];
	for (const item of lista) {
		resultado.push({ tabela: item.tabela, ...(await precos.produto.gravarEdicoes(codigo, item.tabela, item.edicoes, { transaction, usuario, unidProd: saida ? saida.codigo : null })) });
	}
	return resultado;
}

module.exports.interno = { conferirGravacao, gravar, semPermissao, permissoes, condicaoUsuario, ocultarCustos };
