const b = require('../baixa/banco');
const baixa = require('../baixa');
const regrasCheque = require('../cheque_recebido/regras');
const calc = require('./calculo');
const chequesConsulta = require('../cheque_recebido/consulta');

/*
 * Efetuar e estornar o desconto de cheques (btnEfetuarClick e EstornarSelec de DescCheques.pas), na transação e na trava
 * do código da baixa de quem chama (index.js). Os lançamentos passam por baixa.conta (saldos e linhas do extrato) e os
 * pagamentos dos encargos por baixa.gerarPagamentoBaixado.
 *
 * Efetuar (desconto aberto, data do desconto até hoje):
 *   - sem cheques de entrada: um crédito por cheque (valor do cheque, plano do dinheiro, centro do desconto), guardado
 *     em cheques.CHAVE_MVTO;
 *   - com cheques de entrada: um crédito único de (cheques − cheques de entrada), guardado em desc_cheques.MOVIMENTO, e
 *     cada cheque de entrada vira um cheque em carteira (cliente do desconto, conta de origem = conta do desconto,
 *     empresa = empresa do desconto), com o código em ent_desc.COD_CHEQUE;
 *   - juros (soma dos juros dos cheques), IOF e outras tarifas: título a pagar já pago ao fornecedor, debitado na
 *     conta, com o tipo de pagamento padrão do desconto da empresa (empresas.REC_PADRAO_DESC) e o centro do desconto;
 *   - comissão dos recebimentos pagos com os cheques: liberada conforme o parâmetro (baixa.comissao.liberarNoRepasse).
 * Estornar: desfaz tudo isso (409 quando algum lançamento está conciliado, algum cheque teve o desconto cancelado ou
 *   algum cheque de entrada já foi movimentado: nada é desfeito); os cheques do desconto continuam "Descontado" e só
 *   voltam para a carteira ao alterar ou excluir o desconto (como no desktop).
 * Diferenças de propósito (correções do desktop): lançamentos, encargos e a efetivação na data do desconto (o desktop
 *   usava sempre o dia de hoje); centro de custo do desconto nos encargos (o desktop mandava 0); saldo acertado pelo
 *   valor de cada lançamento; o estorno nunca apaga lançamento conciliado; a comissão segue o parâmetro nos dois
 *   ramos; crédito antigo sem CHAVE_MVTO recebe um débito de estorno.
 * Crédito único: o estorno exclui só o MOVIMENTO (crédito avulso do estorno de um cancelamento fica, compensando o
 *   débito do cancelamento). Crédito por cheque com CHAVE_MVTO apontando para lançamento que não existe mais (excluído
 *   fora do desconto): 409, sem débito de estorno.
 */

const n = (v) => Number(v) || 0;
const erro = regrasCheque.erro;

async function tipoPagamento(t, filial) {
	const [e] = await b.consultar(`SELECT IFNULL(REC_PADRAO_DESC, 0) AS tipo FROM ${b.PRI()}.empresas WHERE FILIAL = :f`, { f: n(filial) }, t).catch(() => [null]);
	return n(e && e.tipo);
}

