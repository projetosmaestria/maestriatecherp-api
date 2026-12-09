const baixa = require('../baixa');
const sugestao = require('./sugestao');
const rateio = require('../rateio');

const b = baixa.banco;

/*
 * Conciliação bancária do SAX Web (Financeiro > Conciliação bancária): extrato (OFX e Open Finance) e lançamentos.
 * Toda gravação passa pelo serviço único de baixa (services/financeiro/baixa/) e roda numa transação só, com a trava do
 * COD_BAIXA: um lote de confirmação é tudo ou nada (qualquer recusa desfaz o lote inteiro e nada é gravado).
 *
 *   confirmar()            confirma linhas do extrato: lançamento existente (concilia), título(s) em aberto (baixa
 *                          + concilia; diferença como juros/multa, desconto ou baixa parcial), regra de texto
 *                          (tarifa com conta a pagar já baixada, ou lançamento direto), título novo e transferência
 *   desfazer()             desconcilia as linhas (saldo conciliado, cheque, comissão, linha volta a pendente) e, se
 *                          pedido, desfaz o que a conciliação lançou (estorno da baixa, conta a pagar da tarifa...)
 *   ignorar()/reconsiderar(), escolherSugestao()
 *   conciliarLancamentos()/desconciliarLancamentos()   aba Lançamentos (como o MOVCONTAS.pas do desktop)
 *   detalhes(), origem(), alterarDocumento(), alterarPlano(), excluirLancamentoDireto()   "Mais ações" dos lançamentos
 *
 * `ctx`: { usuario, contas (permitidas: acesso.contas), filialLiberada(filial), exigir(codigo) (lança 403) }.
 * Cada função devolve { ..., logs } com as entradas da auditoria, gravadas por quem chama depois do commit.
 */

const ROT_LINHA = { conciliado: 'Conciliado', lancamento: 'Lançamento de conta', titulo: 'Título vinculado', acao: 'Como foi conciliada', ignorada: 'Ignorada', motivo: 'Motivo', sugestao: 'Sugestão' };
const ROT_MV = { conciliado: 'Conciliado', data_conciliacao: 'Data da conciliação', historico: 'Histórico', plano: 'Plano financeiro', centro: 'Centro de custo', valor: 'Valor', conta: 'Conta', data: 'Data' };
const ROT_TITULO = { data_pagamento: 'Data do pagamento', valor_pago: 'Valor pago', desconto: 'Desconto', juros: 'Juros', multa: 'Multa', acrescimo: 'Outros valores (acréscimo)', valor: 'Valor', documento: 'Documento' };
const ACOES = { L: 'Lançamento já existente', J: 'Já conciliado no MaestriaTech', T: 'Baixa de título', N: 'Título novo', D: 'Lançamento direto (regra)', P: 'Conta a pagar da regra (tarifa)', X: 'Transferência' };
const NOME_TIPO = { R: 'a receber', P: 'a pagar' };

const PERM = {
	baixarR: '102.08', baixarP: '115.07', estornarR: '102.09', estornarP: '115.08', novoR: '102.02', novoP: '115.02',
	jurosR: '102.22', descontoR: '102.25', semAprovacaoP: '115.15', lancamentoDireto: '120.02', mesesAnteriores: '120.12',
	transferencia: '125.01', excluirLancamento: '120.04',
};

const erro = (status, mensagem, detalhes) => new b.ErroBaixa(status, mensagem, detalhes);
const inicioDoMes = () => `${b.agora().data.slice(0, 8)}01`;
const valorBr = (v) => `R$ ${b.moeda(v)}`;

function logLinha(l, antes, depois, descricao) {
	return { tabela: 'cad_extratobanco_linhas', entidade: 'Linha do extrato bancário', registroId: l.codigo, acao: 'A', antes, depois, rotulos: ROT_LINHA, descricao };
}
function logMv(id, acao, antes, depois, descricao) {
	return { tabela: 'mv_conta', entidade: 'Lançamento de conta', registroId: id, acao, antes, depois, rotulos: ROT_MV, descricao };
}
function logTitulo(tipo, codigo, antes, depois, descricao, acao = 'A') {
	return { tabela: tipo === 'R' ? 'ct_receb' : 'ct_pagar', entidade: tipo === 'R' ? 'Conta a receber' : 'Conta a pagar', registroId: codigo, acao, antes, depois, rotulos: ROT_TITULO, descricao };
}

/** Linha do extrato travada (FOR UPDATE), com a conta. */
async function lerLinha(t, codigo) {
	const [l] = await b.consultar(`SELECT l.CODIGO AS codigo, COALESCE(l.CT_MOVTO_ID, tb.CT_MOVTO_ID) AS conta, l.TIPO AS tipo, DATE_FORMAT(l.DATA, '%Y-%m-%d') AS data,
		ABS(l.VALOR) AS valor, CONVERT(l.DESCRICAO USING utf8) AS descricao, l.NUMERO_DOCUMENTO AS documento, l.CNPJ_CPF AS cnpj_cpf, IFNULL(l.CONCILIADO, 'N') AS conciliado,
		l.MV_CONTA_ID AS mv, IFNULL(l.PAGAR_ID, 0) AS pagar_id, IFNULL(l.IGNORADA, 'N') AS ignorada, l.IGNORADA_MOTIVO AS ignorada_motivo, l.ID_REGISTRO AS fitid,
		l.CHAVE_BANCO AS chave, IFNULL(l.SITUACAO_BANCO, '') AS situacao_banco, l.SUGESTAO_TIPO AS sug_tipo, l.SUGESTAO_ID AS sug_id, l.SUGESTAO_PAGAR_RECEB AS sug_pr, l.CONCILIACAO_ACAO AS acao
		FROM ${b.PUB()}.cad_extratobanco_linhas l LEFT JOIN ${b.PUB()}.cad_extratobanco_tabela tb ON tb.CODIGO = l.CAD_EXTRATOBANCO_ID
		WHERE l.CODIGO = :codigo FOR UPDATE`, { codigo: Number(codigo) || 0 }, t);
	if (l) l.valor = b.r2(l.valor);
	return l || null;
}

const mvsDaLinha = (l) => String(l.mv || '').split(/[;,\s]+/).map(Number).filter((n) => n > 0);

function contaPermitida(ctx, codigo) {
	const c = ctx.contas.find((x) => Number(x.codigo) === Number(codigo));
	if (!c) throw erro(403, `A conta ${codigo} não está liberada para você (contas do colaborador e liberação de filial).`);
	return c;
}

async function marcarConciliada(t, l, { mv, pagarId = 0, acao, usuario }) {
	const hora = `${b.agora().data} ${b.agora().hora}`;
	await b.executar(`UPDATE ${b.PUB()}.cad_extratobanco_linhas SET CONCILIADO = 'S', MV_CONTA_ID = :mv, PAGAR_ID = :pagar, CONCILIACAO_ACAO = :acao,
		CONCILIACAO_USUARIO = :usuario, CONCILIACAO_EM = :hora, IGNORADA = 'N' WHERE CODIGO = :codigo`,
	{ mv: String(mv), pagar: Number(pagarId) || 0, acao, usuario: Number(usuario) || null, hora, codigo: l.codigo }, t);
}

/** Título com o que a conferência da conciliação precisa (empresa, pessoa, aceite). */
async function exigirTitulo(t, ctx, tipo, codigo) {
	const tit = await baixa.titulo.ler(t, tipo, codigo);
	if (!tit) throw erro(404, `Título ${NOME_TIPO[tipo]} ${codigo} não encontrado.`);
	if (!(await ctx.filialLiberada(tit.filial))) throw erro(403, `O título ${NOME_TIPO[tipo]} ${codigo} é da empresa ${tit.filial}, que não está liberada para você.`);
	return tit;
}

/** Regras de baixa do contas a pagar: aprovação (115.15) e aceite da empresa (PAG_ACEITE). */
async function conferirPagar(t, ctx, tit) {
	// Aprovação por alçada: título na cadeia só é baixado depois de autorizado (115.15 não passa por cima)
	const bloqueio = await require('../alcada/motor').bloqueioDoTitulo(tit.codigo, t);
	if (bloqueio) throw erro(409, bloqueio.mensagem);
	if (String(tit.liberado || 'S').toUpperCase() === 'N') await ctx.exigir(PERM.semAprovacaoP);
	const [e] = await b.consultar(`SELECT PAG_ACEITE AS v FROM ${b.PRI()}.empresas WHERE FILIAL = :f`, { f: tit.filial }, t).catch(() => []);
	if (e && String(e.v || '').toUpperCase() === 'S' && String(tit.aceite || '').toUpperCase() !== 'S') {
		throw erro(409, `O título a pagar ${tit.codigo}${tit.documento ? ` (doc. ${tit.documento})` : ''} ainda não tem aceite, e a empresa ${tit.filial} só baixa pagamentos com aceite (parâmetro da empresa "Só baixar pagamentos com aceite").`);
	}
}

