const b = require('../baixa/banco');
const cripto = require('../../marketplace/mercado_livre/cripto');
const certificado = require('../../fiscal/dfe/certificado');
const bancoEmpresa = require('../../../utils/banco_empresa');
const { ErroRemessa } = require('./erro');
const sicoob = require('./sicoob_api');

/*
 * Credenciais do convênio de pagamento no canal API (client_id e certificado A1), separadas das da cobrança: o aplicativo
 * de pagamentos do Sicoob tem outro client_id. Tudo cifrado (AES-256-GCM) com a chave do servidor
 * PAGAMENTO_CHAVE_CRIPTOGRAFIA (sem ela, a da cobrança ou a do MD-e). O contexto PAGAMENTO:<campo>:<convênio> entra na
 * cifra: valor copiado para outro convênio não abre. Nada cifrado volta para a tela.
 */

const FIN = b.FIN;
const ORIGENS = { PROPRIO: 'Enviado neste convênio', COBRANCA: 'O mesmo da cobrança por boleto', EMPRESA: 'O da empresa (Documentos recebidos)' };
const AMBIENTES = { PRODUCAO: 'Produção', TESTES: 'Testes' };
const txt = (v) => String(v ?? '').trim();

const chaves = (env = process.env) => ({
	MARKETPLACE_CHAVE_CRIPTOGRAFIA: env.PAGAMENTO_CHAVE_CRIPTOGRAFIA || env.COBRANCA_CHAVE_CRIPTOGRAFIA || env.DFE_CHAVE_CRIPTOGRAFIA,
	MARKETPLACE_CHAVE_ANTERIOR: env.PAGAMENTO_CHAVE_ANTERIOR || env.COBRANCA_CHAVE_ANTERIOR || env.DFE_CHAVE_ANTERIOR,
});
const contexto = (campo, id) => `PAGAMENTO:${campo}:${Number(id) || 0}`;

function cifrar(campo, id, valor) {
	try { return cripto.cifrar(String(valor), contexto(campo, id), chaves()); } catch (e) {
		throw new ErroRemessa(503, 'A chave de criptografia dos pagamentos não está configurada no servidor da API (PAGAMENTO_CHAVE_CRIPTOGRAFIA). Fale com o suporte da MaestriaTech.');
	}
}
function decifrar(campo, id, valor) {
	try { return cripto.decifrar(valor, contexto(campo, id), chaves()); } catch (e) {
		throw new ErroRemessa(422, 'Não foi possível abrir as credenciais gravadas do convênio (chave de criptografia diferente). Envie o certificado e o client_id de novo.');
	}
}

/** As colunas da API existem nesta empresa (script_pagamento_sicoob_api.sql)? Sem elas o canal por arquivo segue normal. */
const instaladas = new Map();
async function instalada(t = null) {
	const chave = bancoEmpresa.chave();
	const g = instaladas.get(chave);
	if (g && (g.sim || g.ate > Date.now())) return g.sim;
	const [r] = await b.consultar(`SELECT COUNT(*) AS n FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = :banco
		AND ((TABLE_NAME = 'pagamento_convenio' AND COLUMN_NAME = 'ULTIMA_MENSAGEM') OR (TABLE_NAME = 'pagamento_remessa_item' AND COLUMN_NAME = 'CONSULTADO_EM')
		  OR (TABLE_NAME = 'pagamento_titulo' AND COLUMN_NAME = 'AGUARDA_ASSINATURA'))`, { banco: `${bancoEmpresa.prefixo()}_financeiro` }, t);
	const sim = Number(r && r.n) === 3;
	instaladas.set(chave, { sim, ate: Date.now() + 60000 });
	return sim;
}

/** Colunas da API no SELECT dos convênios (apelido c); os nomes não podem parecer credencial (utils/credenciais.js). */
const SQL_COLUNAS = `, c.AMBIENTE AS ambiente, c.CERTIFICADO_ORIGEM AS a1_origem, c.CLIENT_ID_CIFRADO IS NOT NULL AS possui_client_id,
	c.CERTIFICADO_CIFRADO IS NOT NULL AS a1_enviado, c.CERTIFICADO_TITULAR AS a1_titular, c.CERTIFICADO_DOCUMENTO AS a1_documento,
	DATE_FORMAT(c.CERTIFICADO_VALIDADE, '%Y-%m-%d') AS a1_validade, DATE_FORMAT(c.ULTIMA_CONSULTA, '%Y-%m-%d %H:%i:%s') AS ultima_consulta, c.ULTIMA_MENSAGEM AS ultima_mensagem`;
const normalizar = (l) => (l.ambiente === undefined ? l : { ...l, possui_client_id: !!Number(l.possui_client_id), a1_enviado: !!Number(l.a1_enviado) });

/**
 * Confere as credenciais do formulário: { ambiente, a1_origem, client_id?, a1_arquivo? (base64 do .pfx), a1_senha? }
 * (client_id e arquivo só quando trocar). Devolve o que gravar e acrescenta os problemas em `erros`.
 */
