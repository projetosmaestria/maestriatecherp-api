const { b, T, ErroCobranca, texto, n, digitos } = require('./comum');
const { avisar } = require('./aviso');

/*
 * Eventos do banco (cobranca_evento): todo caminho de informação do banco (movimentações da API, webhook e, na etapa
 * de CNAB, o retorno) vira o mesmo evento normalizado, gravado com chave única por convênio — o mesmo pagamento
 * avisado duas vezes nunca baixa duas vezes. Um único processador aplica os eventos:
 *   LIQUIDACAO  baixa o título pelo serviço único de baixa (receber.baixarPeloBanco), na conta do convênio, com juros,
 *               desconto e a tarifa (título a pagar já baixado, quando o tipo tem fornecedor e plano da tarifa)
 *   BAIXA       marca o boleto como baixado no banco; título ainda em aberto (decurso de prazo, protesto) gera aviso
 * Título localizado pelo boleto do SAX Web (cobranca_titulo) ou, para os boletos que vieram do desktop/remessa no
 * mesmo contrato, pelo nosso número gravado em ct_receb.NUM_BLOQUETO no tipo do convênio.
 */

/** Grava o evento (ignora repetido). Devolve o id ou null quando já existia. */
async function gravar(conv, ev, origem, bruto = null, t = null) {
	const [ja] = await b.consultar(`SELECT ID FROM ${T.evento()} WHERE CONVENIO_ID = :c AND CHAVE = :k`, { c: conv.id, k: ev.chave }, t);
	if (ja) return null;
	return b.inserir(`INSERT INTO ${T.evento()} (CONVENIO_ID, CHAVE, ORIGEM, TIPO, NOSSO_NUMERO, DATA_OCORRENCIA, DATA_CREDITO, VALOR_PAGO, VALOR_JUROS,
			VALOR_DESCONTO, VALOR_ABATIMENTO, VALOR_TARIFA, CANAL, SITUACAO, DADOS, CRIADO_EM)
		VALUES (:c, :k, :o, :tipo, :nn, :dt, :dc, :vp, :vj, :vd, :va, :vt, :canal, 'PENDENTE', :dados, NOW())`, {
		c: conv.id, k: String(ev.chave).slice(0, 120), o: origem, tipo: ev.tipo, nn: ev.nossoNumero || null, dt: ev.dataOcorrencia || null,
		dc: ev.dataCredito || null, vp: n(ev.valorPago), vj: n(ev.juros), vd: n(ev.desconto), va: n(ev.abatimento), vt: n(ev.tarifa),
		canal: texto(ev.canal).slice(0, 40), dados: bruto ? JSON.stringify(bruto).slice(0, 60000) : null,
	}, t).catch((e) => (/ER_DUP_ENTRY|Duplicate/.test(String(e.code || e.message)) ? null : Promise.reject(e)));
}

async function concluir(t, id, situacao, { mensagem = '', titulo = 0, boleto = 0, codBaixa = 0 } = {}) {
	await b.executar(`UPDATE ${T.evento()} SET SITUACAO = :s, MENSAGEM = :m, CONTA_RECEBER_ID = :tit, COBRANCA_TITULO_ID = :bol, COD_BAIXA = :cb, PROCESSADO_EM = NOW() WHERE ID = :id`,
		{ s: situacao, m: String(mensagem).slice(0, 500), tit: n(titulo), bol: n(boleto), cb: n(codBaixa), id }, t);
}

/** Boleto do SAX Web ou título do desktop com o mesmo nosso número no tipo do convênio. */
async function localizar(t, conv, perfil, nossoNumero) {
	const [bol] = await b.consultar(`SELECT * FROM ${T.titulo()} WHERE CONVENIO_ID = :c AND NOSSO_NUMERO = :nn ORDER BY ID DESC LIMIT 1 FOR UPDATE`, { c: conv.id, nn: nossoNumero }, t);
	if (bol) return { boleto: bol, titulo: n(bol.CONTA_RECEBER_ID) };
	const textoNN = perfil.formatarNossoNumero(nossoNumero, { agencia: conv.conta.agencia, numeroCliente: conv.numero_cliente });
	const [tit] = await b.consultar(`SELECT CODIGO FROM ${T.receber()} WHERE TIPO_RECEBIMENTO = :tipo AND NUM_BLOQUETO IN (:lista) ORDER BY CODIGO DESC LIMIT 1`,
		{ tipo: conv.tipo, lista: [textoNN, String(nossoNumero), String(nossoNumero).padStart(7, '0')] }, t);
	return { boleto: null, titulo: tit ? n(tit.CODIGO) : 0 };
}

