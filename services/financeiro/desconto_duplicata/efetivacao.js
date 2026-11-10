const b = require('../baixa/banco');
const baixa = require('../baixa');
const { ErroDesconto, T, texto, n, SEM_DATA, COM_DATA } = require('./comum');
const gravacao = require('./gravacao');

/*
 * Efetuar e estornar o desconto (btnEfetuarClick / EstornarSelec de DescDuplicatas.pas) e, no contas a receber, cancelar
 * o desconto de um título (CancelarDescDuplicata.pas) e estornar o cancelamento (ppEstornarClick de u_consultaReceber.pas).
 * Os lançamentos de conta e os pagamentos gerados passam pelo serviço de baixa (baixa.conta e baixa.gerarPagamentoBaixado),
 * na transação de cada operação e com o código da baixa reservado pela trava.
 *
 * Efetuar: um crédito na conta do banco por título (valor do título, plano do dinheiro, centro das duplicatas), guardado em
 *   sai_duplic.MOVIMENTO; um título a pagar já pago (e não conciliado) em nome do fornecedor para os juros (soma dos juros
 *   dos títulos), o IOF, o contrato e o documento, debitados na mesma conta, com o tipo de pagamento padrão do desconto
 *   da empresa (empresas.REC_PADRAO_DESC); o desconto fica D com a data da efetivação.
 * Estornar: desfaz os créditos e os pagamentos gerados (com os saldos da conta) e o desconto volta a A. Recusa quando
 *   algum título teve o desconto cancelado.
 * Diferenças em relação ao desktop (correções): tudo numa transação; o estorno recusa (409) lançamento já conciliado em vez
 *   de apagá-lo (desconcilie antes), e os saldos da conta são desfeitos pelo valor de cada lançamento (o desktop acertava
 *   o saldo do sistema com o valor conciliado e usava o código do desconto como conta nos pagamentos); o rateio dos
 *   lançamentos sai junto. O estorno do cancelamento exclui o pagamento dos juros do cancelamento (o desktop lançava um
 *   crédito e deixava o pagamento pago).
 */

const hoje = () => b.agora().data;

async function lerDesconto(t, codigo) {
	const [d] = await b.consultar(`SELECT CODIGO AS codigo, SITUACAO AS situacao, FILIAL AS filial, CONTA AS conta, CONTA_ENTRADA AS plano_dinheiro,
			CONTA_JUROS AS plano_juros, CONTA_IOF AS plano_iof, CONTA_CONTRATO AS plano_contrato, CONTA_DOCUMENTO AS plano_documento,
			CENTRO_JUROS AS centro_juros, CENTRO_IOF AS centro_iof, IFNULL(LIG_ID_CENTROCUSTO, 0) AS centro, FORNECEDOR AS fornecedor,
			TRIM(HISTORICO) AS historico, VALOR_IOF AS iof, VALOR_CONTRATO AS contrato, VALOR_DOCUMENTO AS documento, VALOR_DINHEIRO AS dinheiro,
			PGTO_JUROS AS pgto_juros, PGTO_IOF AS pgto_iof, PGTO_CONTRATO AS pgto_contrato, PGTO_DOCUMENTO AS pgto_documento,
			DATE_FORMAT(DATA_DESCONTO, '%Y-%m-%d') AS data_desconto, DATE_FORMAT(DATA_CADASTRO, '%Y-%m-%d') AS data_cadastro
		FROM ${T.desconto()} WHERE CODIGO = :codigo FOR UPDATE`, { codigo: n(codigo) }, t);
	if (!d) throw new ErroDesconto(404, `Desconto de duplicatas ${codigo} não encontrado.`);
	return { ...d, historico: texto(d.historico) };
}

async function tipoPagamento(t, filial) {
	const [e] = await b.consultar(`SELECT IFNULL(REC_PADRAO_DESC, 0) AS tipo FROM ${b.PRI()}.empresas WHERE FILIAL = :f`, { f: n(filial) }, t).catch(() => [null]);
	return n(e && e.tipo);
}

