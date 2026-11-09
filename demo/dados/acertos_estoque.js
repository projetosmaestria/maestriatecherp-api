// Compras / Estoque > Acertos de estoque (tela nova; API /acerto_estoque, gravação pela rotina única de estoque):
// - corrige o acerto com lote gravado pela etapa de Lotes e séries sem o histórico (ace_hist), como o desktop grava;
// - pela API (o histórico de alterações e o log de estoque ficam reais):
//   entrada por sobra no inventário, saída por avaria, bloco de concreto pela unidade padrão de entrada (milheiro) e
//   saída pela de saída (unidade), entrada e saída de produtos que controlam lote, acerto pela grade (três tintas com
//   quantidade, as demais em branco ficam de fora) e um acerto estornado;
// - uma tentativa de saída acima do saldo do lote (a API recusa com 422; nada é gravado);
// - a colaboradora Carla (2) só com a permissão de consultar (049.01).
// Reexecutável: os acertos pela API só são lançados quando ainda não há acerto "Demonstração" gravado pela tela.
//   node demo/dados/acertos_estoque.js
const u = require('./util');

async function produtoPor(descricao) {
  const [p] = await u.sql(`SELECT CODIGO FROM ${u.T('publico', 'cad_prod')} WHERE DESCRICAO = ? ORDER BY CODIGO LIMIT 1`, [descricao]);
  return p ? Number(p.CODIGO) : null;
}

async function loteDe(produto, nome) {
  const [l] = await u.sql(`SELECT CODIGO FROM ${u.T('publico', 'lotes_series')} WHERE PRODUTO = ? AND (LOTE = ? OR SERIE = ?) LIMIT 1`, [produto, nome, nome]);
  return l ? Number(l.CODIGO) : null;
}

