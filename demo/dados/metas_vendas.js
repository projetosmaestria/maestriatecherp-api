// Metas de vendas (Vendas > Metas de vendas e Dashboard de metas) para os prints da wiki: a meta anterior (finalizada),
// a atual (em andamento, com vendedor atingido, no ritmo, abaixo e sem venda) e a próxima (futura), gravadas pela API
// (histórico de alterações real). Os valores saem das vendas fictícias do período, para o dashboard mostrar cada situação.
// Pode rodar sozinho (com a API demo no ar): node demo/dados/metas_vendas.js — não duplica o que já existe.
const u = require('./util');

// Fator sobre o que o vendedor vende no ritmo atual (só quem vende no período): < 0,7 já atingiu a meta do ciclo
// atual, ~1 fica no ritmo, > 1,1 fica abaixo; Juliana (4) tem meta e nenhuma venda
const FATORES = { 1: 0.97, 2: 0.65 };
const SEM_VENDA = [{ codigo: 4, valor: 25000 }];

const arredondar = (v) => Math.max(1000, Math.round(v / 1000) * 1000);

async function vendidoPorVendedor(inicio, fim) {
  const T = u.T;
  const linhas = await u.sql(
    `SELECT CN.VEND1 v, SUM(CN.TOTAL_NF) total FROM ${T('principal', 'cad_nf')} CN
       JOIN ${T('principal', 'transacoes')} TR ON TR.CODIGO = CN.TRANSACAO AND TR.FILIAL = CN.FILIAL
      WHERE TR.ENT_SAI = 'S' AND TR.TIPO = 'V' AND CN.CANCELADA <> 'S' AND CN.DATA_SAIDA_ENTRADA BETWEEN ? AND ?
      GROUP BY CN.VEND1`, [inicio, fim]);
  return Object.fromEntries(linhas.map((l) => [l.v, Number(l.total) || 0]));
}

function metas(vendido, dias, diasDecorridos) {
  const ritmo = (v) => ((vendido[v] || 0) / Math.max(1, diasDecorridos)) * dias;
  const vendedores = Object.entries(FATORES).map(([v, f]) => ({ codigo: Number(v), valor: arredondar(ritmo(v) * f) }));
  return [...vendedores, ...SEM_VENDA];
}

async function gerar(ctx = { contagem: {}, avisos: [] }) {
  const T = u.T;
  const existentes = new Set((await u.sql(`SELECT TRIM(DESCRICAO) d FROM ${T('principal', 'metas')}`)).map((l) => l.d));
  const planos = [
    { descricao: 'Meta do ciclo anterior', inicio: -50, fim: -21, decorridos: 30 },
    { descricao: 'Meta do ciclo atual', inicio: -20, fim: 9, decorridos: 21 },
    { descricao: 'Meta do próximo ciclo', inicio: 10, fim: 39, futura: true },
  ];
  let criadas = 0;
  for (const p of planos) {
    if (existentes.has(p.descricao)) continue;
    const inicio = u.dia(p.inicio);
    const fim = u.dia(p.fim);
    const base = p.futura ? await vendidoPorVendedor(u.dia(-20), u.dia(0)) : await vendidoPorVendedor(inicio, fim);
    const vendedores = metas(base, 30, p.futura ? 21 : p.decorridos);
    const soma = (lista) => lista.reduce((s, x) => s + x.valor, 0);
    const r = await u.api('POST', '/meta_venda', {
      descricao: p.descricao, ativo: 'S', data_inicial: inicio, data_final: fim, filial: 0,
      considerar_impostos: 'S', considerar_devolucoes: 'S', considerar_fretes: 'N',
      vendedores,
      departamentos: [
        { codigo: 1, valor: arredondar(soma(vendedores.filter((v) => [1, 2].includes(v.codigo))) * 0.95) },
        { codigo: 2, valor: arredondar(soma(vendedores.filter((v) => v.codigo === 4)) * 1.1) },
      ],
    }, { tolerar: true });
    if (!r) continue;
    criadas++;
    // Alteração pela API na meta atual: o histórico mostra a mudança de valor
    if (p.descricao === 'Meta do ciclo atual') {
      const id = u.idDe(r);
      const atual = vendedores.map((v) => (v.codigo === 4 ? { ...v, valor: v.valor + 5000 } : v));
      await u.api('PUT', `/meta_venda/${id}`, {
        descricao: p.descricao, ativo: 'S', data_inicial: inicio, data_final: fim, filial: 0,
        considerar_impostos: 'S', considerar_devolucoes: 'S', considerar_fretes: 'N',
        vendedores: atual,
        departamentos: [
          { codigo: 1, valor: arredondar(soma(atual.filter((v) => [1, 2].includes(v.codigo))) * 0.95) },
          { codigo: 2, valor: arredondar(soma(atual.filter((v) => v.codigo === 4)) * 1.1) },
        ],
      }, { tolerar: true });
    }
  }
  // Carla (2, sem supervisor) vê o dashboard só com os próprios números: tem a 393.06, sem a 033.17
  await u.api('POST', '/permissoes', { colaborador: 2, permissoes: ['393.06'] }, { tolerar: true });
  ctx.contagem.metas_vendas = criadas;
  return `${criadas} meta(s) criada(s) (anterior, atual e próxima)`;
}

if (require.main === module) {
  (async () => {
    await u.prepararApi();
    const ctx = { contagem: {}, avisos: [] };
    console.log(`Metas de vendas: ${await gerar(ctx)}`);
    [...ctx.avisos, ...u.falhas].forEach((f) => console.log('  ! ' + f));
  })().then(() => u.fechar()).catch(async (e) => { console.error(e); await u.fechar(); process.exit(1); });
}

module.exports = { gerar };
