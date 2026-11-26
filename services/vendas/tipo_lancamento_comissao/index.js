/*
 * Vendas > Marketplace > Tipos de Lançamento de Comissão Marketplace (SAX desktop: TFrmConsultaTipoLancaComissaoMarketplace
 * e TFrmCadastroTipoLancaComissaoMarketplace, permissão 697).
 *   tabelas.js   rótulos dos enumerados do desktop, padrões do tipo novo e permissões
 *   regras.js    ENUMs do banco, opções, conferência dos dados, repetição e condições da lista (puras)
 *   catalogo.js  colunas da grid
 *   consulta.js  valores aceitos pelo banco, opções, lista e o tipo com o uso
 *   gravacao.js  incluir, alterar e excluir
 * Os tipos são usados pelo Gerenciador de Comissão Marketplace e pela conciliação de contas a receber do desktop.
 */
const tabelas = require('./tabelas');
const regras = require('./regras');
const catalogo = require('./catalogo');
const consulta = require('./consulta');
const gravacao = require('./gravacao');

module.exports = { tabelas, regras, catalogo, consulta, gravacao };
