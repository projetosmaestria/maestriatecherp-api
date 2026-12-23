const jwt = require('jsonwebtoken');
const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const bancoEmpresa = require('../../utils/banco_empresa');
// Direto o módulo (e não o índice services/precos): só leitura, sem as rotinas de gravação de preço
const precoVenda = require('../../services/precos/venda');
const descontoVendedor = require('../../services/vendas/desconto_vendedor');
const { consultar, pode, semPermissao, PERMISSAO, arred, numero } = require('./pedido_venda').interno;

/*
 * Preço de venda, desconto máximo e preço mínimo do orçamento/pedido/OS (etapa 2 do lançamento de orçamento,
 * decisões 1, 2 e 3 de 20/11/2026 — docs/vendas_orcamento_comparacao/decisoes.md). O cálculo é do serviço único
 * services/precos/venda.js; aqui ficam as rotas e as conferências da gravação:
 *
 *   POST /pedidos_venda/precos            preço de cada item para o cliente/forma/tabela + mínimo + de onde veio
 *   POST /pedidos_venda/liberacao_preco   liberação do supervisor (017.14) para um item abaixo do mínimo
 *   POST /pedidos_venda/autorizacao_desconto  autorização (017.14) para finalizar acima do desconto máximo do vendedor
 *   prepararItens / conferirItens         usados por pedido_venda_gravacao.js (POST/PUT /pedidos_venda)
 *   conferirDescontoVendedor              idem, o limite do vendedor (services/vendas/desconto_vendedor.js)
 *
 * Liberação pelo supervisor (decisão 2): o desktop pede o login e a senha de um usuário com 017.14 quando o parâmetro
 * DESCONTO_ACIMA_MAX_SUPERVISOR = 'S' (CadOrcamentos.pas editValDescProdExit 26167, edtPerDescProdExit 29940,
 * edtValUnitProdExit 31447) e grava um log. Aqui o mesmo, com segurança: a senha é conferida pela rotina do login
 * (tentativas erradas contam e bloqueiam), a liberação vira um código assinado que vale 30 minutos, só para o usuário
 * que pediu, aquele produto e até aquele valor líquido; fica na auditoria ao liberar e de novo ao gravar.
 */

const CAMINHO_017 = 'Cadastros &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Venda e Faturamento &gt; Venda &gt; 017 - Contratos (em aberto)/Orçamentos/Ordens de serviço';
const PERM = {
	abaixo_minimo: { codigo: '017.14', nome: 'Preço abaixo do mínimo', caminho: CAMINHO_017 },
	trocar_tabela: { codigo: '017.36', nome: 'Alterar Tabela de Preços', caminho: CAMINHO_017 },
	alterar_unitario: { codigo: '017.61', nome: 'Alterar Valor Unitário do Produto', caminho: CAMINHO_017 },
	alterar_unidade: { codigo: '017.65', nome: 'Alterar Unidade de Medida do Produto', caminho: CAMINHO_017 },
};
const VALIDADE_LIBERACAO = '30m';
const TIPO_LIBERACAO = 'liberacao_preco';
const P = () => bancoEmpresa.prefixo();
const br = precoVenda.br;
// Texto simples (sem HTML): as mensagens 422 aparecem como texto na tela e no aplicativo
const caminho = (p) => `${p.nome} (${p.codigo}), em Cadastros > Colaboradores > Permissões de Acesso > Venda > 017`;

/** Permissões de quem está na tela (a API é a fonte; a tela só mostra). */
async function permissoes(req) {
	const [abaixo, tabela, unitario, unidade] = await Promise.all([pode(PERM.abaixo_minimo, req), pode(PERM.trocar_tabela, req), pode(PERM.alterar_unitario, req), pode(PERM.alterar_unidade, req)]);
	return { abaixo_minimo: abaixo, trocar_tabela: tabela, alterar_unitario: unitario, alterar_unidade: unidade };
}

const codigo = (v) => (v === undefined || v === null || v === '' ? 0 : Number(helper.verificarDecodificarPk(v)) || 0);

/**
 * Tabela de preços padrão do orçamento, como o desktop (CadOrcamentos.pas 7356 e 7562-7600): a tabela padrão do
 * cliente (tabprecos_cliente.PADRAO = 'S'), senão a padrão do usuário logado (tabprecos_vendedor.PADRAO = 'S'), senão a
 * da empresa (empresas.TABELA_PRECO_PADRAO_ID); sem nenhuma, a marcada como padrão no cadastro de tabelas (a que a web
 * já usava). Usar outra tabela no orçamento exige 017.36.
 */