/** Efetua o desconto `d` (lido com trava). Devolve os efeitos (lançamentos, cheques criados e pagamentos). */
async function efetuar(t, d, acesso) {
	if (!d.acoes.efetuar.pode) throw erro(409, d.acoes.efetuar.motivo);
	const hoje = b.agora().data;
	if (d.data_desconto > hoje) throw erro(422, `A data do desconto (${b.dataBr(d.data_desconto)}) é futura: altere a data ou efetue o desconto no dia.`);
	if (String(d.conta_tipo || '').toUpperCase() === 'C') throw erro(409, 'A conta do desconto é do tipo caixa: altere o desconto e escolha uma conta de banco.');
	if (acesso && !(await chequesConsulta.conta(d.conta, acesso, { caixa: false, t }))) {
		throw erro(422, `A conta do desconto (${d.conta} - ${d.conta_nome || ''}) não está mais ativa ou não está liberada para você: altere o desconto antes de efetuar.`);
	}
	if (!(d.plano_dinheiro > 0) || !d.plano_dinheiro_nome) throw erro(422, 'O desconto está sem um plano financeiro do dinheiro válido: altere o desconto antes de efetuar.');
	const ativos = d.cheques_lista.filter((c) => !c.cancelado);
	const fora = ativos.filter((c) => c.situacao !== 'T');
	if (fora.length) throw erro(409, `O cheque nº ${fora.map((c) => c.numero).join(', ')} não está mais "Descontado": altere o desconto e tire-o da lista.`);
	const tot = calc.totais(ativos, { iof: d.iof, tarifas: d.tarifas, entrada: d.entradas.reduce((s, e) => s + e.valor, 0) }, d.data_desconto);
	if (tot.encargos > 0 && !(d.fornecedor > 0)) throw erro(422, 'O desconto tem juros ou tarifas e está sem fornecedor: altere o desconto antes de efetuar.');
	if (d.entradas.length && !(d.cliente > 0)) throw erro(422, 'O desconto tem cheques de entrada e está sem cliente: altere o desconto antes de efetuar.');
	const data = d.data_desconto;
	const efeitos = { lancamentos: [], cheques_criados: [], pagamentos: {}, movimento: 0, valor_lancado: 0 };
	let movimento = 0;
	if (!d.entradas.length) {
		for (const c of ativos) {
			const id = await baixa.conta.lancar(t, {
				conta: d.conta, tipo: 'C', valor: c.valor, plano: d.plano_dinheiro, centro: d.centro, data,
				historico: `Desconto do Cheque - Número: ${c.numero} (${d.historico})`,
			});
			await b.executar(`UPDATE ${b.FIN()}.cheques SET CHAVE_MVTO = :id WHERE CODIGO = :c`, { id, c: c.codigo }, t);
			efeitos.lancamentos.push({ cheque: c.codigo, numero: c.numero, lancamento: id, valor: c.valor });
		}
	} else {
		const valor = b.r2(tot.cheques - tot.entrada);
		movimento = await baixa.conta.lancar(t, {
			conta: d.conta, tipo: 'C', valor, plano: d.plano_dinheiro, centro: d.centro, data,
			historico: `Desconto de Cheques - Cód.: ${d.codigo} (${d.historico})`,
		});
		efeitos.lancamentos.push({ cheque: 0, numero: '', lancamento: movimento, valor });
		for (const e of d.entradas) {
			const codigo = await b.inserir(`INSERT INTO ${b.FIN()}.cheques (CONTA_ORIGEM, CONTA_DESTINO, CLIENTE, NUM_CHEQUE, BANCO, AGENCIA, CONTA, VALOR, JUROS, VENCIMENTO,
					EMITENTE, HISTORICO, SITUACAO, COD_CAIXA, ALINEA, DATA_CADASTRO, FORNEC_PAGO, CONTA_DEPOSITO, CONTA_DESCONTO, FILIAL_DEPOSITO)
				VALUES (:origem, 0, :cliente, :numero, :banco, :agencia, :conta, :valor, 0, :vencimento, :emitente, CONVERT(:historico USING latin1), 'C', 0, 0,
					:data, 0, 0, 0, :filial)`, {
				origem: d.conta, cliente: d.cliente, numero: e.numero, banco: e.banco, agencia: e.agencia, conta: e.conta, valor: e.valor, vencimento: e.vencimento,
				emitente: e.emitente, historico: `Cadastrado no desconto de cheques cód. ${d.codigo}`, data, filial: d.filial,
			}, t);
			await b.executar(`UPDATE ${b.FIN()}.ent_desc SET COD_CHEQUE = :ch WHERE CODIGO = :id`, { ch: codigo, id: e.id }, t);
			efeitos.cheques_criados.push({ codigo, numero: e.numero, valor: e.valor });
		}
	}
	efeitos.movimento = movimento;
	await baixa.comissao.liberarNoRepasse(t, ativos.map((c) => c.codigo));

	const logs = [];
	const tipo = await tipoPagamento(t, d.filial);
	const pagar = (valor, plano) => baixa.gerarPagamentoBaixado(t, logs, {
		data, dataLancamento: data, centro: d.centro, valor, plano, filial: d.filial, fornecedor: d.fornecedor, conta: d.conta, tipoPagamento: tipo,
		documento: String(d.codigo), historico: d.historico, conciliar: false,
	});
	const pg = { juros: 0, iof: 0, tarifas: 0 };
	if (tot.juros > 0) pg.juros = await pagar(tot.juros, d.plano_juros);
	if (b.r2(d.iof) > 0) pg.iof = await pagar(b.r2(d.iof), d.plano_iof);
	if (b.r2(d.tarifas) > 0) pg.tarifas = await pagar(b.r2(d.tarifas), d.plano_tarifas);
	efeitos.pagamentos = pg;
	efeitos.valor_lancado = b.r2(efeitos.lancamentos.reduce((s, l) => s + l.valor, 0));
	efeitos.encargos = tot.encargos;
	const ok = await b.executar(`UPDATE ${b.FIN()}.desc_cheques SET SITUACAO = 'D', DATA_EFETIVACAO = :data, MOVIMENTO = :mv, VALOR_JUROS = :juros,
			PGTO_JUROS = :j, PGTO_IOF = :i, PGTO_TARIFAS = :tf WHERE CODIGO = :codigo AND SITUACAO = 'A'`,
	{ data, mv: movimento, juros: tot.juros, j: pg.juros, i: pg.iof, tf: pg.tarifas, codigo: d.codigo }, t);
	if (ok !== 1) throw erro(409, 'O desconto mudou enquanto era efetuado. Atualize a tela e tente de novo.');
	efeitos.logs = logs;
	return efeitos;
}

