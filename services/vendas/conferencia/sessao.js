const filiais = require('../../../utils/filiais_usuario');
const c = require('./comum');
const ctx = require('./contexto');
const trava = require('./trava');
const { historicoSeparacao } = require('./abertura');

/*
 * Operações da conferência aberta (itens 49-56 e 79-81 do plano): sinal da trava, ocorrências (leituras recusadas),
 * código lido que não está no pedido, troca de setor, cancelar, e a liberação de trava presa pelo supervisor.
 */

const TIPOS_OCORRENCIA = ['NAO_ENCONTRADO', 'FORA_DO_PEDIDO', 'ACIMA_DO_VENDIDO', 'LOTE_SERIE', 'PRODUTO_INATIVO', 'AVARIA', 'FALTA', 'OUTRO'];

const chaveDe = (req, corpo) => c.texto((corpo && corpo.chave) || (req.headers && req.headers['x-chave-conferencia']));

/** Sessão (xlog.separacao_sessao) do usuário, conferida: existe, é dele e a empresa está liberada. */
async function sessaoDoUsuario(req, sessaoId, t = null) {
	const s = await c.primeira(`SELECT ID, ORCAMENTO, EMPRESA_ID, USUARIO_ID, APELIDO, ESTACAO, RESULTADO, LEITURAS, OCORRENCIAS FROM ${c.XLOG()}.separacao_sessao WHERE ID = :id AND TIPO_PEDIDO = 'V'`, { id: sessaoId }, t);
	if (!s) throw new c.ErroConferencia(404, 'sessao_nao_encontrada', `Conferência ${sessaoId} não encontrada.`);
	if (!(await filiais.liberada(req, s.EMPRESA_ID))) throw new c.ErroConferencia(404, 'sessao_nao_encontrada', `Conferência ${sessaoId} não encontrada.`);
	if (Number(s.USUARIO_ID) !== Number(req.userId)) {
		throw new c.ErroConferencia(409, 'trava_perdida', `Esta conferência foi aberta por ${c.texto(s.APELIDO) || 'outro usuário'}. Entre com o mesmo usuário para continuar.`);
	}
	return s;
}

/** Abre a transação e confere a trava da sessão (chave + usuário). */
async function comTrava(req, sessaoId, corpo, fn) {
	await c.exigirPermissao(req, '019.35', 'separar e conferir pedidos com leitor no MaestriaTech Separação');
	c.marcarOrigem(req);
	const id = c.inteiro(sessaoId);
	const t = await c.transacao();
	try {
		const tr = await trava.conferir(t, id, chaveDe(req, corpo), req.userId);
		if (!(await filiais.liberada(req, tr.empresa))) throw new c.ErroConferencia(404, 'sessao_nao_encontrada', `Conferência ${id} não encontrada.`);
		const r = await fn(t, tr, id);
		await t.commit();
		return r;
	} catch (e) {
		await t.rollback().catch(() => {});
		throw e;
	}
}

const contador = (v, atual) => Math.max(Number(atual) || 0, Math.max(0, parseInt(v, 10) || 0));

/** PUT /conferencia/sessoes/:id/sinal { chave, leituras, ocorrencias } */
function sinal(req, sessaoId, corpo = {}) {
	return comTrava(req, sessaoId, corpo, async (t, tr, id) => {
		await trava.renovar(t, id);
		const leituras = contador(corpo.leituras, tr.dados.leituras);
		const ocorrencias = contador(corpo.ocorrencias, tr.dados.ocorrencias);
		if (leituras !== tr.dados.leituras || ocorrencias !== tr.dados.ocorrencias) {
			await trava.gravarDados(t, id, { ...tr.dados, leituras, ocorrencias });
			await c.executar(`UPDATE ${c.XLOG()}.separacao_sessao SET LEITURAS = :l, OCORRENCIAS = :o WHERE ID = :id`, { l: leituras, o: ocorrencias, id }, t);
		}
		return { validade_s: c.VALIDADE_S, sinal_s: c.SINAL_S, retomada: !tr.valida };
	});
}

