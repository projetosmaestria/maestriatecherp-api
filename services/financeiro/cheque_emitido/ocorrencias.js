const b = require('../baixa/banco');
const conta = require('../baixa/conta');
const titulo = require('../baixa/titulo');
const credito = require('../baixa/credito');
const caixa = require('../caixa_balcao');
const regras = require('./regras');
const consulta = require('./consulta');
const g = require('./gravacao');

/*
 * Descontar, Devolução e Reapresentação dos cheques emitidos (DescontoCheque.pas, DevolucaoChequesEmit.pas e
 * ReapresentacaoChequesEmit.pas do desktop), cada uma numa transação. Diferenças de propósito:
 *   - os lançamentos saem na data informada da devolução/reapresentação (o desktop usava a data do dia);
 *   - a tarifa só é lançada quando o cheque tem conta e exige plano financeiro;
 *   - o desconto liga o débito da conta de origem ao cheque (CHAVE_MVTO), e a reapresentação compensada liga o novo
 *     débito: a conciliação do extrato passa a reconhecer o cheque nesses lançamentos (o desktop deixava sem ligação);
 *   - "excluir o lançamento" na devolução é recusado quando o lançamento é dividido com outro cheque.
 * Devolvem { antes, depois, efeitos } — efeitos: o que foi lançado, para o log e para a mensagem da tela.
 */

const textoBanco = (c) => `(${c.banco || ''} / ${c.agencia || ''} / ${c.conta_corrente || ''})`;

async function exigirTipoPagamento(t, codigo) {
	const [tp] = await b.consultar(`SELECT CODIGO AS codigo, TRIM(NOME) AS nome FROM ${b.FIN()}.tip_rece WHERE CODIGO = :c AND IFNULL(ATIVO, 'S') <> 'N'`, { c: g.inteiro(codigo) }, t);
	if (!tp) throw regras.erro(422, 'Informe um tipo de pagamento ativo para o pagamento substituto.');
	return tp;
}

async function exigirEmpresa(t, filial) {
	const [e] = await b.consultar(`SELECT FILIAL AS filial, COALESCE(NULLIF(TRIM(NOME_FANTASIA), ''), TRIM(NOME_REDUZ)) AS nome FROM ${b.PRI()}.empresas WHERE FILIAL = :f`, { f: g.inteiro(filial) }, t);
	if (!e) throw regras.erro(422, 'Informe a empresa do pagamento substituto.');
	return e;
}

async function exigirCliente(t, codigo) {
	const [cl] = await b.consultar(`SELECT CODIGO AS codigo, TRIM(NOME) AS nome FROM ${b.PUB()}.cad_clie WHERE CODIGO = :c`, { c: g.inteiro(codigo) }, t);
	if (!cl) throw regras.erro(422, 'Informe o cliente que recebe o crédito.');
	return cl;
}

function exigirAlinea(alinea) {
	const a = g.inteiro(alinea);
	if (!regras.ALINEA.has(a)) throw regras.erro(422, 'Informe a alínea da devolução.');
	return a;
}

/**
 * Tarifa, crédito ao cliente e pagamento substituto de uma devolução (os mesmos na Devolução e na nova devolução da
 * Reapresentação). Confere as opções pela origem do cheque e pela alínea antes de gravar qualquer coisa.
 */
