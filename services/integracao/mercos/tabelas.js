/*
 * Valores fixos da Integração Mercos no SAX Web (SAX desktop: _Shared/integracoes/mercos/uIntegracaoMercos.pas e a tela
 * uFrmProdutosMercos.pas, TFrmProdutosMercos).
 */

/** Permissão: o desktop não conferia nenhuma na tela; no SAX Web usa a de sincronização da Mercos (433.11). */
const PERMISSOES = { mercos: '433.11' };
const NOMES_PERMISSOES = { '433.11': 'Sincronizar Dados Mercos' };

/** Caminho dos produtos na API v1 da Mercos (a URL base é a da empresa: integracao_mercos.URL_MERCOS). */
const URLS = { produtos: '/produtos' };

/**
 * A Mercos devolve até 50 registros por chamada: com o cabeçalho MEUSPEDIDOS_LIMITOU_REGISTROS = 1 há mais, e a próxima
 * página é pedida com alterado_apos = ultima_alteracao do último registro. Limite de páginas por empresa (proteção).
 */
const PAGINACAO = { cabecalho: 'meuspedidos_limitou_registros', maxPaginas: 600 };

/** Limite de requisições (429): espera o tempo pedido pela Mercos (tempo_ate_permitir_novamente), até 3 vezes. */
const ESPERA = { tentativas: 3, maxSegundos: 10, intervaloMs: 350 };

const TEMPO_LIMITE_MS = 30000;

module.exports = { PERMISSOES, NOMES_PERMISSOES, URLS, PAGINACAO, ESPERA, TEMPO_LIMITE_MS };
