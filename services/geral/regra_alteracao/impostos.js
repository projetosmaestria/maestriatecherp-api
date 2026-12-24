/*
 * Regras de imposto com simulação, vigência, aviso e aprovação. Cada uma diz as permissões, a tela, as tabelas que a
 * gravação usa (conferidas antes de simular: só InnoDB desfaz) e de onde vêm a gravação e o texto do log.
 *   normalizar(dados)                          confere e devolve a regra pronta para gravar (lança 422)
 *   bruta(codigo, tr)                          a regra gravada, para saber se mudou desde que foi programada
 *   gravar(codigo, dados, { transaction })     { antes, depois }
 * Regra nova aqui: acrescente também o valor no enum IMPOSTO de regra_imposto_alteracao, se faltar.
 */
const DEFINICOES = {
	PIS_COFINS: {
		titulo: 'Regra de Cofins, PIS/Pasep e CSLL', permissao: '355', tela: 'general/cofins_rules', rota: 'regra_cofins', simula: true, todas_empresas: true,
		tabelas: { publico: ['regras_cofins', 'itens_regra_cofins', 'itens_regra_cofins_uf'] },
		carregar: () => {
			const servico = require('../regra_cofins');
			const { paraLog, LOG } = require('../../../controllers/geral/regra_cofins');
			return { normalizar: servico.regras.normalizar, bruta: servico.bruta, gravar: servico.gravar, paraLog, log: LOG };
		},
	},
};

const carregadas = new Map();
/** Definição completa do imposto (null se não existe). */
function definicao(imposto) {
	const chave = String(imposto || '').toUpperCase();
	if (!Object.prototype.hasOwnProperty.call(DEFINICOES, chave)) return null;
	if (!carregadas.has(chave)) {
		const { carregar, ...d } = DEFINICOES[chave];
		carregadas.set(chave, { chave, ...d, ...carregar() });
	}
	return carregadas.get(chave);
}

module.exports = { DEFINICOES, definicao };
