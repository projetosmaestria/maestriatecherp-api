const helper = require('../../utils/helper.util');
const filiais = require('../../utils/filiais_usuario');
const transacaoVenda = require('../../services/fiscal/tributacao/transacao_venda');

/*
 * GET /pedidos_venda/transacoes?filial= (etapa 6 do cálculo de impostos, decisão 4 de docs/fiscal/08_etapa6_proposta.md):
 * campo Transação do orçamento/pedido/OS do SAX Web e do aplicativo.
 *
 *   { parametro: { codigo, nome, tipo, tipo_nome, tributa, valida } | null, transacoes: [{ codigo, nome, tipo, tipo_nome, tributa }],
 *     restrita_ao_vendedor }
 *
 * `parametro` preenchido = a empresa usa sempre essa transação (Empresas > Parâmetros da empresa > Vendas) e a tela
 * esconde o campo; null = o vendedor escolhe entre `transacoes` (saída para cliente, ativas, V/O/T, liberadas a ele em
 * transacoes_vendedor como o desktop; supervisor e acesso restrito veem todas). Sem permissão própria (é parte da tela
 * de vendas, como o cálculo de impostos); empresa não liberada ao usuário = 404.
 */
module.exports.listar = async function (req, res) {
	try {
		const bruto = req.query.filial;
		const filial = /^\d+$/.test(String(bruto || '')) ? Number(bruto) : Number(helper.verificarDecodificarPk(bruto)) || 0;
		if (!(filial > 0)) return res.status(422).json({ message: 'Informe a empresa (filial).', erros: ['Informe a empresa (filial).'] });
		if (!(await filiais.liberada(req, filial))) {
			return res.status(404).json({ message: 'Empresa não encontrada ou não liberada para você em Colaboradores > Liberação de filial.' });
		}
		const [parametro, transacoes] = await Promise.all([transacaoVenda.parametro(filial), transacaoVenda.listar(req, filial)]);
		res.json({
			parametro,
			transacoes: transacoes.map(({ valida, ...t }) => t),
			restrita_ao_vendedor: !transacaoVenda.veTodas(req),
		});
	} catch (erro) {
		console.error('Transações do pedido de venda:', erro);
		res.status(500).json({ message: 'Não foi possível carregar as transações agora.' });
	}
};
