const b = require('./banco');
const bancoEmpresa = require('../../../utils/banco_empresa');
const colunas = require('../../vendas/nota_saida_nucleo/colunas');
const { documentoTitulo } = require('../../vendas/nota_saida_nucleo/regras');
const parametros = require('./parametros');
const { requisitar, chamadaPermitida } = require('./cliente');
const dps = require('./nfse_dps');
const { ErroDocumento, traduzir } = require('./erros');
const travaFiscal = require('../../contabil/fechamento_fiscal/trava_documentos');

/*
 * NFS-e pelo SysNF: emitir, consultar a situação, cancelar e baixar o DANFSE de um faturamento de serviços (cad_nf).
 * Segue o desktop (VENDAS/usysnfAPI.pas e NFSe.pas): o SAX é o dono do contador (param_nfse.ULT_RPS), o resultado fica em
 * cad_nf (*_NFSE), o XML em xml_fatur e o documento dos títulos (ct_receb) passa a ser "NS-<número da NFS-e>/<parcela>-<total>".
 *
 * Situação em cad_nf.SITUACAO_NFSE: N não emitida, T emissão em andamento, R rejeitada, P pendente (envio sem resposta
 * conclusiva), A autorizada, D denegada, C cancelada. Regras de segurança (guia do SysNF):
 *   - o faturamento é travado (T) antes de chamar o SysNF e o RPS é reservado (ULT_RPS + 1) na mesma transação curta: duas
 *     emissões simultâneas nunca usam o mesmo número;
 *   - resposta definitiva de erro/rejeição devolve o faturamento ao estado anterior e o RPS (se ninguém reservou outro);
 *   - envio sem resposta conclusiva (5xx, rede, "pendente") vira P e NUNCA é reenviado: só "consultar" resolve;
 *   - nota que já tem NFS-e (A, código de verificação gravado), cancelada, pendente ou em andamento não emite de novo.
 */

const PRI = () => bancoEmpresa.banco('principal');
const PUB = () => bancoEmpresa.banco('publico');
const FIN = () => bancoEmpresa.banco('financeiro');

const int = (v) => Math.trunc(Number(v)) || 0;
const texto = (v) => String(v ?? '').trim();
const so = (v) => String(v ?? '').replace(/\D/g, '');
const ambienteApi = (a) => (int(a) === 1 ? 'producao' : 'homologacao');
const dataBrasilia = (agora) => new Date(agora.getTime() - 3 * 3600000).toISOString().slice(0, 10);
const cortar = (v, n = 255) => String(v ?? '').slice(0, n);
/** XML só com ASCII: letras acentuadas viram referências numéricas (&#225;), como o desktop, que guarda a string em ANSI. */
const xmlAscii = (x) => [...String(x ?? '')].map((c) => (c.codePointAt(0) < 128 ? c : `&#${c.codePointAt(0)};`)).join('');

const SITUACOES = { N: 'não emitida', T: 'emissão em andamento', R: 'rejeitada', P: 'pendente (sem resposta conclusiva)', A: 'autorizada', D: 'denegada', C: 'cancelada' };
const PODE_EMITIR = ['', 'N', 'R'];

// ------------------------------------------------------------------ leitura

async function lerCabecalho(fatur, t = null) {
	const [n] = await b.consultar(`SELECT N.CODIGO, N.FILIAL, N.SITUACAO_NFSE, N.NUMERO_RPS, N.NUMERO_NFSE, N.COD_VERIFICACAO_NFSE, S.SERIE AS SERIE_DPS
		FROM ${PRI()}.cad_nf N LEFT JOIN ${PRI()}.series S ON S.CODIGO = N.SERIE WHERE N.CODIGO = :f`, { f: int(fatur) }, t);
	if (!n) throw new ErroDocumento(404, 'Faturamento não encontrado.');
	return { ...n, SITUACAO_NFSE: texto(n.SITUACAO_NFSE), COD_VERIFICACAO_NFSE: texto(n.COD_VERIFICACAO_NFSE) };
}

async function lerParam(filial, t = null) {
	const [p] = await b.consultar(`SELECT * FROM ${PRI()}.param_nfse WHERE FILIAL = :f LIMIT 1`, { f: int(filial) }, t);
	if (!p) throw new ErroDocumento(409, 'A empresa não tem os parâmetros de NFS-e (param_nfse).');
	return p;
}