async function pessoaDoTitulo(t, tipo, tit) {
	const [p] = tipo === 'R'
		? await b.consultar(`SELECT NOME AS nome FROM ${b.PUB()}.cad_clie WHERE CODIGO = :c`, { c: tit.pessoa }, t)
		: await b.consultar(`SELECT COALESCE(NULLIF(TRIM(NOME_FANTASIA), ''), RAZAO_SOCIAL) AS nome FROM ${b.PUB()}.cad_forn WHERE CODIGO = :c`, { c: tit.pessoa }, t);
	return p ? String(p.nome || '').trim() : String(tit.pessoa);
}

/**
 * Revisão da diferença com os valores do título informados pelo usuário (como a tela antiga "Ajustar" e a baixa do
 * desktop): ajuste = { desconto, juros, multa, acrescimo } são os valores finais do título (acréscimo = outros valores,
 * só no título a receber). O total ajustado precisa fechar com o banco; se ficar maior que o banco, só com baixa parcial.
 */
/**
 * Valores finais do título informados na revisão (desconto, juros, multa e outros valores — este só no título a receber),
 * com as permissões de juros e desconto do contas a receber. Devolve { a, ajustado } (total do título com o ajuste).
 */
async function ajusteDoTitulo(ctx, l, tit, pr, ajuste) {
	const num = (v, atual) => (v === undefined || v === null || v === '' ? b.r2(atual) : b.r2(Number(String(v).replace(',', '.'))));
	const a = {
		desconto: num(ajuste.desconto, tit.desconto), juros: num(ajuste.juros, tit.juros), multa: num(ajuste.multa, tit.multa),
		acrescimo: pr === 'R' ? num(ajuste.acrescimo, tit.acrescimo) : 0,
	};
	if (Object.values(a).some((v) => !Number.isFinite(v) || v < 0)) throw erro(422, `Linha ${l.codigo}: desconto, juros, multa e outros valores precisam ser números maiores ou iguais a zero.`);
	if (pr === 'R') {
		if (a.juros > b.r2(tit.juros) + 0.004 || a.multa > b.r2(tit.multa) + 0.004 || a.acrescimo > b.r2(tit.acrescimo) + 0.004) await ctx.exigir(PERM.jurosR);
		if (a.desconto > b.r2(tit.desconto) + 0.004) await ctx.exigir(PERM.descontoR);
	}
	const ajustado = baixa.totalDevido(tit, a);
	if (!(ajustado > 0)) throw erro(422, `Linha ${l.codigo}: o desconto deixa o título ${tit.documento || tit.codigo} sem valor a pagar.`);
	return { a, ajustado };
}

async function aplicarAjuste(ctx, l, tit, pr, pedido, p) {
	const { a, ajustado } = await ajusteDoTitulo(ctx, l, tit, pr, pedido.ajuste);
	const resto = b.r2(l.valor - ajustado);
	if (resto > 0.004) {
		throw erro(422, `Linha ${l.codigo}: o banco (${valorBr(l.valor)}) tem ${valorBr(resto)} a mais que o título ajustado (${valorBr(ajustado)}). Distribua a diferença em juros, multa${pr === 'R' ? ' ou outros valores' : ''}.`, { linha: l.codigo, diferenca: resto });
	}
	if (resto < -0.004) {
		if (pedido.diferenca !== 'parcial') {
			throw erro(422, `Linha ${l.codigo}: o banco (${valorBr(l.valor)}) tem ${valorBr(-resto)} a menos que o título ajustado (${valorBr(ajustado)}). Lance a diferença como desconto ou escolha baixa parcial.`, { linha: l.codigo, diferenca: resto, precisa_escolha: true });
		}
		p.parcial = { vencimentoRestante: pedido.vencimento_restante || '' };
	}
	p.desconto = a.desconto; p.juros = a.juros; p.multa = a.multa;
	if (pr === 'R') p.acrescimo = a.acrescimo;
}

/** Baixa de um ou mais títulos pela linha (acao T / N). */
async function baixarTitulos(t, ctx, l, conta, pedido, logs, acao) {
	const pr = l.tipo === 'C' ? 'R' : 'P';
	const lista = (pedido.titulos || []).map((x) => ({ tipo: x.tipo || pr, codigo: Number(x.codigo) || 0, valor: x.valor, ajuste: x.ajuste && typeof x.ajuste === 'object' ? x.ajuste : null }));
	if (!lista.length || lista.some((x) => !(x.codigo > 0))) throw erro(422, `Linha ${l.codigo}: escolha o título.`);
	if (lista.some((x) => x.tipo !== pr)) throw erro(422, `Linha ${l.codigo}: ${l.tipo === 'C' ? 'entrada só concilia com título a receber' : 'saída só concilia com título a pagar'}.`);
	await ctx.exigir(pr === 'R' ? PERM.baixarR : PERM.baixarP);
	const itens = [];
	for (const x of lista) {
		const tit = await exigirTitulo(t, ctx, pr, x.codigo);
		if (pr === 'P') await conferirPagar(t, ctx, tit);
		itens.push({ x, tit });
	}
	const pedidos = [];
	if (itens.length === 1) {
		const { tit } = itens[0];
		const devido = baixa.totalDevido(tit);
		const dif = b.r2(l.valor - devido);
		const p = { tipo: pr, codigo: tit.codigo, valorPago: l.valor };
		if (pedido.ajuste && typeof pedido.ajuste === 'object') {
			await aplicarAjuste(ctx, l, tit, pr, pedido, p);
		} else if (dif > 0.004) {
			const comoMulta = pedido.diferenca === 'multa';
			if (pr === 'R') await ctx.exigir(PERM.jurosR);
			if (comoMulta) p.multa = b.r2((Number(tit.multa) || 0) + dif); else p.juros = b.r2((Number(tit.juros) || 0) + dif);
		} else if (dif < -0.004) {
			if (pedido.diferenca === 'desconto') {
				if (pr === 'R') await ctx.exigir(PERM.descontoR);
				p.desconto = b.r2((Number(tit.desconto) || 0) - dif);
			} else if (pedido.diferenca === 'parcial') {
				p.parcial = { vencimentoRestante: pedido.vencimento_restante || '' };
			} else {
				throw erro(409, `Linha ${l.codigo}: o banco (${valorBr(l.valor)}) pagou menos que o título ${tit.documento || tit.codigo} (${valorBr(devido)}). Escolha desconto ou baixa parcial.`, { linha: l.codigo, diferenca: dif, precisa_escolha: true });
			}
		}
		pedidos.push(p);
	} else {
		// Vários títulos: cada um é quitado pelo total dele; a diferença com o banco é repartida em desconto, juros, multa e
		// outros valores de cada título (titulos[].ajuste, revisão da diferença com vários títulos). A soma fecha com a linha.
		for (const { x, tit } of itens) {
			if (x.ajuste) {
				const { a, ajustado } = await ajusteDoTitulo(ctx, l, tit, pr, x.ajuste);
				pedidos.push({ tipo: pr, codigo: tit.codigo, valorPago: ajustado, desconto: a.desconto, juros: a.juros, multa: a.multa, ...(pr === 'R' ? { acrescimo: a.acrescimo } : {}) });
			} else {
				pedidos.push({ tipo: pr, codigo: tit.codigo, valorPago: x.valor !== undefined && x.valor !== null && x.valor !== '' ? b.r2(x.valor) : baixa.totalDevido(tit) });
			}
		}
		const soma = b.r2(pedidos.reduce((s, p) => s + p.valorPago, 0));
		if (Math.abs(soma - b.r2(l.valor)) > 0.004) {
			throw erro(422, `Linha ${l.codigo}: os títulos ajustados somam ${valorBr(soma)} e o banco ${valorBr(l.valor)} (${soma > l.valor ? 'sobram' : 'faltam'} ${valorBr(Math.abs(l.valor - soma))}). Reparta a diferença em desconto, juros, multa${pr === 'R' ? ' ou outros valores' : ''}.`, { linha: l.codigo, diferenca: b.r2(l.valor - soma) });
		}
	}
	const nomes = [];
	for (const { tit } of itens) nomes.push(`${tit.documento || tit.codigo} (${await pessoaDoTitulo(t, pr, tit)})`);
	const historico = `Baixa pelo extrato bancário - ${pr === 'R' ? 'Recebimento' : 'Pagamento'}: ${nomes.join(', ')}; Valor: ${b.moeda(l.valor)}`.slice(0, 250);
	const feito = await baixa.baixarPeloExtrato(t, {
		conta: conta.codigo, tipoLancamento: l.tipo, data: l.data, valorLinha: l.valor, historico, titulos: pedidos, codBaixa: await b.proximoCodigoBaixa(t),
	});
	await marcarConciliada(t, l, { mv: feito.lancamento, pagarId: itens.length === 1 ? itens[0].tit.codigo : 0, acao, usuario: ctx.usuario });
	await b.executar(`DELETE FROM ${b.PUB()}.cad_extratobanco_desvinculados WHERE LINHA_ID = :l`, { l: l.codigo }, t).catch(() => 0);
	logs.push(logMv(feito.lancamento, 'I', null, { conta: conta.codigo, data: l.data, valor: l.valor, historico, conciliado: 'S', data_conciliacao: l.data }, `baixa pelo extrato bancário (linha ${l.codigo})`));
	for (const x of feito.titulos) {
		logs.push(logTitulo(x.tipo, x.codigo, x.antes, x.depois, `baixa pela conciliação bancária (linha ${l.codigo} do extrato, ${valorBr(l.valor)} em ${b.dataBr(l.data)})${x.parcial ? `; baixa parcial: restante de ${valorBr(x.parcial.restante)} no título ${x.parcial.novo}` : ''}`));
		if (x.parcial) logs.push(logTitulo(x.tipo, x.parcial.novo, null, { valor: x.parcial.restante, documento: x.documento }, `título com o restante da baixa parcial do título ${x.codigo}`, 'I'));
		// Título a pagar gerado por agrupamento/desmembramento: os originadores foram baixados junto (proporcionalmente)
		for (const o of (x.agrupamento && x.agrupamento.originadores) || []) {
			logs.push(logTitulo(x.tipo, o.codigo, o.antes, o.depois, `baixa proporcional pela baixa do título ${x.codigo} gerado por agrupamento/desmembramento (linha ${l.codigo} do extrato)`));
			if (o.restante) logs.push(logTitulo(x.tipo, o.restante.codigo, null, { valor: o.restante.valor, documento: o.documento }, `título com o restante do original ${o.codigo} do agrupamento/desmembramento`, 'I'));
		}
	}
	return { mv: feito.lancamento, titulos: feito.titulos.map((x) => ({ tipo: x.tipo, codigo: x.codigo, parcial: x.parcial })) };
}

