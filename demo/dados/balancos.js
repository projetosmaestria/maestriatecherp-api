// Compra e Estoque > Estoque > Balanços (API /balanco, encerramento pela rotina única de estoque), pela API:
// - Loja, grupo Tubos e conexões: aberto, todo contado, com sobra, falta e uma recontagem diferente da contagem
//   (divergência), previsão para daqui a 3 dias e dois colaboradores;
// - Loja, grupo Fios e cabos: aberto, contagem pela metade, com a tinta e a argamassa contadas por lote (uma em lote
//   novo) e a previsão vencida (selo "previsão vencida" na listagem);
// - Depósito, grupo Cimento e argamassa: contado, com uma recontagem, e encerrado (com o de Registros, base do
//   "Criar inventário" a partir de dois balanços do mesmo setor);
// - Depósito, grupo Registros e válvulas: aberto, contado e encerrado (movimentos de balanço no estoque; pode ser
//   estornado enquanto for o último do setor);
// - a colaboradora Carla (2) só consulta e conta (088.01 e 089.01), para os prints de "Acesso negado" no Encerrar.
// Reexecutável: só grava quando ainda não há balanço aberto pelo SAX Web no demo.
//   node demo/dados/balancos.js            (DEMO_API=http://localhost:3034 para outra API demo)
const u = require('./util');

const hoje = () => new Date();
const dia = (d) => d.toISOString().slice(0, 10);
const somarDias = (n) => { const d = hoje(); d.setDate(d.getDate() + n); return dia(d); };

async function produtosDoGrupo(setor, grupo) {
  return u.sql(`SELECT p.CODIGO codigo, ps.ESTOQUE estoque, p.CONTR_LOTE_SERIE lote FROM ${u.T('principal', 'prod_setor')} ps
    JOIN ${u.T('publico', 'cad_prod')} p ON p.CODIGO = ps.PRODUTO
    WHERE ps.SETOR = ? AND ps.LIG_COD_REFERENCIA = 0 AND p.GRUPO = ? AND IFNULL(p.ATIVO, 'S') <> 'N' ORDER BY p.CODIGO`, [setor, grupo]);
}

async function abrir(corpo) {
  const r = await u.api('POST', '/balanco', corpo);
  return r && r.codigo;
}

const contar = (balanco, produto, quantidade, extra = {}) => u.api('POST', `/balanco/${balanco}/contagem`, { produto, quantidade, modo: 'substituir', ...extra });

