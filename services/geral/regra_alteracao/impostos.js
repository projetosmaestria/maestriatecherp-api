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
 * `notas()` (condição SQL das notas que usam a regra :regra já gravada), `avisoSimulacao(codigo, normalizada)`,
 * `documento` ('CTE', ou função da regra normalizada: a simulação recalcula CT-e em vez de notas) e `emitidos` (texto da tela sobre os documentos já emitidos).
 * Regra com empresa (empresas.js): `porEmpresa` = coluna da empresa em bruta().colunas; `carregar` devolve também
 * `visivel(bruta, filiais)`, e normalizar e gravar recebem `filiais` (as empresas liberadas a quem pede).
 * Regra de todas as empresas com itens de empresas (Cofins: transações; CFOP: transações que a usam; ISS: filiais): `itensDeEmpresas`;
 * normalizar, gravar e excluir também recebem `filiais`; opcionais `visivel` (sem ele, todos veem a regra) e `filiaisDaRegra(regra)` (as filiais
 * da regra no formato da tela, para saber depois quem pode ver a alteração).
 * Regra nova aqui: acrescente também o valor no enum IMPOSTO de regra_imposto_alteracao, se faltar.
 */
const TODAS_EMPRESAS = 'Esta regra vale para todas as empresas do sistema.';
const EMPRESA_DA_REGRA = 'Esta regra vale para a empresa escolhida nela ou, em "Todas as empresas", para todas as do sistema.';
const CONHECIMENTOS = 'Os conhecimentos já emitidos não mudam.';
const porEmpresa = (servico, { paraLog, LOG }) => ({ normalizar: (dados) => servico.regras.normalizar(dados), bruta: servico.bruta, visivel: servico.visivel, gravar: servico.gravar, paraLog, log: LOG });
// ICMS, IPI e II, IBS/CBS e Cofins: a regra pronta depende também da gravada (transações que o usuário não vê)
const comMontagem = (servico, controller) => ({ ...porEmpresa(servico, controller), normalizar: async (dados, { codigo = 0, filiais = null } = {}) => (await servico.montar(codigo, dados, { filiais })).nova });
const DEFINICOES = {
	PIS_COFINS: {
		titulo: 'Regra de Cofins, PIS/Pasep e CSLL', permissao: '355', tela: 'general/cofins_rules', rota: 'regra_cofins', simula: true, alcance: TODAS_EMPRESAS, itensDeEmpresas: true,
		tabelas: { publico: ['regras_cofins', 'itens_regra_cofins', 'itens_regra_cofins_uf'] },
		carregar: () => comMontagem(require('../regra_cofins'), require('../../../controllers/geral/regra_cofins')),
	},
	CFOP: {
		titulo: 'Regra de CFOP', permissao: '036', tela: 'general/cfop_rules', rota: 'regra_cfop', simula: true, itensDeEmpresas: true,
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
		titulo: 'Regra de ISS', permissao: '1020', tela: 'general/iss_rules', rota: 'regra_iss', simula: true, itens: 'S', itensDeEmpresas: true,
		alcance: 'Esta regra vale para todas as empresas do sistema, a não ser que a aplicação dela seja por filiais.',
		tabelas: { publico: ['regras_issqn', 'itens_regra_issqn', 'cidades_regra_issqn'] }, codificar: helper.verificarCodificarPk,
		filiaisDaRegra: (r) => (r.aplic_serv === 'E' && r.subaplic_serv === 'F' ? r.itens : []),
		carregar: () => {
			const servico = require('../regra_iss');
			const { paraLog, LOG } = require('../../../controllers/geral/regra_iss');
			return { normalizar: servico.normalizar, bruta: servico.bruta, visivel: servico.visivel, gravar: servico.gravar, paraLog: (r) => (r ? paraLog(r) : null), log: LOG };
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
	ICMS: {
		titulo: 'Regra de ICMS', permissao: '034', tela: 'general/icms_rules', rota: 'regra_icms', simula: true, alcance: EMPRESA_DA_REGRA, itens: 'P', porEmpresa: 'FILIAL',
		tabelas: { publico: ['regras_icms', 'itens_regra_icms', 'itens_regra_icms_uf', 'regras_ativ'] },
		carregar: () => comMontagem(require('../regra_icms'), require('../../../controllers/geral/regra_icms')),
	},
	IPI_II: {
		titulo: 'Regra de IPI e II', permissao: '357', tela: 'general/ipi_rules', rota: 'regra_ipi', simula: true, alcance: EMPRESA_DA_REGRA, itens: 'P', porEmpresa: 'FILIAL',
		tabelas: { publico: ['regras_ipi_ii', 'itens_regra_ipi_ii', 'itens_regra_ipi_ii_uf'] },
		carregar: () => comMontagem(require('../regra_ipi'), require('../../../controllers/geral/regra_ipi')),
	},
	IBS_CBS: {
		titulo: 'Regra de IBS e CBS', permissao: '716', tela: 'general/ibs_cbs_rules', rota: 'regra_ibscbs', simula: true, alcance: EMPRESA_DA_REGRA, porEmpresa: 'EMPRESA_ID',
		tabelas: { principal: ['regra_ibscbs', 'itens_regra_ibscbs', 'itens_regra_ibscbs_uf', 'atividades_regra_ibscbs', 'regra_ibscbs_cte_uf_origem', 'regra_ibscbs_cte_uf_destino'] },
		documento: (nova) => (nova.colunas.DOCUMENTO_FISCAL === 'CTE' ? 'CTE' : 'NF'),
		carregar: () => comMontagem(require('../regra_ibscbs'), require('../../../controllers/geral/regra_ibscbs')),
	},
	// O cálculo do CT-e é outro (não passa por tributacao/nota.js): conhecimentos.js
	CTE_ICMS: {
		titulo: 'Regra de ICMS do CT-e', permissao: '712', tela: 'general/cte_icms_rules', rota: 'regra_icms_cte', simula: true, documento: 'CTE', alcance: EMPRESA_DA_REGRA, emitidos: CONHECIMENTOS, porEmpresa: 'EMPRESA_ID',
		tabelas: { principal: ['regra_icms_cte', 'regra_icms_cte_uf_origem', 'regra_icms_cte_uf_destino'] },
		carregar: () => porEmpresa(require('../regra_icms_cte'), require('../../../controllers/geral/regra_icms_cte')),
	},
	CTE_PIS_COFINS: {
		titulo: 'Regra de PIS/COFINS do CT-e', permissao: '713', tela: 'general/cte_pis_cofins_rules', rota: 'regra_pis_cofins_cte', simula: true, documento: 'CTE', alcance: EMPRESA_DA_REGRA, emitidos: CONHECIMENTOS, porEmpresa: 'EMPRESA_EMITENTE_ID',
		tabelas: { principal: ['regra_pis_cofins_cte', 'regra_pis_cofins_cte_uf_destino'] },
		carregar: () => porEmpresa(require('../regra_pis_cofins_cte'), require('../../../controllers/geral/regra_pis_cofins_cte')),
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