async function tabelaPadrao({ cliente = 0, filial = 0, usuario = 0 } = {}) {
	const pub = `${P()}_publico`;
	const passos = [
		cliente ? [`SELECT t.CODIGO c, TRIM(t.DESCRICAO) d FROM ${pub}.tabprecos_cliente x JOIN ${pub}.tab_precos t ON t.CODIGO = x.COD_TABELA WHERE x.CLIENTE = :cliente AND x.PADRAO = 'S' ORDER BY x.CODIGO LIMIT 1`, 'cliente'] : null,
		usuario ? [`SELECT t.CODIGO c, TRIM(t.DESCRICAO) d FROM ${pub}.tabprecos_vendedor x JOIN ${pub}.tab_precos t ON t.CODIGO = x.COD_TABELA WHERE x.VENDEDOR = :usuario AND x.PADRAO = 'S' ORDER BY x.CODIGO LIMIT 1`, 'vendedor'] : null,
		filial ? [`SELECT t.CODIGO c, TRIM(t.DESCRICAO) d FROM ${P()}_principal.empresas e JOIN ${pub}.tab_precos t ON t.CODIGO = e.TABELA_PRECO_PADRAO_ID WHERE e.FILIAL = :filial LIMIT 1`, 'empresa'] : null,
		[`SELECT CODIGO c, TRIM(DESCRICAO) d FROM ${pub}.tab_precos WHERE PADRAO = 'S' ORDER BY CODIGO LIMIT 1`, 'cadastro'],
	].filter(Boolean);
	for (const [sql, origem] of passos) {
		const [t] = await consultar(sql, { cliente, filial, usuario }).catch(() => []);
		if (t && Number(t.c) > 0) return { codigo: Number(t.c), descricao: t.d || '', origem };
	}
	return { codigo: 0, descricao: '', origem: '' };
}

/**
 * Tabela do cabeçalho na gravação: sem tabela no corpo de um orçamento novo, vale a padrão do desktop; diferente da
 * padrão (ou, na edição, da gravada) exige 017.36 — 422 com o caminho da permissão.
 * `informada` = o corpo trouxe tabela_id; `gravado` = linha atual na edição ({ TABELA_PRECO_ID, CLIENTE, FILIAL }).
 */
async function conferirTabelaCabecalho(req, { cab, informada, gravado = null }, erros) {
	const efetivo = { ...(gravado || {}), ...cab };
	if (!informada) {
		if (gravado) return;
		const padrao = await tabelaPadrao({ cliente: Number(efetivo.CLIENTE) || 0, filial: Number(efetivo.FILIAL) || 0, usuario: Number(req.userId) || 0 });
		if (padrao.codigo) cab.TABELA_PRECO_ID = padrao.codigo;
		return;
	}
	const tabela = Number(cab.TABELA_PRECO_ID) || 0;
	if (!tabela || (gravado && tabela === Number(gravado.TABELA_PRECO_ID))) return;
	if (await pode(PERM.trocar_tabela, req)) return;
	const padrao = await tabelaPadrao({ cliente: Number(efetivo.CLIENTE) || 0, filial: Number(efetivo.FILIAL) || 0, usuario: Number(req.userId) || 0 });
	if (tabela === padrao.codigo) return;
	erros.push(`A tabela de preços ${tabela} é diferente da tabela padrão${padrao.codigo ? ` (${padrao.codigo} - ${padrao.descricao})` : ''}${gravado ? ' e da gravada no orçamento' : ''}. Trocar a tabela de preços exige a permissão ${caminho(PERM.trocar_tabela)}.`);
}

/**
 * POST /pedidos_venda/precos { filial, cliente, forma_pagamento, tabela, produtos: [{ produto, sequencia?, tabela?, item_unid? }],
 * servicos: [{ servico, sequencia? }] } — preço de cada item como o desktop (services/precos/venda.js), o mínimo, o
 * desconto máximo e as linhas "de onde veio o preço"; mais as permissões de quem pede e se a liberação pelo
 * supervisor está ligada. Só consulta. Exige 017.05 ou 017.06 (quem lança ou altera orçamentos) ou 031.01 (nota de saída manual).
 */
