/*
 * Venda e Faturamento > Utilitários > Pesagem (Balança) (SAX desktop: _Shared/Pesagem.pas, TfrmPesagem, com o
 * cadastro _Shared/CadPesagem.pas e o relatório _Shared/RelPesagem.pas).
 *   tabelas.js   permissões (203), situações, etapas, tamanhos e o documento do título do ticket
 *   regras.js    filtros, campos, o plano de cada pesagem (pesos, datas e situação) e o peso líquido (puras)
 *   consulta.js  estrutura do banco, parâmetros, opções, lista, detalhe, veículo pela placa, contatos e buscas
 *   gravacao.js  gravar (nova, próxima pesagem ou alteração da finalizada, com a tara do veículo e o título do
 *                ticket) e excluir, em transação
 *   catalogo.js  colunas da grid e campos do filtro avançado
 * A leitura da balança é feita pelo navegador (a balança fica na rede da empresa); o ticket é impresso pelo SAX Web.
 */
const tabelas = require('./tabelas');
const regras = require('./regras');
const consulta = require('./consulta');
const gravacao = require('./gravacao');
const catalogo = require('./catalogo');

module.exports = { tabelas, regras, consulta, gravacao, catalogo };
