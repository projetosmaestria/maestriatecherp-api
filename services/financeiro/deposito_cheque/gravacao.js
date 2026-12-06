const b = require('../baixa/banco');
const conta = require('../baixa/conta');
const caixa = require('../caixa_balcao');
const regrasCheque = require('../cheque_recebido/regras');
const chequesConsulta = require('../cheque_recebido/consulta');
const consulta = require('./consulta');

/*
 * Gravação dos depósitos de cheques (CadDepositoCheques.pas e os botões Efetuar, Estornar e Excluir de
 * DepositoCheques.pas), cada operação numa transação. Como no desktop, os cheques passam a "Depositado" ao gravar o
 * depósito (conta e data do depósito no cheque) e o crédito na conta só sai ao efetuar: um lançamento por cheque, que
 * fica no cheque (CHAVE_MVTO) para a devolução estornar só aquele cheque. Diferenças de propósito:
 *   - a data da baixa do cheque é a data do depósito (o desktop gravava a data final do filtro de vencimento);
 *   - os lançamentos saem na data do depósito, que não pode ser futura ao efetuar (o desktop usava a data do dia);
 *   - o depósito só fica efetuado se o usuário confirmar (o desktop marcava como efetuado mesmo ao responder "Não");
 *   - o estorno é recusado (409) se algum crédito do depósito já estiver conciliado (o desktop excluía o lançamento
 *     conciliado e mexia no saldo conciliado);
 *   - cheque em outro depósito, fora de carteira ou de empresa não liberada não entra (o desktop não conferia ao gravar);
 *   - conta ativa, liberada ao usuário (Colaboradores > Contas do colaborador) e que não seja caixa; plano financeiro
 *     operacional e ativo; centro de custo existente; empresa ativa e liberada; histórico obrigatório (como o desktop).
 */

const n = (v) => Number(v) || 0;
const erro = regrasCheque.erro;

async function exigirDeposito(t, codigo, acesso) {
	const d = await consulta.ler(codigo, acesso, { t, travar: true });
	if (!d) throw erro(404, `Depósito ${codigo} não encontrado.`);
	return d;
}