/** Tudo que a DPS precisa, lido do banco (mesmas consultas do BuscaDadosNF/TsysnfAPIMontador do desktop). */
async function carregarDados(fatur, t = null) {
	const f = int(fatur);
	const [nf] = await b.consultar(`SELECT N.*, T.EXIG_ISS AS EXIG_ISS, T.TIPO AS TIPO_TRANSACAO, LSM.CODIGO_TRIBUTACAO_MUNICIPIO AS C_TRIB_NAC,
			NBS.CODIGO_SERVICO_NBS AS C_NBS, LS.CODIGO_SERVICO AS LISTA, S.SERIE AS SERIE_DPS
		FROM ${PRI()}.cad_nf N
		LEFT JOIN ${PRI()}.transacoes T ON T.FILIAL = N.FILIAL AND T.CODIGO = N.TRANSACAO
		LEFT JOIN ${PRI()}.series S ON S.CODIGO = N.SERIE
		LEFT JOIN ${PRI()}.tributacao_municipio LSM ON LSM.ID = N.TRIBUTACAO_MUNICIPIO_ID
		LEFT JOIN ${PUB()}.lista_servicos_nbs NBS ON NBS.ID = N.ITEM_SERVICO_NBS
		LEFT JOIN ${PUB()}.lista_servicos LS ON LS.CODIGO = N.ITEM_SERVICO
		WHERE N.CODIGO = :f`, { f }, t);
	if (!nf) throw new ErroDocumento(404, 'Faturamento não encontrado.');
	nf.TIPO = nf.TIPO_TRANSACAO;

	const [empresa] = await b.consultar(`SELECT * FROM ${PRI()}.empresas WHERE FILIAL = :f`, { f: int(nf.FILIAL) }, t);
	if (!empresa) throw new ErroDocumento(404, 'Empresa não encontrada.');
	const param = await lerParam(nf.FILIAL, t);

	const tomadores = texto(nf.CLI_FOR) === 'C'
		? await b.consultar(`SELECT C.CPF AS CNPJ, C.NOME AS RAZAO_SOCIAL, C.ENDERECO, C.NUMERO, C.COMPLEMENTO, C.BAIRRO, C.CEP, C.COD_CIDADE_IBGE
			FROM ${PUB()}.cad_clie C WHERE C.CODIGO = :c`, { c: int(nf.CODIGO_CLI_FOR) }, t)
		: await b.consultar(`SELECT F.CNPJ, F.RAZAO_SOCIAL, F.ENDERECO, F.NUMERO, F.COMPLEMENTO, F.BAIRRO, F.CEP, F.COD_CIDADE_IBGE
			FROM ${PUB()}.cad_forn F WHERE F.CODIGO = :c`, { c: int(nf.CODIGO_CLI_FOR) }, t);
	if (!tomadores.length) throw new ErroDocumento(422, 'O tomador (cliente ou fornecedor) do faturamento não foi encontrado.');

	const servicos = await b.consultar(`SELECT MS.CODIGO AS MVTO_SERVICO_ID, MS.ITEM, MS.SERVICO, MS.TOTAL, MS.VALOR_DESCONTO, MS.COMPLEMENTO,
			S.APLICACAO, LS.DESCRICAO AS DESCRICAO_SERVICO, C.DADOS1, C.DADOS2, C.DADOS3, C.DADOS4, C.DADOS5
		FROM ${PRI()}.mvto_servicos MS
		LEFT JOIN ${PUB()}.cad_serv S ON S.CODIGO = MS.SERVICO
		INNER JOIN ${PRI()}.cad_nf C ON C.CODIGO = MS.CHAVE_MVTO
		INNER JOIN ${PUB()}.lista_servicos LS ON LS.CODIGO = C.ITEM_SERVICO
		WHERE MS.CHAVE_MVTO = :f ORDER BY MS.ITEM`, { f }, t);

	if (servicos.length) {
		const ibs = await b.consultar(`SELECT * FROM ${PRI()}.mvto_servico_ibscbs WHERE MOVIMENTO_SERVICO_ID IN (:ids)`, { ids: servicos.map((s) => int(s.MVTO_SERVICO_ID)) }, t);
		for (const s of servicos) s.IBSCBS = ibs.find((x) => int(x.MOVIMENTO_SERVICO_ID) === int(s.MVTO_SERVICO_ID)) || null;
	}
	const [pc] = await b.consultar(`SELECT RETER_PIS_COFINS, TOTALIZA_EM_CSLL FROM ${PRI()}.mvto_servicos WHERE (ALIQ_PIS > 0 OR ALIQ_COFINS > 0) AND CHAVE_MVTO = :f LIMIT 1`, { f }, t);
	const [ibpt] = await b.consultar(`SELECT ALIQNAC, ALIQUOTAMUNICIPAL FROM ${PUB()}.ibpt WHERE TABELA = 2 AND CODIGO = :c LIMIT 1`, { c: int(so(nf.LISTA)) }, t);

	return {
		nf, empresa, param, tomador: tomadores[0], servicos, ibpt: ibpt || null,
		pisCofins: pc ? { reter: texto(pc.RETER_PIS_COFINS), totalizaCsll: texto(pc.TOTALIZA_EM_CSLL) } : null,
	};
}