function conferir(dados, antes, erros) {
	const v = {
		ambiente: AMBIENTES[dados.ambiente] ? dados.ambiente : ((antes && antes.ambiente) || 'PRODUCAO'),
		origem: ORIGENS[dados.a1_origem] ? dados.a1_origem : ((antes && antes.a1_origem) || 'PROPRIO'),
		clientId: txt(dados.client_id), a1: null,
	};
	if (dados.a1_arquivo) {
		try {
			const info = certificado.abrir(Buffer.from(String(dados.a1_arquivo), 'base64'), String(dados.a1_senha || ''));
			erros.push(...certificado.conferir(info, info.cnpj));
			v.a1 = { arquivo: String(dados.a1_arquivo), senha: String(dados.a1_senha || ''), info };
		} catch (e) { erros.push(e.message); }
	}
	if (dados.ativo !== 'N') {
		if (!v.clientId && !(antes && antes.possui_client_id)) erros.push('Informe o client_id do aplicativo de pagamentos (portal do Sicoob).');
		if (v.origem === 'PROPRIO' && !dados.a1_arquivo && !(antes && antes.a1_enviado)) erros.push('Envie o certificado digital A1 da empresa (.pfx) ou escolha usar o da cobrança ou o da empresa.');
	}
	return v;
}

async function gravar(id, v, t) {
	const sets = ['AMBIENTE = :ambiente', 'CERTIFICADO_ORIGEM = :origem'];
	const repl = { id, ambiente: v.ambiente, origem: v.origem };
	if (v.clientId) { sets.push('CLIENT_ID_CIFRADO = :clientId'); repl.clientId = cifrar('CLIENT_ID', id, v.clientId); }
	if (v.a1) {
		sets.push('CERTIFICADO_CIFRADO = :pfx', 'CERTIFICADO_SENHA_CIFRADA = :senha', 'CERTIFICADO_TITULAR = :titular', 'CERTIFICADO_DOCUMENTO = :doc', 'CERTIFICADO_VALIDADE = :validade');
		Object.assign(repl, {
			pfx: cifrar('CERTIFICADO', id, v.a1.arquivo), senha: v.a1.senha ? cifrar('SENHA', id, v.a1.senha) : null, titular: txt(v.a1.info.titular).slice(0, 150),
			doc: txt(v.a1.info.cnpj).slice(0, 14), validade: new Date(v.a1.info.validade).toISOString().slice(0, 19).replace('T', ' '),
		});
	}
	await b.executar(`UPDATE ${FIN()}.pagamento_convenio SET ${sets.join(', ')} WHERE ID = :id`, repl, t);
}

/** Certificado do convênio de boletos do Sicoob da mesma conta movimento (ou da mesma empresa). */
async function a1DaCobranca(conv) {
	const cobranca = require('../cobranca_bancaria/convenio');
	const sicoobs = (await cobranca.ativos()).filter((c) => c.banco === '756' && c.canal === 'API');
	const c = sicoobs.find((x) => x.conta.codigo === Number(conv.conta_id)) || sicoobs.find((x) => Number(x.filial) === Number(conv.filial));
	if (!c) throw new ErroRemessa(422, 'Não há cobrança por boleto do Sicoob ativa nesta conta para usar o mesmo certificado: envie o certificado neste convênio.');
	const cred = await cobranca.credenciaisAbertas(c);
	return { certPem: cred.certPem, chavePem: cred.chavePem };
}

/** Cliente da API com as credenciais abertas do convênio. */
async function cliente(conv) {
	const [l] = await b.consultar(`SELECT CLIENT_ID_CIFRADO AS clientId, CERTIFICADO_CIFRADO AS pfx, CERTIFICADO_SENHA_CIFRADA AS senha FROM ${FIN()}.pagamento_convenio WHERE ID = :id`, { id: conv.id });
	if (!l || !l.clientId) throw new ErroRemessa(422, 'Informe o client_id do aplicativo de pagamentos no convênio.');
	let pem;
	try {
		if (conv.a1_origem === 'COBRANCA') pem = await a1DaCobranca(conv);
		else if (conv.a1_origem === 'EMPRESA') pem = await require('../cobranca_bancaria/convenio').certificadoDoDfe(conv.filial);
		else {
			if (!l.pfx) throw new ErroRemessa(422, 'Envie o certificado digital A1 no convênio.');
			pem = certificado.abrir(Buffer.from(decifrar('CERTIFICADO', conv.id, l.pfx), 'base64'), l.senha ? decifrar('SENHA', conv.id, l.senha) : '');
		}
	} catch (e) {
		// Erros do certificado e da cobrança também são de regra: chegam à tela com a mensagem
		if (e instanceof ErroRemessa || !(e.status || e.name === 'ErroCertificado' || e instanceof certificado.ErroCertificado)) throw e;
		throw new ErroRemessa(e.status || 422, e.message);
	}
	return sicoob.criarCliente({
		chave: `${bancoEmpresa.prefixo()}:${conv.id}`, ambiente: conv.ambiente, clientId: decifrar('CLIENT_ID', conv.id, l.clientId), certPem: pem.certPem, chavePem: pem.chavePem,
	});
}

/** Resultado da última conversa com o banco (aparece no cartão do convênio). */
function anotar(id, mensagem) {
	const a = b.agora();
	return b.executar(`UPDATE ${FIN()}.pagamento_convenio SET ULTIMA_CONSULTA = :agora, ULTIMA_MENSAGEM = :m WHERE ID = :id`, { id, agora: `${a.data} ${a.hora}`, m: txt(mensagem).slice(0, 500) });
}

module.exports = { ORIGENS, AMBIENTES, instalada, SQL_COLUNAS, normalizar, conferir, gravar, cliente, anotar, _internos: { cifrar, decifrar } };