async function lancarSubstitutos(t, c, { data, alinea, tarifa, pagamento, credito: cred }) {
	const opcoes = regras.opcoesDevolucao(c, alinea);
	if (pagamento && !opcoes.pagamento) throw regras.erro(422, 'Este cheque foi dado como troco numa baixa de recebimento: a devolução gera crédito ao cliente, não pagamento.');
	if (cred && !opcoes.credito) throw regras.erro(422, 'Este cheque pagou contas a pagar: a devolução gera um pagamento substituto, não crédito ao cliente.');
	if (opcoes.pagamento_obrigatorio && !pagamento) throw regras.erro(422, `Com a alínea ${alinea} o cheque não pode mais ser reapresentado: gere o pagamento substituto ao fornecedor.`);
	if (opcoes.credito_obrigatorio && !cred) throw regras.erro(422, `Com a alínea ${alinea} o cheque não pode mais ser reapresentado: gere o crédito ao cliente.`);

	const efeitos = { tarifa: null, credito: null, pagamento: null };
	const sufixo = `Cód.: ${c.codigo}; Número: ${c.numero}`;
	if (tarifa) {
		const valor = g.valorDe(tarifa.valor);
		if (!(valor > 0)) throw regras.erro(422, 'Informe o valor da tarifa de devolução.');
		if (!(c.conta > 0)) throw regras.erro(422, 'O cheque não tem conta: não há onde lançar a tarifa.');
		const plano = await caixa.planoValido(t, tarifa.plano);
		const centro = await g.exigirCentro(t, tarifa.centro);
		const id = await conta.lancar(t, { conta: c.conta, tipo: 'D', valor, plano: plano.codigo, centro: centro.codigo, data, historico: `Tarifa referente a devolução do Cheque Emitido - ${sufixo}` });
		efeitos.tarifa = { lancamento: id, valor };
	}
	if (cred) {
		const cliente = await exigirCliente(t, c.cliente > 0 ? c.cliente : cred.cliente);
		const historico = `Crédito gerado em substituição ao Cheque Devolvido n.º ${c.numero} ${textoBanco(c)}`;
		const id = await credito.lancar(t, { cliente: cliente.codigo, valor: c.valor, data, historico, tipo: 'C' });
		efeitos.credito = { codigo: id, cliente: cliente.codigo, cliente_nome: cliente.nome, valor: c.valor };
	}
	if (pagamento) {
		const fornecedor = await g.exigirFornecedor(t, c.fornecedor > 0 ? c.fornecedor : pagamento.fornecedor);
		const empresa = await exigirEmpresa(t, pagamento.filial || c.filial);
		const tipo = await exigirTipoPagamento(t, pagamento.tipo);
		const plano = await caixa.planoValido(t, pagamento.plano);
		const centro = await g.exigirCentro(t, pagamento.centro);
		const codigo = await titulo.inserirPagar(t, {
			filial: empresa.filial, documento: c.numero, fornecedor: fornecedor.codigo, valor: c.valor, data, plano: plano.codigo, centro: centro.codigo,
			tipoPagamento: tipo.codigo, historico: `Pagamento gerado em substituição ao Cheque Devolvido n.º ${c.numero} ${textoBanco(c)}`,
		});
		efeitos.pagamento = { codigo: Number(codigo), fornecedor: fornecedor.codigo, fornecedor_nome: fornecedor.nome, valor: c.valor, vencimento: data };
	}
	efeitos.situacao = efeitos.pagamento || efeitos.credito ? 'S' : 'R';
	return efeitos;
}

/**
 * Devolução: o débito do cheque volta para a conta (lançamento de estorno, com plano) ou o lançamento original é
 * excluído; depois tarifa, crédito e pagamento substituto. Situação: Substituído (com pagamento/crédito) ou Devolvido.
 */
