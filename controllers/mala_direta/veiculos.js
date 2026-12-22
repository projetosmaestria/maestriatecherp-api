const veiculos = require('../../services/mala_direta/veiculos');
const { enumParaTela, MAX_LISTAGEM, MAX_COPIAS } = require('../../services/mala_direta/comum');
const { criarBase, decodificar, pk } = require('./base');

/*
 * Mala direta de veículos (SAX desktop: TForm_EtiqVeiculos): só a parte HTTP. Regras e consultas em
 * services/mala_direta/veiculos/; o PDF sai por POST /etiquetas/gerar com a origem VEICULO. Permissão 318.01, a do desktop.
 *
 *   GET /mala_direta/veiculos          veículos que atendem aos filtros
 *   GET /mala_direta/veiculos/opcoes   atividades, cidades, estados e enums
 */
const { rota } = criarBase({ codigo: '318.01', item: '318 - Veículos', nome: 'veículos' });

const paraTela = (l) => ({ ...l, id: pk(l.id), cliente_id: pk(l.cliente) });

module.exports.listar = rota('listar os veículos', async (req) => {
	const r = await veiculos.listar(veiculos.filtros(req.query, decodificar));
	return { ...r, data: r.data.map(paraTela) };
});

module.exports.opcoes = rota('carregar as opções da mala direta', async () => ({
	...await veiculos.opcoes(),
	pessoas: enumParaTela(veiculos.PESSOAS), ativos: enumParaTela(veiculos.ATIVOS), combustiveis: enumParaTela(veiculos.COMBUSTIVEIS), ordens: enumParaTela(veiculos.ORDENS),
	max_listagem: MAX_LISTAGEM, max_copias: MAX_COPIAS,
}));