/** Aplica os eventos pendentes do convênio. Devolve { baixados, ignorados, erros }. */
async function processar(conv, perfil) {
	const r = { baixados: 0, ignorados: 0, erros: 0, avisos: [] };
	const lista = await b.consultar(`SELECT * FROM ${T.evento()} WHERE CONVENIO_ID = :c AND SITUACAO = 'PENDENTE' AND TIPO IN ('LIQUIDACAO','BAIXA') ORDER BY DATA_OCORRENCIA, ID LIMIT 500`, { c: conv.id });
	const receber = require('../baixa/receber');
	const baixa = require('../baixa');
	for (const ev of lista) {
		try {
			await b.emTransacao(null, async (t) => {
				const { boleto, titulo } = await localizar(t, conv, perfil, n(ev.NOSSO_NUMERO));
				if (!titulo) {
					await concluir(t, ev.ID, 'IGNORADO', { mensagem: `Nenhum título com o nosso número ${ev.NOSSO_NUMERO} neste tipo de recebimento.` });
					r.ignorados += 1;
					return;
				}
				if (ev.TIPO === 'BAIXA') {
					if (boleto && boleto.SITUACAO === 'REGISTRADO') {
						await b.executar(`UPDATE ${T.titulo()} SET SITUACAO = 'BAIXADO', BAIXADO_EM = NOW(), MENSAGEM = :m, ATUALIZADO_EM = NOW() WHERE ID = :id`, { m: `Baixado no banco: ${ev.CANAL}`.slice(0, 500), id: boleto.ID }, t);
					}
					await b.executar(`UPDATE ${T.receber()} SET BAIXADO_API = 'S' WHERE CODIGO = :c`, { c: titulo }, t);
					const [aberto] = await b.consultar(`SELECT TRIM(DOCUMENTO) AS doc FROM ${T.receber()} WHERE CODIGO = :c AND VALOR_PAGO = 0`, { c: titulo }, t);
					// Baixa pedida por nós (título baixado/alterado aqui) não precisa de aviso; as outras deixam o título sem boleto
					const pedida = /pedido do benefici/i.test(ev.CANAL) || (boleto && boleto.SITUACAO !== 'REGISTRADO');
					if (aberto && !pedida) {
						r.avisos.push({ titulo, mensagem: `O banco baixou o boleto do título ${titulo}${aberto.doc ? ` (doc. ${aberto.doc})` : ''} (${ev.CANAL}); o título continua em aberto.` });
					}
					await concluir(t, ev.ID, 'PROCESSADO', { mensagem: `Boleto baixado no banco (${ev.CANAL}).`, titulo, boleto: boleto && boleto.ID });
					return;
				}
				// LIQUIDACAO
				const resultado = await receber.baixarPeloBanco(t, {
					titulo, data: texto(ev.DATA_OCORRENCIA instanceof Date ? ev.DATA_OCORRENCIA.toISOString() : ev.DATA_OCORRENCIA).slice(0, 10) || b.agora().data,
					valorPago: n(ev.VALOR_PAGO), juros: n(ev.VALOR_JUROS), desconto: n(ev.VALOR_DESCONTO) + n(ev.VALOR_ABATIMENTO), conta: conv.conta.codigo,
					historico: `Liquidação do boleto ${perfil.nome} ${ev.NOSSO_NUMERO}${ev.CANAL ? ` via ${ev.CANAL}` : ''}`,
				});
				if (boleto) {
					await b.executar(`UPDATE ${T.titulo()} SET SITUACAO = 'LIQUIDADO', LIQUIDADO_EM = NOW(), DATA_PAGAMENTO = :d, VALOR_PAGO = :v, PAGAMENTO_AVISADO = NULL,
						MENSAGEM = :m, ATUALIZADO_EM = NOW() WHERE ID = :id`, { d: ev.DATA_OCORRENCIA, v: n(ev.VALOR_PAGO), m: resultado ? '' : 'Pago no banco, mas o título já estava baixado.', id: boleto.ID }, t);
				}
				if (!resultado) {
					r.avisos.push({ titulo, mensagem: `O boleto ${ev.NOSSO_NUMERO} foi pago no banco (R$ ${b.moeda(ev.VALOR_PAGO)} em ${b.dataBr(ev.DATA_OCORRENCIA)}), mas o título ${titulo} já estava baixado. Confira se houve pagamento em dobro.` });
					await concluir(t, ev.ID, 'IGNORADO', { mensagem: 'Título já estava baixado.', titulo, boleto: boleto && boleto.ID });
					r.ignorados += 1;
					return;
				}
				let msgTarifa = '';
				if (n(ev.VALOR_TARIFA) > 0) msgTarifa = await lancarTarifa(t, conv, ev, titulo, baixa);
				await concluir(t, ev.ID, 'PROCESSADO', { mensagem: `Título baixado (R$ ${b.moeda(ev.VALOR_PAGO)}).${msgTarifa}`, titulo, boleto: boleto && boleto.ID, codBaixa: resultado.cod_baixa });
				r.baixados += 1;
			});
		} catch (e) {
			r.erros += 1;
			await concluir(null, ev.ID, 'ERRO', { mensagem: e.message }).catch(() => {});
			r.avisos.push({ titulo: 0, mensagem: `Liquidação do nosso número ${ev.NOSSO_NUMERO} não baixada: ${e.message}` });
		}
	}
	for (const a of r.avisos) await avisar(conv, { titulo: 'Cobrança registrada', mensagem: a.mensagem, registroId: a.titulo || null });
	return r;
}