/**
 * Vários lançamentos da conta para uma linha (acao 'lancamentos'): ex.: um crédito do banco que no SAX foi baixado em
 * vários lançamentos (título + juros de cada título). A soma precisa fechar com a linha. Os lançamentos em aberto são
 * conciliados na data do banco; os já conciliados (no desktop ou na aba Lançamentos) só são ligados à linha, sem mudar a
 * data da conciliação nem o saldo conciliado. Nenhum pode estar ligado a outra linha do extrato.
 * A linha fica com a ação J (todos já estavam conciliados) ou L (algum foi conciliado aqui).
 */
async function ligarLancamentos(t, ctx, l, conta, ids, logs) {
	const lista = [...new Set((Array.isArray(ids) ? ids : [ids]).map(Number).filter((n) => n > 0))];
	if (!lista.length) throw erro(422, `Linha ${l.codigo}: escolha ao menos um lançamento.`);
	if (lista.length > 50) throw erro(422, `Linha ${l.codigo}: escolha até 50 lançamentos.`);
	const ligados = new Map();
	const outras = await b.consultar(`SELECT CODIGO AS codigo, MV_CONTA_ID AS mv FROM ${b.PUB()}.cad_extratobanco_linhas
		WHERE CT_MOVTO_ID = :conta AND CODIGO <> :linha AND IFNULL(MV_CONTA_ID, '') <> ''`, { conta: conta.codigo, linha: l.codigo }, t);
	outras.forEach((o) => mvsDaLinha(o).forEach((id) => ligados.set(id, o.codigo)));
	const mvs = [];
	const problemas = [];
	for (const id of lista) {
		const mv = await baixa.conta.ler(t, id);
		if (!mv || Number(mv.conta) !== Number(conta.codigo)) { problemas.push(`o lançamento ${id} não foi encontrado nesta conta`); continue; }
		if (mv.tipo !== l.tipo) { problemas.push(`o lançamento ${id} é ${mv.tipo === 'C' ? 'uma entrada' : 'uma saída'} e a linha, ${l.tipo === 'C' ? 'uma entrada' : 'uma saída'}`); continue; }
		if (ligados.has(id)) { problemas.push(`o lançamento ${id} já está ligado à linha ${ligados.get(id)} do extrato`); continue; }
		mvs.push(mv);
	}
	if (problemas.length) throw erro(422, `Linha ${l.codigo}: ${problemas.join('; ')}.`, { problemas });
	const soma = b.r2(mvs.reduce((s, mv) => s + b.r2(mv.valor), 0));
	if (Math.abs(soma - l.valor) > 0.004) {
		throw erro(409, `Linha ${l.codigo}: os lançamentos escolhidos somam ${valorBr(soma)} e o banco, ${valorBr(l.valor)} (${soma > l.valor ? 'sobram' : 'faltam'} ${valorBr(Math.abs(l.valor - soma))}).`, { linha: l.codigo, diferenca: b.r2(l.valor - soma) });
	}
	let conciliadosAqui = 0;
	for (const mv of mvs) {
		if (mv.conciliado === 'S') continue;
		await baixa.conta.conciliar(t, mv.id, l.data);
		await baixa.comissao.liberarNaConciliacao(t, mv.id);
		conciliadosAqui += 1;
		logs.push(logMv(mv.id, 'A', { conciliado: 'N', data_conciliacao: '' }, { conciliado: 'S', data_conciliacao: l.data }, `conciliação pelo extrato bancário (linha ${l.codigo}: ${l.descricao})`));
	}
	const ids2 = mvs.map((mv) => mv.id);
	await marcarConciliada(t, l, { mv: ids2.join('; '), acao: conciliadosAqui ? 'L' : 'J', usuario: ctx.usuario });
	await b.executar(`DELETE FROM ${b.PUB()}.cad_extratobanco_desvinculados WHERE LINHA_ID = :l`, { l: l.codigo }, t).catch(() => 0);
	return { mv: ids2.join('; '), lancamentos: ids2, ja_conciliados: ids2.length - conciliadosAqui };
}

