const { randomInt } = require('crypto');
const b = require('./banco');
const bancoEmpresa = require('../../../utils/banco_empresa');
const parametros = require('./parametros');
const { requisitar, chamadaPermitida } = require('./cliente');
const payload = require('./dce_payload');
const { ErroDocumento, traduzir } = require('./erros');

/*
 * DC-e (Declaração de Conteúdo eletrônica, modelo 99) de um faturamento pelo SysNF: prévia, transmitir, consultar, cancelar, DACE e
 * XML. Substitui o "DC-e - Declaração de Conteúdo Eletrônica" do menu da consulta de faturamentos do desktop (uDCeUtils.pas) e usa
 * as mesmas tabelas: declaracao_conteudo_eletronica (uma linha por nota) e parametro_dce (ambiente da empresa).
 *
 * A tabela não tem coluna de situação textual; a situação sai do que o desktop já grava (situacaoDe):
 *   A autorizada = SITUACAO 100 · C cancelada = CODIGO_CANCELAMENTO 101/135/136/155 · P pendente = SITUACAO 0 com a chave
 *   gravada · R rejeitada = outro código · N não transmitida = sem linha (ou sem chave).
 * XML_RESPOSTA só é preenchido na autorizada: o desktop imprime quando ele existe e transmite quando não existe.
 *
 * Segurança, a mesma do MDF-e e do CT-e: a linha é travada (P com a chave) antes de chamar o SysNF; recusa provada volta a R;
 * sem resposta conclusiva fica P e NUNCA é reenviada, só a consulta resolve.
 */

const PRI = () => bancoEmpresa.banco('principal');
const PUB = () => bancoEmpresa.banco('publico');

const int = (v) => Math.trunc(Number(v)) || 0;
const texto = (v) => String(v ?? '').trim();
const so = (v) => String(v ?? '').replace(/\D/g, '');
const cortar = (v, n = 500) => String(v ?? '').slice(0, n);
const chaveValida = (c) => /^\d{44}$/.test(texto(c)) && texto(c).slice(20, 22) === '99';
/** XML só com ASCII (a tabela é latin1): letras acentuadas viram referências numéricas. */
const xmlAscii = (x) => [...String(x ?? '')].map((c) => (c.codePointAt(0) < 128 ? c : `&#${c.codePointAt(0)};`)).join('');

const SITUACOES = { N: 'não transmitida', P: 'pendente', A: 'autorizada', R: 'rejeitada', C: 'cancelada' };
const CANCELAMENTO_OK = ['101', '135', '136', '155'];
const LIMITE_MS = 90000;
const ESPERA_MS = LIMITE_MS + 30000;                 // enquanto a transmissão ainda pode estar esperando a resposta
const SEM_ENVIO_5XX = ['banco_indisponivel', 'leiaute_indisponivel', 'assinatura_invalida'];
const DESLIGADA = 'A empresa não está habilitada para emitir a DC-e. Marque DC-e em Parâmetros > Empresas > Parâmetros da empresa > Documentos fiscais (SysNF).';

// ------------------------------------------------------------------ leitura

/** Chave da linha. O desktop gravava o Id do XML ("DCe" + chave) num campo de 44 posições: a inteira sai do XML. */
function chaveDaLinha(l) {
	if (chaveValida(l.CHAVE)) return texto(l.CHAVE);
	const [, doXml] = /Id="DCe(\d{44})"/.exec(String(l.XML_RESPOSTA || l.XML_ENVIO || '')) || [];
	return chaveValida(doXml) ? doXml : '';
}

function situacaoDe(l) {
	if (!l) return 'N';
	if (CANCELAMENTO_OK.includes(texto(l.CODIGO_CANCELAMENTO))) return 'C';
	if (int(l.SITUACAO) === 100) return 'A';
	if (int(l.SITUACAO) === 101) return 'C';
	if (int(l.SITUACAO) === 0) return chaveDaLinha(l) ? 'P' : 'N';
	return 'R';
}

const lerLinha = async (id, t = null) => (await b.consultar(`SELECT D.*, DATE_FORMAT(D.DATA_HORA_RECEBIMENTO, '%Y-%m-%dT%H:%i:%s') AS RECEBIMENTO,
	DATE_FORMAT(D.DATA_HORA_CANCELAMENTO, '%Y-%m-%dT%H:%i:%s') AS CANCELAMENTO FROM ${PRI()}.declaracao_conteudo_eletronica D WHERE D.NOTA_FISCAL_ID = :id ORDER BY D.ID DESC LIMIT 1`, { id: int(id) }, t))[0] || null;

/** Ambiente da DC-e da empresa (parametro_dce, o mesmo do desktop); sem cadastro, homologação. */
async function ambienteDaEmpresa(filial, t = null) {
	const [p] = await b.consultar(`SELECT AMBIENTE FROM ${PRI()}.parametro_dce WHERE EMPRESA_ID = :f ORDER BY ID LIMIT 1`, { f: int(filial) }, t);
	return p && texto(p.AMBIENTE) === 'PRODUCAO' ? 'producao' : 'homologacao';
}