// ------------------------------------------------------------------ regras de estado e configuração

function exigirConfiguracao(config, env) {
	if (!config.emite('nfse')) throw new ErroDocumento(409, 'A empresa não está habilitada para emitir NFS-e pelo SysNF (configuração do SysNF da empresa).');
	if (!config.token) throw new ErroDocumento(409, 'O token da aplicação do SysNF (SYSNF_TOKEN) não está configurado no servidor.');
	if (!config.tokenEmitente) throw new ErroDocumento(409, 'O emitente ainda não foi cadastrado no SysNF (token do emitente ausente).');
	if (!chamadaPermitida(config.url, env || process.env)) throw new ErroDocumento(503, 'As chamadas ao SysNF real não estão liberadas neste servidor (SYSNF_LIBERADO).', { codigo: 'sysnf_nao_liberado' });
}

function conferirSituacaoParaEmitir(cab) {
	const s = cab.SITUACAO_NFSE;
	if (s === 'A' || cab.COD_VERIFICACAO_NFSE) {
		throw new ErroDocumento(409, `Este faturamento já possui NFS-e${int(cab.NUMERO_NFSE) > 0 ? ` número ${cab.NUMERO_NFSE}` : ''}. Não é permitido emitir de novo (geraria nota duplicada); use "consultar situação" para conferir.`, { situacao: s });
	}
	if (s === 'T') throw new ErroDocumento(409, 'A NFS-e deste faturamento está sendo emitida. Aguarde ou use "consultar situação".', { situacao: s });
	if (s === 'P') throw new ErroDocumento(409, 'A NFS-e deste faturamento ficou pendente (sem resposta conclusiva do SysNF). Use "consultar situação" antes de emitir de novo: ela pode ter sido autorizada.', { situacao: s });
	if (!PODE_EMITIR.includes(s)) throw new ErroDocumento(409, `Este faturamento tem NFS-e ${SITUACOES[s] || s}: não pode ser emitida.`, { situacao: s });
}

// ------------------------------------------------------------------ gravação

/** Trava o faturamento (T) e reserva o RPS. Falha se outra emissão pegou o faturamento. */
function reservar(cab) {
	return b.emTransacao(null, async (t) => {
		const p = await lerParam(cab.FILIAL, t);
		// trava a linha do contador para duas emissões da mesma empresa não pegarem o mesmo número
		await b.consultar(`SELECT FILIAL FROM ${PRI()}.param_nfse WHERE FILIAL = :f FOR UPDATE`, { f: int(cab.FILIAL) }, t);
		const [atual] = await b.consultar(`SELECT ULT_RPS FROM ${PRI()}.param_nfse WHERE FILIAL = :f`, { f: int(cab.FILIAL) }, t);
		const rps = int(atual && atual.ULT_RPS) + 1;
		const travou = await b.executar(`UPDATE ${PRI()}.cad_nf SET SITUACAO_NFSE = 'T', NUMERO_RPS = :rps
			WHERE CODIGO = :c AND COALESCE(SITUACAO_NFSE, 'N') IN ('N', 'R', '') AND COALESCE(COD_VERIFICACAO_NFSE, '') = ''`, { rps, c: int(cab.CODIGO) }, t);
		if (!travou) throw new ErroDocumento(409, 'Este faturamento está sendo emitido ou já foi emitido.');
		await b.executar(`UPDATE ${PRI()}.param_nfse SET ULT_RPS = :rps WHERE FILIAL = :f`, { rps, f: int(cab.FILIAL) }, t);
		return { rps, ambiente: int(p.AMBIENTE) };
	});
}

