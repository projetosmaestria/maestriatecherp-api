const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const filiais = require('../../utils/filiais_usuario');
const servico = require('../../services/logistica/correios/configuracao');

/*
 * Parâmetros e Configurações > Integrações > Correios (antes, aba Parâmetros > Integrações > Correios do cadastro da empresa do
 * SAX desktop). Regras e banco em services/logistica/correios/configuracao.js.
 *   GET  /empresa/:id/integracao_correios            configuração (a senha nunca volta: vem só acesso_configurado)
 *   PUT  /empresa/:id/integracao_correios            grava (senha vazia mantém a atual)
 *   POST /empresa/:id/integracao_correios/testar     só pede o acesso aos Correios; não cria etiqueta nem grava
 *   POST /empresa/:id/integracao_correios/servicos   serviços do contrato, lidos dos Correios
 * Permissões: 1014 (.01 consultar, .03 alterar, .06 testar) ou, na transição, 315 (.01 / .03), como as outras integrações.
 */

const PERMISSOES = { consultar: ['1014.01', '315.01'], alterar: ['1014.03', '315.03'], testar: ['1014.06', '315.03'] };
const FUNCOES = { consultar: 'Consultar (1014.01)', alterar: 'Alterar (1014.03)', testar: 'Testar conexão (1014.06)' };
const CAMINHO = 'Cadastros &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Venda e Faturamento &gt; Supervisor &gt; 1014 - Parâmetros das integrações';
const NAO_LIBERADA = 'Empresa não encontrada ou não liberada para você (Cadastros > Colaboradores > Liberação de filial).';

async function temPermissao(req, tipo) {
	for (const codigo of PERMISSOES[tipo]) if (await helper.verificarPermissao(codigo, req.userId)) return true;
	return false;
}

/** Confere a permissão e a empresa e chama `trabalho({ empresa, atual }, req, res)`. */
const daEmpresa = (tipo, acao, trabalho) => async (req, res) => {
	try {
		if (!(await temPermissao(req, tipo))) {
			return res.status(403).json({ message: `Você não tem permissão para ${acao}.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHO} &gt; Marcar ${FUNCOES[tipo]}</small>` });
		}
		const empresa = /^\d+$/.test(String(req.params.id)) ? Number(req.params.id) : 0;
		const atual = empresa && (await filiais.liberada(req, empresa)) ? await servico.daEmpresa(empresa) : null;
		if (!atual) return res.status(404).json({ message: NAO_LIBERADA });
		return await trabalho({ empresa, atual }, req, res);
	} catch (erro) {
		console.error(`Erro em integracao_correios (${tipo}):`, erro);
		return res.status(500).json({ message: `Não foi possível ${acao}.` });
	}
};

module.exports.obter = daEmpresa('consultar', 'consultar a integração com os Correios', async ({ atual }, req, res) => res.json(await servico.paraTela(atual)));

module.exports.salvar = daEmpresa('alterar', 'alterar a integração com os Correios', async ({ empresa, atual }, req, res) => {
	const { dados, problemas } = await servico.montar(req.body, atual);
	if (problemas.length) return res.status(422).json({ message: `Revise os campos: ${problemas.join('; ')}.`, campos: problemas });
	await servico.gravar(empresa, dados, atual);
	const depois = await servico.daEmpresa(empresa);
	await auditoria.registrar(req, {
		tabela: 'integracao_correios', entidade: 'Integração Correios', rotulos: servico.ROTULOS, registroId: empresa, acao: 'A', descricao: `empresa ${empresa}`,
		antes: servico.paraLog(atual), depois: servico.paraLog(depois, dados.acesso.senha_nova ? (atual.senha ? 'alterada' : 'configurada') : ''),
	});
	if (dados.ativo === 'S') {
		await require('./integracoes').registrarAtivacao(req, empresa, 'correios').catch((e) => console.error('Correios: falha ao registrar a ativação na loja:', e.message));
	}
	return res.json({ message: 'Integração com os Correios salva.', data: await servico.paraTela(depois) });
});

module.exports.testar = daEmpresa('testar', 'testar a integração com os Correios', async ({ atual }, req, res) => {
	const acesso = servico.lerAcesso(req.body, atual);
	if (acesso.problemas.length) return res.json({ ok: false, motivo: `${acesso.problemas.join('; ')}.` });
	const { token, ...r } = await servico.testarAcesso(acesso);
	return res.json(r);
});

module.exports.servicos = daEmpresa('testar', 'buscar os serviços do contrato nos Correios', async ({ atual }, req, res) => {
	const c = req.body || {};
	const acesso = servico.lerAcesso(c, atual);
	const contrato = servico.texto(c.contrato === undefined ? atual.contrato : c.contrato);
	if (contrato && !/^\d{1,50}$/.test(contrato)) acesso.problemas.push('Contrato: use só números');
	if (acesso.problemas.length) return res.json({ ok: false, motivo: `${acesso.problemas.join('; ')}.` });
	const { token, ...r } = await servico.servicosDoContrato({ acesso, contrato, cnpj: atual.empresa.cnpj });
	return res.json(r);
});
