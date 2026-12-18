const { b, T, ErroCobranca, ehArquivo, texto, n, agoraTexto, hoje, data } = require('./comum');
const convenios = require('./convenio');
const montagem = require('./montagem');
const rateio = require('./rateio');
const nossoNumero = require('./nosso_numero');
const { avisar } = require('./aviso');

/*
 * Registro, alteração e baixa no banco por uma fila única (cobranca_fila), com nova tentativa em falha de comunicação.
 *
 * Varredura (sincronizar), por convênio ativo, a cada poucos minutos:
 *   1. registro automático: títulos novos do tipo, de QUALQUER rotina (faturamento, contratos, lançamento manual,
 *      desmembramento, desktop...), lançados a partir de REGISTRAR_A_PARTIR_DE, em aberto, com valor, vencimento de hoje
 *      em diante, sem nosso número e fora de remessa → REGISTRAR;
 *   2. título alterado depois do registro (valor ou vencimento diferentes do boleto, por qualquer tela) → ALTERAR;
 *   3. título que deixou de precisar do boleto (excluído, baixado fora do banco, agrupado, trocado de tipo) → BAIXAR.
 * Os passos 2 e 3 também cobrem o que é feito no desktop, sem ganchos nas outras telas.
 *
 * Fila: PENDENTE → PROCESSANDO → FEITO | ERRO. Falha de comunicação (tempo esgotado, 429, 5xx) volta para PENDENTE
 * com espera crescente; rejeição do banco (dados inválidos) é ERRO na hora, o título fica REJEITADO com a mensagem e
 * quem configurou o convênio é avisado no sino. Depois de um tempo esgotado no registro, a nova tentativa consulta o
 * banco antes de reenviar (para não registrar duas vezes).
 *
 * Banco que identifica o boleto por um id próprio (Cresol): o id devolvido no registro fica em cobranca_titulo.ID_BANCO
 * (e na coluna do desktop, ex.: ct_receb.CRESOL_ID) e vai junto em consultar/alterar/baixar. Banco que não altera o
 * valor pela API (capacidades.alterarValor = false): a alteração de valor baixa o boleto no banco e registra um novo.
 * O mesmo vale para o arquivo sem instrução de alteração de valor (CNAB 400 do Sicredi): a baixa do boleto atual e a
 * entrada do novo vão na próxima remessa, e o boleto novo já pode ser impresso (substituirPorArquivo).
 *
 * Banco que registra em duas fases (Inter: o POST devolve só o codigoSolicitacao e o boleto sai depois): o adaptador
 * devolve { pendente: true, idBanco }; o id fica gravado e o comando volta para a fila; a nova tentativa consulta pelo id
 * e completa o nosso número, a linha digitável e o Pix (sem registrar de novo). Enquanto isso o boleto fica "Na fila".
 */

const MAX_TENTATIVAS = 8;
const ESPERAS_MIN = [1, 5, 15, 30, 60, 120, 240, 480];
const LOTE_VARREDURA = 200;

// ENVIADO = mandado ao banco em remessa CNAB, aguardando a confirmação no retorno (vale como registrado)
const ATIVOS = "('PENDENTE','ENVIADO','REGISTRADO','LIQUIDADO')";
const NO_BANCO = "('ENVIADO','REGISTRADO')";

async function lerCobrancaTitulo(t, id, { travar = false } = {}) {
	const [l] = await b.consultar(`SELECT * FROM ${T.titulo()} WHERE ID = :id ${travar ? 'FOR UPDATE' : ''}`, { id: n(id) }, t);
	return l || null;
}

/** Boleto atual (pendente, registrado ou liquidado) do título, se houver. */
async function boletoAtual(t, contaReceber) {
	const [l] = await b.consultar(`SELECT * FROM ${T.titulo()} WHERE CONTA_RECEBER_ID = :c AND SITUACAO IN ${ATIVOS} ORDER BY ID DESC LIMIT 1`, { c: n(contaReceber) }, t);
	return l || null;
}

/** Comando na fila (não repete um igual que ainda está pendente para o mesmo boleto). */
async function enfileirar(t, { convenio, cobrancaTitulo = 0, contaReceber = 0, operacao, dados = null, usuario = 0 }) {
	const [igual] = await b.consultar(`SELECT ID FROM ${T.fila()} WHERE COBRANCA_TITULO_ID = :ct AND CONTA_RECEBER_ID = :cr AND OPERACAO = :op AND SITUACAO IN ('PENDENTE','PROCESSANDO') LIMIT 1`,
		{ ct: n(cobrancaTitulo), cr: n(contaReceber), op: operacao }, t);
	if (igual) {
		if (dados) await b.executar(`UPDATE ${T.fila()} SET DADOS = :d WHERE ID = :id AND SITUACAO = 'PENDENTE'`, { d: JSON.stringify(dados), id: igual.ID }, t);
		return n(igual.ID);
	}
	return b.inserir(`INSERT INTO ${T.fila()} (CONVENIO_ID, COBRANCA_TITULO_ID, CONTA_RECEBER_ID, OPERACAO, DADOS, SITUACAO, PROXIMA_TENTATIVA, USUARIO_ID, CRIADO_EM)
		VALUES (:c, :ct, :cr, :op, :d, 'PENDENTE', NOW(), :u, NOW())`,
	{ c: convenio.id, ct: n(cobrancaTitulo), cr: n(contaReceber), op: operacao, d: dados ? JSON.stringify(dados) : null, u: n(usuario) }, t);
}