/** Confere o cabeçalho e os cheques (todos os problemas de uma vez: 422 com a lista) e devolve os valores normalizados. */
async function conferir(t, dados, acesso, { deposito = 0 } = {}) {
	const erros = [];
	const v = {};
	v.data_deposito = b.dataValida(dados.data_deposito);
	if (!v.data_deposito) erros.push('Informe a data do depósito.');
	const contaDeposito = n(dados.conta) > 0 ? await chequesConsulta.conta(n(dados.conta), acesso, { caixa: false, t }) : null;
	if (!contaDeposito) erros.push('Informe a conta do depósito (ativa, que não seja caixa e liberada para você em Colaboradores > Contas do colaborador).');
	else v.conta = contaDeposito;
	try { v.plano = await caixa.planoValido(t, dados.plano); } catch (e) { erros.push('Informe um plano financeiro operacional e ativo.'); }
	v.centro = 0;
	if (n(dados.centro) > 0) {
		const [cc] = await b.consultar(`SELECT CODIGO AS codigo FROM ${b.PRI()}.centro_custo WHERE CODIGO = :c`, { c: n(dados.centro) }, t);
		if (!cc) erros.push(`O centro de custo ${n(dados.centro)} não existe.`);
		else v.centro = n(cc.codigo);
	}
	const [empresa] = await b.consultar(`SELECT FILIAL AS filial FROM ${b.PRI()}.empresas WHERE FILIAL = :f AND IFNULL(ATIVO, 'S') = 'S'`, { f: n(dados.filial) }, t);
	if (!empresa) erros.push('Informe a empresa do depósito.');
	else if (Array.isArray(acesso.filiais) && !acesso.filiais.map(Number).includes(n(empresa.filial))) erros.push('A empresa do depósito não está liberada para você.');
	else v.filial = n(empresa.filial);
	v.historico = String(dados.historico ?? '').trim();
	if (!v.historico) erros.push('Informe o histórico.');
	else if (v.historico.length > 5000) erros.push('O histórico pode ter até 5.000 caracteres.');

	// Cheques: em carteira, fora de outro depósito e visíveis ao usuário (ou já neste depósito)
	const codigos = [...new Set((Array.isArray(dados.cheques) ? dados.cheques : String(dados.cheques || '').split(',')).map(n).filter((x) => x > 0))];
	v.cheques = [];
	if (!codigos.length) erros.push('Escolha ao menos um cheque para o depósito.');
	else {
		// Leituras atuais (no REPEATABLE READ a leitura comum usaria o retrato do início da transação, e dois depósitos
		// gravados ao mesmo tempo poderiam levar o mesmo cheque): os cheques com FOR UPDATE (trava e situação/valor de
		// agora) e os depósitos em que já estão com LOCK IN SHARE MODE. A visibilidade (empresas) segue pela leitura comum.
		const atuais = await b.consultar(`SELECT CODIGO AS codigo, TRIM(NUM_CHEQUE) AS numero, SITUACAO AS situacao, VALOR AS valor
			FROM ${b.FIN()}.cheques WHERE CODIGO IN (:codigos) FOR UPDATE`, { codigos }, t);
		const vinculos = await b.consultar(`SELECT CHEQUE AS cheque, DEPOSITO AS deposito FROM ${b.FIN()}.depos_cheques WHERE CHEQUE IN (:codigos) LOCK IN SHARE MODE`,
			{ codigos }, t);
		const visiveis = await b.consultar(`SELECT ch.CODIGO AS codigo FROM ${b.FIN()}.cheques ch WHERE ch.CODIGO IN (:codigos) AND ${chequesConsulta.empresasVisiveis(acesso)}`,
			{ codigos }, t);
		const porCodigo = new Map(atuais.map((l) => [n(l.codigo), l]));
		const visivel = new Set(visiveis.map((l) => n(l.codigo)));
		const outroDe = (codigo) => Math.max(0, ...vinculos.filter((x) => n(x.cheque) === codigo && n(x.deposito) !== deposito).map((x) => n(x.deposito)));
		const nesteDe = (codigo) => vinculos.some((x) => n(x.cheque) === codigo && n(x.deposito) === deposito);
		for (const codigo of codigos) {
			const c = porCodigo.get(codigo);
			if (!c || !visivel.has(codigo)) { erros.push(`Cheque ${codigo}: não encontrado.`); continue; }
			c.outro = outroDe(codigo);
			c.neste = nesteDe(codigo);
			if (n(c.outro) > 0) { erros.push(`Cheque nº ${c.numero}: já está no depósito ${n(c.outro)}.`); continue; }
			if (!n(c.neste) && c.situacao !== 'C') { erros.push(`Cheque nº ${c.numero}: está "${regrasCheque.SITUACOES[c.situacao] || c.situacao}"; só cheques em carteira entram no depósito.`); continue; }
			v.cheques.push({ codigo, numero: c.numero, valor: b.r2(c.valor) });
		}
	}
	if (erros.length) throw erro(422, erros.length === 1 ? erros[0] : 'Confira os dados do depósito.', erros);
	v.valor_total = b.r2(v.cheques.reduce((s, c) => s + c.valor, 0));
	return v;
}

/**
 * Coloca os cheques no depósito: Depositado, com a conta e a data do depósito. Só muda cheque ainda livre (em carteira
 * e fora de qualquer depósito); se algum não estiver mais livre, nada fica gravado (409).
 */
async function marcarCheques(t, deposito, v, codigos) {
	if (!codigos.length) return;
	const marcados = await b.executar(`UPDATE ${b.FIN()}.cheques ch SET ch.SITUACAO = 'D', ch.CONTA_DEPOSITO = :conta, ch.DATA_BAIXA = :data, ch.CHAVE_MVTO = 0
		WHERE ch.CODIGO IN (:codigos) AND ch.SITUACAO = 'C' AND NOT EXISTS (SELECT 1 FROM ${b.FIN()}.depos_cheques X WHERE X.CHEQUE = ch.CODIGO)`,
	{ conta: v.conta.codigo, data: v.data_deposito, codigos }, t);
	if (marcados !== codigos.length) {
		throw erro(409, `${codigos.length - marcados === 1 ? 'Um dos cheques escolhidos' : `${codigos.length - marcados} dos cheques escolhidos`} não está mais em carteira ou já entrou em outro depósito: atualize a lista e grave de novo.`);
	}
	for (const codigo of codigos) {
		await b.executar(`INSERT INTO ${b.FIN()}.depos_cheques (DEPOSITO, CHEQUE) VALUES (:d, :c)`, { d: deposito, c: codigo }, t);
	}
}

