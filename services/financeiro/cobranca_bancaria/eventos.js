const { b, T, ErroCobranca, texto, n, digitos } = require('./comum');
const { avisar } = require('./aviso');
const rateio = require('./rateio');
const { entradaCartorio } = require('../titulo_situacoes');

/*
 * Eventos do banco (cobranca_evento): todo caminho de informação do banco (movimentações da API, webhook e retorno CNAB)
 * vira o mesmo evento normalizado, gravado com chave única por convênio — o mesmo pagamento avisado duas vezes nunca
 * baixa duas vezes. Um único processador aplica os eventos:
 *   ENTRADA     confirma o registro (boleto enviado em remessa → registrado)
 *   REJEICAO    entrada recusada (boleto rejeitado, com os motivos) ou instrução recusada (aviso; o boleto segue)
 *   LIQUIDACAO  baixa o título pelo serviço único de baixa (receber.baixarPeloBanco), na conta do convênio, com juros,
 *               desconto e a tarifa (título a pagar já baixado, quando o tipo tem fornecedor e plano da tarifa)
 *   BAIXA       boleto baixado no banco; com o título em aberto vale a "Ação no retorno da ocorrência 09" do tipo de
 *               recebimento, como no desktop: NADA (só avisa), BAIXA (baixa o título pelo valor), PERDIDO (data de
 *               inadimplência), CARTORIO (data de cartório)
 *   PROTESTO    título enviado a cartório (data de cartório e entrada em ct_receb_cartorio, como o desktop faz com a ocorrência 25 do Sicoob)
 *   TARIFA      tarifa avulsa do banco (título a pagar já baixado, quando o tipo tem fornecedor e plano)
 *   RATEIO      rateio de crédito recusado (Y-50 com motivos) ou alterado/cancelado no banco (33/34): só aviso
 * Liquidação de boleto enviado com rateio de crédito: além da baixa, um título a pagar já baixado por fornecedor do
 * rateio, com débito na conta do convênio (rateio.js).
 *   ALTERACAO / OUTRA  só registro
 * Título localizado pelo boleto do SAX Web (cobranca_titulo) ou, para os boletos que vieram do desktop/remessa no
 * mesmo contrato, pelo nosso número gravado em ct_receb.NUM_BLOQUETO no tipo do convênio.
 */