/** Regra de texto: tarifa com conta a pagar já baixada (P) ou lançamento direto (D). */
async function aplicarRegra(t, ctx, l, conta, regraId, logs) {
	const [regra] = await b.consultar(`SELECT x.CODIGO AS codigo, CONVERT(x.DESCRICAO USING utf8) AS descricao, x.CENTRO_CUSTO AS plano, x.LIG_ID_CENTROCUSTO AS centro,
		CONVERT(x.HISTORICO USING utf8) AS historico, x.GERA_CONTAS_A_PAGAR AS gera_pagar, x.FORNECEDOR_ID AS fornecedor, x.FILIAL_ID AS filial,
		x.TIPO_RECEBIMENTO_ID AS tipo_recebimento, tp.TIPO_TEXTO AS tipo_texto
		FROM ${b.PUB()}.cad_extratobanco_texto x LEFT JOIN ${b.PUB()}.cad_extratobanco_tipo tp ON tp.CODIGO = x.TIPO_TEXTO_ID WHERE x.CODIGO = :id`, { id: Number(regraId) || 0 }, t);
	if (!regra) throw erro(404, `Linha ${l.codigo}: regra de texto ${regraId} não encontrada.`);
	if (!(Number(regra.plano) > 0)) throw erro(422, `Linha ${l.codigo}: a regra "${regra.descricao}" não tem plano financeiro. Complete a regra antes de lançar.`);
	const tarifa = regra.tipo_texto === 'T';
	const texto = `${tarifa ? 'TARIFA-' : ''}${String(regra.historico || '').trim() || String(l.descricao || '').trim() || regra.descricao}`.slice(0, 250);
	if (l.tipo === 'D' && regra.gera_pagar === 'S') {
		await ctx.exigir(PERM.baixarP);
		if (!(Number(regra.fornecedor) > 0) || !(Number(regra.tipo_recebimento) > 0)) throw erro(422, `Linha ${l.codigo}: a regra "${regra.descricao}" gera conta a pagar e precisa de fornecedor e tipo de pagamento.`);
		const filial = Number(regra.filial) > 0 ? Number(regra.filial) : Number(conta.filial);
		if (!(await ctx.filialLiberada(filial))) throw erro(403, `Linha ${l.codigo}: a regra lança na empresa ${filial}, que não está liberada para você.`);
		const logsDesktop = [];
		const codigo = await baixa.gerarPagamentoBaixado(t, logsDesktop, {
			data: l.data, centro: Number(regra.centro) || 0, valor: l.valor, plano: Number(regra.plano), filial, fornecedor: Number(regra.fornecedor), conta: conta.codigo,
			tipoPagamento: Number(regra.tipo_recebimento), documento: String(l.fitid || l.chave || l.codigo).slice(0, 20), historico: texto, dataLancamento: l.data, historicoLancamento: texto,
		});
		const [v] = await baixa.titulo.vinculosConta(t, 'P', codigo);
		await marcarConciliada(t, l, { mv: v ? v.lancamento : '', pagarId: codigo, acao: 'P', usuario: ctx.usuario });
		logs.push(logTitulo('P', codigo, null, { valor: l.valor, valor_pago: l.valor, data_pagamento: l.data, documento: String(l.fitid || l.codigo).slice(0, 20) }, `conta a pagar já baixada pela regra "${regra.descricao}" (linha ${l.codigo} do extrato)`, 'I'));
		if (v) logs.push(logMv(v.lancamento, 'I', null, { conta: conta.codigo, data: l.data, valor: l.valor, historico: texto, conciliado: 'S', data_conciliacao: l.data }, `tarifa pela regra "${regra.descricao}"`));
		return { mv: v ? v.lancamento : 0, pagar: codigo };
	}
	await ctx.exigir(PERM.lancamentoDireto);
	const mv = await baixa.conta.lancar(t, {
		conta: conta.codigo, tipo: l.tipo, valor: l.valor, historico: texto, plano: Number(regra.plano), centro: Number(regra.centro) || 0, data: l.data, conciliacao: l.data,
		extras: { LANCAMENTO_DIRETO: 'S', COMPETENCIA: b.competencia(l.data) },
	});
	await marcarConciliada(t, l, { mv, acao: 'D', usuario: ctx.usuario });
	logs.push(logMv(mv, 'I', null, { conta: conta.codigo, data: l.data, valor: l.valor, historico: texto, plano: regra.plano, conciliado: 'S', data_conciliacao: l.data }, `lançamento direto pela regra "${regra.descricao}" (linha ${l.codigo} do extrato)`));
	return { mv };
}

/** Título novo pela linha: cria o título e baixa na mesma transação (o vínculo não fica mais só no navegador). */
async function tituloNovo(t, ctx, l, conta, novo, logs) {
	const pr = l.tipo === 'C' ? 'R' : 'P';
	await ctx.exigir(pr === 'R' ? PERM.novoR : PERM.novoP);
	await ctx.exigir(pr === 'R' ? PERM.baixarR : PERM.baixarP);
	const n = novo || {};
	const erros = [];
	const pessoa = Number(n.pessoa) || 0;
	const plano = Number(n.plano) || 0;
	const filial = Number(n.filial) || Number(conta.filial) || 0;
	if (!pessoa) erros.push(pr === 'R' ? 'Informe o cliente.' : 'Informe o fornecedor.');
	if (!plano) erros.push('Informe o plano financeiro.');
	if (pessoa) {
		const [p] = pr === 'R' ? await b.consultar(`SELECT CODIGO FROM ${b.PUB()}.cad_clie WHERE CODIGO = :p`, { p: pessoa }, t) : await b.consultar(`SELECT CODIGO FROM ${b.PUB()}.cad_forn WHERE CODIGO = :p`, { p: pessoa }, t);
		if (!p) erros.push(`${pr === 'R' ? 'Cliente' : 'Fornecedor'} ${pessoa} não encontrado.`);
	}
	if (plano) {
		const [p] = await b.consultar(`SELECT CODIGO FROM ${b.PRI()}.plano_financeiro WHERE CODIGO = :p`, { p: plano }, t);
		if (!p) erros.push(`Plano financeiro ${plano} não encontrado.`);
	}
	if (Number(n.centro) > 0) {
		const [c] = await b.consultar(`SELECT CODIGO FROM ${b.PRI()}.centro_custo WHERE CODIGO = :c`, { c: Number(n.centro) }, t);
		if (!c) erros.push(`Centro de custo ${n.centro} não encontrado.`);
	}
	// Projeto e atividade (módulo de projetos): a atividade precisa ser do projeto escolhido
	const projeto = Number(n.projeto) || 0;
	const atividade = Number(n.atividade) || 0;
	if (atividade && !projeto) erros.push('Escolha o projeto da atividade.');
	if (projeto) {
		const [p] = await b.consultar(`SELECT ID_PROJETO FROM ${b.PUB()}.projeto WHERE ID_PROJETO = :p`, { p: projeto }, t);
		if (!p) erros.push(`Projeto ${projeto} não encontrado.`);
		else if (atividade) {
			const [a] = await b.consultar(`SELECT ID_ATIVIDADE FROM ${b.PUB()}.projeto_atividades WHERE ID_ATIVIDADE = :a AND LIG_ID_PROJETO = :p`, { a: atividade, p: projeto }, t);
			if (!a) erros.push(`A atividade ${atividade} não é do projeto ${projeto}.`);
		}
	}
	if (erros.length) throw erro(422, `Linha ${l.codigo}: ${erros.join(' ')}`, { erros });
	if (!(await ctx.filialLiberada(filial))) throw erro(403, `Linha ${l.codigo}: a empresa ${filial} não está liberada para você.`);
	const documento = String(n.documento || l.documento || l.fitid || `EXT${l.codigo}`).trim();
	const historico = String(n.historico || l.descricao || '').trim();
	const codigo = pr === 'R'
		? await baixa.titulo.inserirReceber(t, { filial, documento, cliente: pessoa, valor: l.valor, data: l.data, historico, plano, centro: Number(n.centro) || 0, tipoRecebimento: Number(n.tipo_recebimento) || 0, vendedor: Number(n.vendedor) || 0, projeto, atividade })
		: await baixa.titulo.inserirPagar(t, { filial, documento, fornecedor: pessoa, valor: l.valor, data: l.data, historico, plano, centro: Number(n.centro) || 0, tipoPagamento: Number(n.tipo_recebimento) || 0, projeto, atividade });
	logs.push(logTitulo(pr, codigo, null, { valor: l.valor, documento }, `título criado pela conciliação bancária (linha ${l.codigo} do extrato)`, 'I'));
	// Rateio opcional (seção "Ratear" do formulário): gravado entre a inclusão e a baixa, na mesma transação, para a baixa
	// já gerar o rateio do lançamento (mv_conta_rateio). Mesmas regras do PUT /contas_pagar|contas_receber/:id/rateios.
	if (Array.isArray(n.rateio) && n.rateio.length) {
		try {
			const r = await rateio.salvar(t, { tipo: pr, codigo, linhas: n.rateio, usuario: ctx.usuario });
			logs.push({ ...r.log, descricao: `${r.log.descricao} na conciliação bancária (linha ${l.codigo} do extrato)` });
		} catch (e) {
			if (!(e && e.status)) throw e;
			throw erro(e.status, `Linha ${l.codigo}: ${e.message}`, e.detalhes);
		}
	}
	return baixarTitulos(t, ctx, l, conta, { titulos: [{ tipo: pr, codigo }] }, logs, 'N');
}

/** Transferência entre contas (TRANSFERENCIAS.pas): esta conta conciliada na data do banco, a outra em aberto. */
async function transferencia(t, ctx, l, conta, dados, logs) {
	await ctx.exigir(PERM.transferencia);
	const d = dados || {};
	const outra = contaPermitida(ctx, d.conta);
	if (Number(outra.codigo) === Number(conta.codigo)) throw erro(422, `Linha ${l.codigo}: escolha uma conta diferente da do extrato.`);
	const plano = Number(d.plano) || 0;
	if (!plano) throw erro(422, `Linha ${l.codigo}: informe o plano financeiro da transferência.`);
	const historico = String(d.historico || `Transferência ${l.tipo === 'D' ? 'para' : 'de'} ${outra.nome} (extrato ${b.dataBr(l.data)})`).slice(0, 250);
	const mv = await baixa.conta.lancar(t, { conta: conta.codigo, tipo: l.tipo, valor: l.valor, historico, plano, centro: Number(d.centro) || 0, data: l.data, conciliacao: l.data, extras: { LANCAMENTO_DIRETO: 'S', COMPETENCIA: b.competencia(l.data) } });
	const mv2 = await baixa.conta.lancar(t, { conta: outra.codigo, tipo: l.tipo === 'D' ? 'C' : 'D', valor: l.valor, historico, plano, centro: Number(d.centro) || 0, data: l.data, extras: { LANCAMENTO_DIRETO: 'S', COMPETENCIA: b.competencia(l.data) } });
	await marcarConciliada(t, l, { mv: `${mv}; ${mv2}`, acao: 'X', usuario: ctx.usuario });
	logs.push(logMv(mv, 'I', null, { conta: conta.codigo, data: l.data, valor: l.valor, historico, conciliado: 'S', data_conciliacao: l.data }, `transferência pelo extrato (linha ${l.codigo})`));
	logs.push(logMv(mv2, 'I', null, { conta: outra.codigo, data: l.data, valor: l.valor, historico, conciliado: 'N' }, `transferência pelo extrato (linha ${l.codigo}), conta de ${l.tipo === 'D' ? 'destino' : 'origem'}`));
	return { mv, mv2 };
}