/** Tira os cheques do depósito: voltam para a carteira, sem conta, data e lançamento do depósito. */
async function soltarCheques(t, deposito, codigos) {
	if (!codigos.length) return;
	await b.executar(`DELETE FROM ${b.FIN()}.depos_cheques WHERE DEPOSITO = :d AND CHEQUE IN (:codigos)`, { d: deposito, codigos }, t);
	await b.executar(`UPDATE ${b.FIN()}.cheques SET SITUACAO = 'C', CONTA_DEPOSITO = 0, DATA_BAIXA = '0000-00-00', CHAVE_MVTO = 0 WHERE CODIGO IN (:codigos) AND SITUACAO = 'D'`,
		{ codigos }, t);
}

/** Novo depósito (a efetuar). Com `efetuar`, já lança na mesma transação. Devolve { depois, efeitos }. */
async function novo(dados, acesso, { efetuar = false } = {}) {
	return b.emTransacao(null, async (t) => {
		const v = await conferir(t, dados, acesso);
		const codigo = await b.inserir(`INSERT INTO ${b.FIN()}.depositos (FILIAL, DATA_CADASTRO, DATA_DEPOSITO, VALOR_TOTAL, CONTA, PLANO_CONTA, HISTORICO, SITUACAO, LIG_ID_CENTROCUSTO)
			VALUES (:filial, :cadastro, :data, :valor, :conta, :plano, CONVERT(:historico USING latin1), 'A', :centro)`, {
			filial: v.filial, cadastro: b.agora().data, data: v.data_deposito, valor: v.valor_total, conta: v.conta.codigo, plano: v.plano.codigo,
			historico: v.historico, centro: v.centro || null,
		}, t);
		await marcarCheques(t, codigo, v, v.cheques.map((c) => c.codigo));
		const efeitos = { cheques_incluidos: v.cheques.map((c) => c.codigo), cheques_retirados: [] };
		if (efetuar) Object.assign(efeitos, await lancar(t, await exigirDeposito(t, codigo, acesso)));
		return { depois: await consulta.ler(codigo, acesso, { t }), efeitos };
	});
}

/** Alterar (só a efetuar): troca os dados e a lista de cheques. Devolve { antes, depois, efeitos }. */
async function alterar(codigo, dados, acesso, { efetuar = false } = {}) {
	return b.emTransacao(null, async (t) => {
		const d = await exigirDeposito(t, codigo, acesso);
		if (!d.acoes.alterar.pode) throw erro(409, d.acoes.alterar.motivo);
		const v = await conferir(t, dados, acesso, { deposito: d.codigo });
		const antes = new Set(d.cheques_lista.map((c) => c.codigo));
		const agora = new Set(v.cheques.map((c) => c.codigo));
		const retirados = [...antes].filter((c) => !agora.has(c));
		const incluidos = [...agora].filter((c) => !antes.has(c));
		await soltarCheques(t, d.codigo, retirados);
		await marcarCheques(t, d.codigo, v, incluidos);
		// Os que continuam acompanham a conta e a data novas
		const mantidos = [...agora].filter((c) => antes.has(c));
		if (mantidos.length) {
			await b.executar(`UPDATE ${b.FIN()}.cheques SET CONTA_DEPOSITO = :conta, DATA_BAIXA = :data WHERE CODIGO IN (:codigos) AND SITUACAO = 'D'`,
				{ conta: v.conta.codigo, data: v.data_deposito, codigos: mantidos }, t);
		}
		await b.executar(`UPDATE ${b.FIN()}.depositos SET DATA_DEPOSITO = :data, VALOR_TOTAL = :valor, CONTA = :conta, PLANO_CONTA = :plano,
				LIG_ID_CENTROCUSTO = :centro, FILIAL = :filial, HISTORICO = CONVERT(:historico USING latin1) WHERE CODIGO = :codigo`, {
			data: v.data_deposito, valor: v.valor_total, conta: v.conta.codigo, plano: v.plano.codigo, centro: v.centro || null, filial: v.filial,
			historico: v.historico, codigo: d.codigo,
		}, t);
		const efeitos = { cheques_incluidos: incluidos, cheques_retirados: retirados };
		if (efetuar) Object.assign(efeitos, await lancar(t, await exigirDeposito(t, d.codigo, acesso)));
		return { antes: d, depois: await consulta.ler(d.codigo, acesso, { t }), efeitos };
	});
}