/** Grava o ambiente. A linha nova nasce com ATIVO = 'N': ele liga a DC-e do desktop, que tem certificado e schemas próprios. */
async function gravarAmbiente(filial, ambiente, t = null) {
	if (!['producao', 'homologacao'].includes(ambiente)) throw new parametros.ErroParametros(422, 'Ambiente da DC-e inválido: use homologacao ou producao.');
	const v = { f: int(filial), a: ambiente === 'producao' ? 'PRODUCAO' : 'HOMOLOGACAO' };
	const [p] = await b.consultar(`SELECT ID FROM ${PRI()}.parametro_dce WHERE EMPRESA_ID = :f ORDER BY ID LIMIT 1`, v, t);
	if (p) { await b.executar(`UPDATE ${PRI()}.parametro_dce SET AMBIENTE = :a WHERE ID = :id`, { ...v, id: int(p.ID) }, t); return; }
	await b.executar(`INSERT INTO ${PRI()}.parametro_dce (EMPRESA_ID, AMBIENTE, UF_EMITENTE, ATIVO) SELECT FILIAL, :a, UPPER(TRIM(ESTADO)), 'N' FROM ${PRI()}.empresas WHERE FILIAL = :f`, v, t);
}

async function lerNota(id, t = null) {
	const [n] = await b.consultar(`SELECT N.CODIGO, N.FILIAL, N.NUMERO_NF, N.CANCELADA, N.CLI_FOR, N.CODIGO_CLI_FOR, N.SITUACAO_NFE, N.ENDERECO_CLI_FOR, N.NUMERO_CLI_FOR,
			N.COMPLEMENTO_CLI_FOR, N.BAIRRO_CLI_FOR, N.CIDADE_CLI_FOR, N.ESTADO_CLI_FOR, N.CEP_CLI_FOR, N.CODIGO_IBGE_CLI_FOR, S.ORIGEM AS ORIGEM_SERIE, T.ENT_SAI
		FROM ${PRI()}.cad_nf N LEFT JOIN ${PRI()}.series S ON S.CODIGO = N.SERIE AND S.FILIAL = N.FILIAL
		LEFT JOIN ${PRI()}.transacoes T ON T.CODIGO = N.TRANSACAO AND T.FILIAL = N.FILIAL WHERE N.CODIGO = :id`, { id: int(id) }, t);
	if (!n) throw new ErroDocumento(404, 'Faturamento não encontrado.');
	return n;
}

/** Motivo de o faturamento não ter DC-e, ou vazio. */
function impedimento(nota) {
	if (texto(nota.CANCELADA) === 'S') return 'O faturamento está cancelado.';
	if (texto(nota.ENT_SAI) === 'E') return 'A declaração de conteúdo é dos produtos enviados pela empresa: não vale para nota de entrada.';
	if (texto(nota.ORIGEM_SERIE) === 'T') return 'Este faturamento é de série de terceiros: a declaração é de quem o emitiu.';
	return '';
}

