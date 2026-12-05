const helper = require('../../utils/helper.util');
const filiais = require('../../utils/filiais_usuario');
const faturarPedido = require('../../services/vendas/faturar_pedido');
const EstoqueMovimento = require('../../services/estoque/movimento');
const { semPermissao, pode, podeVer, registroParaAcao } = require('./pedido_venda').interno;

/*
 * Faturar o pedido de venda (etapa 1 do faturamento de saída, 05/12/2026):
 *   GET  /pedidos_venda/:id/faturar   prévia da janela (transações, séries e número, itens, parcelas)
 *   POST /pedidos_venda/:id/faturar   grava a nota (services/vendas/faturar_pedido)
 * Permissão 019.16 (Faturar) nas duas; a liberação do bloqueio de venda pede 017.21 (Liberar venda). O pedido precisa
 * ser de uma empresa liberada ao usuário e visível para ele (como as outras ações do pedido).
 */

const CAMINHO_019 = 'Cadastros &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Venda e Faturamento &gt; Venda &gt; 019 - Contratos (finalizados)/Pedidos';
const CAMINHO_017 = 'Cadastros &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Venda e Faturamento &gt; Venda &gt; 017 - Contratos (em aberto)/Orçamentos/Ordens de serviço';
const PERMISSAO_FATURAR = { codigo: '019.16', nome: 'Faturar', caminho: CAMINHO_019 };

const codigoDe = (req) => Number(helper.verificarDecodificarPk(req.params.id)) || 0;

/** Pedido existe, é de empresa liberada e visível ao usuário; senão responde 404 e devolve null. */
async function pedidoVisivel(req, res, codigo) {
	const r = codigo ? await registroParaAcao(codigo) : null;
	if (!r || !(await filiais.liberada(req, Number(r.filial))) || !(await podeVer(req, r))) {
		res.status(404).json({ message: 'Pedido não encontrado.' });
		return null;
	}
	return r;
}

module.exports.previa = async function (req, res) {
	try {
		if (!(await pode(PERMISSAO_FATURAR, req))) return semPermissao(res, 'faturar pedidos', PERMISSAO_FATURAR);
		const codigo = codigoDe(req);
		if (!(await pedidoVisivel(req, res, codigo))) return;
		const dados = await faturarPedido.previa(codigo, { req, transacao: Number(req.query.transacao) || 0 });
		if (!dados) return res.status(404).json({ message: 'Pedido não encontrado.' });
		dados.permissoes = { liberar_credito: await pode({ codigo: '017.21' }, req) };
		res.json(dados);
	} catch (erro) {
		console.error('Prévia do faturamento do pedido:', erro);
		res.status(500).json({ message: 'Não foi possível carregar os dados do faturamento agora.' });
	}
};

module.exports.faturar = async function (req, res) {
	try {
		if (!(await pode(PERMISSAO_FATURAR, req))) return semPermissao(res, 'faturar pedidos', PERMISSAO_FATURAR);
		const codigo = codigoDe(req);
		if (!(await pedidoVisivel(req, res, codigo))) return;
		const r = await faturarPedido.faturar(codigo, req.body || {}, { req });
		res.status(201).json({ message: `Pedido faturado na nota ${r.serie.nome}-${r.numero}.`, ...r });
	} catch (erro) {
		if (erro instanceof faturarPedido.ErroFaturar) {
			const corpo = { message: erro.message, erros: erro.erros, ...erro.extra };
			if (erro.status === 409 && erro.extra && erro.extra.codigo === 'credito' && erro.extra.permissao) {
				corpo.permissao = { ...erro.extra.permissao, caminho: CAMINHO_017 };
			}
			return res.status(erro.status).json(corpo);
		}
		if (EstoqueMovimento.responderErro && EstoqueMovimento.responderErro(res, erro)) return;
		console.error('Faturar pedido:', erro);
		res.status(500).json({ message: 'Não foi possível faturar o pedido. Nada foi gravado.' });
	}
};
