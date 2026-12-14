/*
 * Origem fiscal da mercadoria (cad_prod.ORIGEM), com o código e o nome mostrados nas telas e relatórios.
 * Fica num arquivo sem banco para que serviços (ex.: services/contabil/inventario.js) e os testes deles possam usar a
 * lista sem carregar o controller de produtos e as conexões do Sequelize.
 */
const ORIGENS = {
	0: '0 - Nacional', 1: '1 - Estrangeira (importação direta)', 2: '2 - Estrangeira (mercado interno)',
	3: '3 - Nacional, conteúdo de importação acima de 40%', 4: '4 - Nacional, processos produtivos básicos',
	5: '5 - Nacional, conteúdo de importação até 40%', 6: '6 - Estrangeira sem similar (importação direta)',
	7: '7 - Estrangeira sem similar (mercado interno)', 8: '8 - Nacional, conteúdo de importação acima de 70%',
};

module.exports = { ORIGENS };
