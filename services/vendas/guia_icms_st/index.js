/*
 * Venda e Faturamento > Vendas > Informações p/Guia Recolhimento ICMS-ST (SAX desktop:
 * VENDAS/form_cadastro/u_cadastroItensGuiaSubstituicaoTributaria.pas, sem permissão no menu).
 *
 * Para a nota de compra que veio sem o ICMS-ST destacado, informa o ICMS-ST recolhido em guia (GNRE) por item, em
 * sped_efd.recuperacao_st (GERADO_POR 'GUIA'; usada depois na recuperação do ICMS-ST), e gera o título a pagar da guia.
 *   tabelas.js   permissões, situações e textos do título
 *   regras.js    filtros, itens editáveis, totais, validação e textos (puras)
 *   consulta.js  empresas, lista de notas de compra com a situação da guia, nota com itens e pagamentos
 *   gravacao.js  gravar (com o título opcional) e excluir os pagamentos, em transação
 */
const tabelas = require('./tabelas');
const regras = require('./regras');
const consulta = require('./consulta');
const gravacao = require('./gravacao');

module.exports = { tabelas, regras, consulta, gravacao };
