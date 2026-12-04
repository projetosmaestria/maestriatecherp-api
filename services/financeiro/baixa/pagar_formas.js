const b = require('./banco');
const conta = require('./conta');
const titulo = require('./titulo');
const caixa = require('../caixa_balcao');
const comissao = require('./comissao');
const creditoFornecedor = require('./credito_fornecedor');

/*
 * Formas de pagamento da baixa de pagamentos além do dinheiro (BAIXAR_PAGAR.pas, etapa 3 da baixa igual à do desktop):
 *   crédito do fornecedor  cred_forn D no fornecedor do crédito (o dos títulos ou, com CREDITO_OUTRO_CLIENTE_FORNECEDO,
 *                          outro), até o saldo dele; vínculo com os títulos (contas_cred / caixas_cred); no caixa também
 *                          o lançamento "Crédito com o fornecedor" (espécie F, débito). O valor pago a mais primeiro deixa
 *                          de usar o crédito (o desktop lança só fCredito − Restante) e o que passar vira crédito novo.
 *   cheques emitidos       folha em branco do talão (che_emit, SITUACAO 'A', VALOR 0) preenchida com fornecedor, valor,
 *                          vencimento e histórico, USADO_CT_PAGAR = 'S' (AtualizarChequesEmitidos). Sem caixa: débito na
 *                          conta do cheque na data do vencimento, não conciliado (CHAVE_MVTO = lançamento); com caixa:
 *                          lançamento de cheque emitido (espécie E) rateado entre os títulos. Diferença de propósito: no
 *                          caixa o desktop grava em CHAVE_MVTO o código do lançamento de caixa, que as telas de cheques
 *                          emitidos leem como lançamento de conta; aqui fica 0.
 *   cheques recebidos      cheques em carteira (SITUACAO 'C') repassados ao fornecedor: SITUACAO 'P', FORNEC_PAGO,
 *                          CONTA_DESTINO, DATA_BAIXA e COD_CAIXA; no caixa, o lançamento "Cheques para fornecedor"
 *                          (espécie R, débito); comissão liberada pelo repasse com LIBERAR_COMIS_REPASSE (comissao.js).
 * Os cheques ficam ligados a cada título em contas_cheques (PAGAR_RECEB 'P', EMIT_RECEB 'E'/'R', COD_BAIXA).
 * Estorno (PAGAR.pas): recusa cheque emitido já compensado/baixado ou com outra situação e cheque recebido que mudou de
 * situação; desfaz quando nenhum outro título da baixa ainda usa o cheque ou o crédito.
 */

const MAX_CHEQUES = 50;

/** Confere as formas do pedido (sem banco). Devolve { formas, erros }. */
function normalizar(f = {}) {
	const erros = [];
	const valor = (v) => (v === undefined || v === null || v === '' ? 0 : Number(v));
	const dinheiro = valor(f.dinheiro);
	if (!(dinheiro >= 0)) erros.push('Valor inválido em dinheiro.');
	const cr = f.credito && typeof f.credito === 'object' ? f.credito : { valor: f.credito };
	const credito = { valor: valor(cr.valor), fornecedor: Number(cr.fornecedor) || 0 };
	if (!(credito.valor >= 0)) erros.push('Valor inválido no crédito do fornecedor.');
	// Aceita também as formas já normalizadas (emitidos/recebidos): o controller normaliza o pedido e o serviço de novo
	const listaEmitidos = Array.isArray(f.cheques_emitidos) ? f.cheques_emitidos : Array.isArray(f.emitidos) ? f.emitidos : [];
	const listaRecebidos = Array.isArray(f.cheques_recebidos) ? f.cheques_recebidos : Array.isArray(f.recebidos) ? f.recebidos : [];
	const emitidos = listaEmitidos.map((c, i) => {
		const x = { folha: Number(c && c.folha) || 0, valor: b.r2(valor(c && c.valor)), vencimento: b.dataValida(c && c.vencimento) };
		const faltam = [];
		if (!(x.folha > 0)) faltam.push('a folha do talão');
		if (!(x.valor > 0)) faltam.push('o valor');
		if (!x.vencimento) faltam.push('o vencimento');
		if (faltam.length) erros.push(`Cheque emitido ${i + 1}: informe ${faltam.join(', ')}.`);
		return x;
	});
	const recebidos = [...new Set(listaRecebidos
		.map((c) => Number(c && typeof c === 'object' ? c.codigo : c) || 0))];
	if (recebidos.some((c) => !(c > 0))) erros.push('Há cheque recebido sem código na lista.');
	const folhas = emitidos.map((c) => c.folha).filter((c) => c > 0);
	if (folhas.some((c, i) => folhas.indexOf(c) !== i)) erros.push('A mesma folha do talão foi escolhida duas vezes.');
	if (emitidos.length + recebidos.length > MAX_CHEQUES) erros.push(`Use até ${MAX_CHEQUES} cheques por baixa.`);
	return {
		formas: { dinheiro: b.r2(dinheiro), credito: { valor: b.r2(credito.valor), fornecedor: credito.fornecedor }, emitidos, recebidos: recebidos.filter((c) => c > 0) },
		erros,
	};
}

