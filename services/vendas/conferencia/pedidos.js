const c = require('./comum');
const ctx = require('./contexto');
const trava = require('./trava');

/*
 * Lista dos pedidos a conferir, carrinhos aguardando conferência e a busca pelo carrinho (itens 26-31 do plano), com a
 * regra do SAX Separação (repositorio_separacao.dart listarPedidos/listarConferencias/localizarPedidoDoCarrinho e
 * regras/carrinho.dart recusaCarrinho). "Em conferência" = trava válida (versão pela API) ou GET_LOCK das estações
 * com a versão antiga.
 */

const SITUACOES = { AI: 'aprovado', AP: 'aprovado parcial', FP: 'faturado parcial' };
const lockAntigo = () => `sax_separacao_${c.P()}_`;

/** Sessão "em andamento" mais recente de cada pedido (quem abriu numa estação com a versão antiga). */
async function sessoesAbertas(pedidos) {
	const mapa = new Map();
	if (!pedidos.length) return mapa;
	try {
		const l = await c.consultar(`SELECT s.ORCAMENTO, s.APELIDO, s.ESTACAO, s.INICIO FROM ${c.XLOG()}.separacao_sessao s
			WHERE s.ORCAMENTO IN (:lista) AND s.RESULTADO = 'A' AND s.TIPO_PEDIDO = 'V' ORDER BY s.ID`, { lista: pedidos });
		for (const r of l) mapa.set(Number(r.ORCAMENTO), { nome: c.texto(r.APELIDO), estacao: c.texto(r.ESTACAO), desde: c.dataSql(r.INICIO) });
	} catch (e) {
		if (!c.tabelaNaoExiste(e)) throw e;
	}
	return mapa;
}

/**
 * Pedidos de venda da empresa a separar: tipos 1/2/3, situação AI/AP/FP, SIT_SEPAR N ou P e algum item com
 * quantidade a separar, mais antigos primeiro (limite 500). Com status disponíveis para conferência, só esses —
 * salvo todos = true (F4). cliente/excluir: outros pedidos do mesmo cliente.
 */
async function listar(filial, { todos = false, cliente = null, excluir = null } = {}, t = null) {
	const status = todos ? [] : await ctx.statusDisponiveis(filial, t);
	const r = { filial, lock: lockAntigo() };
	let filtro = '';
	if (status.length) { filtro += ' AND o.STATUS IN (:status)'; r.status = status; }
	if (cliente) { filtro += ' AND o.CLIENTE = :cliente'; r.cliente = cliente; }
	if (excluir) { filtro += ' AND o.CODIGO <> :excluir'; r.excluir = excluir; }
	const l = await c.consultar(`SELECT o.CODIGO, o.SITUACAO, o.SIT_SEPAR, o.CLIENTE AS CLIENTE_COD, o.STATUS, COALESCE(st.DESCRICAO, '') AS STATUS_NOME,
			CASE WHEN o.DATA_PEDIDO > '1900-01-01' THEN o.DATA_PEDIDO ELSE o.DATA_CADASTRO END AS DATA_REF,
			COALESCE(cl.NOME, '') AS CLIENTE,
			(SELECT COUNT(*) FROM ${c.PRI()}.pro_orca p WHERE p.ORCAMENTO = o.CODIGO AND p.APROVADO IN ('A', 'C', 'G', 'P')
				AND (o.SITUACAO <> 'FP' OR p.QTDE_MOV < p.QUANTIDADE OR p.QTDE_SEPARADA > 0)) AS ITENS,
			(SELECT COUNT(*) FROM ${c.PRI()}.pro_orca p WHERE p.ORCAMENTO = o.CODIGO AND p.APROVADO IN ('A', 'C', 'G', 'P')
				AND p.QUANTIDADE - p.QTDE_MOV - p.QTDE_SEPARADA > 0.0000001) AS FALTANDO,
			IS_USED_LOCK(CONCAT(:lock, o.CODIGO)) AS LOCK_CON
		FROM ${c.PRI()}.cad_orca o
		LEFT JOIN ${c.PUB()}.cad_clie cl ON cl.CODIGO = o.CLIENTE
		LEFT JOIN ${c.PUB()}.cad_status st ON st.CODIGO = o.STATUS
		WHERE o.FILIAL = :filial AND o.TIPO IN ('1', '2', '3') AND o.SITUACAO IN ('AI', 'AP', 'FP') AND o.SIT_SEPAR IN ('N', 'P')${filtro}
		HAVING FALTANDO > 0
		ORDER BY DATA_REF, o.CODIGO LIMIT 500`, r, t);
	const codigos = l.map((x) => Number(x.CODIGO));
	const travas = await trava.emConferencia(codigos);
	const antigas = await sessoesAbertas(l.filter((x) => x.LOCK_CON !== null && x.LOCK_CON !== undefined).map((x) => Number(x.CODIGO)));
	return l.map((x) => {
		const cod = Number(x.CODIGO);
		const tr = travas.get(cod);
		const antigo = x.LOCK_CON !== null && x.LOCK_CON !== undefined ? (antigas.get(cod) || { nome: '', estacao: '', desde: null }) : null;
		const em = tr || antigo;
		return {
			codigo: cod,
			situacao: c.texto(x.SITUACAO),
			situacao_texto: SITUACOES[c.texto(x.SITUACAO)] || c.texto(x.SITUACAO),
			sit_separ: c.texto(x.SIT_SEPAR),
			data: c.dataSql(x.DATA_REF),
			cliente: c.texto(x.CLIENTE),
			cliente_codigo: Number(x.CLIENTE_COD) || 0,
			status: Number(x.STATUS) || 0,
			status_nome: c.texto(x.STATUS_NOME),
			itens: Number(x.ITENS) || 0,
			faltando: Number(x.FALTANDO) || 0,
			em_conferencia: !!em,
			por: em ? em.nome : '',
			estacao: em ? em.estacao : '',
			desde: em ? em.desde : null,
		};
	});
}