/** Cria o boleto PENDENTE e o comando REGISTRAR. Devolve o id do boleto (ou o já existente). */
async function novoBoleto(t, convenio, contaReceber, { origem = 'A', usuario = 0 } = {}) {
	const atual = await boletoAtual(t, contaReceber);
	if (atual) return { id: n(atual.ID), existente: true, situacao: atual.SITUACAO };
	const id = await b.inserir(`INSERT INTO ${T.titulo()} (CONVENIO_ID, CONTA_RECEBER_ID, SITUACAO, ORIGEM, USUARIO_ID, CRIADO_EM, ATUALIZADO_EM)
		VALUES (:c, :cr, 'PENDENTE', :o, :u, NOW(), NOW())`, { c: convenio.id, cr: n(contaReceber), o: origem, u: n(usuario) }, t);
	await enfileirar(t, { convenio, cobrancaTitulo: id, contaReceber, operacao: 'REGISTRAR', usuario });
	// CNAB: o boleto já nasce com nosso número e linha digitável (pode ser impresso e enviado antes da remessa)
	if (ehArquivo(convenio.canal)) await prepararLocal(t, convenio, id, contaReceber);
	return { id, existente: false, situacao: 'PENDENTE' };
}

/**
 * Canal CNAB: reserva o nosso número (sequência do SAX Web) e calcula o código de barras e a linha digitável do boleto,
 * gravando no título (NUM_BLOQUETO, LINHA_DIGITAVEL) como o desktop. Recalcula quando o valor ou o vencimento mudam
 * (refazer = true). Devolve { nossoNumero, texto, linhaDigitavel, codigoBarras, valor, vencimento }.
 */
async function prepararLocal(t, convenio, boletoId, contaReceber, { refazer = false } = {}) {
	const perfil = require('./bancos').perfil(convenio.banco);
	const formatar = (num) => perfil.formatarNossoNumero(num, { agencia: convenio.conta.agencia, numeroCliente: convenio.numero_cliente, carteira: convenio.carteira });
	const [bol] = await b.consultar(`SELECT NOSSO_NUMERO AS nn FROM ${T.titulo()} WHERE ID = :id`, { id: boletoId }, t);
	let numero = n(bol && bol.nn) || null;
	if (numero && !refazer) return null;
	if (!numero) numero = await nossoNumero.reservar(convenio.tipo, perfil, formatar);
	const dados = await montagem.montar(t, contaReceber, { pix: false });
	const cb = perfil.codigoBarras({ convenio, nossoNumero: numero, valor: dados.valor, vencimento: dados.vencimento, parcela: dados.parcela });
	const texto = formatar(numero);
	await b.executar(`UPDATE ${T.titulo()} SET NOSSO_NUMERO = :nn, NOSSO_NUMERO_TEXTO = :nt, SEU_NUMERO = :sn, LINHA_DIGITAVEL = :ld, CODIGO_BARRAS = :cb,
		ATUALIZADO_EM = NOW() WHERE ID = :id`, { nn: numero, nt: texto, sn: String(dados.seuNumero).slice(0, 18), ld: cb.linhaDigitavel, cb: cb.codigoBarras, id: boletoId }, t);
	await b.executar(`UPDATE ${T.receber()} SET NUM_BLOQUETO = :nt, LINHA_DIGITAVEL = :ld WHERE CODIGO = :c`, { nt: texto, ld: cb.linhaDigitavel, c: n(contaReceber) }, t);
	return { nossoNumero: numero, texto, linhaDigitavel: cb.linhaDigitavel, codigoBarras: cb.codigoBarras, valor: dados.valor, vencimento: dados.vencimento, boleto: dados };
}

/**
 * Pedido do usuário (Contas a receber > Registrar no banco): títulos de tipos com cobrança pelo SAX Web. Rejeitado e
 * baixado podem ser registrados de novo (boleto novo); registrado/pendente fica como está. Devolve o resumo por título.
 */
async function pedirRegistro(codigos, usuario) {
	const lista = [...new Set((codigos || []).map(n).filter((x) => x > 0))];
	if (!lista.length) throw new ErroCobranca(422, 'Escolha ao menos um título.');
	if (lista.length > 500) throw new ErroCobranca(422, 'Registre até 500 títulos por vez.');
	const resultado = [];
	await b.emTransacao(null, async (t) => {
		for (const codigo of lista) {
			const tit = await montagem.lerTitulo(t, codigo, { travar: true });
			if (!tit) { resultado.push({ codigo, ok: false, mensagem: 'Título não encontrado.' }); continue; }
			const conv = await convenios.ativoDoTipo(tit.TIPO_RECEBIMENTO, t);
			const ident = `${tit.DOCUMENTO || codigo}`;
			if (!conv) { resultado.push({ codigo, documento: ident, ok: false, mensagem: 'O tipo de recebimento do título não tem cobrança registrada pelo MaestriaTech.' }); continue; }
			if (texto(tit.NUM_BLOQUETO) && !(await boletoAtual(t, codigo)) && !(await jaFoiDoSaxWeb(t, codigo))) {
				resultado.push({ codigo, documento: ident, ok: false, mensagem: `O título já tem o boleto ${tit.NUM_BLOQUETO} gerado pelo MaestriaTech desktop ou por remessa.` });
				continue;
			}
			try {
				await montagem.montar(t, codigo); // confere se pode ir ao banco (baixado, pagador incompleto...)
			} catch (e) {
				resultado.push({ codigo, documento: ident, ok: false, mensagem: e.message });
				continue;
			}
			const r = await novoBoleto(t, conv, codigo, { origem: 'M', usuario });
			resultado.push({ codigo, documento: ident, ok: !r.existente, mensagem: r.existente ? (r.situacao === 'PENDENTE' ? 'Já está na fila de registro.' : 'Já está registrado no banco.') : 'Enviado para registro.' });
		}
	});
	agendarProcessamento();
	return resultado;
}

const jaFoiDoSaxWeb = async (t, codigo) => {
	const [l] = await b.consultar(`SELECT 1 AS x FROM ${T.titulo()} WHERE CONTA_RECEBER_ID = :c LIMIT 1`, { c: n(codigo) }, t);
	return !!l;
};

