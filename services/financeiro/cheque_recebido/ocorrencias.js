const b = require('../baixa/banco');
const conta = require('../baixa/conta');
const titulo = require('../baixa/titulo');
const caixa = require('../caixa_balcao');
const regras = require('./regras');
const consulta = require('./consulta');
const g = require('./gravacao');

/*
 * Devolução / substituição, Desfazer substituição e Trocar dos cheques recebidos (DevolucaoCheque.pas e os itens
 * F2, F11 e F10 do menu de CHEQUES.pas), cada uma numa transação. Diferenças de propósito:
 *   - o estorno do depósito sai na data informada da devolução (o desktop usava a data do dia);
 *   - o lançamento conciliado não é excluído: a devolução usa o débito de estorno (ou desconcilie antes);
 *   - o histórico dos títulos substitutos leva a conta do cheque (o desktop levava o código da conta movimento);
 *   - Desfazer substituição (no desktop "Estornar cancelamento de depósito", só para a alínea 12) vale para qualquer
 *     alínea, exclui o título substituto ainda não baixado e devolve o cheque à carteira — o depósito já estornado
 *     não volta (o desktop deixava o cheque "Depositado" sem conta e sem lançamento);
 *   - Trocar exige a permissão Alterar situação (no desktop não havia permissão).
 * Devolvem { antes, depois, efeitos } — efeitos: o que foi lançado, para o log e para a mensagem da tela.
 */

const textoBanco = (c) => `(${c.banco || ''} / ${c.agencia || ''} / ${c.conta || ''})`;

async function exigirTipo(t, codigo, para) {
	const [tp] = await b.consultar(`SELECT CODIGO AS codigo, TRIM(NOME) AS nome FROM ${b.FIN()}.tip_rece WHERE CODIGO = :c AND IFNULL(ATIVO, 'S') <> 'N'`, { c: g.inteiro(codigo) }, t);
	if (!tp) throw regras.erro(422, `Informe um tipo de pagamento/recebimento ativo para o ${para}.`);
	return tp;
}

async function exigirEmpresa(t, filial, para) {
	const e = await g.exigirEmpresa(t, filial);
	if (!e) throw regras.erro(422, `Informe a empresa do ${para}.`);
	return e;
}

async function exigirFornecedor(t, codigo) {
	const [f] = await b.consultar(`SELECT CODIGO AS codigo, COALESCE(NULLIF(TRIM(RAZAO_SOCIAL), ''), TRIM(NOME_FANTASIA)) AS nome FROM ${b.PUB()}.cad_forn WHERE CODIGO = :c`,
		{ c: g.inteiro(codigo) }, t);
	if (!f) throw regras.erro(422, 'Informe o fornecedor do pagamento substituto.');
	return f;
}

async function exigirCentro(t, codigo) {
	if (!(g.inteiro(codigo) > 0)) return { codigo: 0, nome: '' };
	const [c] = await b.consultar(`SELECT CODIGO AS codigo, TRIM(NOME) AS nome FROM ${b.PRI()}.centro_custo WHERE CODIGO = :c`, { c: g.inteiro(codigo) }, t);
	if (!c) throw regras.erro(422, `O centro de custo ${codigo} não existe.`);
	return c;
}

/** Alínea da devolução: 00 só para o cheque em carteira (e obrigatória nele); nas outras situações, uma da lista. */
function exigirAlinea(c, alinea) {
	const a = Number(alinea);
	if (c.situacao === 'C') return 0;
	if (!regras.ALINEA.has(a)) throw regras.erro(422, 'Informe a alínea da devolução.');
	return a;
}

/** Tira o cheque do depósito em que estava (VALOR_TOTAL do depósito diminui). Devolve o código do depósito ou 0. */
async function tirarDoDeposito(t, c) {
	const linhas = await b.consultar(`SELECT DEPOSITO AS deposito FROM ${b.FIN()}.depos_cheques WHERE CHEQUE = :c FOR UPDATE`, { c: c.codigo }, t);
	for (const l of linhas) {
		await b.executar(`UPDATE ${b.FIN()}.depositos SET VALOR_TOTAL = VALOR_TOTAL - :valor WHERE CODIGO = :d`, { valor: c.valor, d: l.deposito }, t);
	}
	if (linhas.length) await b.executar(`DELETE FROM ${b.FIN()}.depos_cheques WHERE CHEQUE = :c`, { c: c.codigo }, t);
	return linhas.length ? Number(linhas[0].deposito) : 0;
}