/** Efetua o desconto aberto. Devolve { codigo, lancamentos, pagamentos, logs }. */
async function efetuar(codigo) {
	return b.comTravaCodBaixa(() => b.emTransacao(null, async (t) => {
		const d = await lerDesconto(t, codigo);
		if (d.situacao === 'D') throw new ErroDesconto(409, 'Não é possível efetuar um desconto já efetuado.');
		const titulos = await b.consultar(`SELECT S.COD_DUPLIC AS codigo, S.VALOR_JUROS AS juros, TRIM(R.DOCUMENTO) AS documento, R.VALOR AS valor,
				IFNULL(R.VALOR_PAGO, 0) AS valor_pago, IFNULL(R.AGRUP_DESTINO, 0) AS agrup_destino
			FROM ${T.titulos()} S LEFT JOIN ${b.FIN()}.ct_receb R ON R.CODIGO = S.COD_DUPLIC WHERE S.COD_DESC = :codigo ORDER BY S.CODIGO FOR UPDATE`, { codigo: d.codigo }, t);
		if (!titulos.length) throw new ErroDesconto(409, 'O desconto não tem títulos.');
		const impedem = titulos.filter((x) => x.documento === null || b.r2(x.valor_pago) > 0 || n(x.agrup_destino) > 0)
			.map((x) => (x.documento === null ? `título ${x.codigo} excluído` : `título ${x.codigo} (${texto(x.documento)}) ${b.r2(x.valor_pago) > 0 ? 'já baixado' : 'agrupado'}`));
		if (impedem.length) throw new ErroDesconto(409, `O desconto não pode ser efetuado: ${impedem.join('; ')}. Altere o desconto e tire esses títulos.`, { impedem });
		const [c] = await b.consultar(`SELECT TIPO_CONTA AS tipo FROM ${b.FIN()}.ct_mvto WHERE CODIGO = :c`, { c: d.conta }, t);
		if (!c) throw new ErroDesconto(409, `A conta ${d.conta} do desconto não existe mais. Altere o desconto.`);
		if (String(c.tipo).toUpperCase() === 'C') throw new ErroDesconto(409, 'A conta do desconto é do tipo caixa. Altere o desconto.');
		const dia = hoje();
		const logs = [];
		const lancamentos = [];
		let jurosTotal = 0;
		for (const x of titulos) {
			jurosTotal = b.r2(jurosTotal + b.r2(x.juros));
			const mv = await baixa.conta.lancar(t, {
				conta: d.conta, tipo: 'C', valor: x.valor, plano: d.plano_dinheiro, centro: d.centro, data: dia,
				historico: `Desconto da Duplicata - Documento: ${texto(x.documento)} (${d.historico})`,
			});
			await b.executar(`UPDATE ${T.titulos()} SET MOVIMENTO = :mv WHERE COD_DESC = :desc AND COD_DUPLIC = :dupl`, { mv, desc: d.codigo, dupl: x.codigo }, t);
			lancamentos.push(mv);
		}
		const tipo = await tipoPagamento(t, d.filial);
		const pagar = (valor, plano, centro) => baixa.gerarPagamentoBaixado(t, logs, {
			data: dia, centro, valor, plano, filial: d.filial, fornecedor: d.fornecedor, conta: d.conta, tipoPagamento: tipo,
			documento: String(d.codigo), historico: d.historico, conciliar: false,
		});
		const pg = { juros: 0, iof: 0, contrato: 0, documento: 0 };
		if (jurosTotal > 0) pg.juros = await pagar(jurosTotal, d.plano_juros, d.centro_juros);
		if (b.r2(d.iof) > 0) pg.iof = await pagar(b.r2(d.iof), d.plano_iof, d.centro_iof);
		if (b.r2(d.contrato) > 0) pg.contrato = await pagar(b.r2(d.contrato), d.plano_contrato, 0);
		if (b.r2(d.documento) > 0) pg.documento = await pagar(b.r2(d.documento), d.plano_documento, 0);
		await b.executar(`UPDATE ${T.desconto()} SET DATA_EFETIVACAO = :dia, SITUACAO = 'D', PGTO_JUROS = :j, PGTO_IOF = :i, PGTO_CONTRATO = :c, PGTO_DOCUMENTO = :d
			WHERE CODIGO = :codigo`, { dia, j: pg.juros, i: pg.iof, c: pg.contrato, d: pg.documento, codigo: d.codigo }, t);
		logs.push(['5', `EFETUAÇÃO DO DESCONTO DE DUPLICATAS - Cód.: ${d.codigo}`]);
		return { codigo: d.codigo, lancamentos, pagamentos: pg, juros: jurosTotal, logs };
	}));
}