/** Pedido do usuário para alterar (valor/vencimento/desconto...) ou baixar no banco um boleto do SAX Web. */
async function pedirComando(codigo, operacao, dados, usuario) {
	if (!['ALTERAR', 'BAIXAR'].includes(operacao)) throw new ErroCobranca(422, 'Operação inválida.');
	const r = await b.emTransacao(null, async (t) => {
		const boleto = await boletoAtual(t, codigo);
		const conv = boleto ? await convenios.ler(await tipoDoConvenio(t, boleto.CONVENIO_ID), t) : null;
		// CNAB, boleto ainda não enviado em remessa: muda só aqui (a entrada vai com os dados novos) ou cancela antes de ir ao banco
		if (boleto && boleto.SITUACAO === 'PENDENTE' && conv && ehArquivo(conv.canal)) {
			if (operacao === 'ALTERAR') { await prepararLocal(t, conv, boleto.ID, codigo, { refazer: true }); return 0; }
			await b.executar(`UPDATE ${T.fila()} SET SITUACAO = 'CANCELADO', MENSAGEM = 'Cancelado antes de ir ao banco.', CONCLUIDO_EM = NOW() WHERE COBRANCA_TITULO_ID = :id AND SITUACAO = 'PENDENTE'`, { id: boleto.ID }, t);
			await b.executar(`UPDATE ${T.titulo()} SET SITUACAO = 'BAIXADO', BAIXADO_EM = NOW(), MENSAGEM = 'Cancelado antes de ir ao banco (não entrou em remessa).', ATUALIZADO_EM = NOW() WHERE ID = :id`, { id: boleto.ID }, t);
			return 0;
		}
		if (!boleto || !['REGISTRADO', 'ENVIADO'].includes(boleto.SITUACAO)) throw new ErroCobranca(409, 'O título não tem boleto registrado no banco pelo MaestriaTech.');
		return enfileirar(t, { convenio: conv, cobrancaTitulo: boleto.ID, contaReceber: codigo, operacao, dados, usuario });
	});
	agendarProcessamento();
	return r;
}

// Situação do boleto no banco que vale como baixa já feita (Cresol BAIXADO_*, Sicoob/Itaú Baixado(a), Inter CANCELADO/EXPIRADO)
const FORA_DO_BANCO = /BAIXAD|CANCELAD|EXPIRAD/i;

/**
 * Baixa no banco agora, com a resposta do banco, o boleto do SAX Web de um título que vai ser excluído (chamado 52462).
 * O comando passa pela cobranca_fila (histórico e trava contra a fila agendada), mas é executado na hora e, se o banco
 * recusar ou não responder, NÃO fica para nova tentativa: o título continua no sistema e o boleto precisa continuar
 * valendo. Na falha o boleto é consultado: já baixado no banco (ex.: a resposta anterior se perdeu) vale como feito.
 * Cobrança por arquivo de remessa não tem resposta na hora: devolve { remessa: true } sem fazer nada.
 */
async function baixarAgora(codigo, usuario, { acao = 'Exclusão do título' } = {}) {
	const boleto = await boletoAtual(null, codigo);
	if (!boleto || !['REGISTRADO', 'ENVIADO'].includes(boleto.SITUACAO)) throw new ErroCobranca(409, 'o boleto mudou de situação; atualize a tela e tente de novo');
	const conv = await convenios.ler(await tipoDoConvenio(null, boleto.CONVENIO_ID));
	if (ehArquivo(conv.canal)) return { remessa: true };
	if (!conv.ativo) throw new ErroCobranca(409, 'a cobrança pelo MaestriaTech do tipo de recebimento do boleto está desligada', { transitorio: false });
	// Pedido de baixa que já esperava na fila é aproveitado e, na falha, volta a esperar como estava
	const [espera] = await b.consultar(`SELECT ID FROM ${T.fila()} WHERE COBRANCA_TITULO_ID = :ct AND OPERACAO = 'BAIXAR' AND SITUACAO IN ('PENDENTE','PROCESSANDO') LIMIT 1`, { ct: boleto.ID });
	const id = espera ? n(espera.ID) : await b.inserir(`INSERT INTO ${T.fila()} (CONVENIO_ID, COBRANCA_TITULO_ID, CONTA_RECEBER_ID, OPERACAO, SITUACAO, PROXIMA_TENTATIVA, USUARIO_ID, CRIADO_EM)
		VALUES (:c, :ct, :cr, 'BAIXAR', 'PROCESSANDO', NOW(), :u, NOW())`, { c: conv.id, ct: boleto.ID, cr: n(codigo), u: n(usuario) });
	if (espera && !(await b.executar(`UPDATE ${T.fila()} SET SITUACAO = 'PROCESSANDO', PROXIMA_TENTATIVA = NOW() WHERE ID = :id AND SITUACAO = 'PENDENTE'`, { id }))) {
		throw new ErroCobranca(409, 'a baixa deste boleto já está sendo enviada ao banco; tente de novo em instantes', { transitorio: false });
	}
	const item = { ID: id, COBRANCA_TITULO_ID: boleto.ID, CONTA_RECEBER_ID: n(codigo), OPERACAO: 'BAIXAR', DADOS: null };
	const concluir = (m) => b.executar(`UPDATE ${T.fila()} SET SITUACAO = 'FEITO', MENSAGEM = :m, CONCLUIDO_EM = NOW(), TENTATIVAS = TENTATIVAS + 1 WHERE ID = :id`, { m: String(m || '').slice(0, 500), id });
	try {
		await concluir(await executar(conv, item));
	} catch (e) {
		if (await foraDoBanco(conv, boleto)) {
			await marcarBaixado(boleto, 'O boleto já estava baixado no banco.');
			await concluir('O boleto já estava baixado no banco.');
			return { baixado: true };
		}
		const m = String((e && e.message) || 'o banco não respondeu').slice(0, 450);
		await b.executar(`UPDATE ${T.fila()} SET SITUACAO = :s, MENSAGEM = :m, CONCLUIDO_EM = ${espera ? 'NULL' : 'NOW()'}, TENTATIVAS = TENTATIVAS + 1 WHERE ID = :id`,
			{ s: espera ? 'PENDENTE' : 'ERRO', m: `${acao} não feita: ${m}`, id });
		throw e;
	}
	return { baixado: true };
}