async function gerar(ctx = { contagem: {}, avisos: [] }) {
  const T = u.T;
  // Carla (colaboradora 2): consulta e conta, sem encerrar, estornar nem excluir
  for (const p of ['088.01', '089.01']) await u.sql(`INSERT IGNORE INTO ${T('principal', 'permissoes')} (VENDEDOR, OPCOES) VALUES (2, ?)`, [p]);
  // e vê os balanços da empresa 1 (Liberação de filial), como quem conta no dia a dia
  const [filial] = await u.sql(`SELECT COUNT(*) qtd FROM ${T('principal', 'usuario_filial')} WHERE LIG_ID_USUARIO = 2 AND LIG_ID_FILIAL = 1`);
  if (!Number(filial.qtd)) await u.sql(`INSERT INTO ${T('principal', 'usuario_filial')} (LIG_ID_USUARIO, LIG_ID_FILIAL, PRIORIDADE) VALUES (2, 1, 1)`);

  const total = async () => {
    const [t] = await u.sql(`SELECT COUNT(*) qtd FROM ${T('principal', 'balancos')}`);
    if (ctx.contagem) ctx.contagem.balancos = Number(t.qtd);
  };
  const [ja] = await u.sql(`SELECT COUNT(*) qtd FROM ${T('principal', 'corretor_estoque')} WHERE OBSERVACAO LIKE 'SAX Web: balanço%'`);
  if (Number(ja.qtd)) return total();

  // 1. Loja, Tubos e conexões: tudo contado, com sobra, falta e uma divergência na recontagem
  const tubos = await produtosDoGrupo(1, 3);
  const b1 = await abrir({ setor: 1, grupo: 3, previsao_data: somarDias(3), previsao_hora: '18:00', colaboradores: [2, 3] });
  if (b1) {
    for (const [i, p] of tubos.entries()) {
      const e = Number(p.estoque);
      const q = i === 0 ? e + 2 : i === 1 ? Math.max(e - 3, 0) : i === 2 ? Math.max(e - 1, 0) : e;
      await contar(b1, p.codigo, q);
    }
    if (tubos[2]) await contar(b1, tubos[2].codigo, Number(tubos[2].estoque), { etapa: 'recontagem' });
    if (tubos[0]) await contar(b1, tubos[0].codigo, Number(tubos[0].estoque) + 4, { etapa: 'recontagem' });
  }

  // 2. Loja, Fios e cabos: metade contada, com produtos de lote e previsão vencida
  const fios = await produtosDoGrupo(1, 5);
  const b2 = await abrir({ setor: 1, grupo: 5, previsao_data: somarDias(-1), previsao_hora: '17:00', colaboradores: [3] });
  if (b2) {
    const semLote = fios.filter((p) => p.lote !== 'S');
    for (const p of semLote.slice(0, Math.ceil(semLote.length / 2))) await contar(b2, p.codigo, Number(p.estoque));
    // Tinta (lote novo achado na contagem) e argamassa (um lote com falta); os demais com lote ficam sem contar
    for (const [n, p] of fios.filter((x) => x.lote === 'S').slice(0, 2).entries()) {
      const lotes = await u.sql(`SELECT LOTE_SERIE id, ESTOQUE e FROM ${T('principal', 'lote_serie_setor')} WHERE SETOR = 1 AND PRODUTO = ? AND ESTOQUE > 0 ORDER BY LOTE_SERIE`, [p.codigo]);
      const contados = lotes.map((l, i) => ({ lote_serie: Number(l.id), quantidade: i === 0 ? Math.max(Number(l.e) - 1, 0) : Number(l.e) })).filter((l) => l.quantidade > 0);
      if (n === 0) contados.push({ lote: 'TA-2712', validade: somarDias(180), quantidade: 2 });
      if (contados.length) await contar(b2, p.codigo, contados.reduce((s, l) => s + l.quantidade, 0), { lotes: contados });
    }
  }

  // 3. Depósito, Cimento e argamassa: contado (uma recontagem) e encerrado antes do de Registros, para o "Criar
  //    inventário" a partir de dois balanços do mesmo setor sem produto em comum (Contábil > Inventários > Novo)
  const cimento = await produtosDoGrupo(2, 1);
  const b4 = cimento.length ? await abrir({ setor: 2, grupo: 1, colaboradores: [2] }) : null;
  if (b4) {
    for (const [i, p] of cimento.entries()) await contar(b4, p.codigo, i === 1 ? Number(p.estoque) + 3 : Number(p.estoque));
    if (cimento[0]) await contar(b4, cimento[0].codigo, Math.max(Number(cimento[0].estoque) - 2, 0), { etapa: 'recontagem' });
    await u.api('POST', `/balanco/${b4}/encerrar`, {});
  }

  // 4. Depósito, Registros e válvulas: contado e encerrado (o último do setor, que pode ser estornado)
  const registros = await produtosDoGrupo(2, 4);
  const b3 = await abrir({ setor: 2, grupo: 4, colaboradores: [2] });
  if (b3) {
    for (const [i, p] of registros.entries()) await contar(b3, p.codigo, i === 0 ? Number(p.estoque) + 5 : i === 1 ? Math.max(Number(p.estoque) - 2, 0) : Number(p.estoque));
    await u.api('POST', `/balanco/${b3}/encerrar`, {});
  }
  await total();
}

if (require.main === module) {
  (async () => {
    await u.prepararApi();
    const ctx = { contagem: {}, avisos: [] };
    await gerar(ctx);
    console.log(`Balanços: ${ctx.contagem.balancos || 0} balanço(s) no demo.`);
    [...ctx.avisos, ...u.falhas].forEach((f) => console.log('  ! ' + f));
  })().then(() => u.fechar()).catch(async (e) => { console.error(e); await u.fechar(); process.exit(1); });
}

module.exports = { gerar };