/** Resposta definitiva de erro: volta o faturamento ao estado anterior e devolve o RPS se ninguém reservou outro depois. */
async function liberar(cab, rps, situacao, motivo) {
	try {
		await b.executar(`UPDATE ${PRI()}.cad_nf SET SITUACAO_NFSE = :s, NUMERO_RPS = :r, ULT_MOTIVO_NFSE = :m WHERE CODIGO = :c AND SITUACAO_NFSE IN ('T', 'P')`,
			{ s: situacao, r: int(cab.NUMERO_RPS), m: cortar(motivo), c: int(cab.CODIGO) });
		await b.executar(`UPDATE ${PRI()}.param_nfse SET ULT_RPS = ULT_RPS - 1 WHERE FILIAL = :f AND ULT_RPS = :rps`, { f: int(cab.FILIAL), rps });
	} catch (e) { console.error('NFS-e: não foi possível liberar o faturamento após o erro:', e.message); }
}

async function marcarPendente(cab, motivo, chave = '') {
	try {
		await b.executar(`UPDATE ${PRI()}.cad_nf SET SITUACAO_NFSE = 'P', ULT_MOTIVO_NFSE = :m${chave ? ', COD_VERIFICACAO_NFSE = :chave' : ''} WHERE CODIGO = :c`,
			{ m: cortar(motivo), c: int(cab.CODIGO), ...(chave ? { chave } : {}) });
	} catch (e) { console.error('NFS-e: não foi possível marcar o faturamento como pendente:', e.message); }
}

/** Grava a NFS-e autorizada: cad_nf, documento dos títulos e XML. Tudo ou nada. */
function gravarAutorizada(cab, d, { rps, ambiente, agora }) {
	const numero = Number(so(d.numero_nfse));
	const identificador = texto(d.chave_acesso) || texto(d.codigo_verificacao);
	return b.emTransacao(null, async (t) => {
		await colunas.atualizar(t, PRI, 'cad_nf', {
			NUMERO_RPS: int(rps), NUMERO_NFSE: numero, EMISSAO_NFSE: 1, AMBIENTE_NFSE: int(ambiente), COD_VERIFICACAO_NFSE: identificador, SITUACAO_NFSE: 'A',
			NUMERO_NF: numero, NUMERO_PROTOCOLO_RPS: '', LINK_PREFEITURA: texto(d.link_consulta), DATA_EMISSAO: dataBrasilia(agora), ULT_MOTIVO_NFSE: '',
		}, { CODIGO: int(cab.CODIGO) });

		const titulos = await b.consultar(`SELECT CODIGO, PARCELA FROM ${FIN()}.ct_receb WHERE CHAVE_MVTO = :f ORDER BY DOCUMENTO`, { f: int(cab.CODIGO) }, t);
		for (const tit of titulos) {
			await b.executar(`UPDATE ${FIN()}.ct_receb SET DOCUMENTO = :doc WHERE CODIGO = :c`,
				{ doc: documentoTitulo('NS', numero, int(tit.PARCELA), titulos.length), c: int(tit.CODIGO) }, t);
		}

		if (texto(d.xml_nfse)) await gravarXml(t, cab.CODIGO, 'XML_NFSE', xmlAscii(d.xml_nfse));
		return { numero, identificador };
	});
}

/** Guarda um XML em xml_fatur (uma linha por faturamento). */
async function gravarXml(t, fatur, coluna, xml) {
	const [x] = await b.consultar(`SELECT CODIGO FROM ${PRI()}.xml_fatur WHERE FATUR = :f ORDER BY CODIGO DESC LIMIT 1`, { f: int(fatur) }, t);
	if (x) await b.executar(`UPDATE ${PRI()}.xml_fatur SET ${coluna} = :xml WHERE CODIGO = :c`, { xml, c: int(x.CODIGO) }, t);
	else await b.executar(`INSERT INTO ${PRI()}.xml_fatur (FATUR, ${coluna}) VALUES (:f, :xml)`, { f: int(fatur), xml }, t);
}

// ------------------------------------------------------------------ resposta do SysNF

/** autorizada | pendente | rejeitada | nao_enviada (DPS preparada, envio bloqueado no SysNF). */
function classificar(d) {
	const s = texto(d && d.situacao).toLowerCase();
	if (s === 'autorizada' && d.enviado !== false) return 'autorizada';
	if (s === 'pendente') return 'pendente';
	if (s === 'rejeitada') return 'rejeitada';
	return 'nao_enviada';
}

const resumo = (d) => ({
	numero_nfse: so(d.numero_nfse) ? Number(so(d.numero_nfse)) : null, chave_acesso: texto(d.chave_acesso) || null, codigo_verificacao: texto(d.codigo_verificacao) || null,
	link_consulta: texto(d.link_consulta) || null, data_processamento: texto(d.data_processamento) || null,
});

