const u = require('./util');

/*
 * Solicitação de aprovação do orçamento (Vendas > Orçamentos > Mais ações > Solicitar aprovação / Cancelar solicitação
 * de aprovação; 017.81/017.82). A empresa 1 usa o status "Aguardando aprovação"; a Juliana (4), que aprova os pedidos da
 * Carla e da Patrícia (colaboradores_cadastro.js), recebe os alertas. Pela API (POST/DELETE
 * /pedidos_venda/:id/solicitar_aprovacao), para o histórico, o Log de status e os avisos do sino serem reais:
 *   - um orçamento da Carla aguardando aprovação, com a descrição do que precisa ser aprovado;
 *   - outro da Carla com a solicitação feita e cancelada (motivo no histórico), que volta para sem status.
 * Usado nos prints do post "SAX Web: orçamentos".
 */

async function gerar(ctx = { avisos: [], contagem: {} }) {
  const T = u.T;
  const [st] = await u.sql(`SELECT CODIGO FROM ${T('publico', 'cad_status')} WHERE DESCRICAO = 'Aguardando aprovação' LIMIT 1`);
  if (!st) { ctx.avisos.push('Solicitação de aprovação: status "Aguardando aprovação" não encontrado.'); return; }
  await u.sql(`UPDATE ${T('principal', 'empresas')} SET STATUS_SOLICITACAO_APROVACAO_ID = ? WHERE FILIAL = 1`, [st.CODIGO]);
  await u.sql(`UPDATE ${T('publico', 'cad_vend')} SET AVISAR_SOLICITACAO_APROVACAO = 'S' WHERE CODIGO = 4`);

  // Orçamentos em aberto da Carla (vendedor 2) na empresa 1, ainda sem status
  const orcamentos = await u.sql(`SELECT CODIGO FROM ${T('principal', 'cad_orca')}
    WHERE SITUACAO = 'EA' AND TIPO IN ('1', '2') AND FILIAL = 1 AND VENDEDOR = 2 AND STATUS = 0 ORDER BY CODIGO DESC LIMIT 2`);
  if (orcamentos.length < 2) { ctx.avisos.push('Solicitação de aprovação: faltam orçamentos em aberto da Carla sem status.'); return; }
  const [aguardando, cancelado] = orcamentos.map((o) => o.CODIGO);

  await u.api('POST', `/pedidos_venda/${aguardando}/solicitar_aprovacao`, { descricao: 'Cliente pediu 12% de desconto para fechar à vista.' });
  await u.api('POST', `/pedidos_venda/${cancelado}/solicitar_aprovacao`, { descricao: 'Prazo de 90 dias no boleto.' });
  await u.api('DELETE', `/pedidos_venda/${cancelado}/solicitar_aprovacao`, { motivo: 'Cliente aceitou o prazo de 60 dias.' });
  ctx.contagem.solicitacoes_aprovacao = 1;
}

module.exports = { gerar };

if (require.main === module) {
  u.prepararApi().then(() => gerar()).then(() => u.fechar()).then(() => console.log('Solicitações de aprovação da demonstração gravadas.'))
    .catch(async (e) => { console.error(e); await u.fechar(); process.exit(1); });
}
