const crypto = require('crypto');
const { b, T, ErroCobranca, ehArquivo, nomeCanal, layoutDe, n, texto, data } = require('./comum');
const convenios = require('./convenio');
const montagem = require('./montagem');
const registro = require('./registro');
const rateio = require('./rateio');

/*
 * Remessa CNAB (240 ou 400, conforme o convênio) da cobrança registrada (canal CNAB do convênio): junta os comandos da fila do convênio (REGISTRAR →
 * entrada, ALTERAR → vencimento/valor, BAIXAR → pedido de baixa) num arquivo do layout do banco (perfil.cnab240 ou
 * perfil.cnab400).
 *   - número do arquivo = tip_rece.SEQ_REMESSA (o mesmo do desktop), com trava; nome no padrão do banco (ex.: cbDDMMnn.rem)
 *   - entrada: o boleto passa a ENVIADO (confirmado pelo retorno, ocorrência 02) e o título fica "em remessa"
 *     (ct_receb.EM_REMESSA/NOME_REMESSA, como o desktop); o código de barras é recalculado com os dados de agora
 *   - título que não pode mais ir ao banco (baixado, agrupado...) sai da fila com o motivo
 *   - o arquivo fica guardado (conteúdo e hash); o usuário baixa e envia ao banco (BAIXADA); descartar devolve os
 *     comandos à fila (o número usado não volta: o banco aceita número maior que o anterior)
 */

const MOVIMENTO = { REGISTRAR: 'ENTRADA', BAIXAR: 'BAIXA' };

async function convenioCnab(id, t = null) {
	const [l] = await b.consultar(`SELECT TIPO_RECEBIMENTO_ID AS tipo FROM ${T.convenio()} WHERE ID = :id`, { id: n(id) }, t);
	if (!l) throw new ErroCobranca(404, 'Convênio de cobrança não encontrado.');
	const conv = await convenios.ler(l.tipo, t);
	if (!ehArquivo(conv.canal)) throw new ErroCobranca(422, 'O convênio não é de arquivo de remessa.');
	return conv;
}

/**
 * Boleto para comandos sem título (excluído) ou de baixa: dados do que foi enviado ao banco. O pagador vem do cadastro
 * quando o título ainda existe (no CNAB 400 ele vai em todo registro); sem ele, o banco identifica pelo nosso número.
 */
async function boletoDoEnviado(t, x) {
	const tit = await montagem.lerTitulo(t, x.CONTA_RECEBER_ID);
	const cad = tit ? await montagem.lerPagador(t, n(tit.RESPONSAVEL) || tit.CLIENTE) : null;
	return {
		titulo: n(x.CONTA_RECEBER_ID), seuNumero: texto(x.SEU_NUMERO) || String(x.CONTA_RECEBER_ID), identificacao: String(x.CONTA_RECEBER_ID),
		nossoNumero: n(x.NOSSO_NUMERO), valor: Number(x.VALOR) || 0, vencimento: data(x.VENCIMENTO), emissao: data(x.CRIADO_EM) || b.agora().data,
		parcela: 1, especie: 'DM', aceite: false, juros: null, multa: null, desconto: null, protesto: null, negativacao: null, mensagens: [],
		pagador: cad ? montagem.pagadorDe(cad) : { documento: '', nome: '', endereco: '', bairro: '', cidade: '', cep: '', uf: '', email: '' },
	};
}

/** Prévia: o que entraria na próxima remessa do convênio. */
async function pendentes(convenioId) {
	return b.consultar(`SELECT F.ID AS fila, F.OPERACAO AS operacao, F.DADOS AS dados, F.CONTA_RECEBER_ID AS titulo, X.NOSSO_NUMERO_TEXTO AS nosso_numero,
			TRIM(R.DOCUMENTO) AS documento, R.VALOR AS valor, R.VENCIMENTO AS vencimento, F.CRIADO_EM AS criado_em
		FROM ${T.fila()} F LEFT JOIN ${T.titulo()} X ON X.ID = F.COBRANCA_TITULO_ID LEFT JOIN ${T.receber()} R ON R.CODIGO = F.CONTA_RECEBER_ID
		WHERE F.CONVENIO_ID = :c AND F.SITUACAO = 'PENDENTE' ORDER BY F.ID`, { c: n(convenioId) });
}