/** Lançamento de conta conciliado (o estorno recusa: desconcilie antes). */
async function conciliado(t, id) {
	const mv = await baixa.conta.ler(t, id);
	return mv && mv.conciliado === 'S' ? mv : null;
}

/** Estorna o desconto efetuado (na transação de quem chama, dentro da trava). Devolve as linhas de log. */
async function estornarNaTransacao(t, codigo) {
	const d = await lerDesconto(t, codigo);
	if (d.situacao !== 'D') throw new ErroDesconto(409, 'Não é possível estornar um desconto não efetuado.');
	const [canc] = await b.consultar(`SELECT COUNT(*) AS qtd FROM ${T.titulos()} WHERE COD_DESC = :c AND ${COM_DATA('DATA_CANCEL')}`, { c: d.codigo }, t);
	if (n(canc.qtd) > 0) {
		throw new ErroDesconto(409, 'Não é possível estornar um desconto que tem títulos com o desconto cancelado. Estorne o cancelamento desses títulos no contas a receber antes.');
	}
	const titulos = await b.consultar(`SELECT S.CODIGO AS id, S.COD_DUPLIC AS codigo, S.MOVIMENTO AS movimento, TRIM(R.DOCUMENTO) AS documento, R.VALOR AS valor
		FROM ${T.titulos()} S LEFT JOIN ${b.FIN()}.ct_receb R ON R.CODIGO = S.COD_DUPLIC WHERE S.COD_DESC = :c FOR UPDATE`, { c: d.codigo }, t);
	// Conferências antes de mexer: nenhum lançamento conciliado (créditos e débitos dos pagamentos)
	const bloqueios = [];
	for (const x of titulos) if (n(x.movimento) > 0 && (await conciliado(t, x.movimento))) bloqueios.push(`crédito do título ${texto(x.documento) || x.codigo}`);
	const pagamentos = [['pgto_juros', 'juros'], ['pgto_iof', 'IOF'], ['pgto_contrato', 'contrato'], ['pgto_documento', 'documento']].filter(([c]) => n(d[c]) > 0);
	for (const [campo, rotulo] of pagamentos) {
		for (const v of await baixa.titulo.vinculosConta(t, 'P', n(d[campo]))) if (await conciliado(t, v.lancamento)) bloqueios.push(`pagamento do ${rotulo}`);
	}
	if (bloqueios.length) {
		throw new ErroDesconto(409, `Não é possível estornar: há lançamento(s) já conciliado(s) na conta (${bloqueios.join('; ')}). Desconcilie na conciliação bancária antes.`, { impedem: bloqueios });
	}
	const logs = [];
	for (const [campo] of pagamentos) await baixa.excluirPagamentoGerado(t, n(d[campo]));
	for (const x of titulos) {
		if (n(x.movimento) > 0) {
			await baixa.conta.excluir(t, n(x.movimento));
		} else if (x.valor !== null) {
			// Título sem o lançamento guardado (desconto antigo): débito de estorno, como o desktop
			await baixa.conta.lancar(t, {
				conta: d.conta, tipo: 'D', valor: x.valor, plano: d.plano_dinheiro, centro: d.centro, data: hoje(),
				historico: `Estorno do Desconto da Duplicata - Documento: ${texto(x.documento)} (${d.historico})`,
			});
		}
	}
	await b.executar(`UPDATE ${T.titulos()} SET MOVIMENTO = 0 WHERE COD_DESC = :c`, { c: d.codigo }, t);
	await b.executar(`UPDATE ${T.desconto()} SET DATA_EFETIVACAO = '0000-00-00', SITUACAO = 'A', PGTO_JUROS = 0, PGTO_IOF = 0, PGTO_CONTRATO = 0, PGTO_DOCUMENTO = 0
		WHERE CODIGO = :c`, { c: d.codigo }, t);
	logs.push(['5', `ESTORNO DE DESCONTO DE DUPLICATAS - Cód.: ${d.codigo}; Fornecedor: ${d.fornecedor}; Valor em dinheiro: ${b.moeda(d.dinheiro)}; Data de cadastro: ${b.dataBr(d.data_cadastro)}; Data de desconto: ${b.dataBr(d.data_desconto)}`]);
	return logs;
}

