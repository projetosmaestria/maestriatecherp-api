// ProJuris (sistema jurídico): integração da empresa 1 ligada ao simulador (demo/projuris_simulado.js, porta 3098 — o
// cliente só tem produção, nada sai da máquina), códigos do ProJuris em dois tipos de recebimento e suas contas, em três
// planos financeiros e três colaboradores; sincronização pela API (unidades → centros de custo/projetos/atividades,
// clientes fictícios e títulos). De propósito ficam:
//   - títulos com erro: as receitas com pagamento por transferência (sem tipo de recebimento ligado);
//   - uma baixa enviada ao ProJuris e uma baixa parcial aguardando na fila (o demo não roda a fila sozinho);
//   - diferenças na conferência: vencimento alterado no ProJuris e um título excluído de lá.
// Sozinho: node demo/dados/projuris.js [--limpar]   (com a API demo e o simulador no ar: demo/subir.sh)
const u = require('./util');

const SIM = `http://127.0.0.1:${process.env.PORTA_PROJURIS || 3098}`;
const sim = (rota, corpo) => fetch(SIM + rota, { method: corpo ? 'POST' : 'GET', headers: { 'Content-Type': 'application/json' }, body: corpo ? JSON.stringify(corpo) : undefined })
  .then((r) => r.json());
const esperar = (ms) => new Promise((r) => setTimeout(r, ms));

async function limpar() {
  const T = u.T;
  await u.sql(`DELETE FROM ${T('principal', 'pendencias_integracao')} WHERE API = 'PROJURIS'`);
  const importados = await u.sql(`SELECT CONTA_RECEBER_ID c FROM ${T('financeiro', 'ct_receb_projuris')}`);
  await u.sql(`DELETE FROM ${T('financeiro', 'ct_receb_projuris')}`);
  if (importados.length) {
    await u.sql(`DELETE FROM ${T('financeiro', 'ct_receb')} WHERE CODIGO IN (${importados.map((x) => Number(x.c)).join(',')}) AND IFNULL(VALOR_PAGO, 0) = 0
      AND CAST(HISTORICO AS CHAR) LIKE 'Importado do ProJuris%'`);
  }
  for (const t of ['projuris_titulo_erro', 'projuris_diferenca']) if (await u.existeTabela('financeiro', t)) await u.sql(`DELETE FROM ${T('financeiro', t)}`);
  if (await u.existeTabela('principal', 'projuris_sincronizacao')) await u.sql(`DELETE FROM ${T('principal', 'projuris_sincronizacao')}`);
  await u.sql(`DELETE FROM ${T('principal', 'integracao_projuris')}`);
  await u.sql(`UPDATE ${T('financeiro', 'tip_rece')} SET PROJURIS_ID = NULL`);
  await u.sql(`UPDATE ${T('financeiro', 'ct_mvto')} SET PROJURIS_ID = NULL`);
  await u.sql(`UPDATE ${T('principal', 'plano_financeiro')} SET PROJURIS_ID = NULL`);
  await u.sql(`UPDATE ${T('publico', 'cad_vend')} SET PROJURIS_ID = NULL`);
}