/** Tudo que o corpo precisa. O endereço é o gravado na nota; sem ele, o do cadastro do cliente. */
async function carregarDados(nota, t = null) {
	const [e] = await b.consultar(`SELECT E.*, M.NOME AS MUNICIPIO FROM ${PRI()}.empresas E LEFT JOIN ${PUB()}.municipios M ON M.CODIGO_IBGE = E.COD_CIDADE_IBGE WHERE E.FILIAL = :f LIMIT 1`, { f: int(nota.FILIAL) }, t);
	if (!e) throw new ErroDocumento(404, 'Empresa não encontrada.');
	const [p] = texto(nota.CLI_FOR) === 'F'
		? await b.consultar(`SELECT F.CNPJ AS documento, COALESCE(NULLIF(TRIM(F.NOME_FANTASIA), ''), TRIM(F.RAZAO_SOCIAL)) AS nome, F.TELEFONE AS telefone, F.ENDERECO AS logradouro, F.NUMERO AS numero,
				F.COMPLEMENTO AS complemento, F.BAIRRO AS bairro, F.COD_CIDADE_IBGE AS municipio_ibge, F.ESTADO AS uf, F.CEP AS cep FROM ${PUB()}.cad_forn F WHERE F.CODIGO = :c`, { c: int(nota.CODIGO_CLI_FOR) }, t)
		: await b.consultar(`SELECT P.CPF AS documento, COALESCE(NULLIF(TRIM(P.APELIDO), ''), TRIM(P.NOME)) AS nome, COALESCE(NULLIF(TRIM(P.TELEFONE_COM), ''), P.CELULAR) AS telefone, P.ENDERECO AS logradouro, P.NUMERO AS numero,
				P.COMPLEMENTO AS complemento, P.BAIRRO AS bairro, P.COD_CIDADE_IBGE AS municipio_ibge, P.ESTADO AS uf, P.CEP AS cep FROM ${PUB()}.cad_clie P WHERE P.CODIGO = :c`, { c: int(nota.CODIGO_CLI_FOR) }, t);
	const pessoa = p || {};
	const destinatario = texto(nota.ENDERECO_CLI_FOR) ? {
		documento: pessoa.documento, nome: pessoa.nome, telefone: pessoa.telefone, logradouro: nota.ENDERECO_CLI_FOR, numero: nota.NUMERO_CLI_FOR, complemento: nota.COMPLEMENTO_CLI_FOR,
		bairro: nota.BAIRRO_CLI_FOR, uf: nota.ESTADO_CLI_FOR, cep: nota.CEP_CLI_FOR,
		municipio_ibge: so(nota.CODIGO_IBGE_CLI_FOR).length === 7 ? so(nota.CODIGO_IBGE_CLI_FOR) : pessoa.municipio_ibge,
	} : { ...pessoa };
	const [m] = await b.consultar(`SELECT NOME AS nome FROM ${PUB()}.municipios WHERE CODIGO_IBGE = :c LIMIT 1`, { c: so(destinatario.municipio_ibge) || '0' }, t);
	destinatario.municipio = m ? texto(m.nome) : '';
	if (!destinatario.municipio) destinatario.municipio_ibge = '';
	const itens = await b.consultar(`SELECT MP.ITEM AS item, P.DESCRICAO AS descricao, CF.NCM AS ncm, MP.QUANTIDADE AS quantidade, MP.VALOR_UNITARIO AS unitario, MP.TOTAL AS total
		FROM ${PRI()}.mvto_produtos MP LEFT JOIN ${PUB()}.cad_prod P ON P.CODIGO = MP.PRODUTO LEFT JOIN ${PUB()}.class_fiscal CF ON CF.CODIGO = P.CLASS_FISCAL
		WHERE MP.TIPO = 'F' AND MP.CHAVE_MVTO = :id ORDER BY MP.ITEM`, { id: int(nota.CODIGO) }, t);
	return {
		codigo: int(nota.CODIGO), ambiente: await ambienteDaEmpresa(nota.FILIAL, t), situacao_nfe: nota.SITUACAO_NFE, itens, destinatario,
		remetente: {
			documento: e.CNPJ, nome: e.RAZAO_SOCIAL, inscricao: e.INSCRICAO, telefone: e.TELEFONE, logradouro: e.ENDERECO, numero: e.NUMERO, complemento: e.COMPLEMENTO, bairro: e.BAIRRO,
			municipio_ibge: e.COD_CIDADE_IBGE, municipio: texto(e.MUNICIPIO) || e.CIDADE, uf: e.ESTADO, cep: e.CEP,
		},
	};
}

// ------------------------------------------------------------------ situação e regras

function exigirConfiguracao(config, env) {
	if (!config.emite('dce')) throw new ErroDocumento(409, DESLIGADA, { codigo: 'dce_nao_habilitada' });
	if (!config.token) throw new ErroDocumento(409, 'O token da aplicação do SysNF (SYSNF_TOKEN) não está configurado no servidor.');
	if (!config.tokenEmitente) throw new ErroDocumento(409, 'O emitente ainda não foi cadastrado no SysNF (token do emitente ausente).');
	if (!chamadaPermitida(config.url, env || process.env)) throw new ErroDocumento(503, 'As chamadas ao SysNF real não estão liberadas neste servidor (SYSNF_LIBERADO).', { codigo: 'sysnf_nao_liberado' });
}

const emAndamento = (l, agora) => {
	const inicio = l && l.RECEBIMENTO ? new Date(`${l.RECEBIMENTO}-03:00`).getTime() : 0;
	const idade = agora.getTime() - inicio;
	return situacaoDe(l) === 'P' && idade >= 0 && idade < ESPERA_MS;
};

function conferirParaEmitir(nota, linha) {
	const motivo = impedimento(nota);
	if (motivo) throw new ErroDocumento(409, motivo);
	const s = situacaoDe(linha);
	if (s === 'A') throw new ErroDocumento(409, 'Este faturamento já tem DC-e autorizada. Use "Imprimir o DACE".', { situacao: s });
	if (s === 'C') throw new ErroDocumento(409, 'A DC-e deste faturamento foi cancelada, e o número dela não pode ser usado de novo.', { situacao: s });
	if (s === 'P') throw new ErroDocumento(409, 'A DC-e deste faturamento ficou sem resposta conclusiva. Use "Consultar na SEFAZ": ela pode ter sido autorizada.', { situacao: s });
}

