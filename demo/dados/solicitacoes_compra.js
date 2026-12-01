// Solicitações de compra (Compras > Solicitações de compra): solicitações fictícias em todas as situações para os prints
// e os testes — aguardando (várias empresas e solicitantes, uma com a data esperada vencida, duas do mesmo produto),
// atendida à mão, rejeitada com motivo, uma automática (origem do faturamento do desktop) e duas que entram numa cotação
// aberta (exclusão bloqueada: o caminho é rejeitar). Dá a permissão 343 (menos .07) à colaboradora 2 (Carla).
// Gravado pela API (POST /solicitacoes_compra, /situacao e /cotacoes_compra), para o histórico e o sino terem os
// registros reais. Reexecutável: apaga as anteriores marcadas pela observação e a cotação marcada.
const u = require('./util');

const OBS = {
  obra: 'Obra Residencial Bela Vista - bloco B, 2ª etapa',
  loja: 'Reposição da loja: gôndola de ferragens vazia',
  manutencao: 'Manutenção do galpão: troca das calhas',
  cliente: 'Pedido do cliente Construtora Horizonte (entrega em 20 dias)',
  vitrine: 'Montagem da vitrine de tintas',
  escritorio: 'Material de escritório do setor de compras',
};
const MARCA_COTACAO = 'Cotação das solicitações da obra Bela Vista';
const PERMISSOES_CARLA = ['343.01', '343.02', '343.03', '343.04', '343.05', '343.06'];

async function apagarAnteriores() {
  const T = u.T;
  const cot = (await u.sql(`SELECT CODIGO c FROM ${T('principal', 'cad_cota')} WHERE OBSERVACOES = ?`, [MARCA_COTACAO])).map((l) => l.c);
  if (cot.length) {
    // Orçamentos gerados pela cotação nos testes (Gerar orçamentos marca as solicitações como atendidas)
    const orc = (await u.sql(`SELECT ORCAMENTO o FROM ${T('principal', 'for_cota')} WHERE COTACAO IN (?) AND ORCAMENTO > 0`, [cot])).map((l) => l.o);
    if (orc.length) {
      for (const t of ['pro_comp', 'par_comp', 'ser_comp']) await u.sql(`DELETE FROM ${T('principal', t)} WHERE ORDEM IN (?)`, [orc]);
      await u.sql(`DELETE FROM ${T('principal', 'cad_comp')} WHERE CODIGO IN (?)`, [orc]);
    }
    for (const t of ['cotacao_fornecedor_resposta', 'cotacao_resposta_item', 'cotacao_complemento', 'valor_cota', 'for_cota', 'pro_cota', 'ser_cota']) {
      await u.sql(`DELETE FROM ${T('principal', t)} WHERE COTACAO IN (?)`, [cot]);
    }
    await u.sql(`DELETE FROM ${T('principal', 'cad_cota')} WHERE CODIGO IN (?)`, [cot]);
  }
  await u.sql(`DELETE FROM ${T('principal', 'solic_compra')} WHERE CAST(CONVERT(OBSERVACAO USING latin1) AS CHAR) IN (?)`, [Object.values(OBS)]);
}

const criar = async (filial, solicitante, itens) => {
  const r = await u.api('POST', '/solicitacoes_compra/', { filial, solicitante, itens });
  return r.codigos;
};
const situacao = (codigos, s, motivo) => u.api('POST', '/solicitacoes_compra/situacao', { codigos, situacao: s, motivo });

