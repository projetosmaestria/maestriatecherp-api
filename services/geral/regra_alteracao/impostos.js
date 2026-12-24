const b = require('../../financeiro/baixa/banco');
const helper = require('../../../utils/helper.util');

/*
 * Regras de imposto com simulação, vigência, aviso e aprovação. Cada uma diz as permissões, a tela, as tabelas que a
 * gravação usa (conferidas antes de simular: só InnoDB desfaz) e de onde vêm a gravação e o texto do log.
 *   normalizar(dados)                          confere e devolve a regra pronta para gravar (lança 422)
 *   bruta(codigo, tr)                          a regra gravada, para saber se mudou desde que foi programada
 *   gravar(codigo, dados, { transaction, req })  { antes, depois }; `depois.codigo` é o número da regra (`req` só na tela)
 * Opcionais: `nome(regra)` (o que a identifica nos avisos e no log; padrão, a descrição), `codificar` (tela que usa o
 * código codificado), `alcance` (texto da tela), `itens` ('P'/'S': simula só notas com produtos ou com serviços),
 * `notas()` (condição SQL das notas que usam a regra :regra já gravada) e `avisoSimulacao(codigo)`.
 * Regra nova aqui: acrescente também o valor no enum IMPOSTO de regra_imposto_alteracao, se faltar.
 */
const TODAS_EMPRESAS = 'Esta regra vale para todas as empresas do sistema.';
const DEFINICOES = {
	PIS_COFINS: {
		titulo: 'Regra de Cofins, PIS/Pasep e CSLL', permissao: '355', tela: 'general/cofins_rules', rota: 'regra_cofins', simula: true, alcance: TODAS_EMPRESAS,
		tabelas: { publico: ['regras_cofins', 'itens_regra_cofins', 'itens_regra_cofins_uf'] },
		carregar: () => {
			const servico = require('../regra_cofins');
			const { paraLog, LOG } = require('../../../controllers/geral/regra_cofins');
			return { normalizar: servico.regras.normalizar, bruta: servico.bruta, gravar: servico.gravar, paraLog, log: LOG };
		},
	},
	CFOP: {
		titulo: 'Regra de CFOP', permissao: '036', tela: 'general/cfop_rules', rota: 'regra_cfop', simula: true,
		alcance: 'Esta regra vale nas transações que a usam, de todas as empresas do sistema.',
		tabelas: { publico: ['regras_cfop', 'itens_regra_cfop'] }, nome: (r) => `${r.cfop} ${r.descricao}`,
		notas: () => `EXISTS (SELECT 1 FROM ${b.PRI()}.transacoes tx WHERE tx.FILIAL = nf.FILIAL AND tx.CODIGO = nf.TRANSACAO
			AND :regra IN (tx.CFOP01, tx.CFOP02, tx.CFOP03, tx.CFOP04, tx.CFOP05, tx.CFOP06, tx.CFOP07, tx.CFOP08))`,
		avisoSimulacao: (codigo) => (codigo
			? 'Foram recalculadas só as notas das transações que usam esta regra. A comparação mostra o CFOP que as regras escolhem hoje; nas notas emitidas continua o CFOP gravado.'
			: 'Uma regra de CFOP nova só passa a valer depois de escolhida no cadastro da transação. Por isso, nenhuma nota muda por enquanto.'),
		carregar: () => {
			const servico = require('../regra_cfop');
			const { paraLog, LOG } = require('../../../controllers/geral/regra_cfop');
			return { normalizar: servico.regras.normalizar, bruta: servico.bruta, gravar: servico.gravar, paraLog, log: LOG };
		},
	},
	FCP: {
		titulo: 'Regra de FCP', permissao: '391', tela: 'general/fcp_rules', rota: 'regra_fcp', simula: true, alcance: TODAS_EMPRESAS, itens: 'P',
		tabelas: { publico: ['regras_fcp', 'itens_regra_fcp'] }, codificar: helper.verificarCodificarPk,
		carregar: () => {
			const servico = require('../regra_fcp');
			const { paraLog, LOG } = require('../../../controllers/geral/regra_fcp');
			return { normalizar: servico.normalizar, bruta: servico.bruta, gravar: servico.gravar, paraLog: (r) => (r ? paraLog(r) : null), log: LOG };
		},
	},
	ISS: {
		titulo: 'Regra de ISS', permissao: '1020', tela: 'general/iss_rules', rota: 'regra_iss', simula: true, itens: 'S',
		alcance: 'Esta regra vale para todas as empresas do sistema, a não ser que a aplicação dela seja por filiais.',
		tabelas: { publico: ['regras_issqn', 'itens_regra_issqn', 'cidades_regra_issqn'] }, codificar: helper.verificarCodificarPk,
		carregar: () => {
			const servico = require('../regra_iss');
			const { paraLog, LOG } = require('../../../controllers/geral/regra_iss');
			return { normalizar: servico.normalizar, bruta: servico.bruta, gravar: servico.gravar, paraLog: (r) => (r ? paraLog(r) : null), log: LOG };
		},
	},
	CONTRIB_PREV: {
		titulo: 'Regra de contribuição previdenciária', permissao: '378', tela: 'general/social_security_rules', rota: 'regra_contribprev', simula: true, itens: 'S',
		alcance: 'Esta data diz quando a alteração entra no sistema; o cálculo continua seguindo a vigência da regra, informada acima. Esta regra vale para todas as empresas do sistema.',
		tabelas: { publico: ['regras_contribprev', 'itens_regra_contribprev'] },
		avisoSimulacao: () => 'Foram recalculadas as notas com serviços. A regra só entra nas notas emitidas dentro da vigência dela.',
		carregar: () => {
			const servico = require('../regra_contribprev');
			const { paraLog, LOG } = require('../../../controllers/geral/regra_contribprev');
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