/** Situação da DC-e do faturamento, com as ações que a tela pode oferecer. Só leitura. */
async function situacao(id) {
	const nota = await lerNota(id);
	const linha = await lerLinha(id);
	const config = await parametros.ler(nota.FILIAL);
	const s = situacaoDe(linha);
	const chave = linha ? chaveDaLinha(linha) : '';
	const motivo = impedimento(nota);
	return {
		codigo: int(nota.CODIGO), filial: int(nota.FILIAL), numero_nf: int(nota.NUMERO_NF), habilitada: config.emite('dce'), aviso: config.emite('dce') ? motivo : DESLIGADA,
		situacao: s, situacao_texto: SITUACOES[s], chave_acesso: chave || null, protocolo: (linha && texto(linha.PROTOCOLO_RETORNO)) || null,
		ambiente: linha && s !== 'N' ? ambienteDaLinha(linha) : await ambienteDaEmpresa(nota.FILIAL),
		autorizada_em: linha && ['A', 'C'].includes(s) ? linha.RECEBIMENTO : null, cancelada_em: s === 'C' ? linha.CANCELAMENTO : null,
		protocolo_cancelamento: (s === 'C' && texto(linha.PROTOCOLO_CANCELAMENTO)) || null,
		motivo: linha ? texto(s === 'C' ? linha.DESCRICAO_CANCELAMENTO || linha.DESCRICAO_RETORNO : linha.DESCRICAO_RETORNO) || null : null,
		acoes: {
			transmitir: config.emite('dce') && !motivo && ['N', 'R'].includes(s), consultar: config.emite('dce') && !!chave && s !== 'N',
			imprimir: ['A', 'C'].includes(s), xml: ['A', 'C'].includes(s), cancelar: config.emite('dce') && s === 'A',
		},
	};
}

const ambienteDaLinha = (l) => (texto(l.AMBIENTE) === 'taProducao' ? 'producao' : 'homologacao');

// ------------------------------------------------------------------ gravação

/** Data e hora de Brasília ('AAAA-MM-DD hh:mm:ss') de um ISO com fuso ou de um Date; null se ilegível. */
function dataHora(v) {
	const d = v instanceof Date ? v : new Date(texto(v));
	return texto(v) && !Number.isNaN(d.getTime()) ? new Date(d.getTime() - 3 * 3600000).toISOString().slice(0, 19).replace('T', ' ') : null;
}

const CAMPOS = ['AMBIENTE', 'SITUACAO', 'CHAVE', 'XML_ENVIO', 'XML_RESPOSTA', 'CODIGO_RETORNO', 'DESCRICAO_RETORNO', 'PROTOCOLO_RETORNO', 'DATA_HORA_RECEBIMENTO', 'DIGEST_VALUE',
	'DATA_HORA_CANCELAMENTO', 'CODIGO_CANCELAMENTO', 'DESCRICAO_CANCELAMENTO', 'PROTOCOLO_CANCELAMENTO'];
/** Atualiza a linha; `chave` na condição impede que uma resposta atrasada grave sobre outra tentativa. */
async function gravar(linhaId, valores, chave = null, t = null) {
	const nomes = Object.keys(valores).filter((k) => CAMPOS.includes(k) && valores[k] !== undefined);
	return b.executar(`UPDATE ${PRI()}.declaracao_conteudo_eletronica SET ${nomes.map((k) => `${k} = :${k}`).join(', ')} WHERE ID = :linha${chave ? ' AND CHAVE = :chave_atual' : ''}`,
		{ ...Object.fromEntries(nomes.map((k) => [k, valores[k]])), linha: int(linhaId), ...(chave ? { chave_atual: chave } : {}) }, t);
}

/** Trava a nota, confere de novo e grava a chave que vai ser transmitida (P). Devolve o ID da linha e o que havia antes. */
async function travar(id, chave, ambiente, agora) {
	return b.emTransacao(null, async (t) => {
		await b.consultar(`SELECT CODIGO FROM ${PRI()}.cad_nf WHERE CODIGO = :id FOR UPDATE`, { id: int(id) }, t);
		conferirParaEmitir(await lerNota(id, t), await lerLinha(id, t));
		const anterior = await lerLinha(id, t);
		const valores = {
			AMBIENTE: ambiente === 'producao' ? 'taProducao' : 'taHomologacao', SITUACAO: 0, CHAVE: chave, XML_ENVIO: null, XML_RESPOSTA: null, CODIGO_RETORNO: '',
			DESCRICAO_RETORNO: 'Em transmissão pelo MaestriaTech', PROTOCOLO_RETORNO: '', DATA_HORA_RECEBIMENTO: dataHora(agora), DIGEST_VALUE: '',
		};
		if (!anterior) await b.executar(`INSERT INTO ${PRI()}.declaracao_conteudo_eletronica (NOTA_FISCAL_ID, LOTE) VALUES (:id, 0)`, { id: int(id) }, t);
		const linha = anterior || (await lerLinha(id, t));
		await gravar(linha.ID, valores, null, t);
		return { id: int(linha.ID), anterior };
	});
}