/** Gera a remessa com os comandos pendentes. Devolve { id, nsa, nome, titulos, valor, ignorados: [{titulo, motivo}] }. */
async function gerar(convenioId, usuario) {
	const conv = await convenioCnab(convenioId);
	const perfil = require('./bancos').perfil(conv.banco);
	const layout = layoutDe(perfil, conv.canal);
	if (!layout) throw new ErroCobranca(422, `O ${perfil.nome} ainda não tem remessa ${nomeCanal(conv.canal)} no MaestriaTech.`);
	if (!conv.ativo) throw new ErroCobranca(409, 'A cobrança pelo MaestriaTech está desligada neste tipo de recebimento.');
	const empresa = await convenios.empresa(conv);
	return b.emTransacao(null, async (t) => {
		// Trava a sequência de remessas do tipo (a mesma do desktop) e os comandos pendentes
		const [seq] = await b.consultar(`SELECT IFNULL(SEQ_REMESSA, 1) AS nsa FROM ${T.tipo()} WHERE CODIGO = :tipo FOR UPDATE`, { tipo: conv.tipo }, t);
		const fila = await b.consultar(`SELECT * FROM ${T.fila()} WHERE CONVENIO_ID = :c AND SITUACAO = 'PENDENTE' ORDER BY ID FOR UPDATE`, { c: conv.id }, t);
		const itens = [];
		const ignorados = [];
		for (const f of fila) {
			const [x] = await b.consultar(`SELECT * FROM ${T.titulo()} WHERE ID = :id FOR UPDATE`, { id: f.COBRANCA_TITULO_ID }, t);
			if (!x) { ignorados.push({ fila: f.ID, titulo: f.CONTA_RECEBER_ID, motivo: 'Boleto não encontrado.' }); continue; }
			if (f.OPERACAO === 'REGISTRAR') {
				let local;
				let divisao = null;
				try {
					local = await registro.prepararLocal(t, conv, x.ID, x.CONTA_RECEBER_ID, { refazer: true });
					// Rateio de crédito no banco (segmentos Y-50): faltando dado bancário, o título fica de fora com o motivo
					if (conv.rateio === 'S') divisao = await rateio.paraBoleto(t, conv, empresa);
				} catch (e) {
					ignorados.push({ fila: f.ID, titulo: x.CONTA_RECEBER_ID, motivo: e.message, rejeitar: x.ID });
					continue;
				}
				itens.push({ fila: f, x, movimento: 'ENTRADA', boleto: { ...local.boleto, nossoNumero: local.nossoNumero, rateio: divisao }, texto: local.texto, valor: local.valor, vencimento: local.vencimento });
			} else if (f.OPERACAO === 'ALTERAR') {
				const dados = f.DADOS ? JSON.parse(f.DADOS) : {};
				let local;
				try {
					local = await registro.prepararLocal(t, conv, x.ID, x.CONTA_RECEBER_ID, { refazer: true });
				} catch (e) {
					ignorados.push({ fila: f.ID, titulo: x.CONTA_RECEBER_ID, motivo: e.message });
					continue;
				}
				const boleto = { ...local.boleto, nossoNumero: local.nossoNumero };
				// A varredura já troca a alteração de valor por baixa + boleto novo nestes bancos (registro.substituirPorArquivo)
				if (dados.valor !== undefined && registro.valorPorSubstituicao(conv)) {
					ignorados.push({ fila: f.ID, titulo: x.CONTA_RECEBER_ID, motivo: `O ${perfil.nome} não altera o valor do boleto por arquivo.` });
					continue;
				}
				if (dados.vencimento) itens.push({ fila: f, x, movimento: 'VENCIMENTO', boleto, texto: local.texto, valor: local.valor, vencimento: local.vencimento });
				if (dados.valor !== undefined) itens.push({ fila: f, x, movimento: 'VALOR', boleto, texto: local.texto, valor: local.valor, vencimento: local.vencimento, repetido: !!dados.vencimento });
			} else if (MOVIMENTO[f.OPERACAO]) {
				itens.push({ fila: f, x, movimento: MOVIMENTO[f.OPERACAO], boleto: await boletoDoEnviado(t, x), texto: x.NOSSO_NUMERO_TEXTO, valor: Number(x.VALOR) || 0, vencimento: data(x.VENCIMENTO) });
			}
		}
		// Comandos que não podem ir ao banco saem da fila agora (entrada: boleto rejeitado com o motivo)
		for (const ig of ignorados) {
			await b.executar(`UPDATE ${T.fila()} SET SITUACAO = 'ERRO', MENSAGEM = :m, CONCLUIDO_EM = NOW() WHERE ID = :id`, { m: String(ig.motivo).slice(0, 500), id: ig.fila }, t);
			if (ig.rejeitar) await b.executar(`UPDATE ${T.titulo()} SET SITUACAO = 'REJEITADO', MENSAGEM = :m, ATUALIZADO_EM = NOW() WHERE ID = :id`, { m: String(ig.motivo).slice(0, 500), id: ig.rejeitar }, t);
		}
		if (!itens.length) throw new ErroCobranca(422, ignorados.length ? `Nenhum título pôde ir para a remessa: ${ignorados.map((i) => i.motivo).join(' ')}` : 'Não há títulos na fila para enviar ao banco.', { ignorados });

		const nsa = n(seq && seq.nsa) || 1;
		const agora = new Date();
		const arq = layout.gerarRemessa({ convenio: conv, empresa, nsa, data: agora, itens: itens.map((i) => ({ movimento: i.movimento, boleto: i.boleto })) });
		const hash = crypto.createHash('sha256').update(arq.conteudo).digest('hex');
		const titulos = new Set(itens.map((i) => i.x.CONTA_RECEBER_ID)).size;
		const valor = Math.round(itens.filter((i) => i.movimento === 'ENTRADA').reduce((s, i) => s + i.valor, 0) * 100) / 100;
		const id = await b.inserir(`INSERT INTO ${T.remessa()} (CONVENIO_ID, NSA, NOME_ARQUIVO, SITUACAO, QTD_TITULOS, QTD_REGISTROS, VALOR_TOTAL, CONTEUDO, HASH, GERADA_EM, GERADA_POR)
			VALUES (:c, :nsa, :nome, 'GERADA', :qt, :qr, :v, :cont, :hash, NOW(), :u)`,
		{ c: conv.id, nsa, nome: arq.nome, qt: titulos, qr: arq.registros || 0, v: valor, cont: arq.conteudo, hash, u: n(usuario) }, t);
		for (const i of itens) {
			await b.inserir(`INSERT INTO ${T.remessaItem()} (REMESSA_ID, FILA_ID, COBRANCA_TITULO_ID, CONTA_RECEBER_ID, MOVIMENTO, NOSSO_NUMERO_TEXTO, VALOR, VENCIMENTO)
				VALUES (:r, :f, :x, :cr, :m, :nt, :v, :ve)`, { r: id, f: i.fila.ID, x: i.x.ID, cr: i.x.CONTA_RECEBER_ID, m: i.movimento, nt: i.texto || '', v: i.valor, ve: i.vencimento || null }, t);
			if (i.repetido) continue;
			await b.executar(`UPDATE ${T.fila()} SET SITUACAO = 'EM_REMESSA', REMESSA_ID = :r, MENSAGEM = :m WHERE ID = :id`, { r: id, m: `Na remessa ${nsa} (${arq.nome}).`, id: i.fila.ID }, t);
			if (i.movimento === 'ENTRADA') {
				await rateio.gravarDoBoleto(t, i.x.ID, i.boleto.rateio);
				await b.executar(`UPDATE ${T.titulo()} SET SITUACAO = 'ENVIADO', REMESSA_ID = :r, VALOR = :v, VENCIMENTO = :ve, MENSAGEM = '', ATUALIZADO_EM = NOW() WHERE ID = :id`,
					{ r: id, v: i.valor, ve: i.vencimento, id: i.x.ID }, t);
				await b.executar(`UPDATE ${T.receber()} SET EM_REMESSA = 'S', NOME_REMESSA = :nome WHERE CODIGO = :c`, { nome: arq.nome, c: i.x.CONTA_RECEBER_ID }, t);
			} else if (i.movimento === 'BAIXA') {
				await b.executar(`UPDATE ${T.titulo()} SET SITUACAO = 'BAIXADO', BAIXADO_EM = NOW(), MENSAGEM = :m, ATUALIZADO_EM = NOW() WHERE ID = :id`, { m: `Pedido de baixa na remessa ${nsa}.`, id: i.x.ID }, t);
			} else {
				await b.executar(`UPDATE ${T.titulo()} SET VALOR = :v, VENCIMENTO = :ve, ATUALIZADO_EM = NOW() WHERE ID = :id`, { v: i.valor, ve: i.vencimento, id: i.x.ID }, t);
			}
		}
		await b.executar(`UPDATE ${T.tipo()} SET SEQ_REMESSA = :p, GERACAO_ULT_ARQUIVO = CURDATE() WHERE CODIGO = :tipo`, { p: nsa + 1, tipo: conv.tipo }, t);
		return { id, nsa, nome: arq.nome, titulos, registros: arq.registros || 0, valor, ignorados: ignorados.map(({ titulo, motivo }) => ({ titulo, motivo })) };
	});
}

