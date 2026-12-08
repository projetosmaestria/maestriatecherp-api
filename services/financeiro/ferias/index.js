/*
 * Financeiro > Pagamentos > Férias > Controle de férias (SAX desktop: FINANCEIRO/forms_consulta/u_consultaFerias.pas,
 * forms_cadastro/u_cadastroFerias.pas, entidade/uFolhaFerias.pas e os relatórios relatorioFolhaFerias.fr3 e
 * relatorioAvisoFerias.fr3; permissão 204). Levantamento e decisões em docs/ferias/01_levantamento.md.
 *   regras.js    datas, dias, situação e conferências sem banco
 *   catalogo.js  expressões SQL, filtro avançado e colunas da grid
 *   consulta.js  listagem, lançamento com os períodos do colaborador, busca de colaborador e aviso de férias
 *   gravacao.js  incluir/alterar (com o próximo período aquisitivo) e excluir
 */
const regras = require('./regras');
const catalogo = require('./catalogo');
const consulta = require('./consulta');
const gravacao = require('./gravacao');

module.exports = {
	regras, catalogo, ErroFerias: gravacao.ErroFerias, PRAZO_PADRAO: consulta.PRAZO_PADRAO,
	listar: consulta.listar, ler: consulta.ler, colaboradores: consulta.colaboradores, aviso: consulta.aviso, departamentos: consulta.departamentos,
	salvar: gravacao.salvar, excluir: gravacao.excluir,
};
