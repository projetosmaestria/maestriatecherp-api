const b = require('./banco');
const bancoEmpresa = require('../../../utils/banco_empresa');
const parametros = require('./parametros');
const { requisitar, ErroSysnf } = require('./cliente');
const { CRT, AMBIENTES } = require('./constantes');

/*
 * Cadastro do emitente (a empresa) no SysNF, pelo roteiro do guia ("Roteiro para integrar um emitente novo"). Todas as
 * rotas usam só o token da aplicação (X-API-Key); o token do emitente nasce aqui e fica em empresas.SYSNF_TOKEN_EMITENTE.
 *
 *   1. POST /emitentes/{cnpj}/certificado   .pfx em base64 + senha + ie + uf. A resposta de emitente novo traz o
 *                                           token_emitente (uma única vez); emitente que já existia devolve null
 *   2. PUT  /emitentes/{cnpj}/fiscal        CRT (empresas.REGIME_TRIBUT) e endereço da empresa
 *   3. PUT  /emitentes/{cnpj}/nfse          município (IBGE), quando a empresa emite NFS-e
 *   4. PUT  /emitentes/{cnpj}/nfce          ambiente (homologação por padrão) e, se informado, o CSC
 *   5. PUT  /emitentes/{cnpj}/tipos-emissao os documentos de empresas.SYSNF_TIPOS
 *   6. POST /emitentes/{cnpj}/token         só se o passo 1 não devolveu token e a empresa ainda não tem (ou trocarToken)
 *
 * Reexecutável: os passos 2 a 5 são PUT. O token só é gerado de novo com trocarToken (o anterior deixa de valer).
 * O ambiente nasce em homologação; produção exige confirmarProducao (o SysNF em produção emite documento fiscal real).
 * Certificado e senha passam pela memória só para este envio: não são gravados nem vão para log, resposta ou auditoria.
 */

const PRI = () => bancoEmpresa.banco('principal');
const so = (v) => String(v ?? '').replace(/\D/g, '');
const texto = (v) => String(v ?? '').trim();

class ErroEmitente extends Error {
	constructor(status, mensagem, extra = {}) { super(mensagem); this.status = status; Object.assign(this, extra); }
}

async function dadosDaEmpresa(filial, transaction = null) {
	const [e] = await b.consultar(`SELECT FILIAL, RAZAO_SOCIAL, NOME_FANTASIA, CNPJ, INSCRICAO, ESTADO, ENDERECO, NUMERO, BAIRRO, CIDADE, CEP, TELEFONE,
	  COD_CIDADE_IBGE, REGIME_TRIBUT FROM ${PRI()}.empresas WHERE FILIAL = :f`, { f: Number(filial) }, transaction);
	return e || null;
}

/** Problemas que impedem o cadastro (lista vazia = pode seguir). */
function conferirEmpresa(e, tipos) {
	const erros = [];
	if (so(e.CNPJ).length !== 14) erros.push('O CNPJ da empresa precisa ter 14 dígitos.');
	if (!so(e.INSCRICAO)) erros.push('A inscrição estadual da empresa não está preenchida (obrigatória para NFC-e e NF-e).');
	if (!/^[A-Za-z]{2}$/.test(texto(e.ESTADO))) erros.push('A UF da empresa não está preenchida.');
	if (!CRT[e.REGIME_TRIBUT]) erros.push('O regime tributário da empresa não está preenchido.');
	if (!(Number(so(e.COD_CIDADE_IBGE)) > 0)) erros.push('O código IBGE do município da empresa não está preenchido.');
	if (!texto(e.ENDERECO) || !texto(e.BAIRRO) || !texto(e.CIDADE) || so(e.CEP).length !== 8) erros.push('O endereço da empresa (rua, bairro, cidade e CEP) não está completo.');
	if (!tipos.length) erros.push('Nenhum documento está habilitado para a empresa (SYSNF_TIPOS).');
	return erros;
}

const caminho = (cnpj, resto) => `/api/v1/emitentes/${cnpj}${resto}`;

/**
 * Cadastra/atualiza a empresa como emitente no SysNF. `config` precisa estar gravado (url, token, tipos) antes.
 * Devolve { cnpj, ambiente, passos: [{ passo, ok, mensagem }], token_gerado }. Em falha lança ErroEmitente com `passos`.
 */