const mensagemDoSysnf = (d) => {
	const erros = Array.isArray(d.erros) ? d.erros.map((e) => [e.codigo, e.descricao, e.correcao].filter(Boolean).join(' ')).filter(Boolean) : [];
	return [d.erro, ...erros, d.aviso].filter(Boolean).join(' | ');
};

// ------------------------------------------------------------------ emissão

/** Corpo da DPS que seria enviado (sem enviar, sem reservar número): serve para conferir o cadastro antes de emitir. */
async function previa(fatur, { agora = new Date() } = {}) {
	const dados = await carregarDados(fatur);
	const erros = dps.conferirDados(dados);
	dados.ambiente = ambienteApi(dados.param.AMBIENTE);
	dados.numeroRps = int(dados.param.ULT_RPS) + 1;
	dados.agora = agora;
	let corpo = null;
	if (!erros.length) corpo = dps.montarDps(dados);
	return { pronto: !erros.length, erros, ambiente: dados.ambiente, numero_rps: dados.numeroRps, dps: corpo };
}

/**
 * Emite a NFS-e do faturamento. Devolve { situacao: 'A', ... } quando o SysNF autoriza. Erro:
 *   409 já emitida / em andamento / pendente / empresa sem SysNF; 422 cadastro incompleto ou rejeitada (situacao R);
 *   504 sem resposta conclusiva (situacao P: use consultar); 502/503 falha do SysNF.
 */
async function emitir(fatur, { http, env, agora = new Date() } = {}) {
	const cab = await lerCabecalho(fatur);
	const config = await parametros.ler(cab.FILIAL);
	exigirConfiguracao(config, env);
	conferirSituacaoParaEmitir(cab);

	const dados = await carregarDados(fatur);
	const erros = dps.conferirDados(dados);
	if (erros.length) throw new ErroDocumento(422, erros.join(' '), { erros, situacao: cab.SITUACAO_NFSE || 'N' });

	const reserva = await reservar(cab);
	const anterior = cab.SITUACAO_NFSE === 'R' ? 'R' : 'N';
	const rps = reserva.rps;
	let corpo;
	try {
		dados.ambiente = ambienteApi(reserva.ambiente);
		dados.numeroRps = rps;
		dados.agora = agora;
		corpo = dps.montarDps(dados);
	} catch (e) {
		await liberar(cab, rps, anterior, `Erro ao montar a NFS-e: ${e.message}`);
		throw e;
	}

	// mesma chave + mesmo corpo = o SysNF devolve a resposta original em vez de emitir de novo
	const idempotencia = `sax-${cab.FILIAL}-${cab.CODIGO}-${rps}`;
	const contexto = { rps, ambiente: reserva.ambiente, agora };
	let d;
	try {
		const r = await requisitar(config, { metodo: 'POST', caminho: '/api/v1/nfse/emitir', corpo, idempotencia, tempoLimiteMs: 90000, http, env: env || process.env });
		d = r.dados;
	} catch (e) {
		return tratarErroDeEmissao(e, cab, config, contexto, { http, env });
	}
	return concluirEmissao(cab, d, contexto);
}

async function tratarErroDeEmissao(e, cab, config, contexto, opcoes) {
	const anterior = cab.SITUACAO_NFSE === 'R' ? 'R' : 'N';
	const corpo = e.corpo || {};
	// número já usado: a emissão anterior pode ter ficado incerta; confere no ADN antes de desistir
	if (e.status === 409 && e.codigo === 'numero_ja_utilizado' && int(corpo.documento_id) > 0) {
		try {
			const r = await requisitar(config, { metodo: 'POST', caminho: `/api/v1/nfse/${int(corpo.documento_id)}/consultar-provedor`, corpo: {}, http: opcoes.http, env: opcoes.env || process.env });
			return concluirEmissao(cab, r.dados, contexto);
		} catch (e2) {
			await marcarPendente(cab, 'Número de RPS já utilizado no SysNF e a consulta não foi conclusiva. Use consultar situação.');
			throw new ErroDocumento(504, 'O número do RPS já foi usado no SysNF e a consulta não foi conclusiva. Use "consultar situação" antes de emitir de novo.', { situacao: 'P' });
		}
	}
	// sem resposta (rede, tempo esgotado) ou erro do próprio SysNF (5xx): a nota pode ter sido enviada
	if (e.rede || Number(e.status) >= 500) {
		await marcarPendente(cab, 'Envio sem resposta conclusiva do SysNF. Use consultar situação.');
		throw new ErroDocumento(504, 'O SysNF não respondeu de forma conclusiva. A NFS-e pode ter sido emitida: use "consultar situação" antes de emitir de novo.', { situacao: 'P', codigo: e.codigo || null });
	}
	// erro definitivo (dados recusados, rejeição do ADN, token recusado...): nada foi emitido
	const situacao = texto(corpo.situacao).toLowerCase() === 'rejeitada' ? 'R' : anterior;
	await liberar(cab, contexto.rps, situacao, e.message);
	const t = traduzir(e);
	t.situacao = situacao;
	throw t;
}