/** GET /conferencia/pedidos */
async function pedidos(req, q = {}) {
	await c.exigirPermissao(req, '019.35', 'separar e conferir pedidos com leitor no MaestriaTech Separação');
	const e = await ctx.empresaLiberada(req, q.empresa);
	return listar(e.filial, {
		todos: c.marcado(q.todos),
		cliente: c.inteiro(q.cliente) || null,
		excluir: c.inteiro(q.excluir) || null,
	});
}

/** Rótulo do carrinho ("Carrinho", "Caixa"...). */
const rotulo = (empresa) => c.texto(empresa && empresa.nome_carrinho) || 'Carrinho';

function carrinhoDaLinha(r) {
	return {
		id: Number(r.id), empresa_id: Number(r.empresa_id), codigo: c.texto(r.codigo), nome: c.texto(r.nome),
		situacao: c.texto(r.situacao).toUpperCase(), usuario_atual_id: r.usuario_atual_id === null || r.usuario_atual_id === undefined ? null : Number(r.usuario_atual_id),
		pedido_atual_id: r.pedido_atual_id === null || r.pedido_atual_id === undefined ? null : Number(r.pedido_atual_id),
		data_vinculo: c.dataSql(r.data_vinculo), ativo: c.texto(r.ativo || 'S').toUpperCase() === 'S',
	};
}
const descricao = (cx) => (cx.nome ? `${cx.nome} (${cx.codigo})` : cx.codigo);
const temPedido = (cx) => Number(cx.pedido_atual_id) > 0;

/** Motivo para recusar o carrinho na conferência (null = pode conferir). Porta de regras/carrinho.dart. */
function recusaCarrinho(cx, { codigoLido, empresa, rotulo: rot, empresaDoCarrinhoEmOutra = null, apelidoUsuario = null }) {
	const nome = rot.toLowerCase();
	if (!cx) {
		if (empresaDoCarrinhoEmOutra !== null) return `O ${nome} "${codigoLido}" é da empresa ${empresaDoCarrinhoEmOutra}; esta estação confere os pedidos da empresa ${empresa}.`;
		return `${rot} "${codigoLido}" não encontrado.`;
	}
	if (cx.empresa_id !== empresa) return `O ${nome} ${descricao(cx)} é da empresa ${cx.empresa_id}; esta estação confere os pedidos da empresa ${empresa}.`;
	if (!cx.ativo) return `O ${nome} ${descricao(cx)} está inativo.`;
	if (cx.situacao === 'AC') return null;
	if (cx.situacao === 'M') return `O ${nome} ${descricao(cx)} está em manutenção. Use outro ou libere-o no MaestriaTech.`;
	if (cx.situacao === 'U') {
		return `O ${nome} ${descricao(cx)} ainda está em separação no aplicativo de celular${apelidoUsuario ? ` por ${apelidoUsuario}` : ''}${temPedido(cx) ? ` (pedido ${cx.pedido_atual_id})` : ''}. A conferência começa depois que a separação for encerrada no aplicativo.`;
	}
	if (temPedido(cx)) return `O pedido ${cx.pedido_atual_id} do ${nome} ${descricao(cx)} ainda não foi separado no aplicativo de celular (o ${nome} está livre, não aguardando conferência).`;
	return `O ${nome} ${descricao(cx)} está livre, sem pedido aguardando conferência.`;
}

const COLUNAS_CARRINHO = 'id, empresa_id, codigo, nome, situacao, usuario_atual_id, pedido_atual_id, data_vinculo, ativo';