module.exports.consultar = async function (req, res) {
	try {
		// Também quem emite a nota de saída manual (031.01, etapa 2b do faturamento de saída): o mesmo cálculo de preço
		if (!(await pode(PERMISSAO.novo, req)) && !(await pode(PERMISSAO.alterar, req)) && !(await helper.verificarPermissao('031.01', req.userId))) {
			return semPermissao(res, 'consultar os preços de venda do orçamento', PERMISSAO.novo, PERMISSAO.alterar);
		}
		const b = req.body || {};
		const produtos = (Array.isArray(b.produtos) ? b.produtos : []).slice(0, 500)
			.map((p) => ({ produto: codigo(p.produto), sequencia: Number(p.sequencia) || null, tabela: codigo(p.tabela), itemUnid: Number(p.item_unid) || 0 }))
			.filter((p) => p.produto > 0);
		const servicos = (Array.isArray(b.servicos) ? b.servicos : []).slice(0, 500)
			.map((s) => ({ servico: codigo(s.servico), sequencia: Number(s.sequencia) || null })).filter((s) => s.servico > 0);
		const ctx = await precoVenda.carregar({
			filial: codigo(b.filial), cliente: codigo(b.cliente), forma: codigo(b.forma_pagamento), tabela: codigo(b.tabela), produtos, servicos,
		});
		const padrao = await tabelaPadrao({ cliente: codigo(b.cliente), filial: codigo(b.filial), usuario: Number(req.userId) || 0 });
		const perm = await permissoes(req);
		// Desconto máximo do vendedor da empresa: a tela avisa antes de finalizar (quem tem a 017.14 não tem o limite)
		const limite = await descontoVendedor.parametro(codigo(b.filial));
		res.json({
			tabela_padrao: padrao.codigo ? padrao : null,
			produtos: produtos.map((p) => ({ sequencia: p.sequencia, ...ctx.produto(p), unidades: ctx.unidadesDo(p.produto) })),
			servicos: servicos.map((s) => ({ sequencia: s.sequencia, ...ctx.servico(s) })),
			permissoes: perm,
			liberacao_supervisor: ctx.liberacaoSupervisor,
			desconto_vendedor: { ativo: limite.ativo, limite: limite.limite, isento: !!perm.abaixo_minimo },
			casas: ctx.casas,
		});
	} catch (erro) {
		console.error('Erro ao consultar os preços de venda:', erro);
		res.status(500).json({ message: 'Não foi possível consultar os preços agora.' });
	}
};

/** Código de liberação assinado (não guarda nada no banco). */
function assinarLiberacao(d) {
	return jwt.sign({ t: TIPO_LIBERACAO, ...d, e: P() }, process.env.SECRET, { expiresIn: VALIDADE_LIBERACAO });
}

/** Lê um código de liberação; null se inválido, vencido, de outra empresa ou de outro usuário. */
function lerLiberacao(token, usuario) {
	if (!token || typeof token !== 'string') return null;
	try {
		const d = jwt.verify(token, process.env.SECRET);
		if (!d || d.t !== TIPO_LIBERACAO || d.e !== P() || Number(d.u) !== Number(usuario)) return null;
		return d;
	} catch (e) {
		return null;
	}
}

/**
 * POST /pedidos_venda/liberacao_preco { usuario, senha, produto, liquido_unitario, minimo_unitario?, orcamento? } —
 * o supervisor (login e senha de um colaborador com 017.14) libera o item abaixo do mínimo. Só com o parâmetro
 * DESCONTO_ACIMA_MAX_SUPERVISOR = 'S' (409 sem ele), como o desktop. 422 login/senha inválidos (contam como tentativa
 * errada do login), 403 se quem entrou não tem 017.14.
 */