/** O boleto já está baixado (e não pago) no banco? Sem resposta do banco, não. */
async function foraDoBanco(conv, boleto) {
	try {
		const { api } = await convenios.cliente(conv);
		const reg = await api.consultar(boleto.NOSSO_NUMERO, { idBanco: texto(boleto.ID_BANCO), vencimento: data(boleto.VENCIMENTO) });
		return !!reg && FORA_DO_BANCO.test(texto(reg.situacao));
	} catch (e) {
		return false;
	}
}

async function marcarBaixado(boleto, mensagem) {
	await b.executar(`UPDATE ${T.titulo()} SET SITUACAO = 'BAIXADO', BAIXADO_EM = NOW(), MENSAGEM = :m, ATUALIZADO_EM = NOW() WHERE ID = :id AND SITUACAO = 'REGISTRADO'`, { m: mensagem, id: boleto.ID });
	await b.executar(`UPDATE ${T.receber()} SET BAIXADO_API = 'S' WHERE CODIGO = :c AND TRIM(NUM_BLOQUETO) = :nb`, { c: boleto.CONTA_RECEBER_ID, nb: boleto.NOSSO_NUMERO_TEXTO });
}

async function tipoDoConvenio(t, id) {
	const [l] = await b.consultar(`SELECT TIPO_RECEBIMENTO_ID AS tipo FROM ${T.convenio()} WHERE ID = :id`, { id: n(id) }, t);
	if (!l) throw new ErroCobranca(404, 'Convênio de cobrança não encontrado.');
	return n(l.tipo);
}

// --------------------------------------------------------------------------------------------- varredura

async function sincronizar(conv) {
	const r = { novos: 0, alterar: 0, baixar: 0 };
	if (conv.registro === 'A' && conv.registrar_a_partir_de) {
		const novos = await b.consultar(`SELECT R.CODIGO AS codigo FROM ${T.receber()} R
			WHERE R.TIPO_RECEBIMENTO = :tipo AND R.DATA_LANCAMENTO >= :desde AND R.VALOR > 0 AND R.VALOR_PAGO = 0
			  AND (R.DATA_PGTO IS NULL OR R.DATA_PGTO < '1900-01-01') AND R.AGRUP_DESTINO = 0 AND TRIM(R.NUM_BLOQUETO) = ''
			  AND R.EM_REMESSA = 'N' AND IFNULL(R.CONTA_DESCONTO, 0) = 0 AND R.VENCIMENTO >= CURDATE()
			  AND NOT EXISTS (SELECT 1 FROM ${T.titulo()} X WHERE X.CONTA_RECEBER_ID = R.CODIGO)
			ORDER BY R.CODIGO LIMIT ${LOTE_VARREDURA}`, { tipo: conv.tipo, desde: conv.registrar_a_partir_de });
		for (const x of novos) {
			await b.emTransacao(null, async (t) => {
				try {
					await montagem.montar(t, x.codigo);
				} catch (e) {
					// Não vai ao banco: fica rejeitado com o motivo (o usuário corrige e pede o registro de novo)
					const id = await b.inserir(`INSERT INTO ${T.titulo()} (CONVENIO_ID, CONTA_RECEBER_ID, SITUACAO, ORIGEM, MENSAGEM, CRIADO_EM, ATUALIZADO_EM)
						VALUES (:c, :cr, 'REJEITADO', 'A', :m, NOW(), NOW())`, { c: conv.id, cr: x.codigo, m: String(e.message).slice(0, 500) }, t);
					await avisar(conv, { titulo: 'Boleto não registrado', mensagem: `${e.message} Corrija e use "Registrar no banco" em Contas a receber.`, registroId: x.codigo });
					return id;
				}
				await novoBoleto(t, conv, x.codigo, { origem: 'A' });
				r.novos += 1;
				return null;
			});
		}
	}
	const divergentes = await b.consultar(`SELECT X.ID AS id, X.CONTA_RECEBER_ID AS codigo, ROUND(R.VALOR + IFNULL(R.ACRESCIMO, 0), 2) AS valor, R.VENCIMENTO AS vencimento,
			X.VALOR AS valor_boleto, X.VENCIMENTO AS vencimento_boleto
		FROM ${T.titulo()} X JOIN ${T.receber()} R ON R.CODIGO = X.CONTA_RECEBER_ID
		WHERE X.CONVENIO_ID = :c AND X.SITUACAO IN ${NO_BANCO} AND R.VALOR_PAGO = 0 AND R.AGRUP_DESTINO = 0 AND R.TIPO_RECEBIMENTO = :tipo
		  AND TRIM(R.NUM_BLOQUETO) = X.NOSSO_NUMERO_TEXTO
		  AND (ABS(ROUND(R.VALOR + IFNULL(R.ACRESCIMO, 0), 2) - X.VALOR) > 0.004 OR R.VENCIMENTO <> X.VENCIMENTO)
		  AND NOT EXISTS (SELECT 1 FROM ${T.fila()} F WHERE F.COBRANCA_TITULO_ID = X.ID AND F.SITUACAO IN ('PENDENTE','PROCESSANDO'))
		LIMIT ${LOTE_VARREDURA}`, { c: conv.id, tipo: conv.tipo });
	for (const d of divergentes) {
		const dados = {};
		if (Math.abs(n(d.valor) - n(d.valor_boleto)) > 0.004) dados.valor = n(d.valor);
		if (data(d.vencimento) !== data(d.vencimento_boleto)) dados.vencimento = data(d.vencimento);
		if (dados.valor !== undefined && valorPorSubstituicao(conv)) {
			try {
				await substituirPorArquivo(conv, d);
			} catch (e) {
				// O boleto atual continua valendo; o motivo aparece no boleto e a próxima varredura tenta de novo
				await b.executar(`UPDATE ${T.titulo()} SET MENSAGEM = :m, ATUALIZADO_EM = NOW() WHERE ID = :id`, { m: `Valor alterado, mas o boleto novo não foi gerado: ${e.message}`.slice(0, 500), id: d.id });
				continue;
			}
		} else await enfileirar(null, { convenio: conv, cobrancaTitulo: d.id, contaReceber: d.codigo, operacao: 'ALTERAR', dados });
		r.alterar += 1;
	}
	const fechados = await b.consultar(`SELECT X.ID AS id, X.CONTA_RECEBER_ID AS codigo FROM ${T.titulo()} X LEFT JOIN ${T.receber()} R ON R.CODIGO = X.CONTA_RECEBER_ID
		WHERE X.CONVENIO_ID = :c AND X.SITUACAO IN ${NO_BANCO}
		  AND (R.CODIGO IS NULL OR R.VALOR_PAGO > 0 OR R.AGRUP_DESTINO > 0 OR R.TIPO_RECEBIMENTO <> :tipo OR TRIM(R.NUM_BLOQUETO) <> X.NOSSO_NUMERO_TEXTO
		       OR IFNULL(R.CONTA_DESCONTO, 0) > 0)
		  AND NOT EXISTS (SELECT 1 FROM ${T.fila()} F WHERE F.COBRANCA_TITULO_ID = X.ID AND F.OPERACAO = 'BAIXAR' AND F.SITUACAO IN ('PENDENTE','PROCESSANDO','FEITO'))
		LIMIT ${LOTE_VARREDURA}`, { c: conv.id, tipo: conv.tipo });
	for (const f of fechados) {
		await enfileirar(null, { convenio: conv, cobrancaTitulo: f.id, contaReceber: f.codigo, operacao: 'BAIXAR' });
		r.baixar += 1;
	}
	return r;
}