/**
 * Títulos substitutos do cheque devolvido (DevolucaoCheque.pas), em aberto e vencendo na data da devolução:
 * recebimento ao cliente do cheque (ou ao informado, quando o cheque não tem cliente) e/ou pagamento ao fornecedor
 * pago com o cheque (ou ao informado). Usado na devolução e no cancelamento do desconto do cheque.
 *   recebimento: { filial, tipo, plano, centro, cliente } | null; pagamento: { filial, tipo, plano, centro, fornecedor } | null
 * Devolve { recebimento, pagamento } com o que foi gerado (ou null).
 */
async function gerarSubstitutos(t, c, { data, recebimento: rec = null, pagamento: pag = null }, acesso) {
	const efeitos = { recebimento: null, pagamento: null };
	const historicoTitulo = (tipo) => `${tipo} gerado em substituição ao Cheque Devolvido n.º ${c.numero} ${textoBanco(c)}`;
	if (rec) {
		const cliente = await g.exigirCliente(t, c.cliente > 0 ? c.cliente : rec.cliente);
		if (!cliente) throw regras.erro(422, 'Informe o cliente do recebimento substituto.');
		const empresa = await exigirEmpresa(t, rec.filial, 'recebimento substituto');
		const tipo = await exigirTipo(t, rec.tipo, 'recebimento substituto');
		const plano = await caixa.planoValido(t, rec.plano);
		const centro = await exigirCentro(t, rec.centro);
		const id = await titulo.inserirReceber(t, {
			filial: empresa.filial, documento: c.numero, cliente: cliente.codigo, valor: c.valor, data, historico: historicoTitulo('Recebimento'),
			plano: plano.codigo, centro: centro.codigo, tipoRecebimento: tipo.codigo, vendedor: acesso.usuario,
		});
		efeitos.recebimento = { codigo: Number(id), cliente: cliente.codigo, cliente_nome: cliente.nome, valor: c.valor, vencimento: data };
	}
	if (pag) {
		const fornecedor = await exigirFornecedor(t, c.fornecedor > 0 ? c.fornecedor : pag.fornecedor);
		const empresa = await exigirEmpresa(t, pag.filial, 'pagamento substituto');
		const tipo = await exigirTipo(t, pag.tipo, 'pagamento substituto');
		const plano = await caixa.planoValido(t, pag.plano);
		const centro = await exigirCentro(t, pag.centro);
		const id = await titulo.inserirPagar(t, {
			filial: empresa.filial, documento: c.numero, fornecedor: fornecedor.codigo, valor: c.valor, data, historico: historicoTitulo('Pagamento'),
			plano: plano.codigo, centro: centro.codigo, tipoPagamento: tipo.codigo,
		});
		efeitos.pagamento = { codigo: Number(id), fornecedor: fornecedor.codigo, fornecedor_nome: fornecedor.nome, valor: c.valor, vencimento: data };
	}
	return efeitos;
}

/**
 * Devolução / substituição. Depositado: o valor sai da conta do depósito (débito de estorno com plano financeiro, ou
 * exclusão do lançamento do depósito se ainda não conciliado) e o cheque sai do depósito. Depois, conforme a escolha:
 * recebimento substituto (ct_receb em aberto, ao cliente) e/ou pagamento substituto (ct_pagar em aberto, ao
 * fornecedor pago com o cheque). Situação: Substituído com recebimento, senão Em carteira (devolvido com alínea).
 *   dados: { data, alinea, estorno: 'debitar' | 'excluir', plano_estorno,
 *            recebimento: { filial, tipo, plano, centro, cliente } | null, pagamento: { filial, tipo, plano, centro, fornecedor } | null }
 */