module.exports.liberar = async function (req, res) {
	try {
		if (!(await pode(PERMISSAO.novo, req)) && !(await pode(PERMISSAO.alterar, req))) {
			return semPermissao(res, 'pedir a liberação de preço do orçamento', PERMISSAO.novo, PERMISSAO.alterar);
		}
		const b = req.body || {};
		const produto = codigo(b.produto);
		const liquido = arred(Number(String(b.liquido_unitario ?? '').replace(',', '.')), 7);
		const erros = [];
		if (!String(b.usuario || '').trim()) erros.push('Informe o usuário do supervisor.');
		if (!String(b.senha ?? '')) erros.push('Informe a senha do supervisor.');
		if (!(produto > 0)) erros.push('Informe o produto a liberar.');
		if (!(liquido >= 0) || Number.isNaN(liquido)) erros.push('Informe o valor líquido do item a liberar.');
		if (erros.length) return res.status(422).json({ message: erros.join(' '), erros });

		const [par] = await consultar(`SELECT DESCONTO_ACIMA_MAX_SUPERVISOR s FROM ${P()}_principal.parametros LIMIT 1`).catch(() => []);
		if (!par || String(par.s || '').trim().toUpperCase() !== 'S') {
			return res.status(409).json({ message: 'A liberação pelo supervisor está desligada (parâmetro "Liberar desconto acima do máximo com a senha do supervisor" em Parâmetros > Parâmetros do sistema > Vendas). Peça a permissão Preço abaixo do mínimo (017.14).' });
		}
		const acesso = require('../../services/vendas/colaborador_acesso');
		const login = await acesso.verificarLogin(String(b.usuario).trim(), String(b.senha), 'saxweb');
		if (!login || !login.ok) return res.status(422).json({ message: (login && login.mensagem) || 'Usuário ou senha inválidos.', erros: [(login && login.mensagem) || 'Usuário ou senha inválidos.'] });
		const supervisor = Number(login.codigo);
		if (!(await helper.verificarPermissao(PERM.abaixo_minimo.codigo, supervisor))) {
			return res.status(403).json({ message: `Este usuário não pode liberar: falta a permissão ${caminho(PERM.abaixo_minimo)}.` });
		}
		const [sup] = await consultar(`SELECT TRIM(APELIDO) a FROM ${P()}_publico.cad_vend WHERE CODIGO = :c`, { c: supervisor });
		const [prod] = await consultar(`SELECT TRIM(DESCRICAO) d FROM ${P()}_publico.cad_prod WHERE CODIGO = :c`, { c: produto });
		const apelido = (sup && sup.a) || String(supervisor);
		const orcamento = codigo(b.orcamento);
		const token = assinarLiberacao({ u: Number(req.userId) || 0, s: supervisor, sa: apelido, p: produto, v: liquido });
		await auditoria.registrar(req, {
			tabela: 'cad_orca', entidade: 'Liberação de preço mínimo', registroId: orcamento || 0, acao: 'A',
			antes: { minimo: numero(b.minimo_unitario) ? `R$ ${br(b.minimo_unitario, 2)}` : '' },
			depois: { minimo: `R$ ${br(liquido, 2)} (liberado por ${apelido})` },
			rotulos: { minimo: `Valor líquido mínimo do produto ${produto}${prod && prod.d ? ` - ${prod.d}` : ''}` },
			descricao: `supervisor ${apelido} liberou o produto ${produto} abaixo do mínimo${orcamento ? '' : ' (orçamento novo)'}`,
		});
		res.json({ liberacao: token, supervisor: apelido, produto, liquido_unitario: liquido, validade_minutos: 30 });
	} catch (erro) {
		console.error('Erro na liberação de preço pelo supervisor:', erro);
		res.status(500).json({ message: 'Não foi possível conferir a liberação agora.' });
	}
};

/**
 * POST /pedidos_venda/autorizacao_desconto { usuario, senha, filial, desconto_perc, orcamento? } — autorização para
 * finalizar o orçamento com desconto acima do desconto máximo do vendedor (services/vendas/desconto_vendedor.js). Quem
 * autoriza informa o usuário e a senha e precisa da 017.14 (supervisor passa). Exige 017.11 de quem pede (só a
 * finalização precisa). 409 com o parâmetro da empresa desligado; 422 login inválido (conta como tentativa errada);
 * 403 se quem entrou não pode autorizar.
 */
