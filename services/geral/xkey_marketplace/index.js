/*
 * Vendas > Integração Xkey Marketplace: Categorias, SubCategorias e Canais Vendas (SAX desktop:
 * _Shared/integracoes/Plug4Market). Os três cadastros usam o mesmo motor, guiado pela definição de cada um:
 *   definicoes.js  tabela, campos, busca, junções, usos e permissões de cada cadastro
 *   regras.js      dados gravados (padrões e obrigatórios do desktop) e a busca por texto (puras)
 *   catalogo.js    filtro avançado, colunas da grid e o formulário da tela
 *   consulta.js    listagem com o uso, registro completo e a busca das referências
 *   gravacao.js    gravar e excluir (recusa o que está em uso)
 */
const { definicao, DEFINICOES } = require('./definicoes');
const regras = require('./regras');
const catalogo = require('./catalogo');
const consulta = require('./consulta');
const gravacao = require('./gravacao');

module.exports = { definicao, DEFINICOES, regras, catalogo, consulta, gravacao };
