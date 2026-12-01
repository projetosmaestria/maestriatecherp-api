// Caixa/balcão (Resumo e Movimento de caixa): contas do tipo caixa liberadas aos colaboradores (conta_vendedor) e
// sessões em todas as situações, criadas pela própria API demo (abrir, fundo de troco, baixas de títulos do demo com o
// caixa aberto, sangria, transferência entre caixas, fechar, encerrar, estornar o encerramento e estornar uma baixa),
// para o histórico e os saldos serem reais. Datas ajustadas por SQL para os dias anteriores. Inclui os casos de
// exclusão: sessão vazia (pode excluir) e sessões com lançamentos e com nota fiscal (bloqueadas, 409).
// Reexecutável: desfaz o que gerou antes (títulos baixados no caixa voltam a ficar em aberto).
const u = require('./util');

const T = u.T;
const CONTAS = { loja: 1, entregas: 2, cofre: 3, bb: 4, sicredi: 5 };
const DEMONSTRACAO = 1;
const JULIANA = 4;
// Juliana opera o caixa das entregas sem supervisor: consulta o resumo (só os caixas dela), abre/fecha, vê saldos,
// baixa e estorna recebimentos; não transfere nem encerra (prints de "Acesso Negado")
// 102.24: as baixas de exemplo dela são em dias anteriores (alterar a data da baixa); 102.39: ela baixa títulos de
// vendedores de outro departamento (os títulos de balcão do demo são do supervisor e da Carla)
const PERMISSOES_JULIANA = ['155.01', '156.01', '156.02', '156.03', '102.01', '102.08', '102.09', '102.14', '102.24', '102.39'];
const HISTORICOS_DEMO = ['PIX Transferência do caixa%', 'Transferência do caixa%', 'Saída - Transferência da Conta%', 'Encerramento do caixa%', '%referente a Reabertura do Caixa%'];

async function limpar() {
  const pagos = await u.sql(`SELECT CODIGO FROM ${T('financeiro', 'ct_receb')} WHERE COD_CAIXA > 0
    UNION ALL SELECT -CODIGO FROM ${T('financeiro', 'ct_pagar')} WHERE COD_CAIXA > 0`);
  const receber = pagos.filter((p) => p.CODIGO > 0).map((p) => p.CODIGO);
  const pagar = pagos.filter((p) => p.CODIGO < 0).map((p) => -p.CODIGO);
  const doDemo = HISTORICOS_DEMO.map(() => 'HISTORICO LIKE ?').join(' OR ');
  const lancs = (await u.sql(`SELECT CODIGO FROM ${T('financeiro', 'mv_conta')} WHERE ${doDemo}`, HISTORICOS_DEMO)).map((l) => l.CODIGO);
  if (lancs.length) {
    await u.sql(`DELETE FROM ${T('financeiro', 'contas_mvtos')} WHERE MVTO_CONTA IN (?)`, [lancs]);
    await u.sql(`DELETE FROM ${T('financeiro', 'mv_conta')} WHERE CODIGO IN (?)`, [lancs]);
  }
  if (receber.length) await u.sql(`UPDATE ${T('financeiro', 'ct_receb')} SET VALOR_PAGO = 0, DATA_PGTO = '0000-00-00', COD_CAIXA = 0 WHERE CODIGO IN (?)`, [receber]);
  if (pagar.length) await u.sql(`UPDATE ${T('financeiro', 'ct_pagar')} SET VALOR_PAGO = 0, DATA_PGTO = '0000-00-00', COD_CAIXA = 0 WHERE CODIGO IN (?)`, [pagar]);
  await u.sql(`DELETE FROM ${T('financeiro', 'caixas_mvtos')}`);
  await u.sql(`DELETE FROM ${T('financeiro', 'mv_caixa')}`);
  await u.sql(`DELETE FROM ${T('financeiro', 'mov_caixa')}`);
  await u.sql(`UPDATE ${T('principal', 'cad_nf')} SET COD_CAIXA = 0 WHERE COD_CAIXA > 0`);
  await u.sql(`UPDATE ${T('financeiro', 'ct_mvto')} c SET
      SALDO_SISTEMA = (SELECT COALESCE(SUM(IF(m.CREDITO_DEBITO = 'C', m.VALOR, -m.VALOR)), 0) FROM ${T('financeiro', 'mv_conta')} m WHERE m.CONTA = c.CODIGO),
      SALDO_CONCILIADO = (SELECT COALESCE(SUM(IF(m.CREDITO_DEBITO = 'C', m.VALOR, -m.VALOR)), 0) FROM ${T('financeiro', 'mv_conta')} m WHERE m.CONTA = c.CODIGO AND m.CONCILIADO = 'S')`);
}

