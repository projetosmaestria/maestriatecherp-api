const convenios = require('./convenio');
const registro = require('./registro');
const conferencia = require('./conferencia');
const remessa = require('./remessa');
const retorno = require('./retorno');
const bancos = require('./bancos');
const tipos = require('./tipos');
const { b, T, ErroCobranca, n, semTabela } = require('./comum');

/*
 * Motor único de cobrança registrada (decisões de 30/11/2026; piloto Sicoob pela API v3 na Ingá).
 *
 *   comum.js        acesso ao banco (o da baixa), tabelas, erro       convenio.js   configuração e credenciais
 *   cofre.js        AES-256-GCM das credenciais                        montagem.js   título → boleto normalizado
 *   http.js         HTTPS com certificado + limite de chamadas         nosso_numero.js  sequência com trava
 *   bancos/         perfil + adaptador de cada banco (756 Sicoob)      registro.js   fila REGISTRAR/ALTERAR/BAIXAR + varredura
 *   eventos.js      ocorrências do banco → baixa pelo serviço único    conferencia.js  movimentações, webhook, teste
 *   cron.js         rotinas (COBRANCA_BANCARIA_AGENDADO=S)
 *
 * A baixa não é do motor: a liquidação chama services/financeiro/baixa/receber.js (baixarPeloBanco), e a baixa manual
 * de um boleto do SAX Web é liberada lá; a varredura comunica ao banco o que mudou no título por qualquer tela.
 */

// Certificado do convênio perto de vencer: aviso no sino uma vez por dia por convênio (empresa + convênio + dia)
const AVISO_CERTIFICADO_DIAS = 30;
const certificadosAvisados = new Set();
async function avisarCertificado(c, hoje = new Date()) {
	const validade = c.credenciais && c.credenciais.validade ? new Date(c.credenciais.validade) : null;
	if (!validade || Number.isNaN(validade.getTime()) || c.certificado_origem === 'D' || c.canal === 'CNAB240') return false;
	const dias = require('../../fiscal/dfe/certificado').diasParaVencer(validade, hoje);
	if (dias > AVISO_CERTIFICADO_DIAS) return false;
	let emp = '_';
	try { emp = require('../../../utils/banco_empresa').prefixo(); } catch (e) { emp = '_'; }
	const chave = `${emp}|${c.id}|${hoje.toISOString().slice(0, 10)}`;
	if (certificadosAvisados.has(chave)) return false;
	certificadosAvisados.add(chave);
	const nome = (bancos.perfil(c.banco) || {}).nome || 'banco';
	return require('./aviso').avisar(c, {
		titulo: dias < 0 ? `Certificado da cobrança vencido (${nome})` : `Certificado da cobrança vence em ${dias} ${dias === 1 ? 'dia' : 'dias'} (${nome})`,
		mensagem: `${dias < 0 ? 'O certificado' : 'O certificado digital'} usado na cobrança registrada do tipo de recebimento ${c.tipo} ${dias < 0 ? 'venceu' : `vence em ${validade.toLocaleDateString('pt-BR')}`}. ${dias < 0 ? 'Os boletos deste tipo não estão indo ao banco: ' : 'Para os boletos continuarem indo ao banco, '}gere o certificado novo no portal do ${nome} e envie em Financeiro > Tipos de recebimento > Cobrança registrada.`,
		link: `financial/receipt_type/edit/${c.tipo}`,
	});
}

/** Rotina de uma empresa: varredura + fila de cada convênio ativo; com conferir = true, também as movimentações. */
/**
 * Varredura + fila de todos os convênios ativos; com conferir, também a conferência. desde ("conferir a partir de", só
 * com tipo): a conferência daquele tipo de recebimento recomeça na data informada; os demais seguem de onde pararam.
 * completa: nos bancos com consulta por título (Cresol), consulta todos os boletos em aberto, não só os que vencem logo.
 */
async function rotina({ conferir = false, desde = '', tipo = 0, completa = false } = {}) {
	if (desde) {
		if (!n(tipo)) throw new ErroCobranca(422, 'Informe o tipo de recebimento para conferir a partir de uma data.');
		conferencia.validarDesde(desde);
	}
	const lista = await convenios.ativos();
	const r = { convenios: lista.length, novos: 0, alterar: 0, baixar: 0, fila: null, conferencias: [] };
	for (const c of lista) {
		try {
			const s = await registro.sincronizar(c);
			r.novos += s.novos; r.alterar += s.alterar; r.baixar += s.baixar;
		} catch (e) {
			console.error(`[Cobrança registrada] Varredura do tipo ${c.tipo}:`, e.message);
		}
	}
	if (lista.length) r.fila = await registro.processarFila();
	if (conferir) {
		for (const c of lista) {
			await avisarCertificado(c).catch(() => false);
			try {
				const doTipo = desde && n(c.tipo) === n(tipo);
				r.conferencias.push({ tipo: c.tipo, ...(await conferencia.conferir(c, { desde: doTipo ? desde : '', completa })) });
			} catch (e) {
				await convenios.anotar(c.id, { ULTIMA_MENSAGEM: `Conferência não feita: ${e.message}`.slice(0, 500) }).catch(() => {});
				r.conferencias.push({ tipo: c.tipo, erro: e.message });
			}
		}
	}
	return r;
}