const estornar = (codigo) => b.comTravaCodBaixa(() => b.emTransacao(null, (t) => estornarNaTransacao(t, codigo)));

/** Exclui descontos (tudo ou nada): os efetuados são estornados antes, na mesma transação. Devolve os logs. */
async function excluir(codigos) {
	const lista = [...new Set((Array.isArray(codigos) ? codigos : String(codigos || '').split(',')).map((x) => parseInt(x, 10)).filter((x) => x > 0))];
	if (!lista.length) throw new ErroDesconto(422, 'Escolha ao menos um desconto.');
	return b.comTravaCodBaixa(() => b.emTransacao(null, async (t) => {
		const logs = [];
		for (const codigo of lista) {
			const d = await lerDesconto(t, codigo);
			if (d.situacao === 'D') {
				try {
					logs.push(...(await estornarNaTransacao(t, codigo)));
				} catch (erro) {
					if (erro instanceof ErroDesconto && lista.length > 1) throw new ErroDesconto(erro.status, `Nenhum desconto foi excluído. Desconto ${codigo}: ${erro.message}`, erro.detalhes);
					throw erro;
				}
			}
			logs.push(['3', await gravacao.excluirAberto(t, codigo)]);
		}
		return { excluidos: lista, logs };
	}));
}

// ------------------------------------------------------------------ título no contas a receber

/** Desconto ativo (não cancelado) do título, com os dados para o cancelamento. */
async function descontoDoTitulo(codigoTitulo, t = null, { cancelado = false } = {}) {
	const [r] = await b.consultar(`SELECT S.CODIGO AS id, S.COD_DESC AS desconto, DATE_FORMAT(S.DATA_CANCEL, '%Y-%m-%d') AS data_cancel, D.SITUACAO AS situacao,
			D.CONTA AS conta, D.CONTA_ENTRADA AS plano_dinheiro, D.CONTA_JUROS AS plano_juros, IFNULL(D.LIG_ID_CENTROCUSTO, 0) AS centro, D.FILIAL AS filial,
			D.FORNECEDOR AS fornecedor, DATE_FORMAT(D.DATA_DESCONTO, '%Y-%m-%d') AS data_desconto, DATE_FORMAT(D.DATA_EFETIVACAO, '%Y-%m-%d') AS data_efetivacao,
			TRIM(M.NOME) AS conta_nome, TRIM(M.AGENCIA) AS agencia, TRIM(M.CONTA) AS numero
		FROM ${T.titulos()} S JOIN ${T.desconto()} D ON D.CODIGO = S.COD_DESC LEFT JOIN ${b.FIN()}.ct_mvto M ON M.CODIGO = D.CONTA
		WHERE S.COD_DUPLIC = :c AND ${cancelado ? COM_DATA('S.DATA_CANCEL') : SEM_DATA('S.DATA_CANCEL')}
		ORDER BY S.CODIGO DESC LIMIT 1 ${t ? 'FOR UPDATE' : ''}`, { c: n(codigoTitulo) }, t);
	return r ? { ...r, conta_nome: texto(r.conta_nome), agencia: texto(r.agencia), numero: texto(r.numero) } : null;
}

async function lerTitulo(t, codigo) {
	const [r] = await b.consultar(`SELECT CODIGO AS codigo, TRIM(DOCUMENTO) AS documento, VALOR AS valor, IFNULL(VALOR_PAGO, 0) AS valor_pago,
			DATE_FORMAT(DATA_PGTO, '%Y-%m-%d') AS data_pagamento, IFNULL(CONTA_DESCONTO, 0) AS conta_desconto, IFNULL(COD_DESC_JUROS, 0) AS cod_desc_juros, FILIAL AS filial
		FROM ${b.FIN()}.ct_receb WHERE CODIGO = :c ${t ? 'FOR UPDATE' : ''}`, { c: n(codigo) }, t);
	return r ? { ...r, documento: texto(r.documento), baixado: b.r2(r.valor_pago) > 0 || !!b.dataValida(r.data_pagamento) } : null;
}