/**
 * POST /conferencia/sessoes/:id/ocorrencias — lote de leituras recusadas (fila do SAX Separação). Repetir o mesmo
 * id_local não grava de novo (chave única SESSAO_ID + ID_LOCAL). Aceita depois de a conferência terminar (a fila
 * pode esvaziar depois da gravação), desde que a sessão seja do usuário.
 */
async function ocorrencias(req, sessaoId, corpo = {}) {
	await c.exigirPermissao(req, '019.35', 'separar e conferir pedidos com leitor no MaestriaTech Separação');
	const id = c.inteiro(sessaoId);
	const s = await sessaoDoUsuario(req, id);
	const lista = Array.isArray(corpo) ? corpo : (Array.isArray(corpo.ocorrencias) ? corpo.ocorrencias : []);
	if (!lista.length) return { gravadas: 0, repetidas: 0 };
	if (lista.length > 500) throw new c.ErroConferencia(422, 'campos_invalidos', 'Envie no máximo 500 ocorrências por vez.');
	const { estacao } = c.estacao(req);
	let gravadas = 0;
	for (const o of lista) {
		const tipo = TIPOS_OCORRENCIA.includes(c.texto(o.tipo).toUpperCase()) ? c.texto(o.tipo).toUpperCase() : 'OUTRO';
		const dataHora = /^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}(:\d{2})?$/.test(c.texto(o.data_hora)) ? c.texto(o.data_hora).replace('T', ' ').slice(0, 19) : c.agoraSql();
		const n = await c.afetadas(`INSERT IGNORE INTO ${c.XLOG()}.separacao_ocorrencia (SESSAO_ID, ID_LOCAL, DATA_HORA, ORCAMENTO, TIPO_PEDIDO, EMPRESA_ID, USUARIO_ID, APELIDO, ESTACAO,
				TIPO, CODIGO_LIDO, PRODUTO, SEQUENCIA, QTDE_PEDIDO, QTDE_SEPARADA, FATOR_QTDE, MENSAGEM)
			VALUES (:sessao, :idLocal, :dataHora, :pedido, 'V', :empresa, :usuario, :apelido, :estacao, :tipo, :codigo, :produto, :seq, :qp, :qs, :fator, :mensagem)`, {
			sessao: id, idLocal: c.cortar(o.id_local, 40) || null, dataHora, pedido: Number(s.ORCAMENTO), empresa: Number(s.EMPRESA_ID), usuario: Number(req.userId) || 0,
			apelido: c.cortar(s.APELIDO, 20), estacao: estacao || c.cortar(s.ESTACAO, 60), tipo, codigo: c.cortar(o.codigo_lido, 60),
			produto: c.inteiro(o.produto), seq: c.int(o.sequencia), qp: c.arred(o.qtde_pedido), qs: c.arred(o.qtde_separada), fator: c.arred(o.fator) || 1, mensagem: c.cortar(o.mensagem, 255),
		});
		gravadas += n > 0 ? 1 : 0;
	}
	if (gravadas) {
		await c.executar(`UPDATE ${c.XLOG()}.separacao_sessao SET OCORRENCIAS = GREATEST(OCORRENCIAS, (SELECT COUNT(*) FROM (SELECT ID FROM ${c.XLOG()}.separacao_ocorrencia WHERE SESSAO_ID = :id) x)) WHERE ID = :id`, { id });
	}
	return { gravadas, repetidas: lista.length - gravadas };
}

/**
 * GET /conferencia/sessoes/:id/codigo/:codigo — código lido que não está entre os do pedido (a leitura aceita não
 * chama a API): referência da grade, embalagem ou cadastro do produto, para a mensagem "não pertence ao pedido" ×
 * "código não encontrado". 404 nao_encontrado.
 */
