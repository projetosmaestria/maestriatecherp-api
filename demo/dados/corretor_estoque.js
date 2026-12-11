// Compras / Estoque > Corretor de estoque (tela nova; API /corretor_estoque, gravação pela rotina única de estoque):
// - um balanço encerrado no Depósito (2), grupo Cimento e argamassa, com a contagem digitada de 5 produtos
//   (gravado direto, como o desktop grava: a tela de balanço ainda não está no SAX Web);
// - pela API (o histórico de alterações e o log de estoque ficam reais):
//   uma correção "Considerar o estoque atual" na Loja (cimento e argamassa), uma "Considerar a movimentação" no
//   Mostruário, uma pelo balanço do Depósito e uma sem diferenças;
// - a colaboradora Carla (2) só com a permissão de consultar (379.01), para os prints do "Acesso negado".
// Reexecutável: as correções só são lançadas quando ainda não há corretor com a observação "Demonstração".
//   node demo/dados/corretor_estoque.js
const u = require('./util');

async function gerar(ctx = { contagem: {}, avisos: [] }) {
  const T = u.T;
  await u.sql(`INSERT IGNORE INTO ${T('principal', 'permissoes')} (VENDEDOR, OPCOES) VALUES (2, '379.01')`);

  const contar = async () => {
    const [total] = await u.sql(`SELECT COUNT(*) qtd FROM ${T('principal', 'corretor_estoque')}`);
    if (ctx.contagem) ctx.contagem['correções de estoque'] = Number(total.qtd);
  };
  const [ja] = await u.sql(`SELECT COUNT(*) qtd FROM ${T('principal', 'corretor_estoque')} WHERE OBSERVACAO LIKE 'Demonstração%'`);
  if (Number(ja.qtd)) return contar();

  // 1. Balanço encerrado no Depósito (há 20 dias), grupo 1, com a contagem de 5 produtos
  const [bal] = await u.sql(`SELECT CODIGO FROM ${T('principal', 'balancos')} WHERE SETOR = 2 AND SITUACAO = 'E' LIMIT 1`);
  if (!bal) {
    const r = await u.sql(`INSERT INTO ${T('principal', 'balancos')} (DATA_ABERT, HORA_ABERT, DATA_ENCER, HORA_ENCER, GRUPO, SETOR, SITUACAO)
      VALUES (CURDATE() - INTERVAL 21 DAY, '08:00:00', CURDATE() - INTERVAL 20 DAY, '17:30:00', 1, 2, 'E')`);
    const contagem = { 1: 220, 3: 340, 5: 215, 231: 36, 233: 42 };
    const produtos = await u.sql(`SELECT ps.PRODUTO, ps.ESTOQUE FROM ${T('principal', 'prod_setor')} ps WHERE ps.SETOR = 2 AND ps.PRODUTO IN (?)`, [Object.keys(contagem).map(Number)]);
    for (const p of produtos) {
      await u.sql(`INSERT IGNORE INTO ${T('principal', 'itens_balanco')} (BALANCO, PRODUTO, SETOR, ESTOQUE, DIGIT, REDIGIT) VALUES (?, ?, 2, ?, ?, ?)`,
        [r.insertId, p.PRODUTO, p.ESTOQUE, contagem[p.PRODUTO], contagem[p.PRODUTO]]);
    }
  }

  const efetuar = async (corpo, observacao) => {
    const previa = await u.api('POST', '/corretor_estoque/previa', corpo, { tolerar: true });
    if (!previa) return null;
    return u.api('POST', '/corretor_estoque', { ...corpo, observacao, conferencia: previa.conferencia }, { tolerar: true });
  };
  // 2. Loja: estoque atual vale (o movimento é alinhado ao saldo) — cimento, argamassa e cal
  await efetuar({ tipo: 'E', setor: 1, produtos: [1, 3, 5] }, 'Demonstração: inventário da loja conferido, alinhar a movimentação');
  // 3. Mostruário: a movimentação vale (o saldo passa a ser o do movimento)
  await efetuar({ tipo: 'M', setor: 3, grupo: 1 }, 'Demonstração: saldo do mostruário divergente do movimento');
  // 4. Depósito: pelo último balanço encerrado
  await efetuar({ tipo: 'B', setor: 2 }, 'Demonstração: acerto pelo balanço do depósito');
  // 5. Loja de novo, mesmos produtos: já sem diferenças
  await efetuar({ tipo: 'E', setor: 1, produtos: [1, 3, 5] }, 'Demonstração: conferência depois da correção');

  await contar();
}

if (require.main === module) {
  (async () => {
    await u.prepararApi();
    const ctx = { contagem: {}, avisos: [] };
    await gerar(ctx);
    console.log(`Corretor de estoque: ${ctx.contagem['correções de estoque'] || 0} correção(ões) no demo.`);
    [...ctx.avisos, ...u.falhas].forEach((f) => console.log('  ! ' + f));
  })().then(() => u.fechar()).catch(async (e) => { console.error(e); await u.fechar(); process.exit(1); });
}

module.exports = { gerar };