module.exports.autorizarDesconto = async function (req, res) {
	try {
		if (!(await pode(PERMISSAO.aprovar, req))) return semPermissao(res, 'finalizar (aprovar) orçamentos e ordens de serviço', PERMISSAO.aprovar);
		const b = req.body || {};
		const filial = codigo(b.filial);
		const perc = Number(String(b.desconto_perc ?? '').replace(',', '.'));
		const erros = [];
		if (!String(b.usuario || '').trim()) erros.push('Informe o usuário de quem autoriza.');
		if (!String(b.senha ?? '')) erros.push('Informe a senha de quem autoriza.');
		if (!(filial > 0)) erros.push('Informe a empresa do orçamento.');
		if (String(b.desconto_perc ?? '').trim() === '' || !Number.isFinite(perc) || perc < 0 || perc > 100) erros.push('Informe o desconto a autorizar (de 0 a 100%).');
		if (erros.length) return res.status(422).json({ message: erros.join(' '), erros });

		const limite = await descontoVendedor.parametro(filial);
		if (!limite.ativo) {
			return res.status(409).json({ message: 'O desconto máximo do vendedor está desligado nesta empresa (Empresas > Parâmetros da empresa > Vendas): não há o que autorizar.' });
		}
		const acesso = require('../../services/vendas/colaborador_acesso');
		const login = await acesso.verificarLogin(String(b.usuario).trim(), String(b.senha), 'saxweb');
		if (!login || !login.ok) return res.status(422).json({ message: (login && login.mensagem) || 'Usuário ou senha inválidos.', erros: [(login && login.mensagem) || 'Usuário ou senha inválidos.'] });
		const autorizador = Number(login.codigo);
		if (!(await helper.verificarPermissao(PERM.abaixo_minimo.codigo, autorizador))) {
			return res.status(403).json({ message: `Este usuário não pode autorizar: precisa ser supervisor ou ter a permissão ${caminho(PERM.abaixo_minimo)}.` });
		}
		const [aut] = await consultar(`SELECT TRIM(APELIDO) a FROM ${P()}_publico.cad_vend WHERE CODIGO = :c`, { c: autorizador });
		const apelido = (aut && aut.a) || String(autorizador);
		const orcamento = codigo(b.orcamento);
		const autorizado = Math.round(perc * 100) / 100;
		const token = descontoVendedor.assinar({ usuario: req.userId, orcamento, supervisor: autorizador, apelido, perc: autorizado });
		await auditoria.registrar(req, {
			tabela: 'cad_orca', entidade: 'Autorização de desconto do vendedor', registroId: orcamento || 0, acao: 'A',
			antes: { desconto: `até ${descontoVendedor.pct(limite.limite)}% (limite do vendedor)` },
			depois: { desconto: `até ${descontoVendedor.pct(autorizado)}% (autorizado por ${apelido})` },
			rotulos: { desconto: 'Desconto máximo do vendedor' },
			descricao: `${apelido} autorizou finalizar com desconto de até ${descontoVendedor.pct(autorizado)}%${orcamento ? '' : ' (orçamento novo)'}`,
		});
		res.json({ autorizacao: token, autorizador: apelido, desconto_perc: autorizado, validade_minutos: 30 });
	} catch (erro) {
		console.error('Erro na autorização de desconto do vendedor:', erro);
		res.status(500).json({ message: 'Não foi possível conferir a autorização agora.' });
	}
};

/* ---------- gravação (POST/PUT /pedidos_venda) ---------- */

const vazio = (v) => v === undefined || v === null || String(v).trim() === '';

/**
 * Antes do rateio: carrega o preço de cada produto e serviço do corpo (services/precos/venda.js), guarda em item.preco e
 * preenche o que o corpo não trouxe — unitário ausente = o preço do cliente; desconto ausente junto = o desconto
 * automático do item (assim o aplicativo pode deixar o preço com a API). `corpoProdutos` = a lista original do corpo.
 * Devolve o contexto da conferência (permissões, liberações, itens gravados).
 */