/** Boletos de títulos (para as telas: situação no banco de cada título). */
async function situacaoDosTitulos(codigos) {
	const lista = [...new Set((codigos || []).map(n).filter((x) => x > 0))];
	if (!lista.length) return new Map();
	try {
		const linhas = await b.consultar(`SELECT X.CONTA_RECEBER_ID AS titulo, X.ID AS id, X.SITUACAO AS situacao, X.NOSSO_NUMERO_TEXTO AS nosso_numero, X.MENSAGEM AS mensagem,
				X.LINHA_DIGITAVEL AS linha_digitavel, X.PIX_COPIA_COLA AS pix, X.REGISTRADO_EM AS registrado_em, X.PAGAMENTO_AVISADO AS pagamento_avisado,
				X.VALOR AS valor, X.VENCIMENTO AS vencimento, (SELECT C.BANCO FROM ${T.convenio()} C WHERE C.ID = X.CONVENIO_ID) AS banco,
				(SELECT F.OPERACAO FROM ${T.fila()} F WHERE F.COBRANCA_TITULO_ID = X.ID AND F.SITUACAO IN ('PENDENTE','PROCESSANDO') ORDER BY F.ID LIMIT 1) AS comando_pendente
			FROM ${T.titulo()} X WHERE X.CONTA_RECEBER_ID IN (:lista) ORDER BY X.ID`, { lista });
		// pdf_banco: o banco emite a 2ª via em PDF pela API (Sicoob e Inter; a Cresol e o Itaú não)
		const pdfDo = (banco) => { try { return !!(bancos.perfil(banco).capacidades || {}).pdf; } catch (e) { return false; } };
		return new Map(linhas.map((l) => [n(l.titulo), { ...l, pdf_banco: pdfDo(l.banco) }])); // o último boleto de cada título fica no mapa
	} catch (e) {
		if (semTabela(e)) return new Map();
		throw e;
	}
}

/** Histórico de um título no banco: boletos, comandos e ocorrências. */
async function historicoDoTitulo(codigo) {
	const c = n(codigo);
	const boletos = await b.consultar(`SELECT ID AS id, SITUACAO AS situacao, NOSSO_NUMERO_TEXTO AS nosso_numero, VALOR AS valor, VENCIMENTO AS vencimento,
		LINHA_DIGITAVEL AS linha_digitavel, MENSAGEM AS mensagem, ORIGEM AS origem, CRIADO_EM AS criado_em, REGISTRADO_EM AS registrado_em,
		LIQUIDADO_EM AS liquidado_em, BAIXADO_EM AS baixado_em, DATA_PAGAMENTO AS data_pagamento, VALOR_PAGO AS valor_pago
		FROM ${T.titulo()} WHERE CONTA_RECEBER_ID = :c ORDER BY ID DESC`, { c });
	const comandos = await b.consultar(`SELECT ID AS id, OPERACAO AS operacao, DADOS AS dados, SITUACAO AS situacao, TENTATIVAS AS tentativas, MENSAGEM AS mensagem,
		CRIADO_EM AS criado_em, CONCLUIDO_EM AS concluido_em FROM ${T.fila()} WHERE CONTA_RECEBER_ID = :c ORDER BY ID DESC LIMIT 50`, { c });
	const ocorrencias = await b.consultar(`SELECT ID AS id, ORIGEM AS origem, TIPO AS tipo, DATA_OCORRENCIA AS data, DATA_CREDITO AS data_credito, VALOR_PAGO AS valor_pago,
		VALOR_JUROS AS juros, VALOR_DESCONTO AS desconto, VALOR_TARIFA AS tarifa, CANAL AS canal, SITUACAO AS situacao, MENSAGEM AS mensagem, CRIADO_EM AS criado_em
		FROM ${T.evento()} WHERE CONTA_RECEBER_ID = :c ORDER BY ID DESC LIMIT 50`, { c });
	return { boletos, comandos: comandos.map((x) => ({ ...x, dados: x.dados ? JSON.parse(x.dados) : null })), ocorrencias };
}

// Dados do pagador que não saem na consulta de diagnóstico
const PAGADOR = /^(pagador|docPagador|tipoPagador|sacado|nomePagador|cpfCnpj|email|telefone)/i;
const semPagador = (x) => (Array.isArray(x) ? x.map(semPagador) : x && typeof x === 'object'
	? Object.fromEntries(Object.entries(x).filter(([k]) => !PAGADOR.test(k)).map(([k, v]) => [k, semPagador(v)])) : x);