async function ler(id, t = null) {
	const [r] = await b.consultar(`SELECT * FROM ${T.remessa()} WHERE ID = :id`, { id: n(id) }, t);
	if (!r) throw new ErroCobranca(404, 'Remessa não encontrada.');
	return r;
}

/** Arquivo para baixar (e enviar ao banco). A primeira vez marca a remessa como BAIXADA. */
async function arquivo(id, usuario) {
	const r = await ler(id);
	if (r.SITUACAO === 'DESCARTADA') throw new ErroCobranca(409, 'A remessa foi descartada.');
	if (r.SITUACAO === 'GERADA') {
		await b.emTransacao(null, async (t) => {
			await b.executar(`UPDATE ${T.remessa()} SET SITUACAO = 'BAIXADA', BAIXADA_EM = NOW(), BAIXADA_POR = :u WHERE ID = :id AND SITUACAO = 'GERADA'`, { u: n(usuario), id: r.ID }, t);
			await b.executar(`UPDATE ${T.fila()} SET SITUACAO = 'FEITO', CONCLUIDO_EM = NOW() WHERE REMESSA_ID = :id AND SITUACAO = 'EM_REMESSA'`, { id: r.ID }, t);
		});
	}
	return { nome: r.NOME_ARQUIVO, conteudo: r.CONTEUDO, primeira: r.SITUACAO === 'GERADA' };
}

