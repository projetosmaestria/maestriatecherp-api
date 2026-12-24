/*
 * Fontes de dados do gerador de relatórios (Meus relatórios). Cada fonte é um assunto com os vínculos prontos; o usuário
 * não cruza tabelas. Uma fonte nova entra só aqui e no arquivo dela:
 *
 *   chave, nome, descricao, nivel          como aparece na tela ("cada linha é um título")
 *   datas        { chave: { rotulo, sql } } datas do período obrigatório (coluna sem função, para usar o índice); {} = sem
 *                período (posição atual)
 *   opcoes       { chave: { rotulo, ajuda } } opções sim/não próprias da fonte
 *   registro     [colunas] que identificam a linha: desempate da ordem (sem período, comece pela ordem natural da fonte)
 *   inicial      { colunas, totais } com que a montagem começa ao escolher o assunto
 *   de(precisa)  o FROM; precisa = Set com o `precisa` dos campos usados (junções opcionais, ex.: tributos)
 *   campos()     { chave: { rotulo, grupo, tipo, sql, ... } }, ver abaixo
 *   filtros()    catálogo do filtro avançado (utils/filtro_avancado.js)
 *   listas(req)  { campo: [{ valor, texto }] } das listas do filtro
 *   acesso(req)  { negado } (mensagem do 403) ou { onde: [condições SQL], permitido(chave, campo), aviso }
 *   condicoes(opcoes)  condições fixas da fonte, conforme as opções
 *
 * O acesso() reaproveita as funções da tela de origem (nunca uma cópia da regra): quem monta ou abre um relatório só vê
 * o que as permissões do próprio colaborador liberam, inclusive nos relatórios compartilhados (decisão de 24/12/2026).
 *
 * Campo: tipo texto | numero | quantidade | moeda | percentual | data | sn
 *   sql      valor exibido             data   coluna de data para agrupar por dia, mês, trimestre ou ano
 *   chave    o que agrupa (ex.: o código do cliente: dois clientes com o mesmo nome não se misturam)
 *   vazio    texto do grupo sem valor  medida expressão numérica dos totais; somar: false = só média, menor e maior
 *   distintos  rótulo do total "quantidade sem repetir" (ex.: 'Pedidos'), contado pela chave
 *   razao    { parte, total, vezes } percentual ou média calculada sobre as somas de cada nível
 *   agrupa   false = não serve de grupo  permissao código exigido para usar o campo (ex.: custos)
 *   precisa  junção opcional da fonte (ou lista delas) que o campo usa
 */
const PPCP = {
	ordens_producao: () => require('./ordens_producao'),
	producao_etapas: () => require('./producao_etapas'),
	producao_apontamentos: () => require('./producao_apontamentos'),
};
const FONTES = {
	contas_receber: () => require('./contas_receber'),
	contas_pagar: () => require('./contas_pagar'),
	orcamentos: () => require('./orcamentos'),
	orcamentos_itens: () => require('./orcamentos_itens'),
	orcamentos_conversao: () => require('./orcamentos_conversao'),
	pedidos: () => require('./pedidos'),
	pedidos_itens: () => require('./pedidos_itens'),
	faturamento_itens: () => require('./faturamento_itens'),
	pedidos_compra: () => require('./pedidos_compra'),
	pedidos_compra_itens: () => require('./pedidos_compra_itens'),
	estoque: () => require('./estoque'),
	estoque_movimentos: () => require('./estoque_movimentos'),
};

const TODAS = { ...FONTES, ...PPCP };
const obter = (chave) => (Object.prototype.hasOwnProperty.call(TODAS, String(chave)) ? TODAS[chave]() : null);
const todas = () => Object.values(TODAS).map((f) => f());

module.exports = { obter, todas };