/** Nada foi enviado: a linha volta ao que era (ou some, se foi criada agora). */
async function desfazer(trava, chave) {
	try {
		if (trava.anterior) {
			const a = trava.anterior;
			await gravar(trava.id, { ...Object.fromEntries(CAMPOS.map((k) => [k, a[k]])), DATA_HORA_RECEBIMENTO: a.RECEBIMENTO ? a.RECEBIMENTO.replace('T', ' ') : null, DATA_HORA_CANCELAMENTO: null }, chave);
		} else await b.executar(`DELETE FROM ${PRI()}.declaracao_conteudo_eletronica WHERE ID = :linha AND CHAVE = :chave AND SITUACAO = 0`, { linha: trava.id, chave });
	} catch (e) { console.error('DC-e: não foi possível liberar a declaração após o erro:', e.message); }
}

/** Busca o dceProc no SysNF; vazio se não deu (não desfaz nada: a impressão usa o SysNF). */
async function buscarXml(config, chave, opcoes, tipo = '') {
	try {
		const r = await requisitar(config, { caminho: `/api/v1/dce/${chave}/xml${tipo ? `?tipo=${tipo}` : ''}`, binario: true, ...opcoes });
		return r.arquivo && r.arquivo.buffer ? xmlAscii(r.arquivo.buffer.toString('utf8')) : '';
	} catch (e) { console.error('DC-e: XML não foi guardado:', e.message); return ''; }
}

async function gravarAutorizada(config, linhaId, chave, d, opcoes) {
	const xml = await buscarXml(config, chave, opcoes);
	const guardado = /<dceProc/.test(xml);
	await gravar(linhaId, {
		SITUACAO: 100, CODIGO_RETORNO: '100', DESCRICAO_RETORNO: cortar(d.motivo || 'Autorizado o uso da DC-e'), PROTOCOLO_RETORNO: texto(d.protocolo) || undefined,
		DATA_HORA_RECEBIMENTO: dataHora(d.recebidoEm) || undefined, DIGEST_VALUE: texto(d.digest) || undefined, ...(guardado ? { XML_ENVIO: xml, XML_RESPOSTA: xml } : {}),
	}, chave);
	return guardado;
}

const mensagemDe = (c, e) => {
	const erros = Array.isArray(c.erros) ? c.erros.map((x) => (typeof x === 'string' ? x : x && (x.descricao || x.mensagem))).filter(Boolean) : [];
	return [texto(c.mensagem || c.erro), ...erros].filter(Boolean).join(' | ') || (e && e.message) || '';
};

// ------------------------------------------------------------------ prévia e transmissão

/** Confere a declaração sem enviar: { pronto, pendencias, avisos, ambiente, corpo... }. */
async function previa(id, { env } = {}) {
	const nota = await lerNota(id);
	const config = await parametros.ler(nota.FILIAL);
	const pendencias = [];
	const tentar = (f) => { try { f(); } catch (e) { pendencias.push(e.message); } };
	tentar(() => exigirConfiguracao(config, env));
	const linha = await lerLinha(id);
	tentar(() => conferirParaEmitir(nota, linha));
	const dados = await carregarDados(nota);
	pendencias.push(...payload.conferirDados(dados));
	const corpo = payload.montarCorpo(dados);
	return {
		pronto: !pendencias.length, pendencias, avisos: payload.avisos(dados), ambiente: dados.ambiente, numero: corpo.numero, serie: corpo.serie,
		destinatario: { nome: texto(dados.destinatario.nome), municipio: texto(dados.destinatario.municipio), uf: texto(dados.destinatario.uf) }, 
		itens: corpo.det.map(({ prod }) => ({ descricao: prod.xProd, quantidade: Number(prod.qCom), total: Number(prod.vProd) })), total: Number(corpo.total.vDC),
	};
}

/** Código numérico da chave: 6 dígitos, nem repetidos nem iguais ao fim do número (o SysNF recusa). */
function sortearCodigo(numero) {
	const fim = String(int(numero)).padStart(6, '0').slice(-6);
	let codigo;
	do { codigo = String(randomInt(1, 999999)).padStart(6, '0'); } while (codigo === fim || new Set(codigo).size === 1);
	return codigo;
}

