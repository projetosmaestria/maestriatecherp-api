/*
 * Venda e Faturamento > Gestão de Vendas (SAX desktop: pasta GESTAOVENDAS e o modelo de e-mail de _Shared).
 *   tabelas.js              permissões (477, 479, 480, 481, 484), destinatários, formatos, endereços e limites
 *   cadastro_simples.js     Catálogos e Frotas (código, descrição, ativo), com detalhe e conferência de uso
 *   lotes.js                Catálogos - Lotes: lista, detalhe, contatos que recebem catálogo, gravação e exclusão
 *   etiquetas_lote.js       etiquetas de endereço dos clientes do lote (PDF) e a marcação do envio
 *   catalogos_cliente.js    Catálogos enviados de um cliente (lotes e envios individuais), do menu Mais ações de Clientes
 *   modelo_email_regras.js  escape do desktop e tags »XX[nnn] dos modelos (puras)
 *   modelos_email.js        Configuração Modelo Email
 *   email_personalizado.js  Enviar Email Personalizado (servidor do e-mail do financeiro da empresa)
 *   contatos_efetuados.js   Relatório Contatos Efetuados (regras puras em contatos_efetuados_regras.js)
 *   dashboard.js            Dashboard (regras puras em dashboard_regras.js; colunas da carteira em dashboard_colunas.js)
 *   dashboard_acoes.js      ações do Dashboard: contato, retorno, telefone/e-mail e troca automática (regras em dashboard_acoes_regras.js)
 */
const tabelas = require('./tabelas');
const simples = require('./cadastro_simples');
const lotes = require('./lotes');
const etiquetas = require('./etiquetas_lote');
const catalogosCliente = require('./catalogos_cliente');
const regrasEmail = require('./modelo_email_regras');
const modelos = require('./modelos_email');
const email = require('./email_personalizado');
const contatos = require('./contatos_efetuados');
const regrasContatos = require('./contatos_efetuados_regras');
const dashboard = require('./dashboard');
const dashboardAcoes = require('./dashboard_acoes');

module.exports = { tabelas, catalogos: simples.catalogos, frotas: simples.frotas, lotes, etiquetas, catalogosCliente, regrasEmail, modelos, email, contatos, regrasContatos, dashboard, dashboardAcoes };
