const helper = require('../../utils/helper.util');
const servico = require('../../services/vendas/previsao_viagem');
const filiais = require('../../utils/filiais_usuario');

/*
 * Previsão de viagem do orçamento (chamado 51693): a parte HTTP das consultas que a tela usa enquanto o usuário monta a
 * previsão. A gravação vai junto com o orçamento (PUT/POST /pedidos_venda, corpo `previsao_viagem`).
 *   GET  /pedidos_venda/previsao_viagem/situacao   ligada? (parâmetro + tabelas), permissão 017.80 e tipos de veículo ativos
 *   GET  /pedidos_venda/previsao_viagem/km         distância da cidade de entrega do cliente (municipios.DISTANCIA_KM)
 *   GET  /pedidos_venda/previsao_viagem/rota       distância pela rota do Google Maps (chave da empresa; exige a 017.80)
 *   POST /pedidos_venda/previsao_viagem/calcular   sugestão de veículos, viagens conferidas, valor e parcelas do frete
 * Consultas sem permissão própria (vale o login, como a consulta do orçamento); a 017.80 é conferida ao gravar.
 */

function erro(res, e, contexto) {
	console.error(`Previsão de viagem: erro ao ${contexto}:`, e);
	return res.status(500).json({ message: `Não foi possível ${contexto}.` });
}

module.exports.situacao = async function (req, res) {
	try {
		const est = await servico.estrutura();
		const ativa = await servico.ativa();
		const tipos = est.tabelas ? [...(await servico.consulta.tipos()).values()].filter((t) => t.ativo) : [];
		res.json({
			ativa, estrutura: est.tabelas, com_cte: est.comCte,
			permitido: await helper.verificarPermissao(servico.PERMISSAO.codigo, req.userId),
			tipos: tipos.map((t) => ({ tipo: t.tipo, descricao: t.descricao, valor_km: t.valor_km })),
			// Botão "Calcular pela rota": só com a chave do Google Maps na empresa (?filial=)
			rota: req.query.filial ? await servico.rota.disponivel(Number(helper.verificarDecodificarPk(req.query.filial)) || 0) : false,
		});
	} catch (e) {
		erro(res, e, 'conferir a previsão de viagem');
	}
};

module.exports.km = async function (req, res) {
	try {
		const cliente = Number(helper.verificarDecodificarPk(req.query.cliente)) || 0;
		const r = await servico.kmDaCidade({ cliente, ibge: req.query.ibge });
		res.json(r || { km: 0, cidade: '', uf: '', origem: null });
	} catch (e) {
		erro(res, e, 'carregar a distância da cidade');
	}
};

module.exports.rota = async function (req, res) {
	try {
		// Cada consulta é cobrada pelo Google na conta da empresa: só quem monta a previsão (017.80)
		if (!(await helper.verificarPermissao(servico.PERMISSAO.codigo, req.userId))) {
			return res.status(403).json({
				message: `Sem permissão para calcular a distância pela rota. Peça a liberação de ${servico.PERMISSAO.codigo} - ${servico.PERMISSAO.nome} em ${servico.PERMISSAO.caminho.replace(/&gt;/g, '>')}.`,
				permissao: servico.PERMISSAO,
			});
		}
		const filial = Number(helper.verificarDecodificarPk(req.query.filial)) || 0;
		if (!(filial > 0)) return res.status(422).json({ message: 'Escolha a empresa do orçamento.', erros: ['Escolha a empresa do orçamento.'] });
		if (!(await filiais.liberada(req, filial))) return res.status(404).json({ message: 'Empresa não encontrada ou não liberada para você.' });
		let orcamento = Number(helper.verificarDecodificarPk(req.query.orcamento)) || 0;
		// Orçamento de empresa não liberada: o endereço dele não é lido (vale o do cliente)
		if (orcamento > 0) {
			const [o] = await require('../../services/vendas/previsao_viagem/banco').consultar(
				`SELECT FILIAL AS f FROM ${require('../../utils/banco_empresa').banco('principal')}.cad_orca WHERE CODIGO = :orcamento`, { orcamento });
			if (!o || !(await filiais.liberada(req, Number(o.f)))) orcamento = 0;
		}
		const cliente = Number(helper.verificarDecodificarPk(req.query.cliente)) || 0;
		res.json(await servico.rota.calcular({ filial, orcamento, cliente }));
	} catch (e) {
		if (e instanceof servico.rota.ErroRota) return res.status(e.status).json({ message: e.message, erros: [e.message] });
		erro(res, e, 'calcular a distância pela rota');
	}
};

module.exports.calcular = async function (req, res) {
	try {
		if (!(await servico.estrutura()).tabelas) {
			return res.status(422).json({ message: 'Este banco ainda não tem a previsão de viagem. Atualize o MaestriaTech desktop.', erros: ['Este banco ainda não tem a previsão de viagem. Atualize o MaestriaTech desktop.'] });
		}
		const c = req.body || {};
		const produtos = (Array.isArray(c.produtos) ? c.produtos : []).slice(0, 500).map((p) => ({
			produto: Number(helper.verificarDecodificarPk(p.produto)) || 0, quantidade: p.quantidade,
		}));
		const r = await servico.calcular({
			produtos, km: c.km, escolhas: c.escolhas, veiculo_menor: c.veiculo_menor, viagens: Array.isArray(c.viagens) ? c.viagens : null,
			dados: c.dados || {}, filial: Number(c.filial) || 0, data_cadastro: c.data_cadastro, previsao_entrega: c.previsao_entrega,
		});
		res.json(r);
	} catch (e) {
		erro(res, e, 'calcular a previsão de viagem');
	}
};