/**
 * Diagnóstico (só leitura): consulta no banco o boleto de um título pelo id gravado (ou pelo nosso número) e devolve a
 * resposta do banco sem os dados do pagador e o que a conferência faria com ela.
 */
async function consultarNoBanco(codigo) {
	const c = n(codigo);
	const [tit] = await b.consultar(`SELECT CODIGO AS codigo, TIPO_RECEBIMENTO AS tipo, TRIM(NUM_BLOQUETO) AS bloqueto, VENCIMENTO AS vencimento, VALOR_PAGO AS pago,
		TRIM(IFNULL(BOLETO_API_ID, '')) AS boleto_api_id FROM ${T.receber()} WHERE CODIGO = :c`, { c });
	if (!tit) throw new ErroCobranca(404, 'Título não encontrado.');
	const conv = await convenios.ativoDoTipo(tit.tipo);
	if (!conv) throw new ErroCobranca(409, `O tipo de recebimento ${tit.tipo} do título não tem a cobrança registrada ligada.`);
	const perfil = bancos.perfil(conv.banco);
	const bol = await registro.boletoAtual(null, c).catch(() => null);
	let idBanco = String((bol && bol.ID_BANCO) || '').trim();
	if (!idBanco && perfil.colunaIdReceber) {
		const [x] = await b.consultar(`SELECT TRIM(IFNULL(${perfil.colunaIdReceber}, '')) AS id FROM ${T.receber()} WHERE CODIGO = :c`, { c });
		idBanco = (x && x.id) || '';
	}
	idBanco = idBanco || tit.boleto_api_id;
	const nossoNumero = bol ? n(bol.NOSSO_NUMERO) : n(String(tit.bloqueto || '').replace(/\D/g, '').slice(2, 13)) || n(tit.bloqueto);
	const { api } = await convenios.cliente(conv);
	const reg = await api.consultar(nossoNumero, { idBanco, vencimento: tit.vencimento instanceof Date ? tit.vencimento.toISOString().slice(0, 10) : String(tit.vencimento || '').slice(0, 10) });
	const evento = reg && perfil.traduzirMovimento ? perfil.traduzirMovimento(reg) : null;
	return {
		titulo: c, tipo: tit.tipo, banco: perfil.nome, nosso_numero: tit.bloqueto, id_banco: idBanco || null, titulo_baixado: n(tit.pago) > 0,
		encontrado: !!reg, situacao_banco: reg ? (reg.situacao || reg.status || null) : null,
		conferencia: evento ? { tipo: evento.tipo, data: evento.dataOcorrencia, valor_pago: evento.valorPago, juros: evento.juros, desconto: evento.desconto, tarifa: evento.tarifa }
			: (reg ? 'Nada a baixar: o boleto não está pago nem baixado no banco.' : 'O banco não encontrou o boleto.'),
		resposta_banco: reg ? semPagador(reg) : null,
	};
}

/** 2ª via com o PDF do banco (Base64). */
async function segundaViaDoBanco(codigo) {
	const atual = await registro.boletoAtual(null, codigo);
	if (!atual || !['REGISTRADO', 'LIQUIDADO'].includes(atual.SITUACAO)) throw new ErroCobranca(409, 'O título não tem boleto registrado no banco pelo MaestriaTech.');
	const [cv] = await b.consultar(`SELECT TIPO_RECEBIMENTO_ID AS tipo FROM ${T.convenio()} WHERE ID = :id`, { id: atual.CONVENIO_ID });
	const conv = await convenios.ler(cv.tipo);
	const p = bancos.perfil(conv.banco);
	if (!(p.capacidades && p.capacidades.pdf) || conv.canal === 'CNAB240') {
		throw new ErroCobranca(422, `O ${p.nome} não emite a 2ª via pela API${conv.canal === 'CNAB240' ? ' na cobrança por arquivo de remessa' : ''}: use a 2ª via do boleto em Recebimentos > Cobranças, que tem a mesma linha digitável.`);
	}
	const { api } = await convenios.cliente(conv);
	const r = await api.segundaVia(atual.NOSSO_NUMERO, { idBanco: String(atual.ID_BANCO || '').trim() });
	if (!r.pdf) throw new ErroCobranca(502, 'O banco não devolveu o PDF do boleto.');
	return { pdf: r.pdf, nome: `boleto_${atual.NOSSO_NUMERO_TEXTO || atual.NOSSO_NUMERO}.pdf` };
}

module.exports = {
	avisarCertificado,
	convenios, registro, conferencia, remessa, retorno, bancos, tipos, rotina, situacaoDosTitulos, historicoDoTitulo, segundaViaDoBanco, consultarNoBanco, ErroCobranca,
};
