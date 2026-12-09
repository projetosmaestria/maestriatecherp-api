const b = require('../../financeiro/baixa/banco');
const regras = require('./regras');
const consulta = require('./consulta');

/*
 * Gravação dos lotes de pedidos de venda (LotesPedVenda.pas, CadLotePedVenda.pas e uFrmConfirmarPedidosLotePedido.pas
 * do desktop), cada ação numa transação. Diferenças de propósito:
 *   - formar: o pedido que já está em outro lote, cancelado, reprovado ou baixado é recusado (o desktop gravava o que
 *     estivesse marcado na grid, e um pedido aberto em duas telas ia para o último lote gravado); os pedidos só mudam
 *     com o lote aberto, e a confirmação dos pedidos que saem do lote sai junto;
 *   - reabrir e estornar a confirmação zeram a quantidade separada dos produtos dos pedidos do lote, como o desktop
 *     (zerarSeparacao); o desktop passava o código do lote no lugar do código do pedido e zerava o pedido com o mesmo
 *     número do lote; aqui são zerados os pedidos do lote;
 *   - excluir confere a permissão de exclusão (o desktop conferia a de relatórios);
 *   - SQL com parâmetros e tudo-ou-nada.
 */

const SEM_DATA = 'DEFAULT(FECHAMENTO)';
// Data e hora local da API, como o desktop grava (o NOW() do servidor MySQL está em UTC)
const agora = () => { const a = b.agora(); return `${a.data} ${a.hora}`; };

/** Liga ao lote exatamente os pedidos da lista: tira os que saíram (com a confirmação) e inclui os novos. */
async function definirPedidos(tr, codigo, pedidos) {
	const e = await consulta.estrutura(tr);
	const atuais = (await b.consultar(`SELECT CODIGO AS c FROM ${b.PRI()}.cad_orca WHERE LOTE_PED = :codigo FOR UPDATE`, { codigo }, tr)).map((x) => Number(x.c));
	const novos = pedidos.filter((p) => !atuais.includes(p));
	const saem = atuais.filter((p) => !pedidos.includes(p));
	if (novos.length) {
		const linhas = await b.consultar(`SELECT CODIGO AS codigo, LOTE_PED AS lote, TIPO AS tipo, SITUACAO AS situacao FROM ${b.PRI()}.cad_orca WHERE CODIGO IN (:novos) FOR UPDATE`, { novos }, tr);
		const achados = new Map(linhas.map((l) => [Number(l.codigo), l]));
		const p = [];
		const faltam = novos.filter((n) => !achados.has(n));
		if (faltam.length) p.push(`Pedido(s) ${faltam.join(', ')} não encontrado(s).`);
		const emOutro = linhas.filter((l) => Number(l.lote) > 0 && Number(l.lote) !== codigo);
		if (emOutro.length) p.push(`Já estão em outro lote: ${emOutro.map((l) => `${l.codigo} (lote ${l.lote})`).join(', ')}.`);
		const tipo = linhas.filter((l) => !['1', '2'].includes(String(l.tipo)));
		if (tipo.length) p.push(`Não são orçamentos ou pedidos de venda: ${tipo.map((l) => l.codigo).join(', ')}.`);
		const situacao = linhas.filter((l) => ['CA', 'RE', 'BM'].includes(l.situacao));
		if (situacao.length) p.push(`Cancelados, reprovados ou baixados: ${situacao.map((l) => l.codigo).join(', ')}.`);
		if (p.length) throw regras.erro(emOutro.length ? 409 : 422, p.join(' '), p);
		await b.executar(`UPDATE ${b.PRI()}.cad_orca SET LOTE_PED = :codigo WHERE CODIGO IN (:novos)`, { codigo, novos }, tr);
	}
	if (saem.length) {
		await b.executar(`UPDATE ${b.PRI()}.cad_orca SET LOTE_PED = 0 WHERE LOTE_PED = :codigo AND CODIGO IN (:saem)`, { codigo, saem }, tr);
		if (e.confirmacao) await b.executar(`DELETE FROM ${b.PRI()}.confirmacao_lote_pedido WHERE LOTE_PEDIDO_ID = :codigo AND PEDIDO_ID IN (:saem)`, { codigo, saem }, tr);
	}
	return { incluidos: novos, retirados: saem };
}

