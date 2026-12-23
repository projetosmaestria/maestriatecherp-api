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
 * Vários pedidos do mesmo cliente numa nota (etapa 3, 06/12/2026): `?pedidos=702,703` na prévia e `pedidos: [702, 703]`
 * no corpo da gravação (o da rota entra na lista). A mesma 019.16 (não exige a 031); até 50 pedidos; cada pedido precisa
 * ser visível ao usuário (404 com o código do que não é).
 */

const CAMINHO_019 = 'Cadastros &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Venda e Faturamento &gt; Venda &gt; 019 - Contratos (finalizados)/Pedidos';
const CAMINHO_017 = 'Cadastros &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Venda e Faturamento &gt; Venda &gt; 017 - Contratos (em aberto)/Orçamentos/Ordens de serviço';
const PERMISSAO_FATURAR = { codigo: '019.16', nome: 'Faturar', caminho: CAMINHO_019 };

const codigoDe = (req) => Number(helper.verificarDecodificarPk(req.params.id)) || 0;

/** Outros pedidos além do da rota (`pedidos` na query ou no corpo: lista ou texto separado por vírgulas). */
function outrosPedidos(valor) {
	if (valor === undefined || valor === null || valor === '') return [];
	const lista = Array.isArray(valor) ? valor : String(valor).split(',');
	return lista.map((v) => Number(helper.verificarDecodificarPk(String(v).trim())) || 0).filter((v) => v > 0);
}

/** Lista com o pedido da rota primeiro; confere o limite (422) e se cada um é visível (404). Devolve null se respondeu. */
async function listaVisivel(req, res, codigo, valor) {
	const lista = [...new Set([codigo, ...outrosPedidos(valor)].filter((v) => v > 0))];
	if (lista.length > faturarPedido.LIMITE_PEDIDOS) {
		const msg = `Escolha até ${faturarPedido.LIMITE_PEDIDOS} pedidos por nota (foram ${lista.length}).`;
		res.status(422).json({ message: msg, erros: [msg] });
		return null;
	}
	for (const c of lista) {
		const r = c ? await registroParaAcao(c) : null;
		if (!r || !(await filiais.liberada(req, Number(r.filial))) || !(await podeVer(req, r))) {
			res.status(404).json({ message: lista.length > 1 ? `Pedido ${c} não encontrado.` : 'Pedido não encontrado.' });
			return null;
		}
	}
	return lista;
}

module.exports.previa = async function (req, res) {
	try {
		if (!(await pode(PERMISSAO_FATURAR, req))) return semPermissao(res, 'faturar pedidos', PERMISSAO_FATURAR);
		const codigo = codigoDe(req);
		const lista = await listaVisivel(req, res, codigo, req.query.pedidos);
		if (!lista) return;
		const dados = await faturarPedido.previa(codigo, { req, transacao: Number(req.query.transacao) || 0, pedidos: lista.slice(1) });
		if (!dados || dados.naoEncontrado) return res.status(404).json({ message: dados ? `Pedido ${dados.naoEncontrado} não encontrado.` : 'Pedido não encontrado.' });
		dados.permissoes = { liberar_credito: await pode({ codigo: '017.21' }, req) };
		// Previsão de viagem: faturar acima das viagens previstas para o tipo do veículo (031.11, como o desktop)
		if (dados.previsao_viagem) dados.permissoes.faturar_acima_previsao = await pode({ codigo: '031.11' }, req);
		// Conta a pagar do frete: trocar fornecedor, valor e vencimento, ou não gerar (1054.01); sem ela, o quadro fica só leitura
		if (dados.frete_pagar) dados.permissoes.alterar_frete_pagar = await pode({ codigo: '1054.01' }, req);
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
		const corpo = req.body || {};
		const lista = await listaVisivel(req, res, codigo, corpo.pedidos);
		if (!lista) return;
		const r = await faturarPedido.faturar(lista.length > 1 ? lista : codigo, corpo, { req });
		const message = lista.length > 1 ? `${lista.length} pedidos faturados na nota ${r.serie.nome}-${r.numero}.` : `Pedido faturado na nota ${r.serie.nome}-${r.numero}.`;
		res.status(201).json({ message, ...r });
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
module.exports.interno = { PERMISSAO_FATURAR, CAMINHO_017 };