async function codigo(req, sessaoId, codigoLido) {
	await c.exigirPermissao(req, '019.35', 'separar e conferir pedidos com leitor no MaestriaTech Separação');
	const s = await sessaoDoUsuario(req, c.inteiro(sessaoId));
	const cod = c.texto(codigoLido);
	if (!cod) throw new c.ErroConferencia(422, 'campos_invalidos', 'Informe o código lido.');
	let produto = null;
	let via = 'cadastro';
	let fator = 1;
	let sigla = '';
	const ref = await c.primeira(`SELECT LIG_COD_PRODUTO FROM ${c.PUB()}.cad_prod_referencia WHERE COD_BARRAS = :cod LIMIT 1`, { cod });
	if (ref) { produto = Number(ref.LIG_COD_PRODUTO); via = 'referencia'; }
	if (!produto) {
		const emb = await c.primeira(`SELECT PRODUTO, FATOR_QTDE, SIGLA FROM ${c.PUB()}.unid_prod WHERE CODIGO_BARRAS = :cod LIMIT 1`, { cod });
		if (emb) { produto = Number(emb.PRODUTO); via = 'embalagem'; fator = c.n(emb.FATOR_QTDE) || 1; sigla = c.texto(emb.SIGLA); }
	}
	const r = produto
		? await c.primeira(`SELECT CODIGO, DESCRICAO, ATIVO FROM ${c.PUB()}.cad_prod WHERE CODIGO = :p`, { p: produto })
		: await c.primeira(`SELECT CODIGO, DESCRICAO, ATIVO FROM ${c.PUB()}.cad_prod WHERE NUM_FABRICANTE = :cod OR NUM_ORIGINAL = :cod OR OUTRO_COD = :cod OR CODIGO = :num LIMIT 1`,
			{ cod, num: /^\d{1,9}$/.test(cod) ? Number(cod) : -1 });
	if (!r) throw new c.ErroConferencia(404, 'nao_encontrado', `Código ${cod} não encontrado.`);
	const no = await c.primeira(`SELECT SEQUENCIA FROM ${c.PRI()}.pro_orca WHERE ORCAMENTO = :p AND PRODUTO = :prod LIMIT 1`, { p: Number(s.ORCAMENTO), prod: Number(r.CODIGO) });
	return {
		produto: Number(r.CODIGO), descricao: c.texto(r.DESCRICAO), ativo: c.texto(r.ATIVO || 'S').toUpperCase() !== 'N', via, fator, sigla,
		no_pedido: !!no,
		mensagem: no ? `${c.texto(r.DESCRICAO)}: o produto está no pedido, mas este código não estava entre os carregados. Abra o pedido de novo.` : `${c.texto(r.DESCRICAO)} não pertence ao pedido ${s.ORCAMENTO}.`,
	};
}

/** POST /conferencia/sessoes/:id/setor { chave, setor } — 019.19; não vale com o setor fixo da empresa. */
function trocarSetor(req, sessaoId, corpo = {}) {
	return comTrava(req, sessaoId, corpo, async (t, tr, id) => {
		const e = await ctx.empresa(tr.empresa, t);
		if (e && e.setor_padrao > 0) throw new c.ErroConferencia(422, 'setor_fixo', `O setor da separação é fixo nesta empresa (setor ${e.setor_padrao}, Empresas > Parâmetros > Setor padrão da separação).`);
		await c.exigirPermissao(req, '019.19', 'alterar o setor na separação');
		const novo = c.inteiro(corpo.setor);
		const setor = await ctx.setor(novo, t);
		if (novo > 0 && setor.codigo !== novo) throw new c.ErroConferencia(422, 'setor_invalido', `O setor ${novo} não existe ou está inativo.`);
		await trava.gravarDados(t, id, { ...tr.dados, setor });
		return { setor };
	});
}