/**
 * Lança o crédito de cada cheque do depósito na conta (Lanca_Conta do desktop: um lançamento por cheque, histórico
 * "Dep. cheque nº X, <histórico>", plano e centro do depósito, na data do depósito) e marca o depósito como efetuado.
 */
async function lancar(t, d) {
	if (!d.acoes.efetuar.pode) throw erro(409, d.acoes.efetuar.motivo);
	if (!(d.plano > 0) || !d.plano_nome) throw erro(422, 'O depósito está sem um plano financeiro válido: altere o depósito e escolha o plano antes de efetuar.');
	if (d.data_deposito > b.agora().data) throw erro(422, `A data do depósito (${b.dataBr(d.data_deposito)}) é futura: altere a data ou efetue o depósito no dia.`);
	const lancamentos = [];
	for (const c of d.cheques_lista) {
		// Pula só o que já tem lançamento existente (CHAVE_MVTO apontando para lançamento excluído é lançado de novo)
		if (c.situacao !== 'D' || c.lancamento) continue;
		const id = await conta.lancar(t, {
			conta: d.conta, tipo: 'C', valor: c.valor, plano: d.plano, centro: d.centro, data: d.data_deposito,
			historico: `Dep. cheque nº ${c.numero}, ${d.historico}`,
		});
		await b.executar(`UPDATE ${b.FIN()}.cheques SET CHAVE_MVTO = :id, CONTA_DEPOSITO = :conta, DATA_BAIXA = :data WHERE CODIGO = :c`,
			{ id, conta: d.conta, data: d.data_deposito, c: c.codigo }, t);
		lancamentos.push({ cheque: c.codigo, numero: c.numero, lancamento: id, valor: c.valor });
	}
	await b.executar(`UPDATE ${b.FIN()}.depositos SET SITUACAO = 'D' WHERE CODIGO = :codigo`, { codigo: d.codigo }, t);
	return { lancamentos, valor_lancado: b.r2(lancamentos.reduce((s, l) => s + l.valor, 0)) };
}

/** Efetuar o depósito. Devolve { antes, depois, efeitos }. */
async function efetuar(codigo, acesso) {
	return b.emTransacao(null, async (t) => {
		const d = await exigirDeposito(t, codigo, acesso);
		const efeitos = await lancar(t, d);
		return { antes: d, depois: await consulta.ler(d.codigo, acesso, { t }), efeitos };
	});
}

/**
 * Estornar (btnEstornarClick): exclui o lançamento de cada cheque ainda depositado (o saldo da conta volta), e os
 * cheques que já saíram do depósito (devolvidos, por exemplo) deixam a lista; o depósito volta a "a efetuar" com os
 * cheques que ficaram, ainda "Depositado" — para devolvê-los à carteira, altere ou exclua o depósito.
 */