/** Transmite a DC-e. Devolve { situacao: 'A', ... }; 409 já transmitida/pendente, 422 cadastro ou rejeição (R), 504 sem resposta conclusiva (P). */
async function emitir(id, { http, env, agora = new Date() } = {}) {
	const opcoes = { http, env: env || process.env };
	const nota = await lerNota(id);
	const config = await parametros.ler(nota.FILIAL);
	exigirConfiguracao(config, env);
	conferirParaEmitir(nota, await lerLinha(id));
	const dados = await carregarDados(nota);
	const erros = payload.conferirDados(dados);
	if (erros.length) throw new ErroDocumento(422, erros.join(' '), { erros });
	const corpo = payload.montarCorpo(dados, { emissao: `${dataHora(agora).replace(' ', 'T')}-03:00`, codigoNumerico: sortearCodigo(nota.CODIGO) });
	const chave = payload.montarChave(corpo);
	const trava = await travar(id, chave, dados.ambiente, agora);

	let d;
	try {
		d = (await requisitar(config, { metodo: 'POST', caminho: '/api/v1/dce/emitir', corpo, idempotencia: `sax-dce-${int(nota.FILIAL)}-${int(nota.CODIGO)}-${agora.getTime()}`, tempoLimiteMs: LIMITE_MS, ...opcoes })).dados;
	} catch (e) { return tratarErro(e, { id, trava, chave, config, opcoes }); }
	if (texto(d.situacao) !== 'autorizada') return tratarErro(Object.assign(new Error(texto(d.mensagem)), { status: 202, corpo: d }), { id, trava, chave, config, opcoes });
	const xml = await gravarAutorizada(config, trava.id, chave, { protocolo: d.protocolo, digest: d.digest_value, recebidoEm: d.data_autorizacao, motivo: d.mensagem }, opcoes)
		.catch((e) => { throw naoGravou(e, chave); });
	return { situacao: 'A', mensagem: 'DC-e autorizada.', chave_acesso: chave, protocolo: texto(d.protocolo) || null, ambiente: dados.ambiente, xml_gravado: xml };
}

const naoGravou = (e, chave) => {
	console.error('DC-e autorizada, mas não foi gravada:', e.message);
	return new ErroDocumento(500, 'A DC-e foi autorizada, mas não foi possível gravar o resultado. Use "Consultar na SEFAZ" para completar.', { situacao: 'P', chave_acesso: chave });
};

async function tratarErro(e, { trava, chave, config, opcoes }) {
	const c = e.corpo || {};
	const s = texto(c.situacao);
	const codigo = texto(c.codigo || e.codigo);
	const pendente = async (motivo) => {
		await gravar(trava.id, { DESCRICAO_RETORNO: cortar(motivo) }, chave).catch((x) => console.error('DC-e: motivo da pendência não foi gravado:', x.message));
		throw new ErroDocumento(504, 'O SysNF não respondeu de forma conclusiva. A DC-e pode ter sido autorizada: use "Consultar na SEFAZ" antes de transmitir de novo.', { situacao: 'P', codigo: codigo || null, chave_acesso: chave });
	};
	if (codigo === 'numero_ja_utilizado') {
		// O SysNF já tem uma DC-e com este número: a chave que vale é a dela
		const usada = chaveValida(so(c.chave_acesso)) ? so(c.chave_acesso) : '';
		if (!usada) return pendente('Número já utilizado no SysNF');
		await gravar(trava.id, { CHAVE: usada, DESCRICAO_RETORNO: 'Número já utilizado no SysNF: consulte na SEFAZ' }, chave);
		throw new ErroDocumento(409, 'Já existe uma DC-e deste faturamento no SysNF. Use "Consultar na SEFAZ" para trazer a situação dela.', { situacao: 'P', codigo, chave_acesso: usada });
	}
	if (s === 'pendente' || e.rede) return pendente(mensagemDe(c, e) || 'Sem resposta conclusiva');
	if (s === 'rejeitada') {
		const motivo = mensagemDe(c, e);
		await gravar(trava.id, { SITUACAO: int(c.cStat) || 999, CODIGO_RETORNO: texto(c.cStat), DESCRICAO_RETORNO: cortar(motivo) }, chave);
		throw new ErroDocumento(422, `A DC-e foi rejeitada: ${motivo}`, { situacao: 'R', codigo: texto(c.cStat) || null });
	}
	if (Number(e.status) >= 500 && !SEM_ENVIO_5XX.includes(codigo) && codigo !== 'sysnf_nao_liberado') return pendente(mensagemDe(c, e));
	if (Number(e.status) < 400) return pendente(mensagemDe(c, e));
	await desfazer(trava, chave);                       // recusado antes de ir à SEFAZ
	const t = traduzir(e);
	if (codigo === 'tipo_nao_habilitado') t.message = 'O emitente não está habilitado para DC-e no SysNF. Em Parâmetros da empresa > Documentos fiscais (SysNF), marque DC-e e grave de novo o cadastro do emitente.';
	const detalhes = (Array.isArray(c.erros) ? c.erros : []).map((x) => (typeof x === 'string' ? x : '')).filter(Boolean);
	if (detalhes.length) t.message = `${t.message} ${detalhes.join(' ')}`;
	throw t;
}

// ------------------------------------------------------------------ consulta

const TEXTOS = {
	autorizada: 'DC-e AUTORIZADA.', cancelada: 'DC-e CANCELADA.', nao_consta: 'A SEFAZ não conhece esta chave: a DC-e não foi recebida e pode ser transmitida de novo.',
	desconhecida: 'A SEFAZ não informou a situação agora: nada foi alterado. Consulte de novo mais tarde.',
};

