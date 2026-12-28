const auditoria = require('../../utils/auditoria');
const filiais = require('../../utils/filiais_usuario');
const helper = require('../../utils/helper.util');
const sysnf = require('../../services/fiscal/sysnf');

/*
 * Fiscal > Integração SysNF (NFS-e, NFC-e e NF-e): só a parte HTTP (acesso, leitura da requisição, auditoria e resposta).
 * Regras em services/fiscal/sysnf. Rotas /sysnf (routes/fiscal/sysnf.js).
 *
 * Configuração e cadastro do emitente são do supervisor (ou acesso restrito): mexem em token e em certificado digital.
 * Os tokens, o certificado e a senha nunca voltam nas respostas nem entram na auditoria (só "cadastrado ou não").
 */

const ROTULOS = {
	url: 'Endereço do SysNF', usa_sysnf: 'Usa o SysNF', token_aplicacao: 'Token da aplicação configurado no servidor', token_emitente: 'Token do emitente cadastrado', tipos: 'Documentos habilitados', ambiente_dce: 'Ambiente da DC-e',
};

const ehAdmin = (req) => !!(req.restrito || req.supervisor === 'S');

/** Configuração que a tela recebe: a do SysNF e o ambiente da DC-e, que é próprio (parametro_dce). */
const configuracao = async (filial) => ({ ...sysnf.parametros.publico(await sysnf.parametros.ler(filial)), ambiente_dce: await sysnf.dce.ambienteDaEmpresa(filial) });

/** Sim/não dos tokens com o prefixo "possui_": o filtro de credenciais (utils/credenciais.js) tira da resposta todo campo com "token" no nome. */
const paraTela = ({ token_aplicacao: aplicacao, token_emitente: emitente, ...c }) => ({ ...c, possui_token_aplicacao: aplicacao, possui_token_emitente: emitente });

function negar(res) {
	res.status(403).json({ message: 'Só o supervisor pode configurar a integração com o SysNF e cadastrar o emitente.' });
	return false;
}

function responderErro(res, erro, contexto) {
	if (erro && (erro instanceof sysnf.parametros.ErroParametros || erro instanceof sysnf.emitente.ErroEmitente || erro instanceof sysnf.ErroSysnf)) {
		const status = Number(erro.status) >= 400 && Number(erro.status) < 600 ? Number(erro.status) : 502;
		const corpo = { message: erro.message };
		if (erro.erros && erro.erros.length) corpo.erros = erro.erros.map((e) => (typeof e === 'string' ? e : (e && (e.descricao || e.codigo)) || String(e)));
		if (erro.passos) corpo.passos = erro.passos;
		if (erro.codigo) corpo.codigo = erro.codigo;
		return res.status(status).json(corpo);
	}
	console.error(`Erro em ${contexto}:`, erro && erro.message);
	return res.status(500).json({ message: 'Não foi possível concluir a operação. Tente novamente.' });
}

/** Empresa da URL, só se o usuário a enxerga (empresa não liberada = 404). */
async function empresaDaRequisicao(req, res) {
	const filial = Number(helper.verificarDecodificarPk(req.params.filial));
	if (!Number.isInteger(filial) || filial <= 0) { res.status(422).json({ message: 'Empresa inválida.' }); return null; }
	if (!(await filiais.liberada(req, filial))) { res.status(404).json({ message: 'Empresa não encontrada.' }); return null; }
	return filial;
}

exports.configuracao = async (req, res) => {
	try {
		if (!ehAdmin(req)) return negar(res);
		const filial = await empresaDaRequisicao(req, res);
		if (!filial) return null;
		return res.json(paraTela(await configuracao(filial)));
	} catch (e) { return responderErro(res, e, 'GET /sysnf/configuracao'); }
};

exports.gravarConfiguracao = async (req, res) => {
	try {
		if (!ehAdmin(req)) return negar(res);
		const filial = await empresaDaRequisicao(req, res);
		if (!filial) return null;
		const c = req.body || {};
		if (c.token !== undefined || c.token_aplicacao !== undefined) {
			return res.status(422).json({ message: 'O token da aplicação do SysNF não é cadastrado por empresa: fica no .env do servidor (SYSNF_TOKEN).' });
		}
		if (c.ambiente_dce !== undefined && !sysnf.AMBIENTES.includes(c.ambiente_dce)) return res.status(422).json({ message: 'Ambiente da DC-e inválido: use homologacao ou producao.' });
		const antes = await configuracao(filial);
		await sysnf.parametros.gravar(filial, { url: c.url, tokenEmitente: c.token_emitente, tipos: c.tipos });
		if (c.ambiente_dce !== undefined && c.ambiente_dce !== antes.ambiente_dce) await sysnf.dce.gravarAmbiente(filial, c.ambiente_dce);
		const depois = await configuracao(filial);
		await auditoria.registrar(req, {
			tabela: 'empresas', entidade: 'Configuração do SysNF', registroId: filial, acao: 'A', antes, depois, rotulos: ROTULOS, ignorar: ['filial', 'cnpj', 'documentos'],
			descricao: `Integração SysNF da empresa ${filial}`,
		});
		return res.json(paraTela(depois));
	} catch (e) { return responderErro(res, e, 'PUT /sysnf/configuracao'); }
};

exports.situacaoEmitente = async (req, res) => {
	try {
		if (!ehAdmin(req)) return negar(res);
		const filial = await empresaDaRequisicao(req, res);
		if (!filial) return null;
		return res.json(await sysnf.emitente.situacao(filial));
	} catch (e) { return responderErro(res, e, 'GET /sysnf/emitentes'); }
};

exports.cadastrarEmitente = async (req, res) => {
	try {
		if (!ehAdmin(req)) return negar(res);
		const filial = await empresaDaRequisicao(req, res);
		if (!filial) return null;
		const c = req.body || {};
		const r = await sysnf.emitente.provisionar(filial, {
			certificadoBase64: c.certificado_base64, senha: c.senha, ambiente: c.ambiente, confirmarProducao: c.confirmar_producao === true,
			csc: c.csc || null, trocarToken: c.trocar_token === true,
		});
		await auditoria.registrar(req, {
			tabela: 'empresas', entidade: 'Emitente no SysNF', registroId: filial, acao: 'A', antes: {}, depois: { ambiente: r.ambiente, token_emitente_gerado: r.token_gerado ? 'sim' : 'não' },
			rotulos: { ambiente: 'Ambiente', token_emitente_gerado: 'Token do emitente gerado' }, descricao: `Emitente da empresa ${filial} cadastrado no SysNF (${r.ambiente})`,
		});
		return res.json(r);
	} catch (e) { return responderErro(res, e, 'POST /sysnf/emitentes/cadastrar'); }
};