const totalEmitidos = (f) => b.r2(f.emitidos.reduce((s, c) => s + c.valor, 0));

/** Folhas escolhidas, travadas: em branco, numa conta ativa que não é caixa. Devolve as folhas na ordem do pedido. */
async function lerFolhas(t, emitidos) {
	if (!emitidos.length) return [];
	const linhas = await b.consultar(`SELECT ce.CODIGO AS codigo, TRIM(ce.NUM_CHEQUE) AS numero, ce.CONTA AS conta, ce.SITUACAO AS situacao, ce.VALOR AS valor,
			ce.CHAVE_MVTO AS chave_mvto, TRIM(cm.NOME) AS conta_nome, cm.TIPO_CONTA AS tipo_conta, cm.FILIAL AS filial, IFNULL(cm.ATIVA, 'S') AS ativa
		FROM ${b.FIN()}.che_emit ce LEFT JOIN ${b.FIN()}.ct_mvto cm ON cm.CODIGO = ce.CONTA
		WHERE ce.CODIGO IN (:folhas) ORDER BY ce.CODIGO FOR UPDATE`, { folhas: emitidos.map((c) => c.folha) }, t);
	const mapa = new Map(linhas.map((l) => [Number(l.codigo), l]));
	const erros = [];
	const folhas = emitidos.map((c) => {
		const f = mapa.get(c.folha);
		if (!f) { erros.push(`A folha ${c.folha} do talão não foi encontrada.`); return null; }
		if (!(f.situacao === 'A' && !(Number(f.valor) > 0) && !(Number(f.chave_mvto) > 0))) erros.push(`A folha ${f.numero} da conta ${f.conta_nome || f.conta} não está mais em branco (pode ter sido usada agora há pouco). Escolha outra.`);
		else if (!f.tipo_conta || f.tipo_conta === 'C' || String(f.ativa).toUpperCase() === 'N') erros.push(`A conta ${f.conta_nome || f.conta} do cheque ${f.numero} não está ativa ou é um caixa.`);
		return { ...c, numero: f.numero, conta: Number(f.conta), conta_nome: f.conta_nome || '', filial: Number(f.filial) || 0 };
	});
	if (erros.length) throw new b.ErroBaixa(409, erros.join(' '), { erros });
	return folhas;
}

/** Cheques recebidos escolhidos, travados: em carteira (SITUACAO 'C'). */
async function lerRecebidos(t, codigos) {
	if (!codigos.length) return [];
	const linhas = await b.consultar(`SELECT CODIGO AS codigo, TRIM(NUM_CHEQUE) AS numero, TRIM(BANCO) AS banco, TRIM(EMITENTE) AS emitente, VALOR AS valor,
			DATE_FORMAT(VENCIMENTO, '%Y-%m-%d') AS vencimento, SITUACAO AS situacao
		FROM ${b.FIN()}.cheques WHERE CODIGO IN (:codigos) ORDER BY CODIGO FOR UPDATE`, { codigos }, t);
	const mapa = new Map(linhas.map((l) => [Number(l.codigo), { ...l, valor: b.r2(l.valor) }]));
	const erros = [];
	for (const c of codigos) {
		const x = mapa.get(c);
		if (!x) erros.push(`O cheque recebido ${c} não foi encontrado.`);
		else if (x.situacao !== 'C') erros.push(`O cheque ${x.numero} (${x.emitente}) não está mais em carteira: pode ter sido depositado ou repassado agora há pouco.`);
	}
	if (erros.length) throw new b.ErroBaixa(409, erros.join(' '), { erros });
	return codigos.map((c) => mapa.get(c));
}