async function devolver(codigo, dados, acesso) {
	return b.emTransacao(null, async (t) => {
		const c = await g.exigirCheque(t, codigo, acesso);
		if (!c.acoes.devolver.pode) throw regras.erro(409, c.acoes.devolver.motivo);
		const data = b.dataValida(dados.data);
		if (!data) throw regras.erro(422, 'Informe a data da devolução.');
		const alinea = exigirAlinea(c, dados.alinea);
		const opcoes = regras.opcoesDevolucao(c, alinea);
		const rec = dados.recebimento || null;
		const pag = opcoes.pagamento ? (dados.pagamento || null) : null;
		if (opcoes.recebimento_obrigatorio && !rec) {
			throw regras.erro(422, c.situacao === 'C'
				? 'Para devolver um cheque em carteira, gere o recebimento substituto.'
				: `Com a alínea ${alinea} o cheque não pode ser reapresentado: gere o recebimento substituto.`);
		}
		const efeitos = { estorno: null, excluido: null, recebimento: null, pagamento: null, deposito: 0 };
		const sufixo = `Cód.: ${c.codigo}; Número: ${c.numero}`;

		if (opcoes.estorno && c.lancamento) {
			if (dados.estorno === 'excluir') {
				// Leitura atual com trava da linha: a conciliação gravada por outra sessão depois do início da transação vale
				const mv = await conta.ler(t, c.chave_mvto, { travar: true });
				if (mv && mv.conciliado === 'S') throw regras.erro(409, 'O lançamento do depósito deste cheque já está conciliado: use o débito de estorno ou desfaça a conciliação antes.');
				if (mv) efeitos.excluido = await conta.excluir(t, mv.id);
			} else {
				const plano = await caixa.planoValido(t, dados.plano_estorno);
				const id = await conta.lancar(t, {
					conta: c.lancamento.conta, tipo: 'D', valor: c.valor, plano: plano.codigo, centro: c.lancamento.centro, data,
					historico: `Devolução / Substituição do Cheque Recebido - ${sufixo}`,
				});
				efeitos.estorno = { lancamento: id, valor: c.valor, conta: c.lancamento.conta };
			}
		}
		if (c.situacao === 'D') efeitos.deposito = await tirarDoDeposito(t, c);

		Object.assign(efeitos, await gerarSubstitutos(t, c, { data, recebimento: rec, pagamento: pag }, acesso));
		efeitos.situacao = efeitos.recebimento ? 'S' : 'C';
		await b.executar(`UPDATE ${b.FIN()}.cheques SET RECEB_SUBST = :r, PGTO_SUBST = :p, CONTA_DEPOSITO = 0, CONTA_DESTINO = 0, DATA_BAIXA = '0000-00-00',
				DATA_ULT_DEVOL = :data, CHAVE_MVTO = 0, SITUACAO = :situacao, ALINEA = :alinea WHERE CODIGO = :codigo`, {
			r: efeitos.recebimento ? efeitos.recebimento.codigo : c.receb_subst, p: efeitos.pagamento ? efeitos.pagamento.codigo : c.pgto_subst,
			data, situacao: efeitos.situacao, alinea, codigo: c.codigo,
		}, t);
		return { antes: c, depois: await consulta.ler(c.codigo, acesso, { t }), efeitos };
	});
}

/**
 * Desfazer substituição: exclui o recebimento e o pagamento substitutos (recusa se algum já foi baixado) e o cheque
 * volta para a carteira, com a alínea da devolução. Para depositar de novo, faça um novo depósito.
 */
