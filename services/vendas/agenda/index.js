/*
 * Venda e Faturamento > Utilitários > Agenda (SAX desktop: CRM/untAgenda.pas, TfrmAgenda, com o cadastro de
 * compromisso CRM/forms_cadastro/u_cadastrocompromisso.pas).
 *   tabelas.js   permissões (578), "relativo a", cor padrão e limites
 *   regras.js    período, colaboradores visíveis, validação, cores do Delphi e envolvidos (puras)
 *   consulta.js  opções, compromissos do período, o compromisso com os envolvidos e as buscas (lead e relativo)
 *   gravacao.js  incluir, alterar e excluir o compromisso com as cópias dos envolvidos, em transação
 *   link_regras.js / link.js  link de agendamento: configuração, horários livres, pedidos de reunião, e-mails (578.06)
 *   google/      Google Agenda: conta de cada colaborador, sincronização SAX → Google e eventos do Google na agenda
 * Ficam no desktop: "Detalhes do lead" (o dashboard do CRM) e o envio de SMS ao lead depois de gravar.
 */
const tabelas = require('./tabelas');
const regras = require('./regras');
const consulta = require('./consulta');
const gravacao = require('./gravacao');
const linkRegras = require('./link_regras');
const link = require('./link');
const google = require('./google');

module.exports = { tabelas, regras, consulta, gravacao, linkRegras, link, google };