/**
 * Confirma linhas do extrato (tudo ou nada). itens: [{ linha, acao?: 'sugestao'|'lancamento'|'lancamentos'|'titulos'|'regra'|'novo'|'transferencia',
 * lancamento?, lancamentos?: [ids] (vários lançamentos, inclusive já conciliados, somando o valor da linha), titulos?: [{ tipo, codigo, valor? }], diferenca?: 'juros'|'multa'|'desconto'|'parcial', ajuste?: { desconto, juros, multa,
 * acrescimo } (valores finais do título, com diferenca 'parcial' quando sobra saldo), vencimento_restante?, regra?, novo?, transferencia? }]
 */
async function confirmar(ctx, { conta: contaId, itens }) {
	const lista = Array.isArray(itens) ? itens : [];
	if (!lista.length) throw erro(422, 'Escolha ao menos uma linha do extrato.');
	if (lista.length > 200) throw erro(422, 'Confirme até 200 linhas por vez.');
	const repetidas = lista.map((x) => Number(x.linha)).filter((c, i, a) => a.indexOf(c) !== i);
	if (repetidas.length) throw erro(422, `Linha repetida no lote: ${[...new Set(repetidas)].join(', ')}.`);
	const conta = contaPermitida(ctx, contaId);
	return b.comTravaCodBaixa(() => b.emTransacao(null, async (t) => {
		const logs = [];
		const feitos = [];
		for (const item of [...lista].sort((x, y) => Number(x.linha) - Number(y.linha))) {
			const l = await lerLinha(t, item.linha);
			if (!l) throw erro(404, `Linha ${item.linha} do extrato não encontrada.`);
			if (Number(l.conta) !== Number(conta.codigo)) throw erro(422, `A linha ${l.codigo} não é da conta ${conta.nome}.`);
			if (l.conciliado === 'S') throw erro(409, `A linha ${l.codigo} (${l.descricao}, ${valorBr(l.valor)}) já está conciliada.`);
			if (l.ignorada === 'S') throw erro(409, `A linha ${l.codigo} (${l.descricao}) está ignorada: desfaça o "ignorar" antes.`);
			if (!['C', 'D'].includes(l.tipo)) throw erro(422, `A linha ${l.codigo} não é entrada nem saída.`);
			if (l.data < inicioDoMes()) await ctx.exigir(PERM.mesesAnteriores);
			let acao = item.acao || 'sugestao';
			const pedido = { ...item };
			if (acao === 'sugestao') {
				if (l.sug_tipo === 'L') { acao = 'lancamento'; pedido.lancamento = l.sug_id; }
				else if (l.sug_tipo === 'T') { acao = 'titulos'; pedido.titulos = [{ tipo: l.sug_pr, codigo: l.sug_id }]; }
				else if (l.sug_tipo === 'R') { acao = 'regra'; pedido.regra = l.sug_id; }
				else throw erro(422, `A linha ${l.codigo} (${l.descricao}, ${valorBr(l.valor)}) não tem sugestão: busque o título, crie um novo ou use uma regra.`);
			}
			let r;
			if (acao === 'lancamento') {
				const mv = await baixa.conta.ler(t, pedido.lancamento);
				if (!mv || Number(mv.conta) !== Number(conta.codigo)) throw erro(404, `Linha ${l.codigo}: lançamento ${pedido.lancamento} não encontrado nesta conta.`);
				if (mv.tipo !== l.tipo) throw erro(422, `Linha ${l.codigo}: o lançamento ${mv.id} é ${mv.tipo === 'C' ? 'uma entrada' : 'uma saída'} e a linha, ${l.tipo === 'C' ? 'uma entrada' : 'uma saída'}.`);
				if (Math.abs(b.r2(mv.valor) - l.valor) > 0.004) throw erro(409, `Linha ${l.codigo}: o lançamento ${mv.id} é de ${valorBr(mv.valor)} e o banco, de ${valorBr(l.valor)}. Ajuste o lançamento ou escolha outro.`);
				await baixa.conta.conciliar(t, mv.id, l.data);
				await baixa.comissao.liberarNaConciliacao(t, mv.id, l.data);
				await marcarConciliada(t, l, { mv: mv.id, acao: 'L', usuario: ctx.usuario });
				logs.push(logMv(mv.id, 'A', { conciliado: 'N', data_conciliacao: '' }, { conciliado: 'S', data_conciliacao: l.data }, `conciliação pelo extrato bancário (linha ${l.codigo}: ${l.descricao})`));
				r = { mv: mv.id };
			} else if (acao === 'lancamentos') r = await ligarLancamentos(t, ctx, l, conta, pedido.lancamentos, logs);
			else if (acao === 'titulos') r = await baixarTitulos(t, ctx, l, conta, pedido, logs, 'T');
			else if (acao === 'regra') r = await aplicarRegra(t, ctx, l, conta, pedido.regra, logs);
			else if (acao === 'novo') r = await tituloNovo(t, ctx, l, conta, pedido.novo, logs);
			else if (acao === 'transferencia') r = await transferencia(t, ctx, l, conta, pedido.transferencia, logs);
			else throw erro(422, `Linha ${l.codigo}: ação "${acao}" desconhecida.`);
			const depois = await lerLinha(t, l.codigo);
			logs.push(logLinha(l, { conciliado: 'N', lancamento: l.mv || '' }, { conciliado: 'S', lancamento: depois.mv, acao: ACOES[depois.acao] || depois.acao, titulo: Number(depois.pagar_id) || '' },
				`conciliada: ${l.descricao} ${valorBr(l.valor)} em ${b.dataBr(l.data)}`));
			feitos.push({ linha: l.codigo, acao: depois.acao, ...r });
		}
		return { conciliadas: feitos.length, linhas: feitos, logs };
	}));
}

/**
 * Desfaz a conciliação das linhas: desconcilia o(s) lançamento(s) (saldo conciliado, cheque, comissão) e a linha volta a
 * pendente. Com `estornar`, também desfaz o que a conciliação lançou: estorno da baixa (título volta a ficar em aberto),
 * exclusão da conta a pagar da tarifa, do lançamento direto ou da transferência (tudo ou nada).
 */
