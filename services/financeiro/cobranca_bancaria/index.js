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

/** Rotina de uma empresa: varredura + fila de cada convênio ativo; com conferir = true, também as movimentações. */
async function rotina({ conferir = false } = {}) {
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
			try {
				r.conferencias.push({ tipo: c.tipo, ...(await conferencia.conferir(c)) });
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
				X.VALOR AS valor, X.VENCIMENTO AS vencimento,
				(SELECT F.OPERACAO FROM ${T.fila()} F WHERE F.COBRANCA_TITULO_ID = X.ID AND F.SITUACAO IN ('PENDENTE','PROCESSANDO') ORDER BY F.ID LIMIT 1) AS comando_pendente
			FROM ${T.titulo()} X WHERE X.CONTA_RECEBER_ID IN (:lista) ORDER BY X.ID`, { lista });
		return new Map(linhas.map((l) => [n(l.titulo), l])); // o último boleto de cada título fica no mapa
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

/** 2ª via com o PDF do banco (Base64). */
async function segundaViaDoBanco(codigo) {
	const atual = await registro.boletoAtual(null, codigo);
	if (!atual || !['REGISTRADO', 'LIQUIDADO'].includes(atual.SITUACAO)) throw new ErroCobranca(409, 'O título não tem boleto registrado no banco pelo SAX Web.');
	const [cv] = await b.consultar(`SELECT TIPO_RECEBIMENTO_ID AS tipo FROM ${T.convenio()} WHERE ID = :id`, { id: atual.CONVENIO_ID });
	const conv = await convenios.ler(cv.tipo);
	const { api } = await convenios.cliente(conv);
	const r = await api.segundaVia(atual.NOSSO_NUMERO);
	if (!r.pdf) throw new ErroCobranca(502, 'O banco não devolveu o PDF do boleto.');
	return { pdf: r.pdf, nome: `boleto_${atual.NOSSO_NUMERO_TEXTO || atual.NOSSO_NUMERO}.pdf` };
}

module.exports = {
	convenios, registro, conferencia, remessa, retorno, bancos, tipos, rotina, situacaoDosTitulos, historicoDoTitulo, segundaViaDoBanco, ErroCobranca,
};