/** O que a tela do cancelamento precisa (ppCancelarClick + LocalizaDesconto). Lança 409 quando não pode cancelar. */
async function previaCancelamento(codigoTitulo) {
	const tit = await lerTitulo(null, codigoTitulo);
	if (!tit) throw new ErroDesconto(404, `Título ${codigoTitulo} não encontrado.`);
	if (!(n(tit.conta_desconto) > 0)) throw new ErroDesconto(409, 'Este título não está descontado.');
	if (tit.baixado) throw new ErroDesconto(409, 'Não é possível cancelar o desconto de um título baixado. Estorne a baixa antes.');
	const desc = await descontoDoTitulo(codigoTitulo);
	if (desc && desc.situacao !== 'D') {
		throw new ErroDesconto(409, `Este título faz parte de um desconto ainda não efetuado: para cancelar o desconto dele, basta tirá-lo do desconto ${desc.desconto}.`);
	}
	const historico = `Cancelamento do desconto da duplicata ${tit.documento}; Data: ${b.dataBr(hoje())}; Desconto: ${desc ? desc.desconto : 0}; Conta: ${desc ? `${desc.conta} / ${desc.conta_nome} (${desc.agencia}/${desc.numero})` : ''}`;
	return { titulo: tit, desconto: desc, historico };
}

/**
 * Cancela o desconto do título (o banco devolveu o título): débito do valor na conta, juros cobrados pelo banco como
 * título a pagar já pago (ou débito, sem desconto), título volta a não descontado com o histórico acrescentado e
 * sai_duplic.DATA_CANCEL. dados: { conta, plano, plano_juros, centro, juros, historico }.
 */
async function cancelarTitulo(codigoTitulo, dados = {}) {
	const p = await previaCancelamento(codigoTitulo);
	const conta = n(dados.conta) || n(p.desconto && p.desconto.conta);
	const plano = n(dados.plano);
	const planoJuros = n(dados.plano_juros);
	const juros = b.r2(dados.juros);
	const historico = String(dados.historico ?? '').trim();
	const erros = [];
	if (!conta) erros.push('Informe a conta.');
	if (!plano) erros.push('Informe o plano financeiro do valor da duplicata.');
	if (juros < 0) erros.push('O valor dos juros não pode ser negativo.');
	if (juros > 0 && !planoJuros) erros.push('Informe o plano financeiro dos juros.');
	if (!historico) erros.push('Informe o histórico.');
	const existe = async (sql, c) => (n(c) > 0 ? !!(await b.consultar(sql, { c: n(c) }).catch(() => []))[0] : true);
	if (conta && !(await existe(`SELECT CODIGO FROM ${b.FIN()}.ct_mvto WHERE CODIGO = :c`, conta))) erros.push(`A conta ${conta} não existe.`);
	for (const [c, r] of [[plano, 'da duplicata'], [planoJuros, 'dos juros']]) {
		if (c && !(await existe(`SELECT CODIGO FROM ${b.PRI()}.plano_financeiro WHERE CODIGO = :c AND TIPO = 'O'`, c))) erros.push(`O plano financeiro ${r} (${c}) não existe ou não é de lançamento.`);
	}
	if (n(dados.centro) && !(await existe(`SELECT CODIGO FROM ${b.PRI()}.centro_custo WHERE CODIGO = :c`, n(dados.centro)))) erros.push(`O centro de custo ${dados.centro} não existe.`);
	if (juros > 0 && p.desconto && !(n(p.desconto.fornecedor) > 0)) erros.push('O desconto deste título não tem fornecedor para o pagamento dos juros: informe os juros como zero ou altere o fornecedor no desconto.');
	if (erros.length) throw new ErroDesconto(422, erros.join(' '), { erros });
	return b.comTravaCodBaixa(() => b.emTransacao(null, async (t) => {
		const tit = await lerTitulo(t, codigoTitulo);
		if (!tit || tit.baixado || !(n(tit.conta_desconto) > 0)) throw new ErroDesconto(409, 'O título mudou enquanto o cancelamento era preparado. Atualize a tela.');
		const desc = await descontoDoTitulo(codigoTitulo, t);
		const dia = hoje();
		const logs = [];
		await b.executar(`UPDATE ${b.FIN()}.ct_receb SET DATA_DESCONTO = '0000-00-00', CONTA_DESCONTO = 0,
			HISTORICO = CONCAT(IFNULL(HISTORICO, ''), CONVERT(:hist USING latin1)) WHERE CODIGO = :c`, { hist: ` (${b.ascii(historico)})`, c: tit.codigo }, t);
		if (desc) await b.executar(`UPDATE ${T.titulos()} SET DATA_CANCEL = :dia WHERE CODIGO = :id`, { dia, id: desc.id }, t);
		await baixa.conta.lancar(t, { conta, tipo: 'D', valor: tit.valor, plano, centro: n(dados.centro), data: dia, historico });
		let pagamentoJuros = 0;
		if (juros > 0) {
			if (desc) {
				pagamentoJuros = await baixa.gerarPagamentoBaixado(t, logs, {
					data: dia, centro: n(dados.centro), valor: juros, plano: planoJuros, filial: desc.filial, fornecedor: desc.fornecedor, conta,
					tipoPagamento: await tipoPagamento(t, desc.filial), documento: String(desc.desconto), historico, conciliar: false,
				});
				await b.executar(`UPDATE ${b.FIN()}.ct_receb SET COD_DESC_JUROS = :j WHERE CODIGO = :c`, { j: pagamentoJuros, c: tit.codigo }, t);
			} else {
				await baixa.conta.lancar(t, { conta, tipo: 'D', valor: juros, plano: planoJuros, centro: n(dados.centro), data: dia, historico });
			}
		}
		logs.push(['5', `CANCELAMENTO DO DESCONTO DA DUPLICATA - Documento: ${tit.documento}; Desconto: ${desc ? desc.desconto : 0}`]);
		return { titulo: tit.codigo, documento: tit.documento, desconto: desc ? desc.desconto : 0, pagamento_juros: pagamentoJuros, logs };
	}));
}