/** GET /conferencia/carrinhos: carrinhos da empresa aguardando conferência, mais antigos primeiro. */
async function carrinhos(req, q = {}) {
	await c.exigirPermissao(req, '019.35', 'separar e conferir pedidos com leitor no MaestriaTech Separação');
	const e = await ctx.empresaLiberada(req, q.empresa);
	const l = await c.consultar(`SELECT cx.id, cx.codigo, cx.nome, cx.pedido_atual_id, cx.data_alteracao AS DESDE, COALESCE(cl.NOME, '') AS CLIENTE,
			IS_USED_LOCK(CONCAT(:lock, cx.pedido_atual_id)) AS LOCK_CON
		FROM ${c.PRI()}.caixa_carrinho cx LEFT JOIN ${c.PRI()}.cad_orca o ON o.CODIGO = cx.pedido_atual_id
		LEFT JOIN ${c.PUB()}.cad_clie cl ON cl.CODIGO = o.CLIENTE
		WHERE cx.empresa_id = :filial AND cx.ativo = 'S' AND cx.situacao = 'AC' ORDER BY cx.data_alteracao, cx.id LIMIT 500`, { lock: lockAntigo(), filial: e.filial });
	const travas = await trava.emConferencia(l.map((x) => Number(x.pedido_atual_id)));
	return l.map((x) => {
		const tr = travas.get(Number(x.pedido_atual_id));
		return {
			id: Number(x.id), codigo: c.texto(x.codigo), nome: c.texto(x.nome), pedido: Number(x.pedido_atual_id) || 0,
			cliente: c.texto(x.CLIENTE), desde: c.dataSql(x.DESDE),
			em_conferencia: !!tr || (x.LOCK_CON !== null && x.LOCK_CON !== undefined),
			por: tr ? tr.nome : '', estacao: tr ? tr.estacao : '',
		};
	});
}

/** Carrinho pelo código lido, com a recusa do SAX Separação; devolve { carrinho, pedido }. */
async function localizarPeloCodigo(codigoLido, empresa, t = null) {
	const cod = c.texto(codigoLido);
	const rot = rotulo(empresa);
	const l = await c.consultar(`SELECT ${COLUNAS_CARRINHO} FROM ${c.PRI()}.caixa_carrinho WHERE codigo = :cod ORDER BY (empresa_id = :f) DESC, id`, { cod, f: empresa.filial }, t);
	if (!l.length) throw new c.ErroConferencia(422, 'recusado', recusaCarrinho(null, { codigoLido: cod, empresa: empresa.filial, rotulo: rot }));
	const cx = carrinhoDaLinha(l[0]);
	if (cx.empresa_id !== empresa.filial) {
		throw new c.ErroConferencia(422, 'recusado', recusaCarrinho(null, { codigoLido: cod, empresa: empresa.filial, rotulo: rot, empresaDoCarrinhoEmOutra: cx.empresa_id }));
	}
	const recusa = recusaCarrinho(cx, { codigoLido: cod, empresa: empresa.filial, rotulo: rot, apelidoUsuario: cx.usuario_atual_id ? await c.apelidoDe(cx.usuario_atual_id, t) : null });
	if (recusa) throw new c.ErroConferencia(422, 'recusado', recusa);
	let pedido = temPedido(cx) ? cx.pedido_atual_id : null;
	if (!pedido) {
		const m = await c.primeira(`SELECT ORCAMENTO_ID FROM ${c.PRI()}.movimento_pro_orca WHERE CAIXA_ID = :id AND SITUACAO IN ('A', 'AL') ORDER BY ID DESC LIMIT 1`, { id: cx.id }, t);
		pedido = m && Number(m.ORCAMENTO_ID) > 0 ? Number(m.ORCAMENTO_ID) : null;
	}
	if (!pedido) {
		throw new c.ErroConferencia(422, 'recusado', `O ${rot.toLowerCase()} ${descricao(cx)} está aguardando conferência, mas não tem pedido ligado. Confira no MaestriaTech (Caixas / Carrinhos).`);
	}
	return { carrinho: cx, pedido };
}

/** GET /conferencia/carrinhos/:codigo */
async function carrinhoPeloCodigo(req, codigo, q = {}) {
	await c.exigirPermissao(req, '019.35', 'separar e conferir pedidos com leitor no MaestriaTech Separação');
	const e = await ctx.empresaLiberada(req, q.empresa);
	const r = await localizarPeloCodigo(codigo, e);
	return { carrinho: { id: r.carrinho.id, codigo: r.carrinho.codigo, nome: r.carrinho.nome, situacao: r.carrinho.situacao }, pedido: r.pedido };
}

