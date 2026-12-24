/*
 * Fontes de dados do gerador de relatórios (Meus relatórios). Cada fonte é um assunto com os vínculos prontos; o usuário
 * não cruza tabelas. Uma fonte nova entra só aqui e no arquivo dela:
 *
 *   chave, nome, descricao, nivel          como aparece na tela ("cada linha é um título")
 *   datas        { chave: { rotulo, sql } } datas do período obrigatório (coluna sem função, para usar o índice)
 *   opcoes       { chave: { rotulo, ajuda } } opções sim/não próprias da fonte
 *   de()         o FROM
 *   campos()     { chave: { rotulo, grupo, tipo, sql, ... } }, ver abaixo
 *   filtros()    catálogo do filtro avançado (utils/filtro_avancado.js)
 *   listas(req)  { campo: [{ valor, texto }] } das listas do filtro
 *   acesso(req)  { negado } (mensagem do 403) ou { onde: [condições SQL], permitido(chave, campo), aviso }
 *   condicoes(opcoes)  condições fixas da fonte, conforme as opções
 *
 * O acesso() reaproveita as funções da tela de origem (nunca uma cópia da regra): quem monta ou abre um relatório só vê
 * o que as permissões do próprio colaborador liberam, inclusive nos relatórios compartilhados (decisão de 24/12/2026).
 *
 * Campo: tipo texto | numero | quantidade | moeda | data | sn
 *   sql      valor exibido             data   coluna de data para agrupar por dia, mês, trimestre ou ano
 *   chave    o que agrupa (ex.: o código do cliente: dois clientes com o mesmo nome não se misturam)
 *   vazio    texto do grupo sem valor  medida expressão numérica dos totais; somar: false = só média, menor e maior
 *   agrupa   false = não serve de grupo  permissao código exigido para usar o campo (ex.: custos)
 */
const FONTES = {
	contas_receber: () => require('./contas_receber'),
};

const obter = (chave) => (Object.prototype.hasOwnProperty.call(FONTES, String(chave)) ? FONTES[chave]() : null);
const todas = () => Object.values(FONTES).map((f) => f());

module.exports = { obter, todas };
