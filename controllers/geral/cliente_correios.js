const auditoria = require('../../utils/auditoria');
const filiais = require('../../utils/filiais_usuario');
const { clienteDaAcao } = require('./cliente_acoes');
const conf = require('../../services/logistica/correios/configuracao');
const contrato = require('../../services/logistica/correios/contrato_cliente');

/*
 * Clientes > Mais ações > Contrato dos Correios (433.110 para ver, gravar e testar, como no desktop; cliente de outro vendedor: 001.22).
 *   GET  /cliente/:id/correios          contrato do cliente (a senha nunca volta) e dados do cadastro para copiar
 *   PUT  /cliente/:id/correios          grava (senha vazia mantém a atual)
 *   POST /cliente/:id/correios/testar   só pede o acesso aos Correios
 */

const PERMISSAO = { codigo: '433.110', nome: 'Cliente Correios API', acao: 'configurar o contrato dos Correios do cliente', caminho: 'Aba Venda e Faturamento &gt; Configurações &gt; 433 - Integrações MaestriaTech' };

const doCliente = (contexto, trabalho) => async (req, res) => {
	try {
		const c = await clienteDaAcao(req, res, PERMISSAO);
		if (!c) return null;
		return await trabalho(c, req, res);
	} catch (erro) {
		console.error(`Erro em cliente_correios (${contexto}):`, erro);
		return res.status(500).json({ message: `Não foi possível ${contexto} o contrato dos Correios.` });
	}
};

module.exports.obter = doCliente('consultar', async (c, req, res) => res.json(await contrato.paraTela(c.codigo, await contrato.doCliente(c.codigo), await filiais.permitidas(req))));

module.exports.salvar = doCliente('salvar', async (c, req, res) => {
	const liberadas = await filiais.permitidas(req);
	const antes = await contrato.doCliente(c.codigo);
	const { dados, problemas } = await contrato.montar(req.body, antes, liberadas);
	if (problemas.length) return res.status(422).json({ message: `Revise os campos: ${problemas.join('; ')}.`, campos: problemas });
	const { criado, desativados } = await contrato.gravar(c.codigo, dados);
	const depois = await contrato.doCliente(c.codigo);
	await auditoria.registrar(req, {
		tabela: 'integracao_cliente_correio_api', entidade: 'Contrato dos Correios do cliente', rotulos: contrato.ROTULOS, registroId: c.codigo, acao: criado ? 'I' : 'A', descricao: c.nome,
		antes: criado ? null : contrato.paraLog(antes), depois: contrato.paraLog(depois, dados.acesso.senha_nova ? (antes.senha ? 'alterada' : 'configurada') : ''),
	});
	const extra = desativados ? ` ${desativados === 1 ? 'Outro contrato ativo deste cliente foi desativado' : `Outros ${desativados} contratos ativos deste cliente foram desativados`}.` : '';
	return res.json({ message: `Contrato dos Correios salvo.${extra}`, data: await contrato.paraTela(c.codigo, depois, liberadas) });
});

module.exports.testar = doCliente('testar', async (c, req, res) => {
	const acesso = conf.lerAcesso(req.body, await contrato.doCliente(c.codigo));
	if (acesso.problemas.length) return res.json({ ok: false, motivo: `${acesso.problemas.join('; ')}.` });
	const { token, ...r } = await conf.testarAcesso(acesso);
	return res.json(r);
});