/** Estorna o desconto `d` (lido com trava). Devolve os efeitos (lançamentos excluídos, cheques de entrada excluídos e pagamentos). */
async function estornar(t, d) {
	if (!d.acoes.estornar.pode) throw erro(409, d.acoes.estornar.motivo);
	const efeitos = { estornados: [], debitos: [], cheques_excluidos: [], pagamentos_excluidos: [], valor_estornado: 0 };
	// Lançamentos dos pagamentos conferidos atuais (acoes já recusou os conciliados; aqui a leitura é a da trava)
	for (const p of d.pagamentos) {
		if (!p.existe) continue;
		for (const v of await baixa.titulo.vinculosConta(t, 'P', p.codigo)) {
			const mv = await baixa.conta.ler(t, v.lancamento, { travar: true });
			if (mv && mv.conciliado === 'S') throw erro(409, `O pagamento do ${p.tipo.toLowerCase()} deste desconto já está conciliado na conta: desfaça a conciliação antes de estornar.`);
		}
	}
	for (const p of d.pagamentos) {
		if (!p.existe) continue;
		await baixa.excluirPagamentoGerado(t, p.codigo);
		efeitos.pagamentos_excluidos.push({ tipo: p.tipo, codigo: p.codigo, valor: p.valor });
	}
	// Cheques de entrada criados ao efetuar (acoes já recusou os movimentados)
	const criados = d.entradas.filter((e) => e.cheque > 0 && e.cheque_existe).map((e) => e.cheque);
	if (criados.length) {
		const apagados = await b.executar(`DELETE FROM ${b.FIN()}.cheques WHERE CODIGO IN (:criados) AND SITUACAO = 'C' AND IFNULL(CHAVE_MVTO, 0) = 0
			AND IFNULL(COD_CAIXA, 0) = 0 AND IFNULL(RECEB_SUBST, 0) = 0 AND IFNULL(PGTO_SUBST, 0) = 0`, { criados }, t);
		if (apagados !== criados.length) throw erro(409, 'Um cheque de entrada deste desconto foi movimentado enquanto o desconto era estornado. Atualize a tela.');
		efeitos.cheques_excluidos = d.entradas.filter((e) => criados.includes(e.cheque)).map((e) => ({ codigo: e.cheque, numero: e.numero, valor: e.valor }));
	}
	await b.executar(`UPDATE ${b.FIN()}.ent_desc SET COD_CHEQUE = 0 WHERE COD_DESC = :d`, { d: d.codigo }, t);
	// Crédito único (com cheques de entrada) ou um por cheque
	if (d.movimento_id && !d.movimento) {
		throw erro(409, `O crédito único deste desconto (lançamento ${d.movimento_id}) foi excluído da conta fora do desconto: o desconto não pode ser estornado. Confira o extrato da conta.`);
	}
	if (d.movimento) {
		const mv = await baixa.conta.excluir(t, d.movimento.id);
		if (mv) efeitos.estornados.push({ cheque: 0, lancamento: mv.id, valor: b.r2(mv.valor) });
	}
	const ativos = d.cheques_lista.filter((c) => !c.cancelado);
	// Chave órfã (lançamento excluído fora do desconto): nada é desfeito
	const orfaos = d.movimento_id ? [] : ativos.filter((c) => !c.lancamento && n(c.chave_mvto) > 0);
	if (orfaos.length) {
		throw erro(409, `O lançamento do desconto do cheque nº ${orfaos.map((c) => `${c.numero} (lançamento ${c.chave_mvto})`).join(', ')} foi excluído da conta fora do desconto: o desconto não pode ser estornado. Confira o extrato da conta.`);
	}
	for (const c of ativos) {
		if (d.movimento_id) continue; // crédito único já excluído acima; créditos avulsos de estornos de cancelamento ficam
		if (c.lancamento) {
			const mv = await baixa.conta.excluir(t, c.lancamento.id);
			if (mv) efeitos.estornados.push({ cheque: c.codigo, numero: c.numero, lancamento: mv.id, valor: b.r2(mv.valor) });
		} else if (n(c.chave_mvto) === 0 && !d.entradas.length) {
			// Crédito do cheque sem o lançamento guardado (desconto antigo): débito de estorno, como nas duplicatas
			const id = await baixa.conta.lancar(t, {
				conta: d.conta, tipo: 'D', valor: c.valor, plano: d.plano_dinheiro, centro: d.centro, data: b.agora().data,
				historico: `Estorno do Desconto do Cheque - Número: ${c.numero} (${d.historico})`,
			});
			efeitos.debitos.push({ cheque: c.codigo, numero: c.numero, lancamento: id, valor: c.valor });
		}
	}
	if (ativos.length) await b.executar(`UPDATE ${b.FIN()}.cheques SET CHAVE_MVTO = 0 WHERE CODIGO IN (:c)`, { c: ativos.map((c) => c.codigo) }, t);
	await baixa.comissao.bloquearNoEstornoRepasse(t, ativos.map((c) => c.codigo));
	const ok = await b.executar(`UPDATE ${b.FIN()}.desc_cheques SET SITUACAO = 'A', DATA_EFETIVACAO = '0000-00-00', MOVIMENTO = 0, PGTO_JUROS = 0, PGTO_IOF = 0,
			PGTO_TARIFAS = 0 WHERE CODIGO = :codigo AND SITUACAO = 'D'`, { codigo: d.codigo }, t);
	if (ok !== 1) throw erro(409, 'O desconto mudou enquanto era estornado. Atualize a tela e tente de novo.');
	efeitos.valor_estornado = b.r2(efeitos.estornados.reduce((s, l) => s + l.valor, 0));
	return efeitos;
}

module.exports = { efetuar, estornar, tipoPagamento };