/** Crédito do fornecedor (travado), conferido contra o saldo e o parâmetro de crédito de outro fornecedor. */
async function lerCredito(t, credito, { fornecedorTitulos, outroPermitido }) {
	if (!(credito.valor > 0)) return null;
	const codigo = credito.fornecedor || fornecedorTitulos;
	if (!codigo) throw new b.ErroBaixa(422, 'Os títulos são de vários fornecedores: informe de qual fornecedor é o crédito usado.');
	if (codigo !== fornecedorTitulos && !outroPermitido) {
		throw new b.ErroBaixa(422, fornecedorTitulos
			? 'Só o crédito do próprio fornecedor dos títulos pode ser usado (o parâmetro "Usar crédito de outro cliente/fornecedor na baixa" está desligado).'
			: 'Com títulos de vários fornecedores, o crédito só pode ser usado com o parâmetro "Usar crédito de outro cliente/fornecedor na baixa" ligado.');
	}
	const f = await creditoFornecedor.ler(t, codigo, { travar: true });
	if (!f) throw new b.ErroBaixa(422, `Fornecedor ${codigo} do crédito não encontrado.`);
	if (credito.valor > b.r2(f.credito) + 0.004) throw new b.ErroBaixa(422, `Crédito superior ao disponível para ${f.nome || `o fornecedor ${codigo}`}: há R$ ${b.moeda(f.credito)} e foram informados R$ ${b.moeda(credito.valor)}.`);
	return f;
}

/** Parâmetros desta etapa: CREDITO_OUTRO_CLIENTE_FORNECEDO e LIBERAR_COMIS_REPASSE. */
async function parametros(t) {
	const [p] = await b.consultar(`SELECT CREDITO_OUTRO_CLIENTE_FORNECEDO AS outro, LIBERAR_COMIS_REPASSE AS repasse FROM ${b.PRI()}.parametros LIMIT 1`, {}, t);
	const s = (v) => String(v || '').trim().toUpperCase() === 'S';
	return { credito_outro: s(p && p.outro), liberar_comis_repasse: s(p && p.repasse) };
}

/** Vincula um cheque (E/R) a todos os títulos da baixa. */
async function vincularCheque(t, { titulos, cheque, emitRec, codBaixa }) {
	for (const tit of titulos) {
		await b.inserir(`INSERT INTO ${b.FIN()}.contas_cheques (CT_PAGAR_RECEB, CHEQ_EMIT_RECEB, PAGAR_RECEB, EMIT_RECEB, COD_BAIXA)
			VALUES (:titulo, :cheque, 'P', :emitRec, :codBaixa)`, { titulo: Number(tit) || 0, cheque: Number(cheque), emitRec, codBaixa: Number(codBaixa) || 0 }, t);
	}
}

/**
 * Grava as formas além do dinheiro, depois dos títulos baixados. ctx: { pedido, plano, lidos, destino, codBaixa, docs,
 * ref, umDoc, nomeForn, historico (texto da janela) }. Devolve { creditos: [...], cheques_emitidos, cheques_recebidos,
 * lancamentos }.
 */