// --------------------------------------------------------------------------------------------- fila

// Travas por empresa (uma API atende várias empresas: a fila de uma não bloqueia a de outra)
const empresaAtual = () => { try { return require('../../../utils/banco_empresa').prefixo(); } catch (e) { return '_'; } };
const agendados = new Set();
const processando = new Set();

/** Processa a fila logo depois da resposta (pedido do usuário), na empresa da requisição. */
function agendarProcessamento() {
	const emp = empresaAtual();
	if (agendados.has(emp) || process.env.JEST_WORKER_ID) return;
	agendados.add(emp);
	setImmediate(() => {
		agendados.delete(emp);
		processarFila().catch((e) => console.error('[Cobrança registrada] Fila:', e.message));
	});
}

/** Processa os comandos vencidos da fila (um de cada vez, respeitando o limite de chamadas do banco). */
async function processarFila({ limite = 300 } = {}) {
	const emp = empresaAtual();
	if (processando.has(emp)) return { processados: 0, ocupado: true };
	processando.add(emp);
	const res = { processados: 0, feitos: 0, erros: 0, adiados: 0 };
	try {
		// Comando preso em PROCESSANDO (API reiniciada no meio): volta para a fila
		await b.executar(`UPDATE ${T.fila()} SET SITUACAO = 'PENDENTE', PROXIMA_TENTATIVA = NOW() WHERE SITUACAO = 'PROCESSANDO' AND PROXIMA_TENTATIVA < DATE_SUB(NOW(), INTERVAL 15 MINUTE)`);
		// Canal CNAB: os comandos esperam a remessa (remessa.js); aqui só os do canal API
		const lista = await b.consultar(`SELECT * FROM ${T.fila()} WHERE SITUACAO = 'PENDENTE' AND (PROXIMA_TENTATIVA IS NULL OR PROXIMA_TENTATIVA <= NOW())
			AND CONVENIO_ID IN (SELECT ID FROM ${T.convenio()} WHERE CANAL NOT LIKE 'CNAB%')
			ORDER BY FIELD(OPERACAO, 'BAIXAR', 'ALTERAR', 'REGISTRAR'), ID LIMIT ${Number(limite) || 300}`);
		const convCache = new Map();
		for (const item of lista) {
			const pegou = await b.executar(`UPDATE ${T.fila()} SET SITUACAO = 'PROCESSANDO', PROXIMA_TENTATIVA = NOW() WHERE ID = :id AND SITUACAO = 'PENDENTE'`, { id: item.ID });
			if (!pegou) continue;
			res.processados += 1;
			try {
				if (!convCache.has(item.CONVENIO_ID)) convCache.set(item.CONVENIO_ID, await convenios.ler(await tipoDoConvenio(null, item.CONVENIO_ID)));
				const conv = convCache.get(item.CONVENIO_ID);
				if (!conv.ativo) throw new ErroCobranca(409, 'O convênio foi desativado.', { transitorio: false });
				const msg = await executar(conv, item);
				await b.executar(`UPDATE ${T.fila()} SET SITUACAO = 'FEITO', MENSAGEM = :m, CONCLUIDO_EM = NOW(), TENTATIVAS = TENTATIVAS + 1 WHERE ID = :id`, { m: String(msg || '').slice(0, 500), id: item.ID });
				res.feitos += 1;
			} catch (e) {
				const tentativas = n(item.TENTATIVAS) + 1;
				// Regra do banco ou do título (ErroCobranca sem "transitorio") não repete; erro inesperado (banco de dados, rede) repete
				const transitorio = e.transitorio !== undefined ? !!e.transitorio : !(e instanceof ErroCobranca || e.name === 'ErroBaixa');
				if (transitorio && tentativas < MAX_TENTATIVAS) {
					const espera = ESPERAS_MIN[Math.min(tentativas - 1, ESPERAS_MIN.length - 1)];
					await b.executar(`UPDATE ${T.fila()} SET SITUACAO = 'PENDENTE', TENTATIVAS = :tn, PROXIMA_TENTATIVA = DATE_ADD(NOW(), INTERVAL :esp MINUTE), MENSAGEM = :m WHERE ID = :id`,
						{ tn: tentativas, esp: espera, m: String(e.message).slice(0, 500), id: item.ID });
					await b.executar(`UPDATE ${T.titulo()} SET MENSAGEM = :m, ATUALIZADO_EM = NOW() WHERE ID = :id`, { m: `Nova tentativa em ${espera} min: ${e.message}`.slice(0, 500), id: item.COBRANCA_TITULO_ID });
					res.adiados += 1;
				} else {
					await falhou(item, e, tentativas, convCache.get(item.CONVENIO_ID));
					res.erros += 1;
				}
			}
		}
	} finally {
		processando.delete(emp);
	}
	return res;
}

