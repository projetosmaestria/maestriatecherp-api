/*
 * Ponto de extensão do serviço de preços: chamado depois de cada gravação de preço (dentro da transação de quem
 * gravou). Hoje não faz nada.
 *
 * Pendência (fora da etapa A de Custos e preços): o desktop, ao gravar preço, inclui pendências de integração
 * (Precode, MKX, IntegraCommerce, Skyhub, Commerceplus, TrayCorp, Tray, Plug4Market, SISECommerce, Webcontinental,
 * Loja Integrada, VTEX), a fila da API SAX (fila_api_sax, objeto preço do produto) e atualiza o preço dos
 * padronizados (parâmetro ATUALIZAR_PRECO_PADRONIZADO) — DADOS.pas:14794-14812. Quando isso entrar no SAX Web, é
 * aqui (ver services/estoque/integracoes.js, que faz o mesmo para o estoque).
 */

/**
 * @param {{produto?:number, grade?:number, tabelas:number[], origem:string, transaction:object}} dados
 * @returns {Promise<void>}
 */
async function aoGravarPreco(dados) { // eslint-disable-line no-unused-vars
}

/**
 * @param {{produto:number, custo:number, origem:string, transaction:object}} dados
 * @returns {Promise<void>}
 */
async function aoGravarCusto(dados) { // eslint-disable-line no-unused-vars
}

module.exports = { aoGravarPreco, aoGravarCusto };