async function gravar(t, ctx) {
	const { pedido, plano, lidos, destino, codBaixa, docs, ref, nomeForn } = ctx;
	const f = plano.formas;
	const titulos = pedido.titulos.map((x) => x.codigo);
	const primeiro = lidos.get(titulos[0]);
	const r = { creditos: [], cheques_emitidos: [], cheques_recebidos: [], lancamentos: { conta: [], caixa: [] } };
	const noCaixa = destino.tipo === 'caixa';
	const lancarCaixa = async (dados) => {
		const mc = await caixa.lancar(t, { sessao: destino.sessao, ...dados });
		for (const c of titulos) await titulo.vincularCaixa(t, { tipo: 'P', titulo: c, lancamento: mc, codBaixa });
		r.lancamentos.caixa.push(mc);
		return mc;
	};

	// Crédito do fornecedor usado (descontado o valor pago a mais, que primeiro deixa de usar o crédito)
	if (plano.credito_usado > 0) {
		const forn = plano.credito_fornecedor;
		const nome = `${forn.codigo}-${forn.nome || ''}`;
		const id = await creditoFornecedor.lancar(t, { fornecedor: forn.codigo, tipo: 'D', valor: plano.credito_usado, data: pedido.data,
			historico: `Crédito usado para baixa ${ctx.umDoc ? 'do documento' : 'dos documentos'} ${docs}, Valor ${b.moeda(plano.credito_usado)}, Fornecedor ${nome}` });
		for (const c of titulos) await creditoFornecedor.vincular(t, { destino: destino.tipo, titulo: c, credito: id, codBaixa });
		r.creditos.push({ id, fornecedor: forn.codigo, tipo: 'D', valor: plano.credito_usado, usado: true });
		if (noCaixa) {
			await lancarCaixa({ tipo: 'D', especie: 'F', valor: plano.credito_usado, historico: `Crédito com o fornecedor ${nomeForn || nome} ${ref}` });
		}
	}

	// Cheques emitidos: folha do talão preenchida; sem caixa, débito na conta do cheque no vencimento
	if (plano.folhas.length) {
		const historicoCheque = (ctx.umDoc ? `Cheque cadastrado na baixa do documento N.º ${docs}` : `Cheque cadastrado na baixa dos documentos: ${docs}`)
			+ (plano.fornecedor ? ` do fornecedor ${nomeForn}` : '');
		let mcCaixa = 0;
		if (noCaixa) {
			// Lançamento de cheque emitido no caixa, rateado entre os títulos (um lançamento por título, como o desktop)
			for (const [i, c] of titulos.entries()) {
				const v = plano.partes.emitidos[i];
				if (!(v > 0)) continue;
				const tit = lidos.get(c);
				mcCaixa = await caixa.lancar(t, { sessao: destino.sessao, tipo: 'D', especie: 'E', valor: v,
					historico: `${ctx.historicoDe(tit)}\nCheques referente aos pagamentos dos documentos: ${docs}` });
				await titulo.vincularCaixa(t, { tipo: 'P', titulo: c, lancamento: mcCaixa, codBaixa });
				r.lancamentos.caixa.push(mcCaixa);
			}
		}
		for (const folha of plano.folhas) {
			let mv = 0;
			if (!noCaixa) {
				mv = await conta.lancar(t, {
					conta: folha.conta, tipo: 'D', valor: folha.valor, plano: primeiro.plano, centro: primeiro.centro, data: folha.vencimento,
					historico: `${ctx.historicoDe(primeiro)} Cheque: ${folha.numero}`, extras: { ID_PROJETO: primeiro.projeto || null, ID_ATIVIDADE: primeiro.atividade || null },
				});
				for (const c of titulos) await titulo.vincularConta(t, { tipo: 'P', titulo: c, lancamento: mv, codBaixa });
				r.lancamentos.conta.push(mv);
			}
			await b.executar(`UPDATE ${b.FIN()}.che_emit SET FORNECEDOR = :fornecedor, VALOR = :valor, VENCIMENTO = :vencimento,
					HISTORICO = CONVERT(:historico USING latin1), DATA_CADASTRO = :data, CHAVE_MVTO = :mv, USADO_CT_PAGAR = 'S'
				WHERE CODIGO = :codigo`, {
				fornecedor: plano.fornecedor || 0, valor: folha.valor, vencimento: folha.vencimento, historico: historicoCheque.slice(0, 1000),
				data: pedido.data, mv, codigo: folha.folha,
			}, t);
			await vincularCheque(t, { titulos, cheque: folha.folha, emitRec: 'E', codBaixa });
			r.cheques_emitidos.push({ codigo: folha.folha, numero: folha.numero, conta: folha.conta, valor: folha.valor, vencimento: folha.vencimento, lancamento_conta: mv || null });
		}
	}

	// Cheques recebidos repassados ao fornecedor
	if (plano.recebidos.length) {
		const total = b.r2(plano.recebidos.reduce((s, c) => s + c.valor, 0));
		if (noCaixa) {
			await lancarCaixa({ tipo: 'D', especie: 'R', valor: total,
				historico: plano.fornecedor ? `Cheques para fornecedor ${nomeForn} ${ref}` : `Cheques referente as baixas dos documentos: ${docs}` });
		}
		for (const c of plano.recebidos) {
			await b.executar(`UPDATE ${b.FIN()}.cheques SET CONTA_DESTINO = :destino, SITUACAO = 'P', FORNEC_PAGO = :fornecedor, DATA_BAIXA = :data
				${noCaixa ? ', COD_CAIXA = :sessao' : ''} WHERE CODIGO = :codigo`, {
				destino: noCaixa ? Number(destino.sessao) : Number(destino.conta), fornecedor: plano.fornecedor || 0, data: pedido.data, sessao: Number(destino.sessao) || 0, codigo: c.codigo,
			}, t);
			await vincularCheque(t, { titulos, cheque: c.codigo, emitRec: 'R', codBaixa });
			r.cheques_recebidos.push({ codigo: c.codigo, numero: c.numero, valor: c.valor });
		}
		if (plano.parametros.liberar_comis_repasse) r.comissao = await comissao.liberarNoRepasse(t, plano.recebidos.map((c) => c.codigo));
	}
	return r;
}