async function concluirEmissao(cab, d, contexto) {
	const anterior = cab.SITUACAO_NFSE === 'R' ? 'R' : 'N';
	const classe = classificar(d);
	if (classe === 'autorizada') {
		if (!(Number(so(d.numero_nfse)) > 0)) {
			// autorizada sem o número da nota: guarda a chave e deixa pendente para a consulta completar
			await marcarPendente(cab, 'O SysNF autorizou a NFS-e mas não devolveu o número. Use consultar situação.', texto(d.chave_acesso) || texto(d.codigo_verificacao));
			throw new ErroDocumento(409, 'O SysNF autorizou a NFS-e, mas não devolveu o número dela. Use "consultar situação" para completar os dados.', { situacao: 'P' });
		}
		let g;
		try { g = await gravarAutorizada(cab, d, contexto); } catch (e) {
			console.error('NFS-e autorizada, falha ao gravar no faturamento:', e.message);
			throw new ErroDocumento(500, 'A NFS-e foi autorizada pelo SysNF, mas não foi possível gravar o resultado no faturamento. Use "consultar situação" para completar os dados (não emita de novo).', { situacao: 'T' });
		}
		return { situacao: 'A', mensagem: 'NFS-e autorizada.', numero_rps: contexto.rps, ambiente: ambienteApi(contexto.ambiente), ...resumo(d), numero_nfse: g.numero };
	}
	if (classe === 'pendente') {
		await marcarPendente(cab, 'O SysNF enviou a NFS-e sem resposta conclusiva. Use consultar situação.', '');
		throw new ErroDocumento(504, 'A NFS-e ficou pendente no SysNF (sem resposta conclusiva). Use "consultar situação" antes de emitir de novo.', { situacao: 'P' });
	}
	const motivo = mensagemDoSysnf(d) || (classe === 'rejeitada' ? 'NFS-e rejeitada.' : 'O SysNF não enviou a NFS-e (envio bloqueado no SysNF).');
	await liberar(cab, contexto.rps, classe === 'rejeitada' ? 'R' : anterior, motivo);
	throw new ErroDocumento(422, motivo, { situacao: classe === 'rejeitada' ? 'R' : anterior, erros: d.erros || [] });
}

// ------------------------------------------------------------------ consulta

/**
 * Consulta a NFS-e no provedor (ADN) e atualiza o faturamento: autorizada completa os dados (inclusive nota que ficou T/P),
 * cancelada marca C, rejeitada libera uma emissão que estava T/P. Escolhe a rota pelo que o faturamento tem: chave de 50
 * dígitos, número da NFS-e (IPM) ou RPS.
 */