/** Descarta a remessa (não enviada ao banco): os comandos voltam para a fila. */
async function descartar(id, usuario, motivo = '') {
	return b.emTransacao(null, async (t) => {
		const [r] = await b.consultar(`SELECT * FROM ${T.remessa()} WHERE ID = :id FOR UPDATE`, { id: n(id) }, t);
		if (!r) throw new ErroCobranca(404, 'Remessa não encontrada.');
		if (r.SITUACAO === 'DESCARTADA') throw new ErroCobranca(409, 'A remessa já foi descartada.');
		const [ret] = await b.consultar(`SELECT COUNT(*) AS q FROM ${T.evento()} E JOIN ${T.remessaItem()} I ON I.COBRANCA_TITULO_ID = E.COBRANCA_TITULO_ID
			WHERE I.REMESSA_ID = :id AND E.ORIGEM = 'RETORNO' AND E.CRIADO_EM > (SELECT GERADA_EM FROM ${T.remessa()} WHERE ID = :id)`, { id: r.ID }, t);
		if (n(ret && ret.q) > 0) throw new ErroCobranca(409, 'O banco já devolveu ocorrências dos títulos desta remessa: ela foi processada e não pode ser descartada.');
		const itens = await b.consultar(`SELECT * FROM ${T.remessaItem()} WHERE REMESSA_ID = :id`, { id: r.ID }, t);
		for (const i of itens) {
			await b.executar(`UPDATE ${T.fila()} SET SITUACAO = 'PENDENTE', REMESSA_ID = 0, MENSAGEM = :m, CONCLUIDO_EM = NULL, PROXIMA_TENTATIVA = NOW() WHERE ID = :f`,
				{ m: `Remessa ${r.NSA} descartada.`, f: i.FILA_ID }, t);
			if (i.MOVIMENTO === 'ENTRADA') {
				await b.executar(`UPDATE ${T.titulo()} SET SITUACAO = 'PENDENTE', REMESSA_ID = 0, ATUALIZADO_EM = NOW() WHERE ID = :id AND SITUACAO = 'ENVIADO'`, { id: i.COBRANCA_TITULO_ID }, t);
				await b.executar(`UPDATE ${T.receber()} SET EM_REMESSA = 'N', NOME_REMESSA = '' WHERE CODIGO = :c AND NOME_REMESSA = :nome`, { c: i.CONTA_RECEBER_ID, nome: r.NOME_ARQUIVO }, t);
			} else if (i.MOVIMENTO === 'BAIXA') {
				await b.executar(`UPDATE ${T.titulo()} SET SITUACAO = IF(REGISTRADO_EM IS NULL, 'ENVIADO', 'REGISTRADO'), BAIXADO_EM = NULL, ATUALIZADO_EM = NOW() WHERE ID = :id AND SITUACAO = 'BAIXADO'`, { id: i.COBRANCA_TITULO_ID }, t);
			}
		}
		await b.executar(`UPDATE ${T.remessa()} SET SITUACAO = 'DESCARTADA', DESCARTADA_EM = NOW(), DESCARTADA_POR = :u, OBSERVACAO = :o WHERE ID = :id`,
			{ u: n(usuario), o: String(motivo || '').slice(0, 500), id: r.ID }, t);
		return { id: r.ID, nsa: r.NSA, itens: itens.length };
	});
}

module.exports = { gerar, arquivo, descartar, ler, pendentes, convenioCnab };
