/*
 * Valores fixos da Pré-Lista de Postagem de Objetos (SAX desktop: _Shared/forms_consulta/uFrmConsultaPLP.pas,
 * TFrmConsultaPLP; o cadastro _Shared/forms_cadastro/uFrmCadastroPLP.pas e o filtro _Shared/forms_filtro/u_filtroPLP.pas).
 */

/**
 * Permissão: o desktop não conferia nenhuma. No SAX Web a tela usa a de sincronização com os Correios
 * (433 - Integrações SAX > Sincronizar Dados Correios), a mesma família da integração.
 */
const PERMISSOES = { acessar: '433.20' };
const NOMES_PERMISSOES = { '433.20': 'Sincronizar Dados Correios' };

/** Situação da pré-lista: aberta, fechada nos Correios (ID_FECHAMENTO_PLP) e com o XML do PLP recebido. */
const SITUACOES = { ABERTA: 'Aberta', FECHADA: 'Fechada nos Correios', XML: 'XML recebido' };

/** Período inicial da lista (dias até hoje) e limites. */
const DIAS_PERIODO = 30;
const LIMITE_EXPORTACAO = 20000;
const LIMITE_DISPONIVEIS = 2000;

module.exports = { PERMISSOES, NOMES_PERMISSOES, SITUACOES, DIAS_PERIODO, LIMITE_EXPORTACAO, LIMITE_DISPONIVEIS };
