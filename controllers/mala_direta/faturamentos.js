const faturamentos = require('../../services/mala_direta/faturamentos');
const { enumParaTela, MAX_LISTAGEM, MAX_COPIAS } = require('../../services/mala_direta/comum');
const { criarBase, decodificar, pk } = require('./base');

/*
 * Mala direta de faturamentos (SAX desktop: TForm_EtiqFatur): só a parte HTTP. Regras e consultas em
 * services/mala_direta/faturamentos/; o PDF sai por POST /etiquetas/gerar com a origem FATURAMENTO. Permissão 112.01, a do
 * desktop.
 *
 *   GET /mala_direta/faturamentos          notas que atendem aos filtros (empresas liberadas)
 *   GET /mala_direta/faturamentos/opcoes   empresas, transações, séries, cidades, estados e enums
 */
const { rota } = criarBase({ codigo: '112.01', item: '112 - Faturamentos', nome: 'faturamentos' });

const paraTela = (l) => ({ ...l, id: pk(l.id) });

module.exports.listar = rota('listar os faturamentos', async (req) => {
	const r = await faturamentos.listar(req, faturamentos.filtros(req.query, decodificar));
	return { ...r, data: r.data.map(paraTela) };
});

module.exports.opcoes = rota('carregar as opções da mala direta', async (req) => ({
	...await faturamentos.opcoes(req),
	localidades: enumParaTela(faturamentos.LOCALIDADES), sim_nao: enumParaTela(faturamentos.SIM_NAO), ordens: enumParaTela(faturamentos.ORDENS),
	max_listagem: MAX_LISTAGEM, max_copias: MAX_COPIAS,
}));