/** Tarifa do banco: título a pagar já baixado na conta (fornecedor, plano e centro da tarifa do tipo de recebimento). */
async function lancarTarifa(t, conv, ev, titulo, baixa) {
	const [tp] = await b.consultar(`SELECT IFNULL(FORNEC_TAR, 0) AS fornecedor, IFNULL(PLANO_TAR, 0) AS plano, IFNULL(CENTRO_TAR, 0) AS centro FROM ${T.tipo()} WHERE CODIGO = :tipo`, { tipo: conv.tipo }, t);
	if (!tp || !n(tp.fornecedor) || !n(tp.plano)) return ` Tarifa de R$ ${b.moeda(ev.VALOR_TARIFA)} não lançada: informe fornecedor e plano da tarifa no tipo de recebimento.`;
	const [tit] = await b.consultar(`SELECT TRIM(DOCUMENTO) AS doc, FILIAL AS filial FROM ${T.receber()} WHERE CODIGO = :c`, { c: titulo }, t);
	const data = texto(ev.DATA_CREDITO instanceof Date ? ev.DATA_CREDITO.toISOString() : ev.DATA_CREDITO).slice(0, 10) || b.agora().data;
	// A baixa do título já soltou a trava do COD_BAIXA; a tarifa pega a dela (mesma transação)
	await b.comTravaCodBaixa(() => baixa.gerarPagamentoBaixado(t, [], {
		data, valor: n(ev.VALOR_TARIFA), plano: n(tp.plano), centro: n(tp.centro), filial: n(tit && tit.filial) || conv.filial, fornecedor: n(tp.fornecedor),
		conta: conv.conta.codigo, tipoPagamento: conv.tipo, documento: `TAR ${digitos(ev.NOSSO_NUMERO)}`.slice(0, 50),
		historico: `Tarifa do boleto ${ev.NOSSO_NUMERO} (título ${tit && tit.doc ? tit.doc : titulo})`, conciliar: false,
	}));
	return ` Tarifa de R$ ${b.moeda(ev.VALOR_TARIFA)} lançada.`;
}

/** Aviso de pagamento pelo webhook: marca o boleto (a baixa vem pela conferência das movimentações). */
async function marcarAvisado(conv, nossoNumero) {
	if (!nossoNumero) return 0;
	return b.executar(`UPDATE ${T.titulo()} SET PAGAMENTO_AVISADO = NOW(), ATUALIZADO_EM = NOW() WHERE CONVENIO_ID = :c AND NOSSO_NUMERO = :nn AND SITUACAO = 'REGISTRADO'`,
		{ c: conv.id, nn: nossoNumero });
}

module.exports = { gravar, processar, localizar, marcarAvisado, ErroCobranca };