async function prepararItens(req, { cab, codigo: orcamento = 0, produtos, servicos, corpoProdutos = [], corpoServicos = [] }, erros) {
	if (!(produtos && produtos.length) && !(servicos && servicos.length)) return null;
	let gravado = {};
	let salvos = new Map();
	if (orcamento) {
		[gravado = {}] = await consultar(`SELECT FILIAL, CLIENTE, FORMA_PAGAMENTO, TABELA_PRECO_ID FROM ${P()}_principal.cad_orca WHERE CODIGO = :c`, { c: orcamento });
		salvos = new Map((await consultar(`
			SELECT SEQUENCIA s, PRODUTO p, QUANTIDADE q, UNITARIO u, DESCONTO d, TABELA t, ITEM_UNID iu, FATOR_VAL fv
			  FROM ${P()}_principal.pro_orca WHERE ORCAMENTO = :c`, { c: orcamento })).map((x) => [Number(x.s), {
			produto: Number(x.p), quantidade: numero(x.q), unitario: numero(x.u), desconto: numero(x.d), tabela: Number(x.t) || 0,
			itemUnid: Number(x.iu) || 0, fatorVal: numero(x.fv) || 1,
		}]));
	}
	const efetivo = { ...gravado, ...cab };
	const tabelaCab = Number(efetivo.TABELA_PRECO_ID) || 0;
	// Tabela do item: a informada diferente da do orçamento, senão a gravada, senão a do orçamento
	(produtos || []).forEach((p, i) => {
		const bruto = corpoProdutos[i] || {};
		const informada = codigo(bruto.tabela !== undefined ? bruto.tabela : bruto.tabela_preco);
		const salvo = salvos.get(p.sequencia);
		// A tela antiga manda sempre a tabela do cabeçalho: item gravado com tabela própria (desktop) mantém a dele
		const propria = informada && informada !== tabelaCab ? informada : 0;
		p.tabela = propria || (salvo && salvo.produto === p.produto && salvo.tabela) || informada || tabelaCab;
		p.unitarioInformado = !vazio(bruto.unitario);
		p.descontoInformado = !vazio(bruto.desconto);
		p.liberacao = typeof bruto.liberacao === 'string' ? bruto.liberacao : '';
	});
	// Unidade do item: a informada no corpo (item.unidade, resolvida na gravação), senão a gravada, senão a padrão
	const unidadeDo = (p) => {
		if (p.unidade) return { itemUnid: p.unidade.item, fatorVal: p.unidade.fv };
		const salvo = salvos.get(p.sequencia);
		const mesmo = salvo && salvo.produto === p.produto;
		return { itemUnid: mesmo ? salvo.itemUnid : 0, fatorVal: mesmo ? salvo.fatorVal : 0 };
	};
	const ctx = await precoVenda.carregar({
		filial: efetivo.FILIAL, cliente: efetivo.CLIENTE, forma: efetivo.FORMA_PAGAMENTO, tabela: tabelaCab,
		produtos: (produtos || []).map((p) => ({ produto: p.produto, tabela: p.tabela, ...unidadeDo(p) })),
		servicos: servicos || [],
	});
	for (const p of produtos || []) {
		p.preco = ctx.produto({ produto: p.produto, tabela: p.tabela, ...unidadeDo(p) });
		if (!p.unitarioInformado) {
			p.unitario = p.preco.unitario;
			p.bruto = arred(p.quantidade * p.unitario);
			if (!p.descontoInformado) p.desconto = arred(p.bruto * (p.preco.desconto_perc / 100));
		}
	}
	(servicos || []).forEach((s, i) => {
		s.preco = ctx.servico(s);
		const bruto = corpoServicos[i] || {};
		if (vazio(bruto.unitario)) {
			s.unitario = s.preco.unitario;
			s.bruto = arred(s.quantidade * s.unitario);
			if (vazio(bruto.desconto)) s.desconto = arred(s.bruto * (s.preco.desconto_perc / 100));
		}
	});
	const mudouCabecalho = !!orcamento && ['CLIENTE', 'FORMA_PAGAMENTO', 'TABELA_PRECO_ID'].some((c) => cab[c] !== undefined && Number(cab[c]) !== Number(gravado[c] || 0));
	return { ctx, salvos, tabelaCab, mudouCabecalho, permissoes: await permissoes(req) };
}

const diferente = (a, b, tol = 0.005) => Math.abs(numero(a) - numero(b)) > tol;

/**
 * Depois do rateio do desconto geral: confere, para os itens novos ou alterados (todos, se o cliente, a forma ou a
 * tabela mudou), o valor unitário (017.61), a tabela do item (017.36) e o mínimo (017.14 ou liberação do supervisor).
 * Os erros (com o que passou do limite) vão para `erros` (422). Marca em cada item o TOTAL_MINIMO a gravar e devolve
 * as liberações usadas (para a auditoria da gravação).
 */
