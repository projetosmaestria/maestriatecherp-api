const helper = require('../../utils/helper.util');
const painel = require('../../services/fiscal/painel_cbs');

/*
 * Contábil e Escrita > Painel da CBS: só a parte HTTP (permissão e resposta). Regras em services/fiscal/painel_cbs e
 * decisões em docs/fiscal/painel_cbs.md. Permissão 1064.01; cada bloco confere a permissão da tela de origem (créditos
 * 1052.01, débitos 1060.01, pagamentos 1063.01) e, sem ela, volta com o cadeado.
 */

const CAMINHO = 'Cadastros &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Contábil e Escrita &gt; Escrita Fiscal &gt; Relatórios &gt; 1064 - Painel da CBS &gt; Marcar Consultar (1064.01)';

module.exports.index = async (req, res) => {
	if (!(await helper.verificarPermissao('1064.01', req.userId))) {
		return res.status(403).json({ message: `Você não tem permissão para consultar o painel da CBS.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHO}</small>`, permissao: '1064.01' });
	}
	try {
		const permissoes = new Map();
		const pode = (codigo) => {
			if (!permissoes.has(codigo)) permissoes.set(codigo, helper.verificarPermissao(codigo, req.userId).then((v) => !!v));
			return permissoes.get(codigo);
		};
		const data = await painel.consulta.montar({ req, pode });
		// E-mail dos alertas (docs/fiscal/email_alertas_cbs.md): o interruptor pessoal e o que falta para receber
		try { data.email = await painel.email.situacao(req); } catch (e) {
			console.error('Painel da CBS: situação do e-mail:', e.message);
			data.email = { empresa_ligado: false, receber: false, meu_email: null, sem_script: true };
		}
		// Contratação da Apuração CBS por raiz (docs/fiscal/fase3_cbs.md): a tela explica o recurso quando não há contrato
		data.licenca = await situacaoLicenca();
		res.json({ data });
	} catch (erro) {
		if (erro && erro.status >= 400 && erro.status < 600) return res.status(erro.status).json({ message: erro.message, erros: erro.erros || [erro.message], sem_script: !!erro.semScript });
		console.error('Painel da CBS: erro ao carregar:', erro);
		return res.status(500).json({ message: 'Não foi possível carregar o painel da CBS.' });
	}
};

/** Situação do contrato da Apuração CBS; falha ao ler vira "não foi possível conferir" (nunca derruba a tela). */
async function situacaoLicenca() {
	const licenca = require('../../services/fiscal/credito_ibscbs/licenca');
	try { return await licenca.situacao(); } catch (e) {
		console.error('Painel da CBS: contratação da Apuração CBS:', e.message);
		return { contratada: false, raizes: [], mensagem: licenca.MENSAGEM_FALHA };
	}
}

/**
 * GET /painel_cbs/licenca: a Apuração assistida da CBS está contratada? Sem permissão própria (só o login): não devolve
 * dados sensíveis, só as raízes de CNPJ da empresa e se cada uma está contratada.
 */
module.exports.licenca = async (req, res) => {
	res.json({ data: await situacaoLicenca() });
};

/** Resposta de erro das rotas do e-mail (409 sem o script, 422 com o caminho, 502 do servidor de e-mail). */
function erroEmail(res, erro, acao) {
	if (erro && erro.status >= 400 && erro.status < 600) return res.status(erro.status).json({ message: erro.message, erros: [erro.message], sem_script: !!erro.semScript });
	console.error(`Painel da CBS: ${acao}:`, erro);
	return res.status(500).json({ message: `Não foi possível ${acao}.` });
}

const semPermissao = (res) => res.status(403).json({ message: `Você não tem permissão para consultar o painel da CBS.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHO}</small>`, permissao: '1064.01' });

/** PUT /painel_cbs/email { receber }: liga ou desliga os alertas por e-mail para o usuário logado. */
module.exports.gravarEmail = async (req, res) => {
	if (!(await helper.verificarPermissao('1064.01', req.userId))) return semPermissao(res);
	const receber = req.body && req.body.receber;
	if (typeof receber !== 'boolean') return res.status(422).json({ message: 'Informe receber: true ou false.', erros: ['Informe receber: true ou false.'] });
	try {
		res.json({ data: await painel.email.gravarEscolha(req, receber) });
	} catch (erro) { return erroEmail(res, erro, 'gravar a escolha do e-mail dos alertas'); }
};

/** POST /painel_cbs/email/teste: e-mail de teste para o próprio usuário. */
module.exports.testarEmail = async (req, res) => {
	if (!(await helper.verificarPermissao('1064.01', req.userId))) return semPermissao(res);
	try {
		const r = await painel.email.teste(req);
		res.json({ data: r, message: `E-mail de teste enviado para ${r.enviado_para} pela conta de ${r.conta}.` });
	} catch (erro) { return erroEmail(res, erro, 'enviar o e-mail de teste'); }
};