async function gerar(ctx) {
  const T = u.T;
  await apagarAnteriores();
  for (const p of PERMISSOES_CARLA) await u.sql(`INSERT IGNORE INTO ${T('principal', 'permissoes')} (VENDEDOR, OPCOES) VALUES (2, ?)`, [p]);
  let qtd = 0;

  // Aguardando: obra (Rafael, 3) com três produtos de uma vez
  const obra = await criar(1, 3, [
    { produto: 1, quantidade: 120, data_expec_receb: u.dia(10), observacao: OBS.obra },
    { produto: 2, quantidade: 35, data_expec_receb: u.dia(10), observacao: OBS.obra },
    { produto: 9, quantidade: 60, data_expec_receb: u.dia(12), observacao: OBS.obra },
  ]);
  qtd += obra.length;
  // Aguardando: loja (Carla, 2), mesmo produto 1 de outra pessoa (aviso de repetida) e data esperada que vai vencer
  const loja = await criar(1, 2, [
    { produto: 12, quantidade: 8, data_expec_receb: u.dia(3), observacao: OBS.loja },
    { produto: 20, quantidade: 15, observacao: OBS.loja },
  ]);
  qtd += loja.length;
  // Data esperada já vencida (gravada direto: a API só aceita data a partir de hoje) e solicitação de 20 dias atrás
  await u.sql(`UPDATE ${T('principal', 'solic_compra')} SET DATA = ?, DATA_EXPEC_RECEB = ? WHERE CODIGO = ?`, [u.dia(-20), u.dia(-5), loja[0]]);
  // Empresa 2
  const filial2 = await criar(2, 4, [{ produto: 14, quantidade: 4, data_expec_receb: u.dia(7), observacao: OBS.manutencao }]);
  qtd += filial2.length;
  // Atendida à mão e rejeitada com motivo
  const cliente = await criar(1, 5, [
    { produto: 16, quantidade: 200, data_expec_receb: u.dia(20), observacao: OBS.cliente },
    { produto: 17, quantidade: 50, data_expec_receb: u.dia(20), observacao: OBS.cliente },
  ]);
  qtd += cliente.length;
  await situacao([cliente[0]], 'A');
  const vitrine = await criar(1, 3, [{ produto: 15, quantidade: 12, observacao: OBS.vitrine }]);
  qtd += vitrine.length;
  await situacao(vitrine, 'R', 'A vitrine foi adiada para o próximo trimestre; peça de novo em janeiro.');
  // Automática (gerada pelo faturamento do desktop quando o estoque fica abaixo do mínimo)
  const auto = await criar(1, 4, [{ produto: 11, quantidade: 30, observacao: OBS.escritorio }]);
  await u.sql(`UPDATE ${T('principal', 'solic_compra')} SET GERACAO = 'A' WHERE CODIGO IN (?)`, [auto]);
  qtd += auto.length;

  // Duas da obra entram numa cotação aberta (bloqueia exclusão e "voltar para aguardando")
  const forn = (await u.sql(`SELECT CODIGO c FROM ${T('publico', 'cad_forn')} WHERE COALESCE(ATIVO, 'S') <> 'N' ORDER BY CODIGO LIMIT 2`)).map((l) => ({ fornecedor: l.c }));
  const setor = (await u.sql(`SELECT CODIGO c FROM ${T('principal', 'setores')} WHERE FILIAL = 1 ORDER BY CODIGO LIMIT 1`))[0];
  const cot = await u.api('POST', '/cotacoes_compra/', {
    filial: 1, comprador: 2, setor: setor ? setor.c : 0, centro_custo: 0, prazo_resposta: `${u.dia(4)} 17:00`, mensagem_fornecedor: '', observacoes: MARCA_COTACAO,
    itens: [{ produto: 1, quantidade: 120, solicitacao: obra[0] }, { produto: 2, quantidade: 35, solicitacao: obra[1] }],
    fornecedores: forn,
  }, { tolerar: true });

  if (ctx && ctx.contagem) ctx.contagem['Solicitações de compra'] = qtd;
  return { qtd, cotacao: u.idDe(cot) };
}

module.exports = { gerar };

// node demo/dados/solicitacoes_compra.js   (com a API demo no ar; DEMO_API=http://localhost:PORTA para outra porta)
if (require.main === module) {
  (async () => {
    await u.prepararApi();
    const r = await gerar();
    console.log(`solicitacoes_compra: ${r.qtd} solicitações geradas; cotação ${r.cotacao || '(falhou)'}`);
    if (u.falhas.length) u.falhas.forEach((f) => console.log('  ! ' + f));
  })().then(() => u.fechar()).catch((e) => { console.error(e); process.exit(1); });
}