/**
 * Confere a região e as sub-regiões do filtro: existem, e as sub-regiões são da região escolhida. Lança 422 com a lista.
 * Sem as tabelas de região no banco, o filtro de região fica zerado (não há o que escolher).
 */
async function conferirRegiao({ regiao, subregioes }, tr) {
	if (!regiao && !subregioes.length) return;
	const mapa = await consulta.mapaRegioes(tr);
	const p = [];
	if (regiao && !mapa.regioes.has(regiao)) p.push(`Região ${regiao} não encontrada.`);
	const faltam = subregioes.filter((c) => !mapa.subregioes.has(c));
	if (faltam.length) p.push(`Sub-região(ões) não encontrada(s): ${faltam.join(', ')}.`);
	const fora = regiao ? subregioes.filter((c) => mapa.subregioes.has(c) && mapa.subregioes.get(c).regiao !== regiao) : [];
	if (fora.length) p.push(`Não são da região ${regiao}: ${fora.map((c) => `${c} - ${mapa.subregioes.get(c).nome}`).join(', ')}.`);
	if (p.length) throw regras.erro(422, p.join(' '), p);
}

/** Grava o lote (novo sem `codigo`). Devolve { antes, depois, pedidos: { incluidos, retirados } } (para o log). */
async function gravar(codigo, dados) {
	const lote = regras.normalizar(dados);
	return b.emTransacao(null, async (tr) => {
		const e = await consulta.estrutura(tr);
		await conferirRegiao(lote.regiao, tr);
		const gravado = codigo ? await consulta.bruta(codigo, tr, { travar: true }) : null;
		if (codigo && !gravado) throw regras.erro(404, `Lote ${codigo} não encontrado.`);
		if (gravado) regras.exigir('alterar', gravado);
		const antes = gravado ? await consulta.ler(codigo, tr, { itens: false }) : null;
		if (gravado && lote.pedidos) {
			const atuais = antes.pedidos.map((p) => p.codigo).sort((x, y) => x - y).join(',');
			if (atuais !== [...lote.pedidos].sort((x, y) => x - y).join(',')) regras.exigir('pedidos', gravado);
		}
		const colunas = Object.keys(lote.colunas).filter((k) => e.colunas.has(k));
		const valores = Object.fromEntries(colunas.map((k) => [k, lote.colunas[k]]));
		let id = gravado ? Number(gravado.CODIGO) : 0;
		if (gravado) {
			await b.executar(`UPDATE ${b.PRI()}.lotes_ped SET ${colunas.map((k) => `\`${k}\` = :${k}`).join(', ')} WHERE CODIGO = :id`, { ...valores, id }, tr);
		} else {
			id = Number(await b.inserir(`INSERT INTO ${b.PRI()}.lotes_ped (${colunas.map((k) => `\`${k}\``).join(', ')}, CADASTRO, SITUACAO)
				VALUES (${colunas.map((k) => `:${k}`).join(', ')}, :agora, 'ABERTO')`, { ...valores, agora: agora() }, tr));
		}
		const pedidos = lote.pedidos ? await definirPedidos(tr, id, lote.pedidos) : { incluidos: [], retirados: [] };
		return { antes, depois: await consulta.ler(id, tr, { itens: false }), pedidos };
	});
}

/**
 * Confirma ou estorna a confirmação de pedidos do lote aberto ([{ pedido, confirmado, descricao }]); quando todos os
 * pedidos do lote ficam confirmados, o lote passa a "Confirmado" (como o desktop ao gravar). Devolve o resumo para o log.
 */
async function confirmar(codigo, lista, usuario) {
	const itens = regras.confirmacoes(lista);
	return b.emTransacao(null, async (tr) => {
		const e = await consulta.estrutura(tr);
		if (!e.confirmacao) throw regras.erro(422, 'Este banco ainda não tem a confirmação de pedidos do lote. Atualize o MaestriaTech desktop.');
		const lote = await consulta.bruta(codigo, tr, { travar: true });
		if (!lote) throw regras.erro(404, `Lote ${codigo} não encontrado.`);
		regras.exigir('confirmar', lote);
		const doLote = (await b.consultar(`SELECT CODIGO AS c FROM ${b.PRI()}.cad_orca WHERE LOTE_PED = :codigo`, { codigo }, tr)).map((x) => Number(x.c));
		const fora = itens.filter((x) => !doLote.includes(x.pedido)).map((x) => x.pedido);
		if (fora.length) throw regras.erro(422, `Pedido(s) ${fora.join(', ')} não está(ão) no lote ${codigo}.`);
		const gravadas = new Map((await b.consultar(`SELECT ID AS id, PEDIDO_ID AS pedido FROM ${b.PRI()}.confirmacao_lote_pedido WHERE LOTE_PEDIDO_ID = :codigo FOR UPDATE`,
			{ codigo }, tr)).map((x) => [Number(x.pedido), Number(x.id)]));
		for (const x of itens) {
			const valores = { codigo, pedido: x.pedido, usuario: Number(usuario) || 0, status: x.confirmado ? 'CONFIRMADO' : 'NAO_CONFIRMADO', descricao: x.descricao, agora: agora() };
			if (gravadas.has(x.pedido)) {
				await b.executar(`UPDATE ${b.PRI()}.confirmacao_lote_pedido SET USUARIO_ID = :usuario, DATA = :agora, STATUS = :status, DESCRICAO = :descricao WHERE ID = :id`,
					{ ...valores, id: gravadas.get(x.pedido) }, tr);
			} else {
				await b.executar(`INSERT INTO ${b.PRI()}.confirmacao_lote_pedido (LOTE_PEDIDO_ID, PEDIDO_ID, USUARIO_ID, DATA, STATUS, DESCRICAO)
					VALUES (:codigo, :pedido, :usuario, :agora, :status, :descricao)`, valores, tr);
			}
		}
		const [conf] = await b.consultar(`SELECT COUNT(DISTINCT c.PEDIDO_ID) AS n FROM ${b.PRI()}.confirmacao_lote_pedido c
			JOIN ${b.PRI()}.cad_orca o ON o.CODIGO = c.PEDIDO_ID AND o.LOTE_PED = c.LOTE_PEDIDO_ID WHERE c.LOTE_PEDIDO_ID = :codigo AND c.STATUS = 'CONFIRMADO'`, { codigo }, tr);
		const todos = doLote.length > 0 && Number(conf.n) >= doLote.length;
		if (todos) await b.executar(`UPDATE ${b.PRI()}.lotes_ped SET SITUACAO = 'CONFIRMADO' WHERE CODIGO = :codigo`, { codigo }, tr);
		return {
			lote: Number(lote.CODIGO), descricao: lote.DESCRICAO, confirmados: itens.filter((x) => x.confirmado).map((x) => x.pedido),
			estornados: itens.filter((x) => !x.confirmado).map((x) => x.pedido), total_confirmados: Number(conf.n), total_pedidos: doLote.length, lote_confirmado: todos,
		};
	});
}

/** Zera a quantidade separada dos produtos dos pedidos do lote (TForm_LotesPedVenda.zerarSeparacao). Devolve os itens zerados. */
const zerarSeparacao = (tr, codigo) => b.executar(`UPDATE ${b.PRI()}.pro_orca po JOIN ${b.PRI()}.cad_orca o ON o.CODIGO = po.ORCAMENTO
	SET po.QTDE_SEPARADA = 0 WHERE o.LOTE_PED = :codigo AND po.QTDE_SEPARADA <> 0`, { codigo }, tr);

/** Muda a situação do lote (estornar a confirmação, fechar ou reabrir). Devolve { antes, depois, zerados } (para o log). */
async function mudarSituacao(codigo, acao) {
	return b.emTransacao(null, async (tr) => {
		const e = await consulta.estrutura(tr);
		const lote = await consulta.bruta(codigo, tr, { travar: true });
		if (!lote) throw regras.erro(404, `Lote ${codigo} não encontrado.`);
		regras.exigir(acao, lote);
		let zerados = 0;
		if (acao === 'estornar') {
			// TForm_LotesPedVenda.popEstornarConfirmacaoClick: zera a separação e apaga as confirmações e os endereços reservados
			zerados = await zerarSeparacao(tr, codigo);
			if (e.confirmacao) await b.executar(`DELETE FROM ${b.PRI()}.confirmacao_lote_pedido WHERE LOTE_PEDIDO_ID = :codigo`, { codigo }, tr);
			if (e.wms) await b.executar(`DELETE FROM ${b.PRI()}.amz_endereco_lotes_ped WHERE LOTE_SEPARACAO_ID = :codigo`, { codigo }, tr);
			await b.executar(`UPDATE ${b.PRI()}.lotes_ped SET SITUACAO = 'ABERTO', FECHAMENTO = ${SEM_DATA} WHERE CODIGO = :codigo`, { codigo }, tr);
		} else if (acao === 'fechar') {
			await b.executar(`UPDATE ${b.PRI()}.lotes_ped SET SITUACAO = 'FECHADO', FECHAMENTO = :hoje WHERE CODIGO = :codigo`, { codigo, hoje: b.agora().data }, tr);
		} else if (acao === 'reabrir') {
			// TForm_LotesPedVenda.popReabrirLoteClick
			zerados = await zerarSeparacao(tr, codigo);
			await b.executar(`UPDATE ${b.PRI()}.lotes_ped SET SITUACAO = 'ABERTO', FECHAMENTO = ${SEM_DATA} WHERE CODIGO = :codigo`, { codigo }, tr);
		} else {
			throw regras.erro(422, 'Ação inválida.');
		}
		return { antes: lote, depois: await consulta.bruta(codigo, tr), zerados };
	});
}

/**
 * Exclui os lotes (tudo ou nada): solta os pedidos e apaga as confirmações, os volumes e os endereços reservados do
 * lote (TForm_LotesPedVenda.btnExcluirClick). Lote fechado não é excluído. Devolve os excluídos (para o log).
 */
async function excluir(codigos) {
	const lista = [...new Set(codigos.map(Number).filter((n) => n > 0))];
	if (!lista.length) throw regras.erro(422, 'Escolha ao menos um lote.');
	return b.emTransacao(null, async (tr) => {
		const e = await consulta.estrutura(tr);
		const alvos = [];
		for (const codigo of lista) {
			const bruto = await consulta.bruta(codigo, tr, { travar: true });
			if (!bruto) throw regras.erro(404, `Lote ${codigo} não encontrado.`);
			regras.exigir('excluir', bruto);
			alvos.push(await consulta.ler(codigo, tr, { itens: false }));
		}
		for (const r of alvos) {
			const c = { c: r.codigo };
			await b.executar(`UPDATE ${b.PRI()}.cad_orca SET LOTE_PED = 0 WHERE LOTE_PED = :c`, c, tr);
			if (e.confirmacao) await b.executar(`DELETE FROM ${b.PRI()}.confirmacao_lote_pedido WHERE LOTE_PEDIDO_ID = :c`, c, tr);
			if (e.volumes) await b.executar(`DELETE FROM ${b.PRI()}.lote_separacao_volumes WHERE LOTE_SEPARACAO_ID = :c`, c, tr);
			if (e.wms) await b.executar(`DELETE FROM ${b.PRI()}.amz_endereco_lotes_ped WHERE ENDERECO_FLAG <> 'F' AND LOTE_SEPARACAO_ID = :c`, c, tr);
			if (e.planilha) await b.executar(`UPDATE ${b.PRI()}.importacao_planilha_servicos SET ID_LOTE_PED = 0 WHERE ID_LOTE_PED = :c`, c, tr);
			await b.executar(`DELETE FROM ${b.PRI()}.lotes_ped WHERE CODIGO = :c`, c, tr);
		}
		return alvos;
	});
}

module.exports = { gravar, confirmar, mudarSituacao, excluir, definirPedidos };