async function falhou(item, e, tentativas, conv) {
	await b.executar(`UPDATE ${T.fila()} SET SITUACAO = 'ERRO', TENTATIVAS = :tn, MENSAGEM = :m, CONCLUIDO_EM = NOW() WHERE ID = :id`, { tn: tentativas, m: String(e.message).slice(0, 500), id: item.ID });
	if (item.OPERACAO === 'REGISTRAR') {
		await b.executar(`UPDATE ${T.titulo()} SET SITUACAO = 'REJEITADO', MENSAGEM = :m, ATUALIZADO_EM = NOW() WHERE ID = :id AND SITUACAO = 'PENDENTE'`, { m: String(e.message).slice(0, 500), id: item.COBRANCA_TITULO_ID });
	} else {
		await b.executar(`UPDATE ${T.titulo()} SET MENSAGEM = :m, ATUALIZADO_EM = NOW() WHERE ID = :id`, { m: `${item.OPERACAO === 'BAIXAR' ? 'Baixa' : 'Alteração'} no banco não feita: ${e.message}`.slice(0, 500), id: item.COBRANCA_TITULO_ID });
	}
	const [tit] = await b.consultar(`SELECT TRIM(DOCUMENTO) AS doc FROM ${T.receber()} WHERE CODIGO = :c`, { c: item.CONTA_RECEBER_ID }).catch(() => []);
	const nomeOp = { REGISTRAR: 'registrado', ALTERAR: 'alterado', BAIXAR: 'baixado' }[item.OPERACAO];
	if (conv) {
		await avisar(conv, {
			titulo: `Boleto não ${nomeOp} no banco`,
			mensagem: `Título ${item.CONTA_RECEBER_ID}${tit && tit.doc ? ` (doc. ${tit.doc})` : ''}: ${e.message}`,
			registroId: item.CONTA_RECEBER_ID,
		});
	}
}

/** Executa um comando. Devolve a mensagem para a fila. */
async function executar(conv, item) {
	const { perfil, api } = await convenios.cliente(conv);
	const dados = item.DADOS ? JSON.parse(item.DADOS) : {};
	const boleto = await lerCobrancaTitulo(null, item.COBRANCA_TITULO_ID);
	if (!boleto) throw new ErroCobranca(404, 'Boleto não encontrado.', { transitorio: false });
	if (item.OPERACAO === 'REGISTRAR') return registrar(conv, perfil, api, boleto, item);
	const idBanco = { idBanco: texto(boleto.ID_BANCO), vencimento: data(boleto.VENCIMENTO) };
	if (item.OPERACAO === 'ALTERAR' && dados.valor !== undefined && perfil.capacidades && perfil.capacidades.alterarValor === false) {
		return substituir(conv, perfil, api, boleto, idBanco);
	}
	if (item.OPERACAO === 'ALTERAR') {
		await api.alterar(boleto.NOSSO_NUMERO, dados, idBanco);
		await b.executar(`UPDATE ${T.titulo()} SET ${dados.valor !== undefined ? 'VALOR = :v, ' : ''}${dados.vencimento ? 'VENCIMENTO = :ve, ' : ''}MENSAGEM = '', ATUALIZADO_EM = NOW() WHERE ID = :id`,
			{ v: dados.valor, ve: dados.vencimento, id: boleto.ID });
		// Valor e vencimento mudam o código de barras: grava a linha digitável nova que o banco devolve
		const atualizado = await api.consultar(boleto.NOSSO_NUMERO, idBanco).catch(() => null);
		const ld = atualizado && String(atualizado.linhaDigitavel || '').replace(/\D/g, '');
		if (ld) {
			await b.executar(`UPDATE ${T.titulo()} SET LINHA_DIGITAVEL = :ld, CODIGO_BARRAS = :cb WHERE ID = :id`, { ld, cb: String(atualizado.codigoBarras || '').replace(/\D/g, ''), id: boleto.ID });
			await b.executar(`UPDATE ${T.receber()} SET LINHA_DIGITAVEL = :ld WHERE CODIGO = :c AND TRIM(NUM_BLOQUETO) = :nb`, { ld, c: boleto.CONTA_RECEBER_ID, nb: boleto.NOSSO_NUMERO_TEXTO });
		}
		return `Alterado no banco: ${Object.keys(dados).join(', ')}.`;
	}
	if (item.OPERACAO === 'BAIXAR') {
		await api.baixar(boleto.NOSSO_NUMERO, idBanco);
		await marcarBaixado(boleto, 'Baixa comandada no banco.');
		return 'Baixa comandada no banco.';
	}
	throw new ErroCobranca(422, `Operação ${item.OPERACAO} desconhecida.`, { transitorio: false });
}

/**
 * Valor alterado num banco que não altera valor pela API: baixa o boleto atual no banco e põe um boleto novo (outro
 * nosso número, com o valor e o vencimento de agora) na fila de registro. Quem configurou o convênio é avisado para
 * mandar o boleto novo ao cliente.
 */