async function estornar(codigo, acesso) {
	return b.emTransacao(null, async (t) => {
		const d = await exigirDeposito(t, codigo, acesso);
		if (!d.acoes.estornar.pode) throw erro(409, d.acoes.estornar.motivo);
		// Lançamentos dos cheques ainda depositados, travados e lidos agora (FOR UPDATE): conciliado → 409, nada excluído
		const ids = d.cheques_lista.filter((c) => c.situacao === 'D' && c.lancamento).map((c) => c.lancamento.id);
		const lancamentos = ids.length ? await b.consultar(`SELECT CODIGO AS id, CONCILIADO AS conciliado FROM ${b.FIN()}.mv_conta WHERE CODIGO IN (:ids) FOR UPDATE`, { ids }, t) : [];
		const conciliados = lancamentos.filter((l) => l.conciliado === 'S');
		if (conciliados.length) {
			throw erro(409, `O crédito de ${conciliados.length === 1 ? 'um cheque' : `${conciliados.length} cheques`} deste depósito já está conciliado na conta: desfaça a conciliação antes de estornar.`,
				conciliados.map((l) => `Lançamento ${l.id}`));
		}
		const existentes = new Set(lancamentos.map((l) => n(l.id)));
		const excluidos = [];
		for (const c of d.cheques_lista) {
			if (c.situacao !== 'D' || !c.lancamento || !existentes.has(c.lancamento.id)) continue;
			const mv = await conta.excluir(t, c.lancamento.id);
			if (mv) excluidos.push({ cheque: c.codigo, numero: c.numero, lancamento: mv.id, valor: b.r2(mv.valor) });
		}
		// Todo cheque que fica no depósito perde o lançamento (CHAVE_MVTO), exista ele ou não
		const ficamCodigos = d.cheques_lista.filter((c) => c.situacao === 'D').map((c) => c.codigo);
		if (ficamCodigos.length) await b.executar(`UPDATE ${b.FIN()}.cheques SET CHAVE_MVTO = 0 WHERE CODIGO IN (:c)`, { c: ficamCodigos }, t);
		const saidos = d.cheques_lista.filter((c) => c.situacao !== 'D').map((c) => c.codigo);
		if (saidos.length) await b.executar(`DELETE FROM ${b.FIN()}.depos_cheques WHERE DEPOSITO = :d AND CHEQUE IN (:c)`, { d: d.codigo, c: saidos }, t);
		const ficaram = d.cheques_lista.filter((c) => c.situacao === 'D');
		await b.executar(`UPDATE ${b.FIN()}.depositos SET SITUACAO = 'A', VALOR_TOTAL = :valor WHERE CODIGO = :codigo`,
			{ valor: b.r2(ficaram.reduce((s, c) => s + c.valor, 0)), codigo: d.codigo }, t);
		return {
			antes: d, depois: await consulta.ler(d.codigo, acesso, { t }),
			efeitos: { estornados: excluidos, valor_estornado: b.r2(excluidos.reduce((s, l) => s + l.valor, 0)), cheques_retirados: saidos },
		};
	});
}

/** Excluir (tudo ou nada; só a efetuar): os cheques voltam para a carteira. Devolve os depósitos excluídos. */
async function excluir(codigos, acesso) {
	return b.emTransacao(null, async (t) => {
		const lista = [...new Set(codigos.map(n).filter((x) => x > 0))];
		if (!lista.length) throw erro(422, 'Escolha ao menos um depósito.');
		const depositos = [];
		const recusados = [];
		for (const codigo of lista) {
			const d = await consulta.ler(codigo, acesso, { t, travar: true });
			if (!d) recusados.push(`Depósito ${codigo}: não encontrado.`);
			else if (!d.acoes.excluir.pode) recusados.push(`Depósito ${d.codigo}: ${d.acoes.excluir.motivo}`);
			else depositos.push(d);
		}
		if (recusados.length) {
			throw erro(409, lista.length === 1 ? recusados[0].replace(/^Depósito [^:]+: /, '')
				: `${recusados.length} depósito(s) não podem ser excluídos, então nenhum foi excluído: ${recusados.join(' ')}`, recusados);
		}
		for (const d of depositos) {
			await soltarCheques(t, d.codigo, d.cheques_lista.map((c) => c.codigo));
			await b.executar(`DELETE FROM ${b.FIN()}.depos_cheques WHERE DEPOSITO = :d`, { d: d.codigo }, t);
			await b.executar(`DELETE FROM ${b.FIN()}.depositos WHERE CODIGO = :d`, { d: d.codigo }, t);
		}
		return depositos;
	});
}

module.exports = { novo, alterar, efetuar, estornar, excluir, conferir };