async function desfazer(codigo, dados, acesso) {
	return b.emTransacao(null, async (t) => {
		const c = await g.exigirCheque(t, codigo, acesso);
		if (!c.acoes.desfazer.pode) throw regras.erro(409, c.acoes.desfazer.motivo);
		const efeitos = { recebimento_excluido: null, pagamento_excluido: null };
		const rec = c.recebimento_substituto;
		const pag = c.pagamento_substituto;
		if (rec && !rec.excluido && rec.baixado) throw regras.erro(409, `O recebimento substituto ${rec.codigo} (documento ${rec.documento}) já foi baixado: estorne a baixa antes de desfazer a substituição.`);
		if (pag && !pag.excluido && pag.baixado) throw regras.erro(409, `O pagamento substituto ${pag.codigo} (documento ${pag.documento}) já foi baixado: estorne a baixa antes de desfazer a substituição.`);
		if (rec && !rec.excluido) { await titulo.excluirReceberGerado(t, rec.codigo); efeitos.recebimento_excluido = rec; }
		if (pag && !pag.excluido) {
			// Leituras atuais (LOCK IN SHARE MODE): baixa gravada por outra sessão depois do início da transação vale
			const [v1] = await b.consultar(`SELECT COUNT(*) AS qtd FROM ${b.FIN()}.contas_mvtos WHERE PAGAR_RECEB = 'P' AND CT_PAGAR_RECEB = :c LOCK IN SHARE MODE`, { c: pag.codigo }, t);
			const [v2] = await b.consultar(`SELECT COUNT(*) AS qtd FROM ${b.FIN()}.caixas_mvtos WHERE PAGAR_RECEB = 'P' AND CT_PAGAR_RECEB = :c LOCK IN SHARE MODE`, { c: pag.codigo }, t);
			if (Number(v1 && v1.qtd) + Number(v2 && v2.qtd) > 0) throw regras.erro(409, `O pagamento substituto ${pag.codigo} tem baixa ligada: estorne a baixa antes de desfazer a substituição.`);
			await titulo.excluirPagarGerado(t, pag.codigo);
			efeitos.pagamento_excluido = pag;
		}
		await b.executar(`UPDATE ${b.FIN()}.cheques SET RECEB_SUBST = 0, PGTO_SUBST = 0, SITUACAO = 'C' WHERE CODIGO = :codigo`, { codigo: c.codigo }, t);
		return { antes: c, depois: await consulta.ler(c.codigo, acesso, { t }), efeitos };
	});
}

/**
 * Trocar: o cheque que está no caixa aberto do usuário é trocado por dinheiro do caixa (saída em dinheiro na sessão);
 * o cheque continua no caixa. Recusa sem saldo em dinheiro suficiente.
 */
async function trocar(codigo, dados, acesso) {
	return b.emTransacao(null, async (t) => {
		const c = await g.exigirCheque(t, codigo, acesso);
		if (!c.acoes.trocar.pode) throw regras.erro(409, c.acoes.trocar.motivo);
		const sessao = await caixa.abertaDoUsuario(t, acesso.usuario, { travar: true });
		if (!sessao || sessao.id !== c.cod_caixa) throw regras.erro(409, 'O cheque precisa estar no seu caixa aberto para ser trocado.');
		const saldos = await caixa.saldosDaSessao(t, sessao.id);
		const dinheiro = b.r2(saldos && saldos.dinheiro);
		if (dinheiro < c.valor) throw regras.erro(409, `Saldo em dinheiro do caixa insuficiente para a troca (R$ ${b.moeda(dinheiro)} no caixa, cheque de R$ ${b.moeda(c.valor)}).`);
		const id = await caixa.lancar(t, {
			sessao: sessao.id, tipo: 'D', especie: 'D', valor: c.valor,
			historico: `Troca do cheque Cód.: ${c.codigo} - Número: ${c.numero} - Emitente: ${c.emitente}`,
		});
		await caixa.gravarSaldos(t, sessao.id);
		await b.executar(`UPDATE ${b.FIN()}.cheques SET COD_TROCA = :id WHERE CODIGO = :codigo AND SITUACAO = 'X'`, { id, codigo: c.codigo }, t);
		return { antes: c, depois: await consulta.ler(c.codigo, acesso, { t }), efeitos: { troca: { lancamento: id, valor: c.valor, sessao: sessao.id } } };
	});
}

module.exports = { devolver, desfazer, trocar, gerarSubstitutos, exigirTipo, exigirEmpresa, exigirFornecedor, exigirCentro };