/** Estorna o cancelamento do desconto do título (ppEstornarClick): o título volta descontado e o valor volta para a conta. */
async function estornarCancelamento(codigoTitulo) {
	return b.comTravaCodBaixa(() => b.emTransacao(null, async (t) => {
		const tit = await lerTitulo(t, codigoTitulo);
		if (!tit) throw new ErroDesconto(404, `Título ${codigoTitulo} não encontrado.`);
		const desc = await descontoDoTitulo(codigoTitulo, t, { cancelado: true });
		if (!desc) throw new ErroDesconto(409, 'Este título não tem desconto cancelado para estornar.');
		if (await descontoDoTitulo(codigoTitulo, t)) throw new ErroDesconto(409, 'Este título já está em outro desconto.');
		if (tit.baixado) throw new ErroDesconto(409, 'Este título já está pago: estorne a baixa antes.');
		const logs = [];
		if (n(tit.cod_desc_juros) > 0) {
			for (const v of await baixa.titulo.vinculosConta(t, 'P', n(tit.cod_desc_juros))) {
				if (await conciliado(t, v.lancamento)) throw new ErroDesconto(409, 'O pagamento dos juros do cancelamento já foi conciliado na conta. Desconcilie antes.');
			}
			await baixa.excluirPagamentoGerado(t, n(tit.cod_desc_juros));
		}
		await b.executar(`UPDATE ${b.FIN()}.ct_receb SET DATA_DESCONTO = :data, CONTA_DESCONTO = :conta, COD_DESC_JUROS = 0,
			HISTORICO = CONCAT(IFNULL(HISTORICO, ''), ' Estorno do cancelamento do desconto') WHERE CODIGO = :c`, { data: desc.data_desconto, conta: desc.conta, c: tit.codigo }, t);
		await b.executar(`UPDATE ${T.titulos()} SET DATA_CANCEL = '0000-00-00' WHERE CODIGO = :id`, { id: desc.id }, t);
		await baixa.conta.lancar(t, {
			conta: desc.conta, tipo: 'C', valor: tit.valor, plano: desc.plano_dinheiro, centro: desc.centro, data: hoje(),
			historico: `Estorno do cancelamento do desconto do Recebimento Cod.: ${tit.codigo}`,
		});
		logs.push(['5', `ESTORNO DE CANCELAMENTO DE DESCONTO DE DUPLICATA - Documento: ${tit.documento}, Código: ${tit.codigo}`]);
		return { titulo: tit.codigo, documento: tit.documento, desconto: desc.desconto, logs };
	}));
}

module.exports = { efetuar, estornar, excluir, previaCancelamento, cancelarTitulo, estornarCancelamento, descontoDoTitulo };