async function devolver(codigo, dados, acesso) {
	return b.emTransacao(null, async (t) => {
		const c = await g.exigirCheque(t, codigo, acesso);
		if (!c.acoes.devolver.pode) throw regras.erro(409, c.acoes.devolver.motivo);
		const data = b.dataValida(dados.data);
		if (!data) throw regras.erro(422, 'Informe a data da devolução.');
		const alinea = exigirAlinea(dados.alinea);
		const forma = dados.lancamento === 'excluir' ? 'excluir' : 'estornar';
		const efeitos = { estorno: null, excluido: null };
		if (c.conta > 0) {
			if (forma === 'estornar') {
				const plano = await caixa.planoValido(t, dados.plano);
				const centro = c.lancamento ? c.lancamento.centro : Number(c.centro_cheque) || 0;
				const id = await conta.lancar(t, {
					conta: c.conta, tipo: 'C', valor: c.valor, plano: plano.codigo, centro, data, historico: `Devolução do Cheque Emitido - Cód.: ${c.codigo}; Número: ${c.numero}`,
				});
				efeitos.estorno = { lancamento: id, valor: c.valor };
			} else {
				if (!c.lancamento) throw regras.erro(422, 'Este cheque não tem lançamento de conta para excluir: use o lançamento de estorno.');
				if (c.mvto_compartilhado > 0) throw regras.erro(409, 'O lançamento de conta deste cheque é dividido com outro cheque: use o lançamento de estorno.');
				efeitos.excluido = await g.excluirLancamento(t, c.chave_mvto);
			}
		}
		Object.assign(efeitos, await lancarSubstitutos(t, c, { data, alinea, tarifa: dados.tarifa, pagamento: dados.pagamento, credito: dados.credito }));
		await b.executar(`UPDATE ${b.FIN()}.che_emit SET SITUACAO = :situacao, MVTO_PAGAR = :pagar, ALINEA = :alinea, DATA_ULT_DEVOL = :data,
			CHAVE_MVTO = IF(:excluido, 0, CHAVE_MVTO) WHERE CODIGO = :codigo`,
		{ situacao: efeitos.situacao, pagar: efeitos.pagamento ? efeitos.pagamento.codigo : 0, alinea, data, excluido: efeitos.excluido ? 1 : 0, codigo: c.codigo }, t);
		return { antes: c, depois: await consulta.ler(c.codigo, acesso, { t }), efeitos };
	});
}

/**
 * Reapresentação de cheque devolvido: "compensar" debita de novo na conta e baixa o cheque; "devolver" registra nova
 * devolução (alínea, tarifa, crédito ou pagamento substituto), sem mexer no débito.
 */
async function reapresentar(codigo, dados, acesso) {
	return b.emTransacao(null, async (t) => {
		const c = await g.exigirCheque(t, codigo, acesso);
		if (!c.acoes.reapresentar.pode) throw regras.erro(409, c.acoes.reapresentar.motivo);
		const data = b.dataValida(dados.data) || b.agora().data;
		if (dados.acao === 'compensar') {
			if (!(c.conta > 0)) throw regras.erro(422, 'O cheque não tem conta para lançar a compensação.');
			const plano = await caixa.planoValido(t, dados.plano);
			const centro = await g.exigirCentro(t, dados.centro ?? (c.lancamento ? c.lancamento.centro : 0));
			const id = await conta.lancar(t, {
				conta: c.conta, tipo: 'D', valor: c.valor, plano: plano.codigo, centro: centro.codigo, data, historico: `Reapresentação do Cheque Emitido - Cód.: ${c.codigo}; Número: ${c.numero}`,
			});
			await b.executar(`UPDATE ${b.FIN()}.che_emit SET SITUACAO = 'B', DATA_BAIXA = :data, CHAVE_MVTO = :mv WHERE CODIGO = :codigo`, { data, mv: id, codigo: c.codigo }, t);
			return { antes: c, depois: await consulta.ler(c.codigo, acesso, { t }), efeitos: { compensacao: { lancamento: id, valor: c.valor } } };
		}
		if (dados.acao !== 'devolver') throw regras.erro(422, 'Escolha se o cheque foi compensado ou devolvido de novo.');
		const alinea = exigirAlinea(dados.alinea);
		const efeitos = await lancarSubstitutos(t, c, { data, alinea, tarifa: dados.tarifa, pagamento: dados.pagamento, credito: dados.credito });
		await b.executar(`UPDATE ${b.FIN()}.che_emit SET SITUACAO = :situacao, MVTO_PAGAR = :pagar, ALINEA = :alinea, DATA_ULT_DEVOL = :data WHERE CODIGO = :codigo`,
			{ situacao: efeitos.situacao, pagar: efeitos.pagamento ? efeitos.pagamento.codigo : 0, alinea, data, codigo: c.codigo }, t);
		return { antes: c, depois: await consulta.ler(c.codigo, acesso, { t }), efeitos };
	});
}