/** Consulta a SEFAZ (pelo SysNF) e acerta a situação. DC-e transmitida pelo desktop não está no SysNF: 404 com a explicação. */
async function consultar(id, { http, env, agora = new Date() } = {}) {
	const opcoes = { http, env: env || process.env };
	const nota = await lerNota(id);
	const linha = await lerLinha(id);
	const config = await parametros.ler(nota.FILIAL);
	exigirConfiguracao(config, env);
	const chave = linha ? chaveDaLinha(linha) : '';
	if (!chave) throw new ErroDocumento(422, 'Este faturamento ainda não tem DC-e transmitida.');
	if (emAndamento(linha, agora) && !/^Número já|sem resposta/i.test(texto(linha.DESCRICAO_RETORNO))) {
		throw new ErroDocumento(409, 'A DC-e está sendo transmitida agora. Aguarde dois minutos e consulte de novo.', { situacao: 'P' });
	}
	const antes = situacaoDe(linha);
	let d;
	try { d = (await requisitar(config, { caminho: `/api/v1/dce/${chave}?sefaz=1`, ...opcoes })).dados; } catch (e) {
		if (Number(e.status) !== 404) throw traduzir(e);
		// Pendente que o SysNF não conhece: o pedido não chegou lá, e nada foi à SEFAZ
		if (antes !== 'P') throw new ErroDocumento(404, 'Esta DC-e não foi transmitida pelo MaestriaTech (SysNF): consulte e cancele pelo MaestriaTech desktop.', { codigo: 'fora_do_sysnf' });
		d = { sefaz: { situacao: 'nao_consta', cStat: '', xMotivo: 'O pedido não chegou ao SysNF' } };
	}
	const sefaz = d.sefaz || {};
	const naSefaz = texto(sefaz.situacao) || 'desconhecida';
	const motivo = texto(sefaz.xMotivo || sefaz.mensagem);
	let depois = antes;
	if (naSefaz === 'autorizada' && ['P', 'R'].includes(antes)) {
		await gravarAutorizada(config, linha.ID, texto(linha.CHAVE), { protocolo: sefaz.protocolo || d.protocolo, digest: sefaz.digest_value || d.digest_value, recebidoEm: sefaz.data_autorizacao, motivo }, opcoes);
		depois = 'A';
	} else if (naSefaz === 'cancelada' && antes !== 'C') {
		if (antes !== 'A') await gravarAutorizada(config, linha.ID, texto(linha.CHAVE), { protocolo: sefaz.protocolo || d.protocolo, digest: sefaz.digest_value, recebidoEm: sefaz.data_autorizacao }, opcoes);
		await gravarCancelada(linha.ID, dadosDoEvento(await buscarXml(config, chave, opcoes, 'cancelamento')), motivo);
		depois = 'C';
	} else if (naSefaz === 'nao_consta' && antes === 'P') {
		await gravar(linha.ID, { SITUACAO: int(sefaz.cStat) || 999, CODIGO_RETORNO: texto(sefaz.cStat), DESCRICAO_RETORNO: cortar(motivo || 'A SEFAZ não recebeu a DC-e') }, texto(linha.CHAVE));
		depois = 'R';
	}
	return { situacao: depois, situacao_sefaz: naSefaz, atualizado: depois !== antes, mensagem: TEXTOS[naSefaz] || TEXTOS.desconhecida, chave_acesso: chave, protocolo: texto(sefaz.protocolo || d.protocolo) || null, cstat: texto(sefaz.cStat) || null, motivo: motivo || null };
}

// ------------------------------------------------------------------ cancelamento

/** Protocolo e data do evento (retEventoDCe) no XML do cancelamento. */
function dadosDoEvento(xml) {
	const ret = (/<retEventoDCe[\s\S]*/.exec(String(xml || '')) || [''])[0];
	const achar = (tag) => (new RegExp(`<${tag}>([^<]+)</${tag}>`).exec(ret) || [])[1] || '';
	return { cstat: achar('cStat'), protocolo: achar('nProt'), quando: achar('dhRegEvento') };
}

const gravarCancelada = (linhaId, ev, motivo) => gravar(linhaId, {
	CODIGO_CANCELAMENTO: CANCELAMENTO_OK.includes(texto(ev.cstat)) ? texto(ev.cstat) : '101', DESCRICAO_CANCELAMENTO: cortar(motivo || 'Cancelamento registrado'),
	PROTOCOLO_CANCELAMENTO: texto(ev.protocolo), DATA_HORA_CANCELAMENTO: dataHora(ev.quando) || dataHora(new Date()),
});