/** Carrinho aguardando conferência do pedido (busca pelo pedido com carrinho obrigatório). */
async function carrinhoDoPedido(pedido, empresa, t = null) {
	const r = await c.primeira(`SELECT ${COLUNAS_CARRINHO} FROM ${c.PRI()}.caixa_carrinho WHERE pedido_atual_id = :p AND empresa_id = :f AND ativo = 'S'
		ORDER BY (situacao = 'AC') DESC, data_alteracao DESC, id DESC LIMIT 1`, { p: pedido, f: empresa.filial }, t);
	const nome = rotulo(empresa).toLowerCase();
	if (!r) {
		throw new c.ErroConferencia(422, 'recusado', `O pedido ${pedido} não tem ${nome} aguardando conferência. Nesta empresa a separação (busca dos produtos no estoque) é feita no aplicativo de celular com o ${nome}; quando ela é encerrada, o pedido é conferido aqui pela leitura do ${nome}.`);
	}
	const cx = carrinhoDaLinha(r);
	const recusa = recusaCarrinho(cx, { codigoLido: cx.codigo, empresa: empresa.filial, rotulo: rotulo(empresa), apelidoUsuario: cx.usuario_atual_id ? await c.apelidoDe(cx.usuario_atual_id, t) : null });
	if (recusa) throw new c.ErroConferencia(422, 'recusado', recusa);
	return cx;
}

/**
 * Carrinho informado na abertura (lido de novo com FOR UPDATE na transação): o código exato na empresa manda, como a
 * leitura (localizarPeloCodigo); o id só entra quando nenhum carrinho da empresa tem aquele código. Antes era
 * "id = 40 OU código = '000040'" com o id na frente, e a leitura do 000040 abria o carrinho de id 40 (o 000031) —
 * o mesmo erro do vínculo no aplicativo (chamado 52471).
 */
async function carrinhoParaAbrir(t, informado, empresa) {
	const valor = c.texto(informado);
	if (!valor) return null;
	const porCodigo = await c.primeira(`SELECT ${COLUNAS_CARRINHO} FROM ${c.PRI()}.caixa_carrinho WHERE codigo = :cod AND empresa_id = :f
		ORDER BY id LIMIT 1 FOR UPDATE`, { cod: valor, f: empresa.filial }, t);
	if (porCodigo || !/^\d+$/.test(valor)) return porCodigo ? carrinhoDaLinha(porCodigo) : null;
	const porId = await c.primeira(`SELECT ${COLUNAS_CARRINHO} FROM ${c.PRI()}.caixa_carrinho WHERE id = :id LIMIT 1 FOR UPDATE`, { id: Number(valor) }, t);
	return porId ? carrinhoDaLinha(porId) : null;
}

/**
 * POST /conferencia/carrinhos/:codigo/liberar { empresa, motivo } — libera na conferência (tecla de atalho do SAX
 * Separação) o carrinho que ficou "aguardando conferência" depois da separação no celular, sem conferir o pedido.
 * Recusa se o pedido do carrinho está aberto numa estação (cancele a conferência antes). Registra no histórico do
 * carrinho, no histórico de observações do pedido e no log do desktop.
 */
async function liberarCarrinho(req, codigo, corpo = {}) {
	c.marcarOrigem(req);
	await c.exigirPermissao(req, '019.35', 'separar e conferir pedidos com leitor no MaestriaTech Separação');
	const e = await ctx.empresaLiberada(req, corpo.empresa);
	// Rotina única de liberação (services/vendas/caixa_carrinho.js liberarManual): aqui só o carrinho aguardando conferência
	const CODIGOS = { 404: 'nao_encontrado', 409: 'em_uso', 422: 'recusado' };
	try {
		const r = await require('../caixa_carrinho').liberarManual({
			codigo: c.texto(codigo), empresaId: e.filial, usuarioId: req.userId, motivo: corpo.motivo,
			origem: 'MaestriaTech Separação', computador: req.computadorAuditoria, somenteAguardando: true,
		});
		return { liberado: true, carrinho: { id: r.caixa.id, codigo: r.caixa.codigo, nome: r.caixa.nome }, pedido: r.pedido };
	} catch (err) {
		if (err && CODIGOS[err.status]) {
			const semMotivo = err.status === 422 && /motivo/i.test(err.message);
			throw new c.ErroConferencia(err.status, semMotivo ? 'campos_invalidos' : CODIGOS[err.status], err.message, semMotivo ? { problemas: ['motivo'] } : {});
		}
		throw err;
	}
}

module.exports = { SITUACOES, listar, pedidos, carrinhos, carrinhoPeloCodigo, liberarCarrinho, localizarPeloCodigo, carrinhoDoPedido, carrinhoParaAbrir, recusaCarrinho, rotulo, descricao, temPedido, lockAntigo };