function conferirItens(req, conf, { produtos, servicos }, erros) {
	if (!conf) return [];
	const { salvos, tabelaCab, mudouCabecalho, permissoes: perm, ctx } = conf;
	const usuario = Number(req.userId) || 0;
	const tolUnit = 0.5 * (10 ** -(ctx.casas || 2)) + 1e-9;
	const usadas = [];
	for (const p of produtos || []) {
		if (!p.preco) continue;
		const salvo = salvos.get(p.sequencia);
		const mesmo = salvo && salvo.produto === p.produto;
		const unitarioMudou = !mesmo || diferente(p.unitario, salvo.unitario, tolUnit);
		const mudou = !mesmo || unitarioMudou || diferente(p.quantidade, salvo.quantidade, 1e-7) || diferente(p.desconto, salvo.desconto) || p.tabela !== salvo.tabela
			|| (!!p.unidade && p.unidade.item !== salvo.itemUnid);
		const pr = p.preco;
		const rotulo = `produto ${p.produto} (item ${p.sequencia})`;
		// Tabela do item diferente da do orçamento (desktop: troca da tabela com 017.36)
		if (mudou && tabelaCab && p.tabela && p.tabela !== tabelaCab && !(mesmo && salvo.tabela === p.tabela) && !perm.trocar_tabela) {
			erros.push(`O ${rotulo} usa a tabela de preços ${p.tabela}, diferente da tabela do orçamento (${tabelaCab}). Usar outra tabela no item exige a permissão ${caminho(PERM.trocar_tabela)}.`);
		}
		// Valor unitário diferente do preço do cliente (desktop: campo só editável com 017.61)
		if (p.unitarioInformado && unitarioMudou && !perm.alterar_unitario && Math.abs(p.unitario - pr.unitario) > tolUnit) {
			erros.push(`O valor unitário do ${rotulo} foi alterado: R$ ${br(p.unitario, ctx.casas)}; o preço para este cliente e forma de pagamento é R$ ${br(pr.unitario, ctx.casas)}. Alterar o valor unitário exige a permissão ${caminho(PERM.alterar_unitario)}.`);
		}
		const liquidoUnit = p.quantidade > 0 ? (p.bruto - p.desconto) / p.quantidade : 0;
		const minimoTotal = arred(pr.minimo_unitario * p.quantidade);
		p.totalMinimo = perm.abaixo_minimo ? 0 : minimoTotal;
		if (perm.abaixo_minimo || !(mudou || mudouCabecalho)) continue;
		if (arred(p.bruto - p.desconto) + 0.005 >= minimoTotal) continue;
		const lib = lerLiberacao(p.liberacao, usuario);
		if (lib && Number(lib.p) === p.produto && liquidoUnit + 0.005 >= Number(lib.v)) {
			p.totalMinimo = arred(Number(lib.v) * p.quantidade);
			usadas.push({ produto: p.produto, sequencia: p.sequencia, supervisor: lib.sa, liquido: Number(lib.v) });
			continue;
		}
		const descPerc = p.bruto > 0 ? (p.desconto / p.bruto) * 100 : 0;
		erros.push(`O ${rotulo} ficou abaixo do mínimo: líquido de R$ ${br(liquidoUnit, ctx.casas)} por unidade (desconto de ${br(descPerc, 2)}%) e o mínimo é R$ ${br(pr.minimo_unitario, ctx.casas)} (${pr.desconto_maximo_texto}; desconto máximo de ${br(pr.desconto_maximo_perc, 2)}% sobre R$ ${br(pr.unitario * (1 - (pr.desconto_perc / 100)), ctx.casas)}). Reduza o desconto, peça a liberação do supervisor ou a permissão ${caminho(PERM.abaixo_minimo)}.`);
	}
	// Serviços: desconto máximo da forma de pagamento (o desktop não limita; decisoes.md, etapa 2)
	for (const s of servicos || []) {
		if (!s.preco || perm.abaixo_minimo || !(s.bruto > 0)) continue;
		const minimoTotal = arred(s.preco.minimo_unitario * s.quantidade);
		if (arred(s.bruto - s.desconto) + 0.005 >= minimoTotal) continue;
		erros.push(`O desconto do serviço ${s.servico} (item ${s.sequencia}) de ${br((s.desconto / s.bruto) * 100, 2)}% passa do ${s.preco.desconto_maximo_texto} (${br(s.preco.desconto_maximo_perc, 2)}%). Reduza o desconto ou peça a permissão ${caminho(PERM.abaixo_minimo)}.`);
	}
	return usadas;
}

/**
 * Desconto máximo do vendedor (services/vendas/desconto_vendedor.js) com os itens que ficam no orçamento, já com o
 * desconto geral rateado. Itens sem o preço calculado (os gravados, quando o corpo não trouxe a lista) são calculados
 * aqui. Devolve null quando não se aplica (parâmetro desligado, 017.14/supervisor ou nenhum item acima) ou
 *   { limite, itens, maior, autorizacao }  autorizacao = { autorizador, perc } quando o código vale para o maior %;
 *   { ..., precisa: true }                 finalizar sem autorização válida: a gravação responde com pedirAutorizacao().
 * `efetivo` = cabeçalho gravado + enviado (FILIAL, CLIENTE, FORMA_PAGAMENTO, TABELA_PRECO_ID).
 */
