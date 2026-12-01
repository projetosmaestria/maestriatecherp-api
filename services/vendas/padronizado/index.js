/*
 * Venda e Faturamento > Cadastros > Padronizados (SAX desktop: VENDAS/Padronizados.pas e CadPadronizado.pas,
 * permissão 015). Os de produtos (PROD_SERV = 'P', menu Padronizados) e os de serviços ('S', menu Serviços
 * padronizados), com o mesmo cadastro, como no desktop; o tipo vem em tipo=S (listagem e novo) ou do próprio registro.
 *   regras.js       conferência do cabeçalho, itens (totais, preço mínimo) e características (funções puras)
 *   catalogo.js     expressões SQL, filtro avançado e colunas da grid
 *   consulta.js     listagem, padronizado completo, dados do produto para o item, tabelas de preço
 *   gravacao.js     gravar (cabeçalho + itens + características numa transação) e excluir
 *   fotos.js        fotos do padronizado (mesmas regras de gravação das fotos do produto)
 *   integracoes.js  pendências das integrações (Xkey Marketplace, Magento 2, Wapstore, Tray)
 * O /padronizado antigo (usado pela tela de vendas para lançar o padronizado) continua como está.
 */
const regras = require('./regras');
const catalogo = require('./catalogo');
const consulta = require('./consulta');
const gravacao = require('./gravacao');
const fotos = require('./fotos');
const integracoes = require('./integracoes');

module.exports = {
	regras, catalogo, fotos, integracoes,
	listar: consulta.listar, ler: consulta.ler, tabelas: consulta.tabelas, produtoItem: consulta.produtoItem, servicoItem: consulta.servicoItem, caracteristicas: consulta.caracteristicas,
	gravar: gravacao.gravar, excluir: gravacao.excluir, CHAVES_LOG: gravacao.CHAVES_LOG,
};