/** Grava o evento (ignora repetido). extra: { retornoId, ocorrencia, motivos }. Devolve o id ou null quando já existia. */
async function gravar(conv, ev, origem, bruto = null, t = null, extra = {}) {
	const [ja] = await b.consultar(`SELECT ID FROM ${T.evento()} WHERE CONVENIO_ID = :c AND CHAVE = :k`, { c: conv.id, k: ev.chave }, t);
	if (ja) return null;
	const comRetorno = extra.retornoId !== undefined;
	return b.inserir(`INSERT INTO ${T.evento()} (CONVENIO_ID, CHAVE, ORIGEM, TIPO, NOSSO_NUMERO, DATA_OCORRENCIA, DATA_CREDITO, VALOR_PAGO, VALOR_JUROS,
			VALOR_DESCONTO, VALOR_ABATIMENTO, VALOR_TARIFA, CANAL, SITUACAO, DADOS, CRIADO_EM${comRetorno ? ', RETORNO_ID, OCORRENCIA, MOTIVOS' : ''})
		VALUES (:c, :k, :o, :tipo, :nn, :dt, :dc, :vp, :vj, :vd, :va, :vt, :canal, 'PENDENTE', :dados, NOW()${comRetorno ? ', :ret, :oc, :mot' : ''})`, {
		c: conv.id, k: String(ev.chave).slice(0, 120), o: origem, tipo: ev.tipo, nn: ev.nossoNumero || null, dt: ev.dataOcorrencia || null,
		dc: ev.dataCredito || null, vp: n(ev.valorPago), vj: n(ev.juros), vd: n(ev.desconto), va: n(ev.abatimento), vt: n(ev.tarifa),
		canal: texto(ev.canal).slice(0, 40), dados: bruto ? JSON.stringify(bruto).slice(0, 60000) : null,
		ret: n(extra.retornoId), oc: texto(extra.ocorrencia).slice(0, 3), mot: (extra.motivos || []).join(',').slice(0, 40),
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
	const textoNN = perfil.formatarNossoNumero(nossoNumero, { agencia: conv.conta.agencia, numeroCliente: conv.numero_cliente, carteira: conv.carteira });
	const [tit] = await b.consultar(`SELECT CODIGO FROM ${T.receber()} WHERE TIPO_RECEBIMENTO = :tipo AND NUM_BLOQUETO IN (:lista) ORDER BY CODIGO DESC LIMIT 1`,
		{ tipo: conv.tipo, lista: [textoNN, String(nossoNumero), String(nossoNumero).padStart(7, '0')] }, t);
	return { boleto: null, titulo: tit ? n(tit.CODIGO) : 0 };
}

const dataIso = (v) => (v instanceof Date ? `${v.getFullYear()}-${String(v.getMonth() + 1).padStart(2, '0')}-${String(v.getDate()).padStart(2, '0')}` : texto(v).slice(0, 10));
const ORDEM = "FIELD(TIPO, 'ENTRADA', 'REJEICAO', 'ALTERACAO', 'PROTESTO', 'LIQUIDACAO', 'BAIXA', 'TARIFA', 'OUTRA', 'AVISO')";

/** Regras do tipo de recebimento para o retorno (como o desktop). */
async function regrasDoTipo(t, tipo) {
	const [r] = await b.consultar(`SELECT IFNULL(ACAO_RETORNO_OCORRENCIA_09, 'NADA') AS acao09 FROM ${T.tipo()} WHERE CODIGO = :tipo`, { tipo }, t).catch(() => [{ acao09: 'NADA' }]);
	return { acao09: String((r && r.acao09) || 'NADA').toUpperCase() };
}

/** Aplica os eventos pendentes do convênio. Devolve { baixados, ignorados, rejeitados, confirmados, erros, avisos }. */
async function processar(conv, perfil, { retornoId = null } = {}) {
	const r = { baixados: 0, ignorados: 0, erros: 0, rejeitados: 0, confirmados: 0, avisos: [] };
	const lista = await b.consultar(`SELECT * FROM ${T.evento()} WHERE CONVENIO_ID = :c AND SITUACAO = 'PENDENTE' AND TIPO <> 'AVISO'
		${retornoId ? 'AND RETORNO_ID = :ret' : ''} ORDER BY DATA_OCORRENCIA, ${ORDEM}, ID LIMIT 2000`, { c: conv.id, ret: retornoId });
	const receber = require('../baixa/receber');
	const baixa = require('../baixa');
	const regras = await regrasDoTipo(null, conv.tipo);
	// Descrição completa da ocorrência (retorno CNAB) fica nos dados do evento; o canal é o meio de pagamento/motivo da baixa
	const textoDe = (ev) => { try { return texto(JSON.parse(ev.DADOS || '{}').descricao); } catch (e) { return ''; } };
	const descricao = (ev) => { const d = textoDe(ev) || ev.CANAL; return `${ev.OCORRENCIA ? `ocorrência ${ev.OCORRENCIA}` : ev.TIPO.toLowerCase()}${d ? ` (${d})` : ''}${ev.MOTIVOS ? `, motivos ${ev.MOTIVOS}` : ''}`; };
	for (const ev of lista) {
		try {
			await b.emTransacao(null, async (t) => {
				const { boleto, titulo } = await localizar(t, conv, perfil, n(ev.NOSSO_NUMERO));
				const data = dataIso(ev.DATA_OCORRENCIA) || b.agora().data;
				if (ev.TIPO === 'TARIFA' && n(ev.VALOR_TARIFA) > 0) {
					const msg = await lancarTarifa(t, conv, ev, titulo, baixa);
					await concluir(t, ev.ID, 'PROCESSADO', { mensagem: `Tarifa do banco.${msg}`, titulo, boleto: boleto && boleto.ID });
					return;
				}
				if (!titulo) {
					await concluir(t, ev.ID, 'IGNORADO', { mensagem: `Nenhum título com o nosso número ${ev.NOSSO_NUMERO} neste tipo de recebimento.` });
					r.ignorados += 1;
					return;
				}
				const [tit] = await b.consultar(`SELECT TRIM(DOCUMENTO) AS doc, VALOR_PAGO AS pago FROM ${T.receber()} WHERE CODIGO = :c`, { c: titulo }, t);
				const ident = `título ${titulo}${tit && tit.doc ? ` (doc. ${tit.doc})` : ''}`;
				const aberto = tit && !(n(tit.pago) > 0);

				if (ev.TIPO === 'ENTRADA') {
					if (boleto && ['ENVIADO', 'PENDENTE'].includes(boleto.SITUACAO)) {
						await b.executar(`UPDATE ${T.titulo()} SET SITUACAO = 'REGISTRADO', REGISTRADO_EM = IFNULL(REGISTRADO_EM, NOW()), MENSAGEM = '', ATUALIZADO_EM = NOW() WHERE ID = :id`, { id: boleto.ID }, t);
						r.confirmados += 1;
					}
					await concluir(t, ev.ID, 'PROCESSADO', { mensagem: 'Entrada confirmada pelo banco.', titulo, boleto: boleto && boleto.ID });
					return;
				}
				if (ev.TIPO === 'RATEIO') {
					r.avisos.push({ titulo, mensagem: `Boleto do ${ident}: ${descricao(ev)}. Confira o rateio no banco do tipo de recebimento e os dados bancários dos fornecedores.` });
					await concluir(t, ev.ID, 'PROCESSADO', { mensagem: `Rateio de crédito: ${descricao(ev)}.`, titulo, boleto: boleto && boleto.ID });
					return;
				}
				if (ev.TIPO === 'REJEICAO') {
					const msg = `Recusado pelo banco: ${descricao(ev)}.`;
					if (boleto && ['ENVIADO', 'PENDENTE'].includes(boleto.SITUACAO)) {
						await b.executar(`UPDATE ${T.titulo()} SET SITUACAO = 'REJEITADO', MENSAGEM = :m, ATUALIZADO_EM = NOW() WHERE ID = :id`, { m: msg.slice(0, 500), id: boleto.ID }, t);
						await b.executar(`UPDATE ${T.receber()} SET EM_REMESSA = 'N' WHERE CODIGO = :c`, { c: titulo }, t);
						r.avisos.push({ titulo, mensagem: `Boleto do ${ident} rejeitado pelo banco: ${descricao(ev)}. Corrija e use "Registrar no banco".` });
					} else {
						r.avisos.push({ titulo, mensagem: `Instrução do ${ident} recusada pelo banco: ${descricao(ev)}.` });
					}
					r.rejeitados += 1;
					await concluir(t, ev.ID, 'PROCESSADO', { mensagem: msg, titulo, boleto: boleto && boleto.ID });
					return;
				}
				if (ev.TIPO === 'PROTESTO') {
					if (aberto) {
						await b.executar(`UPDATE ${T.receber()} SET CARTORIO = :d WHERE CODIGO = :c`, { d: data, c: titulo }, t);
						await entradaCartorio(t, titulo, data);
					}
					await concluir(t, ev.ID, 'PROCESSADO', { mensagem: aberto ? `Título em cartório (${descricao(ev)}).` : 'Título já baixado.', titulo, boleto: boleto && boleto.ID });
					return;
				}
				if (ev.TIPO === 'BAIXA') {
					if (boleto && ['REGISTRADO', 'ENVIADO'].includes(boleto.SITUACAO)) {
						await b.executar(`UPDATE ${T.titulo()} SET SITUACAO = 'BAIXADO', BAIXADO_EM = NOW(), MENSAGEM = :m, ATUALIZADO_EM = NOW() WHERE ID = :id`, { m: `Baixado no banco: ${descricao(ev)}`.slice(0, 500), id: boleto.ID }, t);
					}
					await b.executar(`UPDATE ${T.receber()} SET BAIXADO_API = 'S' WHERE CODIGO = :c`, { c: titulo }, t);
					// Baixa pedida por nós (título baixado/alterado aqui) não precisa de ação nem de aviso
					const pedida = /pedido|cedente|benefici/i.test(ev.CANAL) || (boleto && !['REGISTRADO', 'ENVIADO'].includes(boleto.SITUACAO));
					let msg = `Boleto baixado no banco (${descricao(ev)}).`;
					if (aberto && !pedida) {
						if (regras.acao09 === 'PERDIDO') {
							await b.executar(`UPDATE ${T.receber()} SET INADIMPLENCIA = :d WHERE CODIGO = :c`, { d: data, c: titulo }, t);
							msg += ' Título marcado como perdido (regra do tipo de recebimento).';
						} else if (regras.acao09 === 'CARTORIO') {
							await b.executar(`UPDATE ${T.receber()} SET CARTORIO = :d WHERE CODIGO = :c`, { d: data, c: titulo }, t);
							await entradaCartorio(t, titulo, data);
							msg += ' Título marcado em cartório (regra do tipo de recebimento).';
						} else if (regras.acao09 === 'BAIXA') {
							const [v] = await b.consultar(`SELECT VALOR + IFNULL(ACRESCIMO, 0) AS v FROM ${T.receber()} WHERE CODIGO = :c`, { c: titulo }, t);
							const res = await receber.baixarPeloBanco(t, { titulo, data, valorPago: n(v && v.v), conta: conv.conta.codigo, historico: `Baixa pelo retorno do banco (${descricao(ev)})` });
							if (res) { msg += ` Título baixado (regra do tipo de recebimento).${avisarIndice(r, titulo, ident, res)}`; r.baixados += 1; }
						} else {
							r.avisos.push({ titulo, mensagem: `O banco baixou o boleto do ${ident} (${descricao(ev)}); o título continua em aberto.` });
						}
					}
					await concluir(t, ev.ID, 'PROCESSADO', { mensagem: msg, titulo, boleto: boleto && boleto.ID });
					return;
				}
				if (ev.TIPO !== 'LIQUIDACAO') {
					await concluir(t, ev.ID, ev.TIPO === 'ALTERACAO' ? 'PROCESSADO' : 'IGNORADO', { mensagem: `Registrado: ${descricao(ev)}.`, titulo, boleto: boleto && boleto.ID });
					if (ev.TIPO !== 'ALTERACAO') r.ignorados += 1;
					return;
				}
				// LIQUIDACAO
				const resultado = await receber.baixarPeloBanco(t, {
					titulo, data, valorPago: n(ev.VALOR_PAGO), juros: n(ev.VALOR_JUROS), desconto: n(ev.VALOR_DESCONTO) + n(ev.VALOR_ABATIMENTO), conta: conv.conta.codigo,
					historico: `Liquidação do boleto ${perfil.nome} ${ev.NOSSO_NUMERO}${ev.CANAL ? ` via ${ev.CANAL}` : ''}`,
				});
				if (boleto) {
					await b.executar(`UPDATE ${T.titulo()} SET SITUACAO = 'LIQUIDADO', LIQUIDADO_EM = NOW(), DATA_PAGAMENTO = :d, VALOR_PAGO = :v, PAGAMENTO_AVISADO = NULL,
						MENSAGEM = :m, ATUALIZADO_EM = NOW() WHERE ID = :id`, { d: data, v: n(ev.VALOR_PAGO), m: resultado ? '' : 'Pago no banco, mas o título já estava baixado.', id: boleto.ID }, t);
				}
				if (!resultado) {
					// Já baixado com o mesmo valor (ex.: pela consulta do SAX desktop antes de ligar o convênio): não é pagamento em dobro
					if (tit && Math.abs(n(tit.pago) - n(ev.VALOR_PAGO)) <= 0.01) {
						await concluir(t, ev.ID, 'IGNORADO', { mensagem: 'Título já estava baixado com o mesmo valor.', titulo, boleto: boleto && boleto.ID });
						r.ignorados += 1;
						return;
					}
					r.avisos.push({ titulo, mensagem: `O boleto ${ev.NOSSO_NUMERO} foi pago no banco (R$ ${b.moeda(ev.VALOR_PAGO)} em ${b.dataBr(data)}), mas o ${ident} já estava baixado. Confira se houve pagamento em dobro.` });
					await concluir(t, ev.ID, 'IGNORADO', { mensagem: 'Título já estava baixado.', titulo, boleto: boleto && boleto.ID });
					r.ignorados += 1;
					return;
				}
				let msgTarifa = '';
				if (n(ev.VALOR_TARIFA) > 0) msgTarifa = await lancarTarifa(t, conv, ev, titulo, baixa);
				// Rateio de crédito no banco: a parte de cada fornecedor sai da conta (o banco já transferiu)
				const msgRateio = await rateio.lancarPagamentos(t, { conv, boleto, titulo, valorPago: n(ev.VALOR_PAGO), data, baixa });
				await concluir(t, ev.ID, 'PROCESSADO', { mensagem: `Título baixado (R$ ${b.moeda(ev.VALOR_PAGO)}).${avisarIndice(r, titulo, ident, resultado)}${msgTarifa}${msgRateio}`, titulo, boleto: boleto && boleto.ID, codBaixa: resultado.cod_baixa });
				r.baixados += 1;
			});
		} catch (e) {
			r.erros += 1;
			await concluir(null, ev.ID, 'ERRO', { mensagem: e.message }).catch(() => {});
			r.avisos.push({ titulo: 0, mensagem: `Ocorrência do nosso número ${ev.NOSSO_NUMERO} não processada: ${e.message}` });
		}
	}
	for (const a of r.avisos) await avisar(conv, { titulo: 'Cobrança registrada', mensagem: a.mensagem, registroId: a.titulo || null });
	return r;
}

/** Título com índice financeiro: avisa quando o banco recebeu outro valor que não o corrigido. Devolve o texto do evento. */
function avisarIndice(r, titulo, ident, baixa) {
	const d = baixa.diferenca_indice;
	if (!d) return '';
	const texto = ` Valor corrigido pelo índice financeiro: de R$ ${b.moeda(d.original)} para R$ ${b.moeda(d.corrigido)}.`;
	if (Math.abs(d.diferenca) < 0.01) return texto;
	const aviso = d.diferenca < 0 ? `R$ ${b.moeda(-d.diferenca)} a menos que o valor corrigido, lançados como desconto` : `R$ ${b.moeda(d.diferenca)} a mais que o valor corrigido, lançados como multa`;
	r.avisos.push({ titulo, mensagem: `O ${ident} foi baixado pelo retorno do banco com ${aviso}.${texto}` });
	return `${texto} O banco recebeu ${aviso}.`;
}

/** Tarifa do banco: título a pagar já baixado na conta (fornecedor, plano e centro da tarifa do tipo de recebimento). */
async function lancarTarifa(t, conv, ev, titulo, baixa) {
	const [tp] = await b.consultar(`SELECT IFNULL(FORNEC_TAR, 0) AS fornecedor, IFNULL(PLANO_TAR, 0) AS plano, IFNULL(CENTRO_TAR, 0) AS centro FROM ${T.tipo()} WHERE CODIGO = :tipo`, { tipo: conv.tipo }, t);
	if (!tp || !n(tp.fornecedor) || !n(tp.plano)) return ` Tarifa de R$ ${b.moeda(ev.VALOR_TARIFA)} não lançada: informe fornecedor e plano da tarifa no tipo de recebimento.`;
	const [tit] = titulo ? await b.consultar(`SELECT TRIM(DOCUMENTO) AS doc, FILIAL AS filial FROM ${T.receber()} WHERE CODIGO = :c`, { c: titulo }, t) : [null];
	const data = dataIso(ev.DATA_CREDITO) || dataIso(ev.DATA_OCORRENCIA) || b.agora().data;
	// A baixa do título já soltou a trava do COD_BAIXA; a tarifa pega a dela (mesma transação)
	await b.comTravaCodBaixa(() => baixa.gerarPagamentoBaixado(t, [], {
		data, valor: n(ev.VALOR_TARIFA), plano: n(tp.plano), centro: n(tp.centro), filial: n(tit && tit.filial) || conv.filial, fornecedor: n(tp.fornecedor),
		conta: conv.conta.codigo, tipoPagamento: conv.tipo, documento: `TAR ${digitos(ev.NOSSO_NUMERO) || ev.ID}`.slice(0, 50),
		historico: `Tarifa do boleto ${ev.NOSSO_NUMERO || ''} (${titulo ? `título ${tit && tit.doc ? tit.doc : titulo}` : 'retorno do banco'})`, conciliar: false,
	}));
	return ` Tarifa de R$ ${b.moeda(ev.VALOR_TARIFA)} lançada.`;
}

/** Aviso de pagamento pelo webhook: marca o boleto (a baixa vem pela conferência das movimentações). */
async function marcarAvisado(conv, nossoNumero) {
	if (!nossoNumero) return 0;
	return b.executar(`UPDATE ${T.titulo()} SET PAGAMENTO_AVISADO = NOW(), ATUALIZADO_EM = NOW() WHERE CONVENIO_ID = :c AND NOSSO_NUMERO = :nn AND SITUACAO IN ('REGISTRADO','ENVIADO')`,
		{ c: conv.id, nn: nossoNumero });
}

module.exports = { gravar, processar, localizar, marcarAvisado, ErroCobranca };