/**
 * Desconto (saque) de uma folha em branco: o valor sai da conta do cheque e entra na conta de destino (plano do
 * parâmetro TRANSFERENCIAS) ou no caixa aberto da conta caixa (em dinheiro). O cheque fica Descontado com o valor.
 */
async function descontar(codigo, dados, acesso) {
	return b.emTransacao(null, async (t) => {
		const c = await g.exigirCheque(t, codigo, acesso);
		if (!c.acoes.descontar.pode) throw regras.erro(409, c.acoes.descontar.motivo);
		const destino = await consulta.conta(dados.conta, acesso, { caixa: true, t });
		if (!destino) throw regras.erro(422, 'Informe a conta de destino do desconto (ativa e liberada para você).');
		if (destino.codigo === c.conta) throw regras.erro(422, 'A conta de destino deve ser diferente da conta do cheque.');
		const valor = g.valorDe(dados.valor);
		if (!(valor > 0)) throw regras.erro(422, 'Informe o valor do cheque.');
		const centro = await g.exigirCentro(t, dados.centro);
		const hoje = b.agora().data;
		const historico = String(dados.historico || '').trim() || `Desconto Cta.Origem: ${c.conta}, Cta.Destino: ${destino.codigo}`;
		const texto = `Desconto do cheque: Cód. ${c.codigo} - Núm.: ${c.numero}`;
		const efeitos = { destino: { codigo: destino.codigo, nome: destino.nome, tipo: destino.tipo } };
		let plano = 0;
		if (destino.tipo === 'C') {
			const [sessao] = await b.consultar(`SELECT CODIGO AS id FROM ${b.FIN()}.mov_caixa WHERE COD_CX = :caixa AND STATUS = 'A' ORDER BY CODIGO DESC LIMIT 1 FOR UPDATE`, { caixa: destino.codigo }, t);
			if (!sessao) throw regras.erro(409, 'Não é possível descontar um cheque num caixa que não esteja aberto.');
			efeitos.caixa = { sessao: sessao.id, lancamento: await caixa.lancar(t, { sessao: sessao.id, tipo: 'C', especie: 'D', valor, historico: `Entrada - Desconto de cheque - Valor: ${b.moeda(valor)}` }) };
			await caixa.gravarSaldos(t, sessao.id);
		} else {
			plano = await caixa.planoPadraoTransferencias(t);
			efeitos.entrada = { lancamento: await conta.lancar(t, { conta: destino.codigo, tipo: 'C', valor, plano, centro: centro.codigo, data: hoje, historico: texto }) };
		}
		const saida = await conta.lancar(t, { conta: c.conta, tipo: 'D', valor, plano, centro: centro.codigo, data: hoje, historico: texto });
		efeitos.saida = { lancamento: saida, valor };
		await b.executar(`UPDATE ${b.FIN()}.che_emit SET CONTA_DESCONTO = :destino, SITUACAO = 'D', DATA_DESCONTO = :hoje, VALOR = :valor,
			HISTORICO = CONVERT(:historico USING latin1), DATA_CADASTRO = :hoje, CHAVE_MVTO = :saida, LIG_ID_CENTROCUSTO = :centro WHERE CODIGO = :codigo`,
		{ destino: destino.codigo, hoje, valor, historico, saida, centro: centro.codigo, codigo: c.codigo }, t);
		return { antes: c, depois: await consulta.ler(c.codigo, acesso, { t }), efeitos };
	});
}

module.exports = { devolver, reapresentar, descontar, lancarSubstitutos };