/** Cheques (E/R) ligados aos títulos a pagar, com a situação de cada um. */
async function vinculosCheques(t, titulos) {
	const lista = [...new Set((titulos || []).map(Number).filter((n) => n > 0))];
	if (!lista.length) return [];
	return b.consultar(`SELECT CC.CODIGO AS id, CC.CT_PAGAR_RECEB AS titulo, CC.CHEQ_EMIT_RECEB AS cheque, CC.EMIT_RECEB AS emit_rec, CC.COD_BAIXA AS cod_baixa,
			IF(CC.EMIT_RECEB = 'E', CE.SITUACAO, CR.SITUACAO) AS situacao, IF(CC.EMIT_RECEB = 'E', CE.VALOR, CR.VALOR) AS valor,
			TRIM(IF(CC.EMIT_RECEB = 'E', CE.NUM_CHEQUE, CR.NUM_CHEQUE)) AS numero, DATE_FORMAT(IF(CC.EMIT_RECEB = 'E', CE.VENCIMENTO, CR.VENCIMENTO), '%Y-%m-%d') AS vencimento,
			IF(CC.EMIT_RECEB = 'E', CE.DATA_BAIXA > '1899-12-30', 0) AS compensado, IF(CC.EMIT_RECEB = 'E', CE.CHAVE_MVTO, 0) AS chave_mvto, CE.CONTA AS conta
		FROM ${b.FIN()}.contas_cheques CC
		LEFT JOIN ${b.FIN()}.che_emit CE ON CC.EMIT_RECEB = 'E' AND CE.CODIGO = CC.CHEQ_EMIT_RECEB
		LEFT JOIN ${b.FIN()}.cheques CR ON CC.EMIT_RECEB = 'R' AND CR.CODIGO = CC.CHEQ_EMIT_RECEB
		WHERE CC.PAGAR_RECEB = 'P' AND CC.CT_PAGAR_RECEB IN (:lista)`, { lista }, t);
}

async function outrosVinculosCheque(t, v) {
	const [r] = await b.consultar(`SELECT COUNT(*) AS qtd FROM ${b.FIN()}.contas_cheques WHERE PAGAR_RECEB = 'P' AND EMIT_RECEB = :e AND CHEQ_EMIT_RECEB = :c AND CODIGO <> :id`,
		{ e: v.emit_rec, c: Number(v.cheque), id: Number(v.id) }, t);
	return Number(r && r.qtd) || 0;
}