async function desfazer(ctx, { conta: contaId, linhas, estornar = false }) {
	const lista = [...new Set((Array.isArray(linhas) ? linhas : []).map(Number).filter((n) => n > 0))];
	if (!lista.length) throw erro(422, 'Escolha ao menos uma linha conciliada.');
	const conta = contaPermitida(ctx, contaId);
	return b.comTravaCodBaixa(() => b.emTransacao(null, async (t) => {
		const logs = [];
		const feitos = [];
		for (const codigo of lista.sort((x, y) => x - y)) {
			const l = await lerLinha(t, codigo);
			if (!l || Number(l.conta) !== Number(conta.codigo)) throw erro(404, `Linha ${codigo} do extrato não encontrada nesta conta.`);
			if (l.conciliado !== 'S') throw erro(409, `A linha ${codigo} (${l.descricao}) não está conciliada.`);
			const mvs = mvsDaLinha(l);
			const desfeito = { linha: codigo, desconciliados: [], estornos: [] };
			for (const id of mvs) {
				const mv = await baixa.conta.ler(t, id);
				if (!mv || mv.conciliado !== 'S') continue;
				if (mv.data_conciliacao < inicioDoMes()) await ctx.exigir(PERM.mesesAnteriores);
				await baixa.conta.desconciliar(t, id);
				await baixa.comissao.bloquearNaDesconciliacao(t, id);
				desfeito.desconciliados.push(id);
				logs.push(logMv(id, 'A', { conciliado: 'S', data_conciliacao: mv.data_conciliacao }, { conciliado: 'N', data_conciliacao: '' }, `desconciliação pela conciliação bancária (linha ${codigo})`));
			}
			// Linha sem lançamento conciliado (ex.: lançamento excluído no desktop): só volta a pendente
			if (!desfeito.desconciliados.length) await b.executar(`UPDATE ${b.PUB()}.cad_extratobanco_linhas SET CONCILIADO = 'N', MV_CONTA_ID = NULL, CONCILIACAO_ACAO = NULL WHERE CODIGO = :c`, { c: codigo }, t);
			if (estornar && l.acao && l.acao !== 'L') {
				if (l.acao === 'T' || l.acao === 'N') {
					for (const id of mvs) {
						const vinculos = await b.consultar(`SELECT CT_PAGAR_RECEB AS codigo, PAGAR_RECEB AS tipo FROM ${b.FIN()}.contas_mvtos WHERE MVTO_CONTA = :id`, { id }, t);
						for (const v of vinculos) {
							await ctx.exigir(v.tipo === 'R' ? PERM.estornarR : PERM.estornarP);
							const r = await baixa.estornar({ tipo: v.tipo, codigo: v.codigo }, { transaction: t });
							desfeito.estornos.push({ tipo: v.tipo, codigo: v.codigo });
							logs.push(logTitulo(v.tipo, v.codigo, r.antes, r.depois, `baixa estornada ao desfazer a conciliação bancária (linha ${codigo})`));
						}
					}
				} else if (l.acao === 'P' && Number(l.pagar_id) > 0) {
					await ctx.exigir(PERM.estornarP);
					await baixa.excluirPagamentoGerado(t, Number(l.pagar_id));
					desfeito.estornos.push({ tipo: 'P', codigo: Number(l.pagar_id), excluido: true });
					logs.push(logTitulo('P', Number(l.pagar_id), { valor: l.valor }, null, `conta a pagar da tarifa excluída ao desfazer a conciliação bancária (linha ${codigo})`, 'E'));
				} else if (l.acao === 'D' || l.acao === 'X') {
					await ctx.exigir(PERM.excluirLancamento);
					for (const id of mvs) {
						const mv = await baixa.conta.ler(t, id);
						if (!mv) continue;
						if (mv.conciliado === 'S') throw erro(409, `O lançamento ${id} da transferência já está conciliado na outra conta: desconcilie-o lá antes.`);
						await b.executar(`DELETE FROM ${b.FIN()}.mv_conta_rateio WHERE MV_CONTA_ID = :id`, { id }, t);
						await baixa.conta.excluir(t, id);
						desfeito.estornos.push({ lancamento: id, excluido: true });
						logs.push(logMv(id, 'E', { conta: mv.conta, data: mv.data, valor: mv.valor, historico: mv.historico }, null, `lançamento excluído ao desfazer a conciliação bancária (linha ${codigo})`));
					}
				}
			}
			logs.push(logLinha(l, { conciliado: 'S', lancamento: l.mv, acao: ACOES[l.acao] || '' }, { conciliado: 'N', lancamento: '', acao: '' }, `conciliação desfeita${estornar ? ' (com o que ela lançou)' : ''}: ${l.descricao} ${valorBr(l.valor)}`));
			feitos.push(desfeito);
		}
		await recalcularLinhas(t, ctx, conta, lista);
		return { desfeitas: feitos.length, linhas: feitos, logs };
	}));
}

/** Ignora linhas pendentes (com motivo) ou volta a considerá-las. */
async function ignorar(ctx, { conta: contaId, linhas, motivo, desfazer: voltar = false }) {
	const lista = [...new Set((Array.isArray(linhas) ? linhas : []).map(Number).filter((n) => n > 0))];
	if (!lista.length) throw erro(422, 'Escolha ao menos uma linha.');
	const texto = String(motivo || '').trim();
	if (!voltar && texto.length < 3) throw erro(422, 'Informe o motivo para ignorar (ex.: "lançado em outra conta", "estorno do próprio banco").');
	const conta = contaPermitida(ctx, contaId);
	return b.emTransacao(null, async (t) => {
		const logs = [];
		for (const codigo of lista) {
			const l = await lerLinha(t, codigo);
			if (!l || Number(l.conta) !== Number(conta.codigo)) throw erro(404, `Linha ${codigo} do extrato não encontrada nesta conta.`);
			if (l.conciliado === 'S') throw erro(409, `A linha ${codigo} (${l.descricao}) já está conciliada.`);
			if (!voltar && l.ignorada === 'S') throw erro(409, `A linha ${codigo} já está ignorada.`);
			if (voltar && l.ignorada !== 'S') throw erro(409, `A linha ${codigo} não está ignorada.`);
			await b.executar(`UPDATE ${b.PUB()}.cad_extratobanco_linhas SET IGNORADA = :ig, IGNORADA_MOTIVO = :motivo, IGNORADA_USUARIO = :u, IGNORADA_EM = :em WHERE CODIGO = :c`, {
				ig: voltar ? 'N' : 'S', motivo: voltar ? null : texto.slice(0, 200), u: voltar ? null : Number(ctx.usuario) || null, em: voltar ? null : `${b.agora().data} ${b.agora().hora}`, c: codigo,
			}, t);
			logs.push(logLinha(l, { ignorada: l.ignorada === 'S' ? 'S' : 'N', motivo: l.ignorada_motivo || '' }, { ignorada: voltar ? 'N' : 'S', motivo: voltar ? '' : texto }, `${voltar ? 'voltou a ser considerada' : 'ignorada'}: ${l.descricao} ${valorBr(l.valor)}`));
		}
		if (voltar) await recalcularLinhas(t, ctx, conta, lista);
		return { linhas: lista.length, logs };
	});
}

/**
 * Troca a sugestão da linha pela escolha do usuário (tipo L lançamento, T título, R regra) ou limpa a escolha
 * (tipo vazio: volta à sugestão automática; com `rejeitar`, o título sugerido não volta a ser sugerido para a linha).
 */
async function escolherSugestao(ctx, { conta: contaId, linha, tipo, id, pagar_receb: prPedido, rejeitar = false }) {
	const conta = contaPermitida(ctx, contaId);
	return b.emTransacao(null, async (t) => {
		const l = await lerLinha(t, linha);
		if (!l || Number(l.conta) !== Number(conta.codigo)) throw erro(404, `Linha ${linha} do extrato não encontrada nesta conta.`);
		if (l.conciliado === 'S') throw erro(409, `A linha ${linha} já está conciliada.`);
		const logs = [];
		if (!tipo) {
			if (rejeitar && l.sug_tipo === 'T') {
				await b.executar(`INSERT INTO ${b.PUB()}.cad_extratobanco_desvinculados (LINHA_ID, ID_REGISTRO, TITULO_ID, TIPO_TITULO) VALUES (:l, :f, :t, :tp)`,
					{ l: l.codigo, f: l.fitid || null, t: l.sug_id, tp: l.sug_pr === 'R' ? 'receber' : 'pagar' }, t);
			}
			await b.executar(`UPDATE ${b.PUB()}.cad_extratobanco_linhas SET SUGESTAO_MANUAL = 'N' WHERE CODIGO = :c`, { c: l.codigo }, t);
			await sugestao.recalcular(t, { conta: conta.codigo, inicio: l.data, fim: l.data, filiais: ctx.filiais });
			logs.push(logLinha(l, { sugestao: `${l.sug_tipo || ''} ${l.sug_id || ''}`.trim() }, { sugestao: rejeitar ? 'rejeitada' : 'automática' }, `sugestão ${rejeitar ? 'rejeitada' : 'devolvida ao automático'}: ${l.descricao}`));
			return { linha: l.codigo, logs };
		}
		let motivo;
		let pr = null;
		if (tipo === 'L') {
			const mv = await baixa.conta.ler(t, id);
			if (!mv || Number(mv.conta) !== Number(conta.codigo) || mv.conciliado === 'S' || mv.tipo !== l.tipo) throw erro(422, `Lançamento ${id} não disponível para esta linha (outra conta, já conciliado ou de outro tipo).`);
			motivo = `Lançamento ${mv.id} escolhido · ${valorBr(mv.valor)} em ${b.dataBr(mv.data)}`;
		} else if (tipo === 'T') {
			pr = l.tipo === 'C' ? 'R' : 'P';
			if (prPedido && prPedido !== pr) throw erro(422, l.tipo === 'C' ? 'Entrada só concilia com título a receber.' : 'Saída só concilia com título a pagar.');
			const tit = await exigirTitulo(t, ctx, pr, id);
			if (tit.baixado) throw erro(409, `O título ${tit.documento || tit.codigo} já está baixado.`);
			motivo = `Título ${tit.documento || tit.codigo} escolhido · ${valorBr(baixa.totalDevido(tit))} · vencimento ${b.dataBr(tit.vencimento)}`;
		} else if (tipo === 'R') {
			const [r] = await b.consultar(`SELECT CONVERT(DESCRICAO USING utf8) AS descricao FROM ${b.PUB()}.cad_extratobanco_texto WHERE CODIGO = :id`, { id: Number(id) || 0 }, t);
			if (!r) throw erro(404, `Regra ${id} não encontrada.`);
			motivo = `Regra "${String(r.descricao).trim()}" escolhida`;
		} else throw erro(422, 'Tipo de sugestão inválido.');
		await b.executar(`UPDATE ${b.PUB()}.cad_extratobanco_linhas SET SUGESTAO_TIPO = :tipo, SUGESTAO_ID = :id, SUGESTAO_PAGAR_RECEB = :pr, SUGESTAO_NIVEL = 'S',
			SUGESTAO_DIFERENCA = NULL, SUGESTAO_MOTIVO = :motivo, SUGESTAO_MANUAL = 'S' WHERE CODIGO = :c`, { tipo, id: Number(id), pr, motivo: motivo.slice(0, 200), c: l.codigo }, t);
		logs.push(logLinha(l, { sugestao: `${l.sug_tipo || ''} ${l.sug_id || ''}`.trim() }, { sugestao: motivo }, `sugestão trocada: ${l.descricao}`));
		return { linha: l.codigo, logs };
	});
}

