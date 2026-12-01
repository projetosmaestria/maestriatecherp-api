const comum = require('./regra_iss_tabelas');

/*
 * Tabelas de domínio das Regras de FCP (SAX desktop: VENDAS/CadRegraFCP.dfm, RegrasFCP.pas e uEnumBaseAliquotaFCP.pas).
 * Os códigos são os gravados em publico.regras_fcp; "*" é "(indiferente)". Transações, atividades, sim/não e UFs
 * são as mesmas das Regras de ISS.
 */

const { TRANSACOES, ATIVIDADES, SIM_NAO, UFS, casos, opcoes } = comum;

const APLICACOES = {
	G: 'Geral: todos os produtos (prioridade 3)',
	C: 'Condicional: produtos que atendem às condições (prioridade 2)',
	E: 'Específica: classificações fiscais, grupos ou produtos (prioridade 1)',
};
const TIPOS_ITEM = { C: 'Classificações fiscais', G: 'Grupos de produtos', P: 'Produtos' };
const BASES = { BASE_ICMS: 'Base do ICMS', BASE_ICMSST_DIFAL: 'Base do ICMS-ST ou do DIFAL' };

// Posição de cada tipo de produto em TIPO_PROD ("S"/"N" por posição, 10 posições), na ordem do desktop
const TIPOS_PRODUTO = [
	'Consumível', 'Matéria-prima', 'Material de consumo', 'Material de montagem', 'Material para construção/reforma',
	'Material para escritório', 'Patrimônio', 'Produto acabado', 'Produto para revenda', 'Produto para locação',
];

// Condições que, iguais, fazem duas regras disputarem o mesmo produto (a duplicidade também olha os itens e os tipos de produto)
const CONDICOES = ['tipo_trans', 'uf_dest', 'contribuinte', 'consumidor_final', 'atividade_empresa', 'aplic_prod', 'subaplic_prod', 'grupo', 'subgrupo', 'marca', 'class_fiscal'];

module.exports = { TRANSACOES, ATIVIDADES, SIM_NAO, UFS, APLICACOES, TIPOS_ITEM, BASES, TIPOS_PRODUTO, CONDICOES, casos, opcoes };