/**
 * Confere os cheques do título no estorno (PAGAR.pas): emitido compensado (DATA_BAIXA) ou fora da situação Aberto e
 * recebido que não está mais repassado recusam (409). Devolve os vínculos e quais cheques saem (sem outro título).
 */
async function conferirChequesNoEstorno(t, tit) {
	const vinculos = await vinculosCheques(t, [tit.codigo]);
	if (!vinculos.length) return null;
	const ident = `O título a pagar ${tit.codigo}${tit.documento ? ` (doc. ${tit.documento})` : ''}`;
	const emitidos = vinculos.filter((v) => v.emit_rec === 'E');
	const recebidos = vinculos.filter((v) => v.emit_rec === 'R');
	const compensados = emitidos.filter((v) => Number(v.compensado) || (v.situacao && v.situacao !== 'A'));
	if (compensados.length) {
		throw new b.ErroBaixa(409, `${ident} foi pago com cheques emitidos que já foram compensados ou mudaram de situação: ${compensados.map((v) => `cheque ${v.numero} (R$ ${b.moeda(v.valor)}, venc. ${b.dataBr(v.vencimento)})`).join(', ')}. Desfaça isso em Cheques emitidos antes de estornar.`);
	}
	const alterados = recebidos.filter((v) => v.situacao !== 'P');
	if (alterados.length) {
		throw new b.ErroBaixa(409, `${ident} foi pago com cheques recebidos que tiveram a situação alterada depois do repasse: ${alterados.map((v) => `cheque ${v.numero || v.cheque}`).join(', ')}.`);
	}
	const sair = [];
	for (const v of vinculos) if ((await outrosVinculosCheque(t, v)) === 0) sair.push(v);
	return { vinculos, sair };
}

/** Desfaz os cheques conferidos por conferirChequesNoEstorno: folha volta a ficar em branco, recebido volta à carteira. */
async function desfazerChequesNoEstorno(t, info) {
	if (!info) return { emitidos: [], recebidos: [] };
	const feitos = { emitidos: [], recebidos: [], comissao: null };
	await b.executar(`DELETE FROM ${b.FIN()}.contas_cheques WHERE CODIGO IN (:ids)`, { ids: info.vinculos.map((v) => Number(v.id)) }, t);
	for (const v of info.sair) {
		if (v.emit_rec === 'E') {
			// O débito na conta (CHAVE_MVTO) já saiu com os vínculos de conta da baixa (contas_mvtos)
			await b.executar(`UPDATE ${b.FIN()}.che_emit SET VALOR = 0, DATA_CADASTRO = '0000-00-00', FORNECEDOR = 0, VENCIMENTO = '0000-00-00', HISTORICO = '',
				SITUACAO = 'A', DATA_BAIXA = '0000-00-00', CHAVE_MVTO = 0, USADO_CT_PAGAR = 'N', DATA_DESCONTO = '0000-00-00' WHERE CODIGO = :c`, { c: Number(v.cheque) }, t);
			feitos.emitidos.push({ codigo: Number(v.cheque), numero: v.numero, valor: b.r2(v.valor) });
		} else {
			await b.executar(`UPDATE ${b.FIN()}.cheques SET SITUACAO = 'C', FORNEC_PAGO = 0, DATA_BAIXA = '0000-00-00', CONTA_DESTINO = 0, COD_CAIXA = 0 WHERE CODIGO = :c`, { c: Number(v.cheque) }, t);
			feitos.recebidos.push({ codigo: Number(v.cheque), numero: v.numero, valor: b.r2(v.valor) });
		}
	}
	if (feitos.recebidos.length) {
		const p = await parametros(t);
		if (p.liberar_comis_repasse) feitos.comissao = await comissao.bloquearNoEstornoRepasse(t, feitos.recebidos.map((c) => c.codigo));
	}
	return feitos;
}

module.exports = {
	MAX_CHEQUES, normalizar, totalEmitidos, lerFolhas, lerRecebidos, lerCredito, parametros, gravar, vinculosCheques, conferirChequesNoEstorno, desfazerChequesNoEstorno,
};