/** Recalcula as sugestões no período das linhas informadas. */
async function recalcularLinhas(t, ctx, conta, codigos) {
	const [p] = await b.consultar(`SELECT DATE_FORMAT(MIN(DATA), '%Y-%m-%d') AS ini, DATE_FORMAT(MAX(DATA), '%Y-%m-%d') AS fim FROM ${b.PUB()}.cad_extratobanco_linhas WHERE CODIGO IN (:c)`, { c: codigos }, t);
	if (p && p.ini) await sugestao.recalcular(t, { conta: conta.codigo, inicio: p.ini, fim: p.fim, filiais: ctx.filiais });
}

// ---------- aba Lançamentos (MOVCONTAS.pas) ----------

async function lancamentoPermitido(t, ctx, id) {
	const mv = await baixa.conta.ler(t, id);
	if (!mv) throw erro(404, `Lançamento ${id} não encontrado.`);
	contaPermitida(ctx, mv.conta);
	return mv;
}

/** Concilia lançamentos na data escolhida (tudo ou nada). */
async function conciliarLancamentos(ctx, { lancamentos, data }) {
	const lista = [...new Set((Array.isArray(lancamentos) ? lancamentos : []).map(Number).filter((n) => n > 0))];
	if (!lista.length) throw erro(422, 'Escolha ao menos um lançamento.');
	const dia = b.dataValida(data);
	if (!dia) throw erro(422, 'Informe a data da conciliação.');
	if (dia < inicioDoMes()) await ctx.exigir(PERM.mesesAnteriores);
	return b.emTransacao(null, async (t) => {
		const logs = [];
		for (const id of lista.sort((x, y) => x - y)) {
			await lancamentoPermitido(t, ctx, id);
			const antes = await baixa.conta.conciliar(t, id, dia);
			await baixa.comissao.liberarNaConciliacao(t, id, dia);
			logs.push(logMv(id, 'A', { conciliado: 'N', data_conciliacao: '' }, { conciliado: 'S', data_conciliacao: dia }, `conciliação: ${antes.tipo === 'C' ? 'entrada' : 'saída'} de ${valorBr(antes.valor)} (${String(antes.historico || '').slice(0, 80)})`));
		}
		return { conciliados: lista.length, logs };
	});
}

/** Desconcilia lançamentos (tudo ou nada); a linha do extrato ligada volta a pendente. */
async function desconciliarLancamentos(ctx, { lancamentos }) {
	const lista = [...new Set((Array.isArray(lancamentos) ? lancamentos : []).map(Number).filter((n) => n > 0))];
	if (!lista.length) throw erro(422, 'Escolha ao menos um lançamento.');
	return b.emTransacao(null, async (t) => {
		const logs = [];
		const linhas = [];
		for (const id of lista.sort((x, y) => x - y)) {
			const mv = await lancamentoPermitido(t, ctx, id);
			if (mv.conciliado === 'S' && b.dataValida(mv.data_conciliacao) && mv.data_conciliacao < inicioDoMes()) await ctx.exigir(PERM.mesesAnteriores);
			const r = await baixa.conta.desconciliar(t, id);
			await baixa.comissao.bloquearNaDesconciliacao(t, id);
			linhas.push(...r.linhas);
			logs.push(logMv(id, 'A', { conciliado: 'S', data_conciliacao: mv.data_conciliacao }, { conciliado: 'N', data_conciliacao: '' }, `desconciliação: ${mv.tipo === 'C' ? 'entrada' : 'saída'} de ${valorBr(mv.valor)}${r.linhas.length ? `; linha(s) ${r.linhas.join(', ')} do extrato de volta a pendente` : ''}`));
		}
		return { desconciliados: lista.length, linhas_extrato: linhas, logs };
	});
}

/** Títulos e baixa do lançamento ("Detalhes" do desktop, TForm_MostraRecebPaga). */
async function detalhes(ctx, id) {
	const mv = await lancamentoPermitido(null, ctx, id);
	const titulos = await b.consultar(`
		SELECT 'R' AS tipo, r.CODIGO AS codigo, r.FILIAL AS filial, TRIM(r.DOCUMENTO) AS documento, c.NOME AS pessoa, r.VALOR AS valor, r.VALOR_PAGO AS valor_pago,
		       DATE_FORMAT(r.VENCIMENTO, '%Y-%m-%d') AS vencimento, DATE_FORMAT(r.DATA_PGTO, '%Y-%m-%d') AS data_pagamento, r.DESCONTO AS desconto, r.JUROS AS juros, r.VALOR_MULTA AS multa, x.COD_BAIXA AS cod_baixa
		  FROM ${b.FIN()}.contas_mvtos x JOIN ${b.FIN()}.ct_receb r ON r.CODIGO = x.CT_PAGAR_RECEB LEFT JOIN ${b.PUB()}.cad_clie c ON c.CODIGO = r.CLIENTE
		 WHERE x.MVTO_CONTA = :id AND x.PAGAR_RECEB = 'R'
		UNION ALL
		SELECT 'P', p.CODIGO, p.FILIAL, TRIM(p.DOCUMENTO), COALESCE(NULLIF(TRIM(f.NOME_FANTASIA), ''), f.RAZAO_SOCIAL), p.VALOR, p.VALOR_PAGO,
		       DATE_FORMAT(p.VENCIMENTO, '%Y-%m-%d'), DATE_FORMAT(p.DATA_PGTO, '%Y-%m-%d'), p.DESCONTO, p.JUROS, p.VALOR_MULTA, x.COD_BAIXA
		  FROM ${b.FIN()}.contas_mvtos x JOIN ${b.FIN()}.ct_pagar p ON p.CODIGO = x.CT_PAGAR_RECEB LEFT JOIN ${b.PUB()}.cad_forn f ON f.CODIGO = p.FORNECEDOR
		 WHERE x.MVTO_CONTA = :id AND x.PAGAR_RECEB = 'P'`, { id: mv.id });
	const visiveis = [];
	for (const x of titulos) if (await ctx.filialLiberada(x.filial)) visiveis.push(x);
	return { lancamento: mv, titulos: visiveis, ocultos: titulos.length - visiveis.length };
}