/** Fecha a conferência sem gravar: histórico do carrinho e da separação, início da separação nova, sessão C, trava. */
async function encerrarSemGravar(t, req, tr, { motivoCarrinho, motivoHistorico, logTexto }) {
	const d = tr.dados || {};
	const apelido = await c.apelidoDe(req.userId, t);
	if (d.carrinho && d.carrinho.historico_id) {
		await c.executar(`UPDATE ${c.PRI()}.caixa_carrinho_historico SET data_fim = NOW(), status = 'CANCELADO', observacao = :obs WHERE id = :id AND data_fim IS NULL`, { id: d.carrinho.historico_id, obs: motivoCarrinho }, t);
		await historicoSeparacao(t, tr.pedido, d.carrinho.sequencia || 1, Number(req.userId) || 0, 'CANCELAMENTO_CONFERENCIA_SAX_SEPARACAO', 'A', 'A', motivoHistorico);
	}
	if (d.nova_separacao) {
		await c.executar(`UPDATE ${c.PRI()}.cad_orca SET DATA_INICIO_SEPARACAO = NULL WHERE CODIGO = :p AND SIT_SEPAR = 'N'`, { p: tr.pedido }, t);
		await c.logDesktop(t, req, apelido, '5', logTexto);
	}
	await c.executar(`UPDATE ${c.XLOG()}.separacao_sessao SET FIM = NOW(), RESULTADO = 'C', LEITURAS = :l, OCORRENCIAS = GREATEST(OCORRENCIAS, :o) WHERE ID = :id AND RESULTADO = 'A'`,
		{ l: Number(d.leituras) || 0, o: Number(d.ocorrencias) || 0, id: tr.sessao_id }, t);
	await trava.soltar(t, tr.sessao_id);
}

/** POST /conferencia/sessoes/:id/cancelar { chave } — sai sem gravar. Repetir depois de cancelada não dá erro. */
async function cancelar(req, sessaoId, corpo = {}) {
	await c.exigirPermissao(req, '019.35', 'separar e conferir pedidos com leitor no MaestriaTech Separação');
	const id = c.inteiro(sessaoId);
	const atual = await trava.daSessao(id);
	if (!atual) {
		await sessaoDoUsuario(req, id);
		return { cancelada: false, mensagem: 'A conferência já estava encerrada.' };
	}
	return comTrava(req, id, corpo, async (t, tr) => {
		await encerrarSemGravar(t, req, tr, {
			motivoCarrinho: `Conferência cancelada no MaestriaTech Separação pelo usuário ID ${req.userId}; nada foi gravado.`,
			motivoHistorico: 'Conferência cancelada no MaestriaTech Separação sem gravar.',
			logTexto: `CANCELOU A SEPARACAO DE PRODUTOS DO PEDIDO COM LEITOR ${tr.pedido} (MaestriaTech Separação)`,
		});
		return { cancelada: true };
	});
}

/** DELETE /conferencia/travas/:pedido — supervisor libera a trava presa de um pedido (com log). */
async function liberarTrava(req, pedidoInformado) {
	c.marcarOrigem(req);
	if (req.supervisor !== 'S' && !req.restrito) {
		throw new c.ErroConferencia(403, 'sem_permissao', 'Só um supervisor pode liberar a conferência presa de um pedido.');
	}
	const pedido = c.inteiro(pedidoInformado);
	const t = await c.transacao();
	try {
		const tr = await trava.doPedido(pedido, t);
		if (!tr) throw new c.ErroConferencia(404, 'sem_trava', `O pedido ${pedido} não está em conferência.`);
		if (!(await filiais.liberada(req, tr.empresa))) throw new c.ErroConferencia(404, 'sem_trava', `O pedido ${pedido} não está em conferência.`);
		const apelido = await c.apelidoDe(req.userId, t);
		await encerrarSemGravar(t, req, tr, {
			motivoCarrinho: `Conferência liberada pelo supervisor ${apelido} (estava com ${tr.apelido} na estação ${tr.estacao}); nada foi gravado.`,
			motivoHistorico: `Conferência liberada pelo supervisor ${apelido} sem gravar.`,
			logTexto: `CANCELOU A SEPARACAO DE PRODUTOS DO PEDIDO COM LEITOR ${pedido} (MaestriaTech Separação)`,
		});
		await c.logDesktop(t, req, apelido, '5', `MaestriaTech Separação: CONFERÊNCIA DO PEDIDO ${pedido} LIBERADA PELO SUPERVISOR (ESTAVA COM ${tr.apelido} NA ESTAÇÃO ${tr.estacao || '-'})`);
		await t.commit();
		return { liberada: true, estava_com: trava.quem(tr) };
	} catch (e) {
		await t.rollback().catch(() => {});
		throw e;
	}
}

module.exports = { TIPOS_OCORRENCIA, sessaoDoUsuario, comTrava, sinal, ocorrencias, codigo, trocarSetor, cancelar, liberarTrava, encerrarSemGravar, chaveDe };