async function provisionar(filial, { certificadoBase64, senha, ambiente = 'homologacao', confirmarProducao = false, csc = null, trocarToken = false } = {},
	{ http, env, transaction = null } = {}) {
	const opcoes = { ...(http ? { http } : {}), ...(env ? { env } : {}) };
	const amb = texto(ambiente).toLowerCase();
	if (!AMBIENTES.includes(amb)) throw new ErroEmitente(422, 'Ambiente inválido: use homologacao ou producao.');
	if (amb === 'producao' && confirmarProducao !== true) {
		throw new ErroEmitente(422, 'Para cadastrar o emitente em produção confirme com confirmar_producao (o SysNF emite documento fiscal real em produção).');
	}
	const config = await parametros.ler(filial, transaction);
	if (!config.ativo) throw new ErroEmitente(409, 'Informe o endereço do SysNF da empresa antes de cadastrar o emitente.');
	if (!config.token) throw new ErroEmitente(409, 'O token da aplicação do SysNF (SYSNF_TOKEN) não está configurado no servidor.');
	const empresa = await dadosDaEmpresa(filial, transaction);
	const erros = conferirEmpresa(empresa, config.tipos);
	if (!texto(certificadoBase64)) erros.push('Envie o certificado A1 (.pfx) em base64.');
	if (!texto(senha)) erros.push('Informe a senha do certificado.');
	if (csc && (!texto(csc.id) || !texto(csc.token))) erros.push('O CSC precisa do identificador e do token.');
	if (erros.length) throw new ErroEmitente(422, erros.join(' '), { erros });

	const cnpj = so(empresa.CNPJ);
	const passos = [];
	let tokenGerado = false;
	const executar = async (passo, rotina) => {
		try {
			const r = await rotina();
			passos.push({ passo, ok: true, mensagem: (r && r.mensagem) || 'OK' });
			return r;
		} catch (e) {
			passos.push({ passo, ok: false, mensagem: e instanceof ErroSysnf ? e.message : 'Erro inesperado ao falar com o SysNF.' });
			throw new ErroEmitente(e && e.status >= 400 && e.status < 600 ? e.status : 502, `Falha no passo "${passo}": ${passos[passos.length - 1].mensagem}`, { passos });
		}
	};

	const cert = await executar('Certificado', async () => {
		const r = await requisitar(config, { metodo: 'POST', caminho: caminho(cnpj, '/certificado'), comEmitente: false, ...opcoes,
			corpo: { certificado_base64: texto(certificadoBase64), senha: String(senha), ie: so(empresa.INSCRICAO), uf: texto(empresa.ESTADO).toUpperCase() } });
		return { dados: r.dados, mensagem: r.dados.mensagem };
	});
	if (cert.dados.token_emitente) {
		await parametros.gravar(filial, { tokenEmitente: cert.dados.token_emitente }, transaction);
		tokenGerado = true;
	}

	await executar('Cadastro fiscal', async () => {
		await requisitar(config, { metodo: 'PUT', caminho: caminho(cnpj, '/fiscal'), comEmitente: false, ...opcoes, corpo: {
			crt: CRT[empresa.REGIME_TRIBUT], nome_fantasia: texto(empresa.NOME_FANTASIA) || undefined, logradouro: texto(empresa.ENDERECO), numero: texto(empresa.NUMERO) || 'S/N',
			bairro: texto(empresa.BAIRRO), municipio: texto(empresa.CIDADE), municipio_ibge: so(empresa.COD_CIDADE_IBGE), cep: so(empresa.CEP), telefone: so(empresa.TELEFONE) || undefined,
		} });
	});

	if (config.tipos.includes('nfse')) {
		await executar('Provedor da NFS-e', async () => {
			await requisitar(config, { metodo: 'PUT', caminho: caminho(cnpj, '/nfse'), comEmitente: false, ...opcoes, corpo: { municipio_ibge: so(empresa.COD_CIDADE_IBGE) } });
		});
	}

	await executar('Ambiente da NFC-e e NF-e', async () => {
		const corpo = { ambiente: amb };
		if (csc) { corpo[`csc_id_${amb}`] = texto(csc.id); corpo[`csc_token_${amb}`] = texto(csc.token); }
		await requisitar(config, { metodo: 'PUT', caminho: caminho(cnpj, '/nfce'), comEmitente: false, ...opcoes, corpo });
	});

	await executar('Documentos habilitados', async () => {
		await requisitar(config, { metodo: 'PUT', caminho: caminho(cnpj, '/tipos-emissao'), comEmitente: false, ...opcoes, corpo: { tipos: config.tipos } });
	});

	if (!tokenGerado && (!config.tokenEmitente || trocarToken)) {
		const r = await executar('Token do emitente', async () => {
			const x = await requisitar(config, { metodo: 'POST', caminho: caminho(cnpj, '/token'), comEmitente: false, ...opcoes });
			return { dados: x.dados };
		});
		if (!r.dados.token) throw new ErroEmitente(502, 'O SysNF não devolveu o token do emitente.', { passos });
		await parametros.gravar(filial, { tokenEmitente: r.dados.token }, transaction);
		tokenGerado = true;
	}

	return { cnpj, ambiente: amb, passos, token_gerado: tokenGerado };
}

/** Situação do emitente no SysNF (certificado, tipos, notas), sem segredos. */
async function situacao(filial, { http, env, transaction = null } = {}) {
	const config = await parametros.ler(filial, transaction);
	const empresa = await dadosDaEmpresa(filial, transaction);
	const cnpj = so(empresa && empresa.CNPJ);
	const r = await requisitar(config, { caminho: caminho(cnpj, ''), comEmitente: false, ...(http ? { http } : {}), ...(env ? { env } : {}) });
	return r.dados;
}

module.exports = { ErroEmitente, conferirEmpresa, provisionar, situacao };