/** De onde veio o lançamento ("Origem" do desktop, TForm_OrigemMvtoConta). */
async function origem(ctx, id) {
	const mv = await lancamentoPermitido(null, ctx, id);
	const [[titulos], [cheques], [emitidos], [caixa], linhas, [direto]] = await Promise.all([
		b.consultar(`SELECT COUNT(*) AS qtd, GROUP_CONCAT(DISTINCT PAGAR_RECEB) AS tipos FROM ${b.FIN()}.contas_mvtos WHERE MVTO_CONTA = :id`, { id: mv.id }),
		b.consultar(`SELECT COUNT(*) AS qtd, IFNULL(SUM(VALOR), 0) AS valor FROM ${b.FIN()}.cheques WHERE CHAVE_MVTO = :id`, { id: mv.id }),
		b.consultar(`SELECT COUNT(*) AS qtd, GROUP_CONCAT(NUM_CHEQUE) AS numeros FROM ${b.FIN()}.che_emit WHERE CHAVE_MVTO = :id`, { id: mv.id }),
		b.consultar(`SELECT COUNT(*) AS qtd, GROUP_CONCAT(CODIGO) AS sessoes FROM ${b.FIN()}.mov_caixa WHERE CHAVE_CONTA = :id`, { id: mv.id }).catch(() => [{ qtd: 0 }]),
		b.consultar(`SELECT CODIGO AS codigo, DATE_FORMAT(DATA, '%Y-%m-%d') AS data, CONVERT(DESCRICAO USING utf8) AS descricao, CONCILIACAO_ACAO AS acao, ORIGEM_EXTRATO AS origem
			FROM ${b.PUB()}.cad_extratobanco_linhas WHERE MV_CONTA_ID = :s OR CONCAT(';', REPLACE(MV_CONTA_ID, ' ', ''), ';') LIKE :like`, { s: String(mv.id), like: `%;${mv.id};%` }),
		b.consultar(`SELECT LANCAMENTO_DIRETO AS direto FROM ${b.FIN()}.mv_conta WHERE CODIGO = :id`, { id: mv.id }),
	]);
	const origens = [];
	if (Number(titulos.qtd) > 0) origens.push(`Baixa de ${titulos.qtd} título(s) ${String(titulos.tipos || '').split(',').map((x) => NOME_TIPO[x] || x).join(' e ')}`);
	if (Number(cheques.qtd) > 0) origens.push(`Depósito de ${cheques.qtd} cheque(s) recebido(s) (${valorBr(cheques.valor)})`);
	if (Number(emitidos.qtd) > 0) origens.push(`Cheque(s) emitido(s): ${emitidos.numeros}`);
	if (caixa && Number(caixa.qtd) > 0) origens.push(`Encerramento do caixa (sessão ${caixa.sessoes})`);
	linhas.forEach((l) => origens.push(`Extrato ${l.origem === 'F' ? 'Open Finance' : 'OFX'}: linha ${l.codigo} de ${b.dataBr(l.data)} (${l.descricao})${l.acao ? ` · ${ACOES[l.acao] || l.acao}` : ''}`));
	if (!origens.length) origens.push(direto && direto.direto === 'S' ? 'Lançamento direto na conta' : 'Lançamento sem título, cheque ou caixa vinculado');
	return { lancamento: mv, origens };
}

/** "Alterar documento" (120.13): documento do título vinculado (20 caracteres no a receber, 30 no a pagar). */
async function alterarDocumento(ctx, { lancamento, documento }) {
	const novo = String(documento || '').trim();
	if (!novo) throw erro(422, 'Informe o documento.');
	return b.emTransacao(null, async (t) => {
		await lancamentoPermitido(t, ctx, lancamento);
		const vinculos = await b.consultar(`SELECT CT_PAGAR_RECEB AS codigo, PAGAR_RECEB AS tipo FROM ${b.FIN()}.contas_mvtos WHERE MVTO_CONTA = :id`, { id: Number(lancamento) }, t);
		if (vinculos.length !== 1) throw erro(409, vinculos.length ? 'O lançamento tem mais de um título: altere o documento no cadastro de cada título.' : 'O lançamento não tem título vinculado (é um lançamento direto).');
		const v = vinculos[0];
		const tit = await exigirTitulo(t, ctx, v.tipo, v.codigo);
		const limite = v.tipo === 'R' ? 20 : 30;
		if (novo.length > limite) throw erro(422, `O documento tem no máximo ${limite} caracteres.`);
		await b.executar(`UPDATE ${b.FIN()}.${v.tipo === 'R' ? 'ct_receb' : 'ct_pagar'} SET DOCUMENTO = :d WHERE CODIGO = :c`, { d: novo, c: v.codigo }, t);
		return { titulo: v.codigo, tipo: v.tipo, logs: [logTitulo(v.tipo, v.codigo, { documento: tit.documento }, { documento: novo }, `documento alterado pela conciliação bancária (lançamento ${lancamento})`)] };
	});
}

/** "Alterar" plano (120.03): histórico, plano financeiro e centro de custo do lançamento. */
async function alterarPlano(ctx, { lancamento, plano, centro, historico }) {
	return b.emTransacao(null, async (t) => {
		const mv = await lancamentoPermitido(t, ctx, lancamento);
		const erros = [];
		const p = Number(plano) || 0;
		const c = Number(centro) || 0;
		if (!p) erros.push('Informe o plano financeiro.');
		else if (!(await b.consultar(`SELECT CODIGO FROM ${b.PRI()}.plano_financeiro WHERE CODIGO = :p`, { p }, t)).length) erros.push(`Plano financeiro ${p} não encontrado.`);
		if (c && !(await b.consultar(`SELECT CODIGO FROM ${b.PRI()}.centro_custo WHERE CODIGO = :c`, { c }, t)).length) erros.push(`Centro de custo ${c} não encontrado.`);
		const hist = historico === undefined ? mv.historico : String(historico || '').trim().slice(0, 250);
		if (!hist) erros.push('Informe o histórico.');
		if (erros.length) throw erro(422, erros.join(' '), { erros });
		await b.executar(`UPDATE ${b.FIN()}.mv_conta SET CENTRO_CUSTO = :p, LIG_ID_CENTROCUSTO = :c, HISTORICO = :h WHERE CODIGO = :id`, { p, c, h: hist, id: mv.id }, t);
		return { logs: [logMv(mv.id, 'A', { plano: mv.plano, centro: mv.centro, historico: mv.historico }, { plano: p, centro: c, historico: hist }, 'plano/histórico alterado pela conciliação bancária')] };
	});
}

/** "Excluir" (120.04): só lançamento direto, não conciliado e sem título, cheque, caixa ou cartão (como o desktop). */
async function excluirLancamentoDireto(ctx, { lancamento }) {
	return b.emTransacao(null, async (t) => {
		const mv = await lancamentoPermitido(t, ctx, lancamento);
		if (mv.conciliado === 'S') throw erro(409, `O lançamento ${mv.id} está conciliado: desconcilie antes de excluir.`);
		const [[x]] = await Promise.all([b.consultar(`SELECT
			(SELECT COUNT(*) FROM ${b.FIN()}.contas_mvtos WHERE MVTO_CONTA = :id) AS titulos,
			(SELECT COUNT(*) FROM ${b.FIN()}.cheques WHERE CHAVE_MVTO = :id) AS cheques,
			(SELECT COUNT(*) FROM ${b.FIN()}.che_emit WHERE CHAVE_MVTO = :id) AS emitidos,
			(SELECT COUNT(*) FROM ${b.FIN()}.mov_caixa WHERE CHAVE_CONTA = :id) AS caixa,
			(SELECT LANCAMENTO_DIRETO FROM ${b.FIN()}.mv_conta WHERE CODIGO = :id) AS direto`, { id: mv.id }, t)]);
		const usos = [];
		if (Number(x.titulos) > 0 && x.direto !== 'S') usos.push('baixa de título (estorne a baixa no contas a receber/pagar)');
		if (Number(x.cheques) > 0) usos.push('depósito de cheque');
		if (Number(x.emitidos) > 0) usos.push('cheque emitido');
		if (Number(x.caixa) > 0) usos.push('encerramento de caixa');
		const [antec] = await b.consultar(`SELECT COUNT(*) AS qtd FROM ${b.FIN()}.antec_cartao WHERE MVTO_DIN = :id OR MVTO_TAR = :id OR MVTO_DESMEMBRAMENTO = :id`, { id: mv.id }, t);
		if (Number(antec && antec.qtd) > 0) usos.push('antecipação de cartão');
		const [cartao] = await b.consultar(`SELECT COUNT(*) AS qtd FROM ${b.FIN()}.cartao_mvtos WHERE MVTO_DIN = :id OR MVTO_JUR = :id`, { id: mv.id }, t);
		if (Number(cartao && cartao.qtd) > 0) usos.push('baixa de cartão');
		if (usos.length) throw erro(409, `O lançamento ${mv.id} não é um lançamento direto: veio de ${usos.join(', ')}.`, { usos });
		await b.executar(`DELETE FROM ${b.FIN()}.mv_conta_rateio WHERE MV_CONTA_ID = :id`, { id: mv.id }, t);
		await baixa.conta.excluir(t, mv.id);
		return { logs: [logMv(mv.id, 'E', { conta: mv.conta, data: mv.data, valor: mv.valor, historico: mv.historico, plano: mv.plano }, null, 'lançamento direto excluído pela conciliação bancária')] };
	});
}

module.exports = {
	confirmar, desfazer, ignorar, escolherSugestao, conciliarLancamentos, desconciliarLancamentos, detalhes, origem, alterarDocumento, alterarPlano,
	excluirLancamentoDireto, lerLinha, ACOES, PERM,
};