/** Cancela a DC-e autorizada (até 24 horas depois da autorização, regra da SEFAZ). Só o documento: o faturamento não muda. */
async function cancelar(id, { justificativa } = {}, { http, env } = {}) {
	const just = texto(justificativa).replace(/\s+/g, ' ');
	if (just.length < 15 || just.length > 255) throw new ErroDocumento(422, 'A justificativa deve ter de 15 a 255 caracteres.');
	const nota = await lerNota(id);
	const linha = await lerLinha(id);
	const config = await parametros.ler(nota.FILIAL);
	exigirConfiguracao(config, env);
	const s = situacaoDe(linha);
	if (s !== 'A') throw new ErroDocumento(409, `Só a DC-e autorizada pode ser cancelada (esta está ${SITUACOES[s]}).`, { situacao: s });
	const chave = chaveDaLinha(linha);
	if (!chave) throw new ErroDocumento(422, 'A DC-e não tem a chave de acesso gravada.');
	const concluir = async (ev, motivo) => {
		await gravarCancelada(linha.ID, ev, motivo);
		return { situacao: 'C', mensagem: 'DC-e cancelada.', chave_acesso: chave, protocolo: texto(ev.protocolo) || null };
	};
	let d;
	try {
		d = (await requisitar(config, { metodo: 'POST', caminho: `/api/v1/dce/${chave}/cancelar`, corpo: { justificativa: just }, tempoLimiteMs: LIMITE_MS, http, env: env || process.env })).dados;
	} catch (e) {
		if (texto(e.codigo) === 'ja_cancelado') return concluir({ cstat: '101' }, 'Cancelamento já registrado');
		if (Number(e.status) === 404) throw new ErroDocumento(404, 'Esta DC-e não foi transmitida pelo MaestriaTech (SysNF): cancele pelo MaestriaTech desktop.', { codigo: 'fora_do_sysnf' });
		if (texto(e.codigo) === 'evento_pendente' || e.rede || Number(e.status) >= 500) {
			throw new ErroDocumento(504, 'Sem resposta conclusiva da SEFAZ: o cancelamento pode ter sido registrado. Tente de novo ou use "Consultar na SEFAZ".', { situacao: 'A', codigo: e.codigo || null });
		}
		throw traduzir(e);
	}
	return concluir({ cstat: d.cStat, protocolo: d.protocolo, quando: d.data_registro }, d.mensagem);
}

// ------------------------------------------------------------------ DACE e XML

async function autorizadaOuCancelada(id) {
	const nota = await lerNota(id);
	const linha = await lerLinha(id);
	const s = situacaoDe(linha);
	if (!['A', 'C'].includes(s)) throw new ErroDocumento(409, 'Só a DC-e autorizada ou cancelada tem DACE e XML.', { situacao: s });
	return { nota, linha, s, chave: chaveDaLinha(linha), config: await parametros.ler(nota.FILIAL) };
}

/** DACE em PDF, a partir do XML guardado (vale também para a DC-e transmitida pelo desktop); sem ele, o do SysNF. */
async function dace(id, { http, env } = {}) {
	const { linha, s, chave, config } = await autorizadaOuCancelada(id);
	exigirConfiguracao(config, env);
	const xml = String(linha.XML_RESPOSTA || '');
	const opcoes = { binario: true, http, env: env || process.env };
	const cancelado = s === 'C' ? { protocolo: texto(linha.PROTOCOLO_CANCELAMENTO), ...(linha.CANCELAMENTO ? { quando: `${linha.CANCELAMENTO}-03:00` } : {}) } : undefined;
	let r;
	try {
		r = /<infDCe/.test(xml)
			? await requisitar(config, { metodo: 'POST', caminho: '/api/v1/dce/dace', corpo: { empresa_cnpj: config.cnpj, xml, ...(cancelado ? { cancelado } : {}) }, ...opcoes })
			: await requisitar(config, { caminho: `/api/v1/dce/${chave}/pdf`, ...opcoes });
	} catch (e) { throw traduzir(e); }
	if (!r.arquivo || String((r.arquivo.buffer || Buffer.alloc(0)).slice(0, 4)) !== '%PDF') throw new ErroDocumento(502, 'O SysNF não devolveu o DACE em PDF.');
	return { buffer: r.arquivo.buffer, nome: `DACE_${chave || id}.pdf` };
}

/** XML autorizado (dceProc): o guardado ou o do SysNF. */
async function xml(id, { http, env } = {}) {
	const { linha, chave, config } = await autorizadaOuCancelada(id);
	let conteudo = String(linha.XML_RESPOSTA || '');
	if (!/<infDCe/.test(conteudo)) {
		exigirConfiguracao(config, env);
		conteudo = await buscarXml(config, chave, { http, env: env || process.env });
		if (/<dceProc/.test(conteudo)) await gravar(linha.ID, { XML_RESPOSTA: conteudo, XML_ENVIO: conteudo });
	}
	if (!/<infDCe/.test(conteudo)) throw new ErroDocumento(404, 'O XML desta DC-e não está guardado no MaestriaTech nem no SysNF.');
	return { buffer: Buffer.from(conteudo, 'utf8'), nome: `${chave || id}-dce.xml` };
}

module.exports = { SITUACOES, situacaoDe, chaveDaLinha, situacao, previa, emitir, consultar, cancelar, dace, xml, ambienteDaEmpresa, gravarAmbiente };