async function substituir(conv, perfil, api, boleto, idBanco) {
	await api.baixar(boleto.NOSSO_NUMERO, idBanco);
	let novo = null;
	await b.emTransacao(null, async (t) => {
		await b.executar(`UPDATE ${T.titulo()} SET SITUACAO = 'BAIXADO', BAIXADO_EM = NOW(), MENSAGEM = :m, ATUALIZADO_EM = NOW() WHERE ID = :id`,
			{ m: `Valor alterado: baixado no banco e substituído por um boleto novo (o ${perfil.nome} não altera o valor pela API).`, id: boleto.ID }, t);
		novo = await novoBoleto(t, conv, boleto.CONTA_RECEBER_ID, { origem: 'A' });
	});
	await avisar(conv, {
		titulo: 'Boleto substituído',
		mensagem: `Título ${boleto.CONTA_RECEBER_ID}: o valor mudou e o ${perfil.nome} não altera o valor pela API. O boleto ${boleto.NOSSO_NUMERO_TEXTO} foi baixado no banco e um boleto novo vai ser registrado: envie o boleto novo ao cliente.`,
		registroId: boleto.CONTA_RECEBER_ID,
	});
	agendarProcessamento();
	return `Valor alterado: boleto ${boleto.NOSSO_NUMERO_TEXTO} baixado no banco e um boleto novo enviado para registro${novo && novo.id ? ` (${novo.id})` : ''}.`;
}

/** O arquivo do banco não tem instrução para alterar o valor do boleto? (CNAB 400 do Sicredi) */
function valorPorSubstituicao(conv) {
	if (!ehArquivo(conv.canal)) return false;
	const { capacidades } = require('./bancos').perfil(conv.banco);
	return !!capacidades && capacidades.alterarValor === false;
}

/**
 * Valor alterado num banco cujo arquivo não altera valor: põe na fila da remessa a baixa do boleto atual e um boleto
 * novo, com outro nosso número e o valor de agora (já com a linha digitável). Avisa quem configurou o convênio.
 */
async function substituirPorArquivo(conv, { id, codigo }) {
	const perfil = require('./bancos').perfil(conv.banco);
	let anterior = '';
	await b.emTransacao(null, async (t) => {
		const boleto = await lerCobrancaTitulo(t, id, { travar: true });
		if (!boleto || !['ENVIADO', 'REGISTRADO'].includes(boleto.SITUACAO)) return;
		anterior = boleto.NOSSO_NUMERO_TEXTO;
		await enfileirar(t, { convenio: conv, cobrancaTitulo: id, contaReceber: codigo, operacao: 'BAIXAR' });
		await b.executar(`UPDATE ${T.titulo()} SET SITUACAO = 'BAIXADO', BAIXADO_EM = NOW(), MENSAGEM = :m, ATUALIZADO_EM = NOW() WHERE ID = :id`,
			{ m: `Valor alterado: substituído por um boleto novo (o ${perfil.nome} não altera o valor por arquivo). A baixa vai na próxima remessa.`, id }, t);
		await novoBoleto(t, conv, codigo, { origem: 'A' });
	});
	if (!anterior) return;
	await avisar(conv, {
		titulo: 'Boleto substituído',
		mensagem: `Título ${codigo}: o valor mudou e o ${perfil.nome} não altera o valor por arquivo. A baixa do boleto ${anterior} e o boleto novo vão na próxima remessa: envie o boleto novo ao cliente.`,
		registroId: codigo,
	});
}