async function gerar(ctx) {
  const T = u.T;
  if (!(await u.existeTabela('financeiro', 'projuris_titulo_erro'))) {
    const aviso = 'ProJuris: rode antes o scripts_banco/script_projuris.sql no demo';
    if (ctx && ctx.avisos) ctx.avisos.push(aviso); else console.warn(aviso);
    return 0;
  }
  const [existe] = await u.sql(`SELECT COUNT(*) qtd FROM ${T('principal', 'integracao_projuris')}`);
  if (existe.qtd > 0) {
    const aviso = 'ProJuris: a integração já existe no banco demo; use --limpar para gerar de novo';
    if (ctx && ctx.avisos) ctx.avisos.push(aviso); else console.warn(aviso);
    return 0;
  }
  try { await sim('/_simulador/reiniciar', {}); } catch (e) {
    const aviso = `ProJuris: simulador fora do ar em ${SIM} (rode demo/subir.sh)`;
    if (ctx && ctx.avisos) ctx.avisos.push(aviso); else console.warn(aviso);
    return 0;
  }
  if (!ctx || !ctx.avisos) await u.prepararApi();

  // Códigos do ProJuris nos cadastros (tipo de pagamento + conta; planos; responsáveis)
  const tipos = await u.sql(`SELECT tr.CODIGO codigo, tr.CONTA conta FROM ${T('financeiro', 'tip_rece')} tr JOIN ${T('financeiro', 'ct_mvto')} cm ON cm.CODIGO = tr.CONTA
    WHERE tr.FILIAL = 1 AND IFNULL(tr.ATIVO, 'S') = 'S' AND cm.FILIAL = 1 ORDER BY tr.CODIGO`);
  const boleto = tipos[0];
  const pix = tipos.find((x) => x.conta !== (boleto && boleto.conta));
  if (!boleto || !pix) { console.warn('ProJuris: o demo precisa de dois tipos de recebimento da empresa 1 com contas diferentes'); return 0; }
  await u.sql(`UPDATE ${T('financeiro', 'tip_rece')} SET PROJURIS_ID = 'BOLETO' WHERE CODIGO = ?`, [boleto.codigo]);
  await u.sql(`UPDATE ${T('financeiro', 'tip_rece')} SET PROJURIS_ID = 'PIX' WHERE CODIGO = ?`, [pix.codigo]);
  await u.sql(`UPDATE ${T('financeiro', 'ct_mvto')} SET PROJURIS_ID = '71' WHERE CODIGO = ?`, [boleto.conta]);
  await u.sql(`UPDATE ${T('financeiro', 'ct_mvto')} SET PROJURIS_ID = '72' WHERE CODIGO = ?`, [pix.conta]);
  const planos = await u.sql(`SELECT CODIGO codigo FROM ${T('principal', 'plano_financeiro')} WHERE IFNULL(ATIVO, 'S') = 'S' ORDER BY CODIGO DESC LIMIT 3`);
  for (const [i, p] of planos.entries()) await u.sql(`UPDATE ${T('principal', 'plano_financeiro')} SET PROJURIS_ID = ? WHERE CODIGO = ?`, [String(81 + i), p.codigo]);
  const vendedores = await u.sql(`SELECT CODIGO codigo FROM ${T('publico', 'cad_vend')} WHERE ATIVO = 'S' ORDER BY CODIGO LIMIT 3`);
  for (const [i, v] of vendedores.entries()) await u.sql(`UPDATE ${T('publico', 'cad_vend')} SET PROJURIS_ID = ? WHERE CODIGO = ?`, [String(91 + i), v.codigo]);

  // Integração da empresa 1 (acesso fictício aceito só pelo simulador); a 2ª gravação deixa uma alteração no histórico
  const simulador = require('../projuris_simulado');
  await u.api('PUT', '/empresa/1/integracao_projuris', { ativo: 'N', automatica: 'N', client_id: simulador.CLIENT_ID, client_secret: simulador.CLIENT_SECRET, usuario: simulador.USUARIO, senha: simulador.SENHA });
  await u.api('PUT', '/empresa/1/integracao_projuris', { ativo: 'S' });

  // Sincronização (segundo plano): espera terminar
  await u.api('POST', '/empresa/1/integracao_projuris/sincronizar', { tipos: ['UNIDADES', 'CLIENTES', 'TITULOS'] });
  for (let i = 0; i < 60; i += 1) {
    await esperar(1000);
    const c = await u.api('GET', '/empresa/1/integracao_projuris');
    if (c.rotinas && c.rotinas.titulos && ['O', 'F'].includes(c.rotinas.titulos.situacao)) break;
  }

  // Baixas pela web: uma enviada ao ProJuris (pela tela de pendências) e uma parcial que fica na fila
  const ligados = await u.sql(`SELECT p.CONTA_RECEBER_ID codigo, cr.VALOR valor FROM ${T('financeiro', 'ct_receb_projuris')} p
    JOIN ${T('financeiro', 'ct_receb')} cr ON cr.CODIGO = p.CONTA_RECEBER_ID WHERE IFNULL(cr.VALOR_PAGO, 0) = 0 ORDER BY p.PROJURIS_ID, p.PARCELA_PROJURIS_ID`);
  const hoje = u.dia(0);
  const [enviar, parcial] = ligados;
  if (enviar) {
    const ok = await u.api('POST', '/baixa_titulos', { tipo: 'R', data: hoje, titulos: [{ codigo: enviar.codigo }], historico: 'Honorários recebidos (demo ProJuris)', formas: { dinheiro: Number(enviar.valor) } }, { tolerar: true });
    if (ok) {
      const [p] = await u.sql(`SELECT ID id FROM ${T('principal', 'pendencias_integracao')} WHERE API = 'PROJURIS' AND ID_OBJETO = ?`, [enviar.codigo]);
      if (p) await u.api('POST', '/pendencias_integracao/reprocessar', { ids: [p.id] }, { tolerar: true });
    }
  }
  if (parcial) {
    await u.api('POST', '/baixa_titulos', { tipo: 'R', data: hoje, parcial: true, titulos: [{ codigo: parcial.codigo }], historico: 'Pagamento parcial (demo ProJuris)',
      formas: { dinheiro: Math.round(Number(parcial.valor) * 0.4 * 100) / 100 } }, { tolerar: true });
  }

  // Diferenças: vencimento alterado no ProJuris e um título excluído de lá; conferência
  const outros = ligados.slice(2);
  const [alterar] = await u.sql(`SELECT PARCELA_PROJURIS_ID parcela FROM ${T('financeiro', 'ct_receb_projuris')} WHERE CONTA_RECEBER_ID = ?`, [outros[0] ? outros[0].codigo : 0]);
  if (alterar) await sim('/_simulador/alterar_parcela', { codigoPagamento: alterar.parcela, dataVencimento: Date.parse(`${u.dia(45)}T00:00:00Z`) });
  const [remover] = await u.sql(`SELECT p.PROJURIS_ID id FROM ${T('financeiro', 'ct_receb_projuris')} p WHERE p.CONTA_RECEBER_ID = ?`, [outros.length ? outros[outros.length - 1].codigo : 0]);
  if (remover) await sim('/_simulador/remover_receita', { codigo: remover.id });
  await u.api('POST', '/empresa/1/integracao_projuris/sincronizar', { tipos: ['CONFERENCIA'] });
  for (let i = 0; i < 30; i += 1) {
    await esperar(1000);
    const c = await u.api('GET', '/empresa/1/integracao_projuris');
    if (c.rotinas && c.rotinas.conferencia && ['O', 'F'].includes(c.rotinas.conferencia.situacao)) break;
  }

  const [r] = await u.sql(`SELECT (SELECT COUNT(*) FROM ${T('financeiro', 'ct_receb_projuris')}) titulos, (SELECT COUNT(*) FROM ${T('financeiro', 'projuris_titulo_erro')} WHERE SITUACAO = 'P') erros,
    (SELECT COUNT(*) FROM ${T('financeiro', 'projuris_diferenca')} WHERE SITUACAO = 'P') diferencas, (SELECT COUNT(*) FROM ${T('principal', 'pendencias_integracao')} WHERE API = 'PROJURIS') fila`);
  if (ctx && ctx.contagem) ctx.contagem['ProJuris (títulos/erros/diferenças/fila)'] = `${r.titulos}/${r.erros}/${r.diferencas}/${r.fila}`;
  else console.log('ProJuris:', r);
  return Number(r.titulos) || 0;
}

module.exports = { gerar, limpar };

if (require.main === module) {
  (async () => {
    try {
      if (process.argv.includes('--limpar')) { await limpar(); console.log('ProJuris: dados do demo apagados'); }
      await gerar(null);
    } catch (e) { console.error(e); process.exitCode = 1; } finally { await u.fechar(); }
  })();
}