async function consultar(fatur, { http, env, agora = new Date() } = {}) {
	const cab = await lerCabecalho(fatur);
	const config = await parametros.ler(cab.FILIAL);
	exigirConfiguracao(config, env);
	const param = await lerParam(cab.FILIAL);
	const [emp] = await b.consultar(`SELECT CNPJ FROM ${PRI()}.empresas WHERE FILIAL = :f`, { f: int(cab.FILIAL) });
	const cnpj = so(emp && emp.CNPJ);
	const amb = `ambiente=${ambienteApi(param.AMBIENTE)}`;
	const serie = texto(cab.SERIE_DPS) || '1';
	const chave = so(cab.COD_VERIFICACAO_NFSE);
	const opcoes = { metodo: 'POST', corpo: {}, http, env: env || process.env };

	let caminhos;
	if (chave.length === 50) caminhos = [`/api/v1/nfse/chave/${chave}/consultar-provedor?${amb}`];
	else if (int(cab.NUMERO_NFSE) > 0) {
		caminhos = [`/api/v1/nfse/numero/${cnpj}/${int(cab.NUMERO_NFSE)}/consultar-provedor?${amb}`];
		if (int(cab.NUMERO_RPS) > 0) caminhos.push(`/api/v1/nfse/rps/${cnpj}/${serie}/${int(cab.NUMERO_RPS)}/consultar-provedor?${amb}`);
	} else if (int(cab.NUMERO_RPS) > 0) caminhos = [`/api/v1/nfse/rps/${cnpj}/${serie}/${int(cab.NUMERO_RPS)}/consultar-provedor?${amb}`];
	else throw new ErroDocumento(422, 'O faturamento não tem chave de acesso, número de NFS-e nem número de RPS para consultar.');

	let d = null; let ultimo = null;
	for (const caminho of caminhos) {
		try { d = (await requisitar(config, { ...opcoes, caminho })).dados; ultimo = null; break; } catch (e) {
			ultimo = e;
			if (e.status !== 404) break; // só o 404 tenta a próxima rota (IPM: número da NFS-e, depois RPS)
		}
	}
	if (!d) throw traduzir(ultimo);

	const situacaoSysnf = texto(d.situacao).toLowerCase();
	const contexto = { rps: int(cab.NUMERO_RPS), ambiente: int(param.AMBIENTE), agora };
	let atualizado = false;
	let situacao = cab.SITUACAO_NFSE || 'N';
	if (situacaoSysnf === 'autorizada' && situacao !== 'A' && situacao !== 'C') {
		if (Number(so(d.numero_nfse)) > 0 && (texto(d.chave_acesso) || texto(d.codigo_verificacao))) {
			await gravarAutorizada(cab, d, contexto);
			atualizado = true; situacao = 'A';
		}
	} else if (situacaoSysnf === 'cancelada' && situacao !== 'C') {
		await b.executar(`UPDATE ${PRI()}.cad_nf SET SITUACAO_NFSE = 'C' WHERE CODIGO = :c`, { c: int(cab.CODIGO) });
		atualizado = true; situacao = 'C';
	} else if (situacaoSysnf === 'rejeitada' && (situacao === 'T' || situacao === 'P')) {
		await liberar(cab, int(cab.NUMERO_RPS), 'R', mensagemDoSysnf(d) || 'NFS-e rejeitada.');
		atualizado = true; situacao = 'R';
	}
	const textos = {
		autorizada: 'NFS-e AUTORIZADA.', cancelada: 'NFS-e CANCELADA.', pendente: 'NFS-e SEM CONFIRMAÇÃO do ADN até agora.', rejeitada: 'NFS-e REJEITADA.',
	};
	return {
		situacao, situacao_sysnf: situacaoSysnf, mensagem: textos[situacaoSysnf] || `Situação da NFS-e: ${situacaoSysnf || 'desconhecida'}.`,
		atualizado, ...resumo(d),
	};
}

// ------------------------------------------------------------------ cancelamento

const MOTIVOS = [1, 2, 9];