async function registrar(conv, perfil, api, boleto, item) {
	if (boleto.SITUACAO !== 'PENDENTE') return `Boleto já está ${String(boleto.SITUACAO).toLowerCase()}.`;
	const formatar = (num) => perfil.formatarNossoNumero(num, { agencia: conv.conta.agencia, numeroCliente: conv.numero_cliente, carteira: conv.carteira });
	// Monta (e confere) com os dados de agora; título que mudou para não poder ir ao banco vira rejeição sem nova tentativa
	let bol;
	try {
		bol = await montagem.montar(null, boleto.CONTA_RECEBER_ID, { pix: conv.pix === 'S', pdf: false });
		// Rateio de crédito no banco: com os dados bancários de agora; faltando algum, o boleto não vai (rateio.js)
		if (conv.rateio === 'S') bol.rateio = await rateio.paraBoleto(null, conv, await convenios.empresa(conv));
	} catch (e) {
		e.transitorio = false;
		throw e;
	}
	// Nosso número: o já reservado (nova tentativa) ou um novo da sequência (SAX Web gera)
	let numero = n(boleto.NOSSO_NUMERO) || null;
	if (!numero && conv.quem_nosso_numero === 'C') {
		numero = await nossoNumero.reservar(conv.tipo, perfil, formatar);
		await b.executar(`UPDATE ${T.titulo()} SET NOSSO_NUMERO = :nn, NOSSO_NUMERO_TEXTO = :nt, ATUALIZADO_EM = NOW() WHERE ID = :id`, { nn: numero, nt: formatar(numero), id: boleto.ID });
	}
	let resp = null;
	const idAnterior = texto(boleto.ID_BANCO);
	if ((numero || idAnterior) && n(item.TENTATIVAS) > 0) {
		// Tentativa anterior pode ter chegado ao banco (ou o banco ainda estava gerando o boleto): confere antes de reenviar
		const achado = await api.consultar(numero, { idBanco: idAnterior, vencimento: bol.vencimento }).catch((e) => (e.transitorio ? Promise.reject(e) : null));
		if (achado && achado.falha) throw new ErroCobranca(422, achado.falha, { transitorio: false });
		if (achado && achado.pendente) throw new ErroCobranca(502, `O ${perfil.nome} ainda está gerando o boleto; a consulta tenta de novo em instantes.`, { transitorio: true });
		if (achado && (numero ? n(achado.nossoNumero) === numero : !!achado.nossoNumero)) {
			resp = { nossoNumero: n(achado.nossoNumero), idBanco: texto(achado.id) || idAnterior, linhaDigitavel: String(achado.linhaDigitavel || '').replace(/\D/g, ''), codigoBarras: String(achado.codigoBarras || '').replace(/\D/g, ''), pixCopiaCola: texto(achado.pixCopiaCola || achado.qrCode) };
		}
	}
	if (!resp) resp = await api.registrar({ ...bol, nossoNumero: numero });
	if (resp && resp.pendente) {
		// Registro em duas fases: guarda o id do banco e volta para a fila (a próxima tentativa completa pela consulta)
		await b.executar(`UPDATE ${T.titulo()} SET ID_BANCO = :idb, SEU_NUMERO = :sn, MENSAGEM = :m, ATUALIZADO_EM = NOW() WHERE ID = :id`,
			{ idb: texto(resp.idBanco).slice(0, 40), sn: String(bol.seuNumero).slice(0, 18), m: `Enviado ao ${perfil.nome}; aguardando o banco gerar o boleto.`, id: boleto.ID });
		throw new ErroCobranca(502, `Enviado ao ${perfil.nome}; aguardando o banco gerar o boleto.`, { transitorio: true });
	}
	const nn = n(resp.nossoNumero) || numero;
	if (!nn) throw new ErroCobranca(502, 'O banco não devolveu o nosso número.', { transitorio: true });
	const nt = formatar(nn);
	const idBanco = texto(resp.idBanco).slice(0, 40);
	try {
		await b.emTransacao(null, async (t) => {
			await b.executar(`UPDATE ${T.titulo()} SET SITUACAO = 'REGISTRADO', NOSSO_NUMERO = :nn, NOSSO_NUMERO_TEXTO = :nt, SEU_NUMERO = :sn, VALOR = :v, VENCIMENTO = :ve,
				LINHA_DIGITAVEL = :ld, CODIGO_BARRAS = :cb, PIX_COPIA_COLA = :pix, MENSAGEM = :m${idBanco ? ', ID_BANCO = :idb' : ''}, REGISTRADO_EM = NOW(), ATUALIZADO_EM = NOW() WHERE ID = :id`, {
				idb: idBanco, nn, nt, sn: String(bol.seuNumero).slice(0, 18), v: bol.valor, ve: bol.vencimento, ld: resp.linhaDigitavel || '', cb: resp.codigoBarras || '',
				pix: resp.pixCopiaCola || null, m: resp.avisoPix ? `Registrado sem Pix: ${resp.avisoPix}`.slice(0, 500) : '', id: boleto.ID,
			}, t);
			// O desktop e as outras telas enxergam o boleto pelos campos de sempre
			// BOLETO_API_ID: o id do banco quando ele tem (como o desktop grava para a Cresol), senão o nosso número
			const colId = idBanco && perfil.colunaIdReceber ? `, ${perfil.colunaIdReceber} = :idb` : '';
			await b.executar(`UPDATE ${T.receber()} SET NUM_BLOQUETO = :nt, LINHA_DIGITAVEL = :ld, BOLETO_API_ID = :api, DATA_REGISTRO_BOLETO_API = NOW(), BAIXADO_API = 'N'${colId}
				WHERE CODIGO = :c`, { nt, ld: resp.linhaDigitavel || null, api: idBanco || String(nn), idb: idBanco, c: boleto.CONTA_RECEBER_ID }, t);
			// O rateio que foi com o boleto (a liquidação lança os pagamentos por ele, mesmo que o tipo mude depois)
			await rateio.gravarDoBoleto(t, boleto.ID, bol.rateio);
		});
	} catch (e) {
		// O boleto já está no banco: a nova tentativa consulta pelo nosso número e grava, sem registrar de novo
		throw new ErroCobranca(500, `Registrado no banco (nosso número ${nt}), mas não gravado no MaestriaTech: ${e.message}`, { transitorio: true });
	}
	if (resp.pixCopiaCola) await gravarPix(boleto.CONTA_RECEBER_ID, { emv: resp.pixCopiaCola, provedor: perfil.nome, tipo: conv.tipo, valor: bol.valor, nn });
	return `Registrado no banco: nosso número ${nt}.`;
}

/**
 * Pix do boleto em conta_receber_pix (como o desktop), para as telas e o envio do boleto mostrarem o copia e cola.
 * Bases sem as colunas novas da cobrança Pix gravam só o essencial. Falha aqui não desfaz o registro (o Pix também fica
 * em cobranca_titulo.PIX_COPIA_COLA).
 */
async function gravarPix(contaReceber, { emv, provedor, tipo, valor, nn }) {
	try {
		const cols = new Set((await b.consultar(`SELECT COLUMN_NAME AS c FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = :db AND TABLE_NAME = 'conta_receber_pix'`,
			{ db: String(T.pix()).split('.')[0].replace(/`/g, '') })).map((x) => x.c));
		await b.emTransacao(null, async (t) => {
			if (cols.has('PIX_TIPO')) {
				await b.executar(`DELETE FROM ${T.pix()} WHERE CONTA_RECEBER_ID = :c AND PIX_TIPO = 'BOLETO'`, { c: contaReceber }, t);
				await b.inserir(`INSERT INTO ${T.pix()} (CONTA_RECEBER_ID, EMV, PIX_TIPO, PIX_PROVEDOR, PIX_ORIGEM, PIX_TIPO_RECEBIMENTO_ID, PIX_VALOR, PIX_DATA_CRIACAO, TRANSACTION_ID)
					VALUES (:c, :emv, 'BOLETO', :prov, 'RECEBER', :tipo, :v, NOW(), :tx)`,
				{ c: contaReceber, emv, prov: String(provedor).toUpperCase().slice(0, 20), tipo, v: valor, tx: String(nn) }, t);
			} else {
				await b.executar(`DELETE FROM ${T.pix()} WHERE CONTA_RECEBER_ID = :c`, { c: contaReceber }, t);
				await b.inserir(`INSERT INTO ${T.pix()} (CONTA_RECEBER_ID, EMV, TRANSACTION_ID) VALUES (:c, :emv, :tx)`, { c: contaReceber, emv, tx: String(nn) }, t);
			}
		});
	} catch (e) {
		console.error(`[Cobrança registrada] Pix do título ${contaReceber} não gravado em conta_receber_pix:`, e.message);
	}
}

module.exports = { valorPorSubstituicao, prepararLocal, ATIVOS, NO_BANCO, pedirRegistro, pedirComando, baixarAgora, sincronizar, processarFila, agendarProcessamento, enfileirar, boletoAtual, novoBoleto, MAX_TENTATIVAS };