/** Chamada à API como um colaborador (o util.api usa sempre o supervisor). */
async function apiComo(usuario, metodo, rota, corpo) {
  const { gerar, tokenAplicacao } = require('../token');
  const r = await fetch(u.API + rota, {
    method: metodo,
    headers: { 'Content-Type': 'application/json', 'token-api-sax': await tokenAplicacao(), 'x-access-token': gerar(usuario) },
    body: corpo === undefined ? undefined : JSON.stringify(corpo),
  });
  const texto = await r.text();
  let json; try { json = JSON.parse(texto); } catch { json = texto; }
  if (!r.ok) throw new Error(`${metodo} ${rota} (usuário ${usuario}) -> ${r.status}: ${String(typeof json === 'string' ? json : JSON.stringify(json)).slice(0, 300)}`);
  return json;
}

async function gerar(ctx) {
  await limpar();

  // Contas liberadas a cada colaborador (Colaboradores > Contas do colaborador): caixas e contas bancárias
  const liberar = [
    [DEMONSTRACAO, CONTAS.loja, 'S'], [DEMONSTRACAO, CONTAS.entregas, 'N'], [DEMONSTRACAO, CONTAS.cofre, 'N'], [DEMONSTRACAO, CONTAS.bb, 'N'], [DEMONSTRACAO, CONTAS.sicredi, 'N'],
    [JULIANA, CONTAS.entregas, 'S'], [JULIANA, CONTAS.bb, 'N'],
    [2, CONTAS.loja, 'S'],
  ];
  for (const [vendedor, conta, padrao] of liberar) {
    await u.sql(`INSERT INTO ${T('financeiro', 'conta_vendedor')} (VENDEDOR, CONTA, PADRAO) VALUES (?, ?, ?) ON DUPLICATE KEY UPDATE PADRAO = VALUES(PADRAO)`, [vendedor, conta, padrao]);
  }
  const catalogo = new Set((await u.sql(`SELECT ITEM_IDX FROM ${T('principal', 'permissoes_funcoes')}`)).map((l) => l.ITEM_IDX));
  for (const p of PERMISSOES_JULIANA.filter((x) => catalogo.has(x))) {
    const [ja] = await u.sql(`SELECT CODIGO FROM ${T('principal', 'permissoes')} WHERE VENDEDOR = ? AND OPCOES = ?`, [JULIANA, p]);
    if (!ja) await u.sql(`INSERT INTO ${T('principal', 'permissoes')} (VENDEDOR, OPCOES) VALUES (?, ?)`, [JULIANA, p]);
  }

  // Títulos em aberto de valor de balcão (os mesmos a cada execução: ordem por código)
  const receber = (await u.sql(`SELECT CODIGO, VALOR FROM ${T('financeiro', 'ct_receb')}
      WHERE IFNULL(VALOR_PAGO, 0) = 0 AND DATA_PGTO <= '1900-01-01' AND IFNULL(AGRUP_DESTINO, 0) = 0 AND VALOR BETWEEN 40 AND 1600 AND FILIAL = 1
        AND CODIGO NOT IN (SELECT CT_RECEB FROM ${T('financeiro', 'contas_cartoes')})
      ORDER BY CODIGO LIMIT 24`)).map((t) => t.CODIGO);
  const pagar = (await u.sql(`SELECT CODIGO FROM ${T('financeiro', 'ct_pagar')}
      WHERE IFNULL(VALOR_PAGO, 0) = 0 AND DATA_PGTO <= '1900-01-01' AND IFNULL(AGRUP_DESTINO, 0) = 0 AND LIBERADO_PAGAMENTO = 'S' AND VALOR BETWEEN 20 AND 1200 AND FILIAL = 1
      ORDER BY CODIGO LIMIT 3`)).map((t) => t.CODIGO);
  if (receber.length < 16) ctx.avisos.push(`Caixa/balcão: só ${receber.length} títulos a receber em aberto para as baixas de exemplo`);
  const proximoReceber = () => receber.shift();
  const [plano] = await u.sql(`SELECT CODIGO FROM ${T('principal', 'plano_financeiro')} WHERE TIPO = 'O' AND ATIVO = 'S' ORDER BY (NOME LIKE '%ransfer%') DESC, CODIGO LIMIT 1`);
  await u.sql(`UPDATE ${T('principal', 'parametros')} SET TRANSFERENCIAS = ?`, [plano.CODIGO]);

  const sessoes = [];
  const abrir = async (usuario, caixa, dia) => {
    const r = await apiComo(usuario, 'POST', '/caixa_balcao/abrir', { caixa, data: u.dia(dia) });
    const s = { id: Number(r.sessao.id), usuario, dia };
    sessoes.push(s);
    return s;
  };
  const baixar = (usuario, dia, titulos, extra = {}) => apiComo(usuario, 'POST', '/baixa_titulos', { tipo: 'R', titulos, data: u.dia(dia), ...extra });
  const transferir = (usuario, s, corpo) => apiComo(usuario, 'POST', `/caixa_balcao/${s.id}/transferencias`, { data: u.dia(s.dia), plano: plano.CODIGO, ...corpo });
  const fechar = (usuario, s) => apiComo(usuario, 'POST', `/caixa_balcao/${s.id}/fechar`);

  // A baixa em Pix exige a conta com "Movimenta Pix" (baixa_especies.js marca as contas Pix depois desta etapa)
  const [planoPix] = await u.sql(`SELECT CODIGO FROM ${T('principal', 'plano_financeiro')} WHERE TIPO = 'O' AND ATIVO = 'S' AND CODIGO IN (SELECT CENTRO_CUSTO FROM ${T('financeiro', 'ct_receb')}) ORDER BY CODIGO LIMIT 1`);
  await u.sql(`UPDATE ${T('financeiro', 'ct_mvto')} SET PIX = 'S', ID_PLANOFINANCEIRO_PIX = ?, ID_CENTROCUSTO_PIX = 1 WHERE CODIGO = ?`, [(planoPix || plano).CODIGO, CONTAS.bb]);
  // 1. Seis dias atrás, caixa da loja: fundo de troco, vendas em dinheiro e Pix, um pagamento, sangria; fechado e encerrado
  const s1 = await abrir(DEMONSTRACAO, CONTAS.loja, -6);
  await transferir(DEMONSTRACAO, s1, { tipo: 'conta_para_caixa', conta: CONTAS.sicredi, valor: 200, historico: 'Fundo de troco do dia' });
  await baixar(DEMONSTRACAO, -6, [proximoReceber(), proximoReceber(), proximoReceber()]);
  await baixar(DEMONSTRACAO, -6, [proximoReceber()], { especie: 'X', conta_pix: CONTAS.bb });
  if (pagar[0]) await apiComo(DEMONSTRACAO, 'POST', '/baixa_titulos', { tipo: 'P', titulos: [pagar[0]], data: u.dia(-6), historico: 'Pago no balcão' });
  await transferir(DEMONSTRACAO, s1, { tipo: 'caixa_para_conta', conta: CONTAS.bb, valor: 300, historico: 'Sangria para depósito' });
  await fechar(DEMONSTRACAO, s1);
  await apiComo(DEMONSTRACAO, 'POST', `/caixa_balcao/${s1.id}/encerrar`, { conta: CONTAS.bb, plano: plano.CODIGO, data: u.dia(-5), historico: ' Depósito do fechamento' });

  // 2. Quatro dias atrás, caixa da loja: vendas; encerrado e o encerramento estornado (fica fechado, com dinheiro a encerrar)
  const s2 = await abrir(DEMONSTRACAO, CONTAS.loja, -4);
  await baixar(DEMONSTRACAO, -4, [proximoReceber(), proximoReceber()]);
  await baixar(DEMONSTRACAO, -4, [proximoReceber()], { especie: 'X', conta_pix: CONTAS.bb });
  await fechar(DEMONSTRACAO, s2);
  await apiComo(DEMONSTRACAO, 'POST', `/caixa_balcao/${s2.id}/encerrar`, { conta: CONTAS.bb, plano: plano.CODIGO, data: u.dia(-3) });
  await apiComo(DEMONSTRACAO, 'POST', `/caixa_balcao/${s2.id}/estornar_encerramento`, { data: u.dia(-3) });

  // 3. Três dias atrás, caixa das entregas (Juliana): recebimentos e uma baixa estornada; fechado
  const s3 = await abrir(JULIANA, CONTAS.entregas, -3);
  const estornado = proximoReceber();
  await baixar(JULIANA, -3, [proximoReceber(), estornado]);
  await apiComo(JULIANA, 'POST', '/baixa_titulos/estorno', { tipo: 'R', codigo: estornado });
  await fechar(JULIANA, s3);

  // 4. Dois dias atrás, cofre: aberto e fechado sem movimento (pode ser excluído)
  const s4 = await abrir(DEMONSTRACAO, CONTAS.cofre, -2);
  await fechar(DEMONSTRACAO, s4);

  // 5. Ontem, caixa das entregas (Juliana): um recebimento e a nota do balcão ligada ao caixa (exclusão bloqueada)
  const s5 = await abrir(JULIANA, CONTAS.entregas, -1);
  await baixar(JULIANA, -1, [proximoReceber()]);
  await fechar(JULIANA, s5);
  const [nota] = await u.sql(`SELECT n.CODIGO FROM ${T('principal', 'cad_nf')} n JOIN ${T('principal', 'transacoes')} t ON t.FILIAL = n.FILIAL AND t.CODIGO = n.TRANSACAO
      WHERE n.FILIAL = 1 AND t.ENT_SAI = 'S' AND n.CLI_FOR = 'C' AND n.TOTAL_NF BETWEEN 50 AND 3000 ORDER BY n.CODIGO DESC LIMIT 1`);
  if (nota) await u.sql(`UPDATE ${T('principal', 'cad_nf')} SET COD_CAIXA = ? WHERE CODIGO = ?`, [s5.id, nota.CODIGO]);

  // 6 e 7. Hoje: caixa da loja (Demonstração) e caixa das entregas (Juliana) abertos, com transferência entre eles
  const s6 = await abrir(DEMONSTRACAO, CONTAS.loja, 0);
  await transferir(DEMONSTRACAO, s6, { tipo: 'conta_para_caixa', conta: CONTAS.sicredi, valor: 150, historico: 'Fundo de troco do dia' });
  await baixar(DEMONSTRACAO, 0, [proximoReceber(), proximoReceber()]);
  await baixar(DEMONSTRACAO, 0, [proximoReceber()], { especie: 'X', conta_pix: CONTAS.bb });
  const s7 = await abrir(JULIANA, CONTAS.entregas, 0);
  await baixar(JULIANA, 0, [proximoReceber()]);
  await transferir(DEMONSTRACAO, s6, { tipo: 'caixa_para_caixa', destino: s7.id, valor: 50, historico: 'Troco para as entregas' });

  // Datas e horas dos dias anteriores (a API grava a hora de agora no fechamento e no encerramento)
  const horas = { [s1.id]: ['07:58:12', '18:41:05', '08:15:40'], [s2.id]: ['08:02:31', '18:22:47', null], [s3.id]: ['08:30:00', '17:55:19', null], [s4.id]: ['09:10:00', '09:12:30', null], [s5.id]: ['08:27:44', '18:05:02', null] };
  for (const s of [s1, s2, s3, s4, s5]) {
    const [ha, hf, he] = horas[s.id];
    await u.sql(`UPDATE ${T('financeiro', 'mov_caixa')} SET DT_ABERTURA = ?, HR_ABERTURA = ?, DT_FECHAMENTO = ?, HR_FECHAMENTO = ?
        ${he ? ', DT_ENCERRAMENTO = ?, HR_ENCERRAMENTO = ?' : ''} WHERE CODIGO = ?`,
    [u.dia(s.dia), ha, u.dia(s.dia), hf, ...(he ? [u.dia(s.dia + 1), he] : []), s.id]);
  }
  ctx.contagem.caixa_balcao_sessoes = sessoes.length;
}

module.exports = { gerar, limpar };