async function gerar(ctx = { contagem: {}, avisos: [] }) {
  const T = u.T;
  // 1. Acertos TIPO A sem histórico (gravados direto pela rotina antes da tela existir): grava o histórico
  const semHistorico = await u.sql(`SELECT m.ITEM, m.SETOR, m.ENT_SAI FROM ${T('principal', 'mvto_produtos')} m
    LEFT JOIN ${T('principal', 'ace_hist')} h ON h.ITEM = m.ITEM AND h.TIPO = 'A'
    WHERE m.TIPO = 'A' AND m.CHAVE_MVTO = 0 AND h.CODIGO IS NULL`);
  for (const m of semHistorico) {
    await u.sql(`INSERT IGNORE INTO ${T('principal', 'ace_hist')} (ITEM, TIPO, HISTORICO, USUARIO, SETOR) VALUES (?, 'A', ?, 1, ?)`,
      [m.ITEM, `Demonstração: acerto do inventário ${m.ENT_SAI === 'S' ? 'SAÍDA' : 'ENTRADA'}`, m.SETOR]);
  }

  // Carla (colaboradora 2) só consulta (049.01): para os prints do "Acesso negado" no Novo, no Estornar e no Exportar
  await u.sql(`INSERT IGNORE INTO ${T('principal', 'permissoes')} (VENDEDOR, OPCOES) VALUES (2, '049.01')`);

  const [ja] = await u.sql(`SELECT COUNT(*) qtd FROM ${T('principal', 'ace_hist')} WHERE TIPO = 'A' AND HISTORICO LIKE 'Inventário%'`);
  const contar = async () => {
    const [total] = await u.sql(`SELECT COUNT(*) qtd FROM ${T('principal', 'ace_hist')} WHERE TIPO = 'A'`);
    if (ctx.contagem) ctx.contagem['acertos de estoque'] = Number(total.qtd);
  };
  if (Number(ja.qtd)) return contar();

  const acerto = (setor, historico, itens) => u.api('POST', '/acerto_estoque', { setor, historico, itens });
  // 2. Entrada por sobra no inventário (Depósito central) e saída por avaria (Loja)
  await acerto(2, 'Inventário do depósito: sobra na contagem do mês', [
    { produto: 3, ent_sai: 'E', quantidade: 10 },
    { produto: 5, ent_sai: 'E', quantidade: 6 },
  ]);
  const avaria = await acerto(1, 'Avaria: peças quebradas no recebimento', [{ produto: 13, ent_sai: 'S', quantidade: 2 }]);

  // 3. Unidades diferentes: o bloco entra pelo milheiro (padrão de entrada) e sai por unidade (padrão de saída)
  await acerto(1, 'Inventário da loja: conferência dos blocos', [{ produto: 8, ent_sai: 'E', quantidade: 1 }]);
  await acerto(1, 'Uso interno: blocos para a reforma do depósito', [{ produto: 8, ent_sai: 'S', quantidade: 24 }]);

  // 4. Produtos com lote: entrada da tinta em lote novo e saída da argamassa do lote encontrado no inventário
  const tinta = await produtoPor('Tinta acrílica fosca branco neve 18 L (lote)');
  const argamassa = await produtoPor('Argamassa AC-III cinza 20 kg (lote)');
  if (tinta && argamassa) {
    await acerto(1, 'Inventário da loja: galões encontrados no estoque sem nota', [
      { produto: tinta, ent_sai: 'E', quantidade: 2, lotes: [{ lote: 'TA-2702', validade: u.dia(330), fabricacao: u.dia(-30), quantidade: 2 }] },
    ]);
    const lote = await loteDe(argamassa, 'AC3-7790');
    if (lote) {
      // Saída acima do saldo do lote: a API recusa e nada é gravado
      const antes = u.falhas.length;
      await u.api('POST', '/acerto_estoque', { setor: 1, historico: 'Demonstração: saída acima do saldo do lote', itens: [{ produto: argamassa, ent_sai: 'S', quantidade: 50, lotes: [{ lote_serie_id: lote, quantidade: 50 }] }] }, { tolerar: true });
      if (u.falhas.length > antes && /422/.test(u.falhas[u.falhas.length - 1])) u.falhas.pop();
      else if (ctx.avisos) ctx.avisos.push('Acertos de estoque: a saída acima do saldo do lote deveria ter sido recusada (422).');
      await acerto(1, 'Avaria: saco rasgado no manuseio', [{ produto: argamassa, ent_sai: 'S', quantidade: 1, lotes: [{ lote_serie_id: lote, quantidade: 1 }] }]);
    }
  } else if (ctx.avisos) {
    ctx.avisos.push('Acertos de estoque: produtos com lote da etapa Lotes e séries não encontrados (os acertos com lote ficaram de fora).');
  }

  // 5. Pela grade: tinta acrílica premium fosca (grade 1), três cores com quantidade e o resto em branco
  const grade = await u.api('GET', `/acerto_estoque/grade/1?setor=3`, undefined, { tolerar: true });
  if (grade && grade.data && grade.data.length) {
    const qtd = [4, 2, 3];
    await acerto(3, 'Inventário do mostruário: latas de amostra', grade.data.map((p, i) => ({
      produto: p.codigo, ent_sai: 'E', quantidade: qtd[i] || 0, da_grade: true, grade: 1,
    })));
  }

  // 6. Estorno: a avaria foi lançada no setor errado
  const item = avaria && avaria.acertos && avaria.acertos[0] && avaria.acertos[0].item;
  if (item) await u.api('POST', `/acerto_estoque/${item}/estornar`, { motivo: 'Lançado no setor errado: a avaria foi no depósito' });

  await contar();
}

if (require.main === module) {
  (async () => {
    await u.prepararApi();
    const ctx = { contagem: {}, avisos: [] };
    await gerar(ctx);
    console.log(`Acertos de estoque: ${ctx.contagem['acertos de estoque'] || 0} acerto(s) no demo.`);
    [...ctx.avisos, ...u.falhas].forEach((f) => console.log('  ! ' + f));
  })().then(() => u.fechar()).catch(async (e) => { console.error(e); await u.fechar(); process.exit(1); });
}

module.exports = { gerar };