async function conferirDescontoVendedor(req, { efetivo, orcamento = 0, produtos = [], servicos = [], finalizar, autorizacao, transaction = null }) {
	const limite = await descontoVendedor.parametro(efetivo.FILIAL, { transaction });
	if (!limite.ativo || !(produtos.length || servicos.length)) return null;
	if (await pode(PERM.abaixo_minimo, req)) return null;
	const semPreco = produtos.filter((p) => !p.preco);
	const servSemPreco = servicos.filter((s) => !s.preco);
	const precos = new Map();
	if (semPreco.length || servSemPreco.length) {
		const ctx = await precoVenda.carregar({
			filial: efetivo.FILIAL, cliente: efetivo.CLIENTE, forma: efetivo.FORMA_PAGAMENTO, tabela: efetivo.TABELA_PRECO_ID,
			produtos: semPreco.map((p) => ({ produto: p.produto, tabela: p.tabelaItem, itemUnid: p.itemUnid, fatorVal: p.fatorVal })),
			servicos: servSemPreco,
		}, { transaction });
		semPreco.forEach((p) => precos.set(p, ctx.produto({ produto: p.produto, tabela: p.tabelaItem, itemUnid: p.itemUnid, fatorVal: p.fatorVal })));
		servSemPreco.forEach((s) => precos.set(s, ctx.servico(s)));
	}
	const comPreco = (i) => ({ ...i, preco: i.preco || precos.get(i) });
	const r = descontoVendedor.excedidos(limite.limite, { produtos: produtos.map(comPreco), servicos: servicos.map(comPreco) });
	if (!r.itens.length) return null;
	await nomesDosItens(r.itens, transaction);
	const lida = descontoVendedor.ler(autorizacao, { usuario: req.userId, orcamento });
	const vale = lida && Number(lida.m) + 1e-9 >= r.maior;
	return {
		limite: limite.limite, itens: r.itens, maior: r.maior,
		autorizacao: vale ? { autorizador: lida.sa, perc: Number(lida.m) } : null,
		precisa: !!finalizar && !vale,
	};
}

/** Descrição de cada item acima do limite (produto: cad_prod; serviço: cad_serv.APLICACAO), para a janela e as mensagens. */
async function nomesDosItens(itens, transaction) {
	const buscar = async (tipo, sql) => {
		const codigos = [...new Set(itens.filter((i) => i.tipo === tipo).map((i) => i.codigo))];
		if (!codigos.length) return new Map();
		const linhas = await consultar(sql, { codigos }, transaction).catch(() => []);
		return new Map((linhas || []).map((l) => [Number(l.c), String(l.d || '').trim()]));
	};
	const produtos = await buscar('produto', `SELECT CODIGO c, TRIM(DESCRICAO) d FROM ${P()}_publico.cad_prod WHERE CODIGO IN (:codigos)`);
	const servicos = await buscar('servico', `SELECT CODIGO c, TRIM(APLICACAO) d FROM ${P()}_publico.cad_serv WHERE CODIGO IN (:codigos)`);
	for (const i of itens) {
		const nome = (i.tipo === 'servico' ? servicos : produtos).get(i.codigo);
		if (nome) i.descricao = nome;
	}
}

/** 422 da finalização sem autorização: a tela pede o usuário e a senha de quem autoriza e grava de novo. */
function pedirAutorizacao(res, conf) {
	const message = `Desconto acima do máximo do vendedor (${descontoVendedor.pct(conf.limite)}%) em: ${descontoVendedor.textoItens(conf.itens)}. `
		+ `Para finalizar, peça a autorização de um supervisor ou de quem tem a permissão ${caminho(PERM.abaixo_minimo)}, ou reduza o desconto. O orçamento pode ser salvo sem finalizar.`;
	return res.status(422).json({
		codigo: 'autorizacao_desconto', message, erros: [message],
		autorizacao_desconto: { limite: conf.limite, maior: conf.maior, itens: conf.itens },
	});
}

/** Textos da gravação: o aviso de quem salvou acima do limite e a autorização usada (para a auditoria). */
function textosDescontoVendedor(conf) {
	if (!conf) return { aviso: '', log: '' };
	const lim = descontoVendedor.pct(conf.limite);
	if (conf.autorizacao) {
		return { aviso: '', log: `; desconto acima do máximo do vendedor (${lim}%) autorizado por ${conf.autorizacao.autorizador} (até ${descontoVendedor.pct(conf.autorizacao.perc)}%)` };
	}
	return {
		aviso: `Desconto acima do máximo do vendedor (${lim}%) em: ${descontoVendedor.textoItens(conf.itens)}. Para finalizar será preciso a autorização de um supervisor.`,
		log: '',
	};
}

module.exports.PERM = PERM;
module.exports.tabelaPadrao = tabelaPadrao;
module.exports.conferirTabelaCabecalho = conferirTabelaCabecalho;
module.exports.permissoes = permissoes;
module.exports.prepararItens = prepararItens;
module.exports.conferirItens = conferirItens;
module.exports.conferirDescontoVendedor = conferirDescontoVendedor;
module.exports.pedirAutorizacao = pedirAutorizacao;
module.exports.textosDescontoVendedor = textosDescontoVendedor;
module.exports.interno = { assinarLiberacao, lerLiberacao };
