// Catálogos enviados dos clientes (Clientes > Mais ações > Catálogos enviados e Catálogos - Lote) para os prints da wiki:
//   - três catálogos pela API (um inativado depois do envio);
//   - um cliente do vendedor Demonstração (1) com dois contatos marcados para receber catálogo;
//   - dois lotes desse cliente pela API (um já enviado pela etiqueta, outro pendente);
//   - dois envios individuais pela API (um marcado como enviado, outro pendente, que pode ser removido).
// Pode rodar sozinho (com a API demo no ar): node demo/dados/catalogos_clientes.js — não duplica o que já existe.
const u = require('./util');

const CATALOGOS = [['Catálogo geral 2027', 'S'], ['Promoções de verão', 'S'], ['Linha automotiva 2025', 'N']];

async function catalogo(descricao, ativo) {
  const lista = await u.api('GET', `/gestao_vendas/catalogos?texto=${encodeURIComponent(descricao)}&limit=5`);
  const ja = (lista.data || []).find((c) => c.descricao.toLocaleLowerCase('pt-BR') === descricao.toLocaleLowerCase('pt-BR'));
  if (ja) return ja.id;
  const r = await u.api('POST', '/gestao_vendas/catalogos', { descricao, ativo });
  return r.id;
}

async function gerar(ctx = { contagem: {}, avisos: [] }) {
  const T = u.T;
  const ids = [];
  for (const [d] of CATALOGOS) ids.push(await catalogo(d, 'S'));

  // Cliente do vendedor 1 (o primeiro ativo); dois contatos que recebem catálogo
  const [cli] = await u.sql(`SELECT CODIGO FROM ${T('publico', 'cad_clie')} WHERE ATIVO = 'S' AND VENDEDOR = 1 ORDER BY CODIGO LIMIT 1`);
  if (!cli) { ctx.avisos.push('Catálogos: nenhum cliente ativo do vendedor 1 no demo.'); return ctx; }
  const cliente = cli.CODIGO;
  const contatos = await u.sql(`SELECT CODIGO, SEQUENCIA FROM ${T('publico', 'cli_cont')} WHERE CLIENTE = ? ORDER BY SEQUENCIA`, [cliente]);
  const nomes = ['Mariana Lopes', 'Ricardo Alves'];
  for (let i = contatos.length; i < 2; i++) {
    await u.inserir('publico', 'cli_cont', [{ CLIENTE: cliente, SEQUENCIA: i + 1, NOME: nomes[i], SETOR: 'Compras', CELULAR: u.celular(), EMAIL: u.emailDe(nomes[i]), COMPRADOR: 'S', RECEBER_CATALOGO: 'S' }]);
  }
  await u.sql(`UPDATE ${T('publico', 'cli_cont')} SET RECEBER_CATALOGO = 'S' WHERE CLIENTE = ?`, [cliente]);

  const [{ tem }] = await u.sql(`SELECT COUNT(*) tem FROM ${T('principal', 'catalogos_lista_clientes')} WHERE LIG_ID_CLIENTE = ?`, [cliente]);
  if (!Number(tem)) {
    const itens = (await u.api('GET', `/gestao_vendas/lotes/contatos?cliente=${cliente}`)).data.map((c) => ({ cliente: c.cliente, contato: c.contato }));
    const opcoes = await u.api('GET', '/gestao_vendas/lotes/opcoes');
    const enviado = await u.api('POST', '/gestao_vendas/lotes', { catalogo: ids[2], vendedor: 1, itens });
    await u.api('POST', `/gestao_vendas/lotes/${enviado.id}/etiquetas`, { gabarito: opcoes.gabaritos[0].chave, endereco: 'P', copias: 1, posicao_inicial: 1, marcar_envio: true });
    await u.api('POST', '/gestao_vendas/lotes', { catalogo: ids[0], vendedor: 1, itens });
    const individual = await u.api('POST', `/cliente/${cliente}/catalogos`, { catalogo: ids[1] });
    await u.api('POST', `/cliente/${cliente}/catalogos/enviados`, { linhas: [individual.linha] });
    // Pendente: o mesmo catálogo de novo (o anterior já foi enviado, então pode)
    await u.api('POST', `/cliente/${cliente}/catalogos`, { catalogo: ids[1] });
  }
  // O catálogo antigo fica inativo depois de enviado (o lote não aceita catálogo inativo)
  for (let i = 0; i < CATALOGOS.length; i++) {
    if (CATALOGOS[i][1] === 'N') await u.api('PUT', `/gestao_vendas/catalogos/${ids[i]}`, { descricao: CATALOGOS[i][0], ativo: 'N' });
  }

  ctx.contagem['Catálogos: cliente com catálogos'] = cliente;
  return ctx;
}

module.exports = { gerar };

if (require.main === module) {
  require('dotenv').config({ path: require('path').join(__dirname, '..', '..', '.env') });
  (async () => {
    await u.prepararApi();
    const ctx = await gerar();
    console.log(ctx.contagem, ctx.avisos, u.falhas);
    await u.fechar();
  })().catch((e) => { console.error(e); process.exit(1); });
}