/** Cancela a NFS-e autorizada: SITUACAO_NFSE passa a C e o XML do cancelamento, se vier, fica em xml_fatur. */
async function cancelar(fatur, { motivo = 1, justificativa } = {}, { http, env } = {}) {
	const m = int(motivo) || 1;
	if (!MOTIVOS.includes(m)) throw new ErroDocumento(422, 'Motivo inválido: 1 = erro na emissão, 2 = serviço não prestado, 9 = outros.');
	const just = dps.somenteAscii(dps.semAcentos(texto(justificativa))).trim().slice(0, 255);
	if (just.length < 15) throw new ErroDocumento(422, 'A justificativa do cancelamento deve ter de 15 a 255 caracteres.');

	const cab = await lerCabecalho(fatur);
	if (cab.SITUACAO_NFSE === 'C') throw new ErroDocumento(409, 'Esta NFS-e já está cancelada.', { situacao: 'C' });
	if (cab.SITUACAO_NFSE !== 'A') throw new ErroDocumento(409, `Só NFS-e autorizada pode ser cancelada (situação atual: ${SITUACOES[cab.SITUACAO_NFSE] || 'não emitida'}).`, { situacao: cab.SITUACAO_NFSE || 'N' });
	await travaFiscal.exigirNotas(cab.CODIGO, 'cancelar a NFS-e', (m) => new ErroDocumento(409, m, { situacao: 'A' }));
	const config = await parametros.ler(cab.FILIAL);
	exigirConfiguracao(config, env);
	const param = await lerParam(cab.FILIAL);
	const [emp] = await b.consultar(`SELECT CNPJ FROM ${PRI()}.empresas WHERE FILIAL = :f`, { f: int(cab.FILIAL) });
	const amb = `ambiente=${ambienteApi(param.AMBIENTE)}`;
	const chave = so(cab.COD_VERIFICACAO_NFSE);
	let caminho;
	if (chave.length === 50) caminho = `/api/v1/nfse/chave/${chave}/cancelar?${amb}`;
	else if (int(cab.NUMERO_NFSE) > 0) caminho = `/api/v1/nfse/numero/${so(emp && emp.CNPJ)}/${int(cab.NUMERO_NFSE)}/cancelar?${amb}`; // IPM: sem chave de 50 dígitos
	else throw new ErroDocumento(422, 'A NFS-e não tem chave de acesso nem número gravados para cancelar.');

	let d;
	try { d = (await requisitar(config, { metodo: 'POST', caminho, corpo: { motivo: m, justificativa: just }, http, env: env || process.env })).dados; } catch (e) { throw traduzir(e); }
	if (texto(d.situacao).toLowerCase() !== 'cancelada' || d.enviado === false) {
		throw new ErroDocumento(422, mensagemDoSysnf(d) || `O SysNF não confirmou o cancelamento (situação ${texto(d.situacao) || 'desconhecida'}).`, { situacao: 'A' });
	}
	await b.emTransacao(null, async (t) => {
		await b.executar(`UPDATE ${PRI()}.cad_nf SET SITUACAO_NFSE = 'C' WHERE CODIGO = :c`, { c: int(cab.CODIGO) }, t);
		const xml = d.xml_cancelamento || d.xml_evento;
		if (texto(xml)) await gravarXml(t, cab.CODIGO, 'XML_NFSE_CANCELADA', xmlAscii(xml));
	});
	return { situacao: 'C', mensagem: 'NFS-e cancelada.', ...resumo(d) };
}

// ------------------------------------------------------------------ DANFSE

/** PDF da NFS-e autorizada (origem: local, adn ou auto). Devolve { buffer, nome, origem }. */
async function danfse(fatur, { origem = 'local' } = {}, { http, env } = {}) {
	const o = texto(origem).toLowerCase() || 'local';
	if (!['local', 'adn', 'auto'].includes(o)) throw new ErroDocumento(422, 'Origem inválida: use local, adn ou auto.');
	const cab = await lerCabecalho(fatur);
	if (cab.SITUACAO_NFSE !== 'A' && cab.SITUACAO_NFSE !== 'C') throw new ErroDocumento(409, 'Só NFS-e autorizada ou cancelada tem DANFSE.', { situacao: cab.SITUACAO_NFSE || 'N' });
	const config = await parametros.ler(cab.FILIAL);
	exigirConfiguracao(config, env);
	const param = await lerParam(cab.FILIAL);
	const [emp] = await b.consultar(`SELECT CNPJ FROM ${PRI()}.empresas WHERE FILIAL = :f`, { f: int(cab.FILIAL) });
	const amb = `ambiente=${ambienteApi(param.AMBIENTE)}`;
	const chave = so(cab.COD_VERIFICACAO_NFSE);
	let caminho; let nome;
	if (chave.length === 50) { caminho = `/api/v1/nfse/chave/${chave}/pdf?origem=${o}&${amb}`; nome = `DANFSE_${chave}.pdf`; }
	else if (int(cab.NUMERO_NFSE) > 0) {
		const cnpj = so(emp && emp.CNPJ);
		caminho = `/api/v1/nfse/numero/${cnpj}/${int(cab.NUMERO_NFSE)}/pdf?origem=${o}&${amb}`; nome = `DANFSE_${cnpj}_${int(cab.NUMERO_NFSE)}.pdf`;
	} else throw new ErroDocumento(422, 'A NFS-e não tem chave de acesso nem número gravados para gerar o DANFSE.');
	let r;
	try { r = await requisitar(config, { metodo: 'GET', caminho, binario: true, http, env: env || process.env }); } catch (e) { throw traduzir(e); }
	if (!r.arquivo || !r.arquivo.buffer || String(r.arquivo.buffer.slice(0, 4)) !== '%PDF') throw new ErroDocumento(502, 'O SysNF não devolveu o DANFSE em PDF.');
	return { buffer: r.arquivo.buffer, nome, origem: r.arquivo.origem };
}

module.exports = {
	SITUACOES, previa, emitir, consultar, cancelar, danfse,
	// internos expostos para teste
	classificar, carregarDados, conferirSituacaoParaEmitir, exigirConfiguracao,
};
