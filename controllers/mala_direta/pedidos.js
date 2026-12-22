const pedidos = require('../../services/mala_direta/pedidos');
const { ErroMalaDireta, MAX_COPIAS } = require('../../services/mala_direta/comum');
const { criarBase, codigo, pk } = require('./base');

/*
 * Mala direta de pedidos (SAX desktop: TForm_EtiqPedidos): só a parte HTTP. Regras em services/mala_direta/pedidos/; o PDF
 * sai por POST /etiquetas/gerar com a origem PEDIDO. Permissão 322.01, a do desktop.
 *
 *   GET /mala_direta/pedidos?pedido=   cabeçalho e itens de um pedido
 *   GET /mala_direta/pedidos/opcoes    setores do local do produto
 */
const { rota } = criarBase({ codigo: '322.01', item: '322 - Pedidos', nome: 'pedidos' });

module.exports.consultar = rota('consultar o pedido', async (req) => {
	const pedido = codigo(req.query.pedido);
	if (!pedido) throw new ErroMalaDireta('Informe o número do pedido.');
	const r = await pedidos.consultar(req, pedido, codigo(req.query.setor));
	return { ...r, pedido: { ...r.pedido, id: pk(r.pedido.id) } };
});

module.exports.opcoes = rota('carregar as opções da mala direta', async (req) => ({ ...await pedidos.opcoes(req), max_copias: MAX_COPIAS }));
