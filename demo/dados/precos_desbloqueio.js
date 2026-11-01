// Compras / Estoque > Custos e preços > Desbloqueio de produtos (serviço único de preços, services/precos):
// - transações de compra configuradas para bloquear (30: CUSTO 'P' + BLOQ_PROD 'S', sempre; 31: CUSTO 'P' + BLOQ_PROD 'M',
//   só quando o unitário passa o custo médio);
// - casos de cálculo: margens adicionais ligadas ao produto na Varejo (3 e 6%), produto indexado (índice 5,40),
//   unidade CX com fator 12 e desconto máximo por unidade, ajuste pelo lucro (LUCRO_BRUTO) no Atacado, subproduto de
//   um produto composto (144 usa o 140) e a Regional (Varejo como base, +5%);
// - notas de entrada lançadas PELA API (POST /faturamentos) com essas transações: são elas que bloqueiam os produtos
//   (o bloqueio só existe pela transação), com custo de compra novo.
// Reexecutável (as notas só são lançadas quando nenhum produto dos casos está bloqueado):
//   node demo/dados/precos_desbloqueio.js
const u = require('./util');

const PRODUTOS = { margens: 3, indexado: 5, caixa: 8, lucro: 9, simples: 14, subproduto: 140, acima: 12, abaixo: 13 };
const INDICE = 5.4;

async function transacao(codigo, nome, bloq, atualCusto = 'M') {
  const T = u.T;
  const [existe] = await u.sql(`SELECT CODIGO FROM ${T('principal', 'transacoes')} WHERE FILIAL = 1 AND CODIGO = ?`, [codigo]);
  if (existe) {
    await u.sql(`UPDATE ${T('principal', 'transacoes')} SET NOME = ?, CUSTO = 'P', BLOQ_PROD = ?, ATUAL_CUSTO = ? WHERE FILIAL = 1 AND CODIGO = ?`, [nome, bloq, atualCusto, codigo]);
    return;
  }
  const cols = (await u.sql(`SELECT COLUMN_NAME c FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = ? AND TABLE_NAME = 'transacoes' AND COLUMN_NAME NOT IN ('ID')`, [`${u.PREFIXO}_principal`])).map((l) => l.c);
  const fixos = { CODIGO: codigo, NOME: nome, CUSTO: 'P', BLOQ_PROD: bloq, ATUAL_CUSTO: atualCusto, GERA_FINANCEIRO: 'N', CUSTO_SOMAR_DIFAL: 'N' };
  await u.sql(`INSERT INTO ${T('principal', 'transacoes')} (${cols.map((c) => `\`${c}\``).join(', ')})
    SELECT ${cols.map((c) => (fixos[c] !== undefined ? '?' : `\`${c}\``)).join(', ')} FROM ${T('principal', 'transacoes')} WHERE FILIAL = 1 AND CODIGO = 2`,
  cols.filter((c) => fixos[c] !== undefined).map((c) => fixos[c]));
}

async function gerar(ctx = { contagem: {} }) {
  const T = u.T;
  // 30: custo pela aquisição (o novo custo é o da compra); 31: custo médio ponderado pelo estoque
  await transacao(30, 'Compra com bloqueio de preço', 'S', 'A');
  await transacao(31, 'Compra com bloqueio se o custo subir', 'M');

  const tabela = async (descricao) => (await u.sql(`SELECT CODIGO FROM ${T('publico', 'tab_precos')} WHERE DESCRICAO = ?`, [descricao]))[0];
  const varejo = await tabela('Varejo');
  const atacado = await tabela('Atacado / construtoras');
  if (!varejo || !atacado) throw new Error('Rode antes demo/dados/tabelas_precos.js (tabelas Varejo e Atacado).');

  // Margens adicionais ligadas ao produto 3 na Varejo (frete 3% e administrativas com percentual próprio 6,5%)
  await u.sql(`INSERT IGNORE INTO ${T('publico', 'margem_prod')} (MARGEM, PRODUTO, TABELA, PROMOCAO, PERCENTUAL) VALUES (1, ?, ?, 'N', 0), (2, ?, ?, 'N', 6.5)`,
    [PRODUTOS.margens, varejo.CODIGO, PRODUTOS.margens, varejo.CODIGO]);

  // Índice financeiro e produto indexado (custo gravado no índice: R$ 147,90 ÷ 5,40)
  await u.sql(`UPDATE ${T('principal', 'parametros')} SET INDICE = ? WHERE INDICE = 0 OR INDICE IS NULL`, [INDICE]);
  await u.sql(`UPDATE ${T('publico', 'cad_prod')} SET INDEXADO = 'S', CUSTO_MEDIO = ROUND(147.9 / ?, 7) WHERE CODIGO = ? AND INDEXADO <> 'S'`, [INDICE, PRODUTOS.indexado]);

  // Unidade CX (caixa com 12) no produto 8, com desconto máximo por unidade nas duas tabelas
  const [cx] = await u.sql(`SELECT ITEM FROM ${T('publico', 'unid_prod')} WHERE PRODUTO = ? AND TRIM(SIGLA) = 'CX'`, [PRODUTOS.caixa]);
  if (!cx) {
    const [m] = await u.sql(`SELECT COALESCE(MAX(ITEM), 0) + 1 item FROM ${T('publico', 'unid_prod')} WHERE PRODUTO = ?`, [PRODUTOS.caixa]);
    await u.inserir('publico', 'unid_prod', [{ PRODUTO: PRODUTOS.caixa, ITEM: m.item, DESCRICAO: 'CAIXA COM 12', SIGLA: 'CX', FATOR_VAL: 12, FATOR_QTDE: 12, PADR_ENT: 'N', PADR_SAI: 'N', FRACIONAVEL: 'N' }]);
  }
  const [item] = await u.sql(`SELECT ITEM FROM ${T('publico', 'unid_prod')} WHERE PRODUTO = ? AND TRIM(SIGLA) = 'CX'`, [PRODUTOS.caixa]);
  await u.sql(`INSERT IGNORE INTO ${T('publico', 'descmax_prod')} (PRODUTO, TABELA, UNIDADE, PERC, VALOR) VALUES (?, ?, ?, 4, 0), (?, ?, ?, 0, 30)`,
    [PRODUTOS.caixa, varejo.CODIGO, item.ITEM, PRODUTOS.caixa, atacado.CODIGO, item.ITEM]);

  // Produto 9 no Atacado com ajuste pelo lucro (o preço fica; o LBV absorve o custo novo)
  await u.sql(`UPDATE ${T('publico', 'prod_tabprecos')} SET AJUSTE_PELO_CUSTO_MEDIO = 'LUCRO_BRUTO' WHERE PRODUTO = ? AND TABELA = ?`, [PRODUTOS.lucro, atacado.CODIGO]);

  // Preços coerentes com o custo, o LBV de cada tabela e a margem adicional (como o desktop calcularia antes da compra)
  const regional = await tabela('Regional Norte do Paraná');
  const lbvs = { [varejo.CODIGO]: 30, [atacado.CODIGO]: 20 };
  for (const [t, l] of [['Promoção de fim de mês', 15], ['Revenda / lojistas', 22]]) { const x = await tabela(t); if (x) lbvs[x.CODIGO] = l; }
  const [ja] = await u.sql(`SELECT COUNT(*) qtd FROM ${T('principal', 'cad_nf')} WHERE TRANSACAO IN (30, 31) AND FILIAL = 1`);
  if (!Number(ja.qtd) || process.env.DEMO_PRECOS_REFAZER) {
    for (const p of Object.values(PRODUTOS)) {
      for (const [t, l] of Object.entries(lbvs)) {
        await u.sql(`UPDATE ${T('publico', 'prod_tabprecos')} pt JOIN ${T('publico', 'cad_prod')} c ON c.CODIGO = pt.PRODUTO
          SET pt.LBV = ?, pt.LBC = ROUND(? / (100 - ?) * 100, 7),
              pt.PRECO = IF(pt.AJUSTE_PELO_CUSTO_MEDIO = 'LUCRO_BRUTO', ROUND(c.CUSTO_MEDIO * 1.35, 2), ROUND(c.CUSTO_MEDIO / (100 - ? - COALESCE((SELECT SUM(IF(mp.PERCENTUAL > 0, mp.PERCENTUAL, cm.PERC)) FROM ${T('publico', 'margem_prod')} mp
                JOIN ${T('publico', 'comp_margem')} cm ON cm.CODIGO = mp.MARGEM WHERE mp.PRODUTO = pt.PRODUTO AND mp.TABELA = pt.TABELA), 0)) * 100, 2))
          WHERE pt.PRODUTO = ? AND pt.TABELA = ?`, [l, l, l, l, p, Number(t)]);
      }
      if (regional) {
        await u.sql(`UPDATE ${T('publico', 'prod_tabprecos')} d JOIN ${T('publico', 'prod_tabprecos')} o ON o.PRODUTO = d.PRODUTO AND o.TABELA = ?
          SET d.PRECO = ROUND(o.PRECO * 1.05, 2), d.LBV = o.LBV, d.LBC = o.LBC WHERE d.PRODUTO = ? AND d.TABELA = ?`, [varejo.CODIGO, p, regional.CODIGO]);
      }
    }
  }

  // Notas de entrada pela API: são elas que bloqueiam (transação 30 sempre; 31 só quando o custo sobe)
  // Lança as notas quando nenhum produto dos casos está bloqueado (primeira vez ou depois de desbloquear todos na tela)
  const [jaBloqueados] = await u.sql(`SELECT COUNT(*) qtd FROM ${T('publico', 'cad_prod')} WHERE BLOQ_RECALC = 'S' AND CODIGO IN (?)`, [Object.values(PRODUTOS)]);
  if (!Number(jaBloqueados.qtd)) {
    const [forn] = await u.sql(`SELECT CODIGO FROM ${T('publico', 'cad_forn')} WHERE CODIGO > 0 ORDER BY CODIGO LIMIT 1`);
    const [serie] = await u.sql(`SELECT CODIGO FROM ${T('principal', 'series')} ORDER BY CODIGO LIMIT 1`);
    const custo = async (p) => Number((await u.sql(`SELECT CUSTO_MEDIO c, INDEXADO i FROM ${T('publico', 'cad_prod')} WHERE CODIGO = ?`, [p]))[0].c);
    const indexado = async (p) => (await u.sql(`SELECT INDEXADO i FROM ${T('publico', 'cad_prod')} WHERE CODIGO = ?`, [p]))[0].i === 'S';
    // Unidade base (fator 1) de cada produto
    const unidade = async (p) => (await u.sql(`SELECT CODIGO FROM ${T('publico', 'unid_prod')} WHERE PRODUTO = ? ORDER BY (ROUND(FATOR_QTDE, 6) = 1) DESC, ITEM LIMIT 1`, [p]))[0].CODIGO;
    const itens = [];
    for (const [p, alta] of [[PRODUTOS.margens, 1.12], [PRODUTOS.indexado, 1.08], [PRODUTOS.caixa, 1.15], [PRODUTOS.lucro, 1.1], [PRODUTOS.simples, 1.06], [PRODUTOS.subproduto, 1.2]]) {
      const c = (await custo(p)) * (await indexado(p) ? INDICE : 1);
      itens.push({ produto_id: p, quantidade: 10, valor_unitario: Math.round(c * alta * 100) / 100, valor_desconto: 0, cfop: '1.102', unidade_id: await unidade(p) });
    }
    const base = { filial: 1, serie: serie.CODIGO, cli_for: 'F', codigo_cli_for: forn.CODIGO, setor_id: 1, vendedor_id: 1, dt_saida_entrada: u.dia(-2) };
    await u.api('POST', '/faturamentos', { ...base, transacao: 30, observacoes: 'Demonstração: compra com bloqueio de preço', itens });
    const acima = (await custo(PRODUTOS.acima)) * 1.25;
    const abaixo = (await custo(PRODUTOS.abaixo)) * 0.9;
    await u.api('POST', '/faturamentos', {
      ...base, transacao: 31, observacoes: 'Demonstração: compra com bloqueio se o custo subir',
      itens: [
        { produto_id: PRODUTOS.acima, quantidade: 5, valor_unitario: Math.round(acima * 100) / 100, valor_desconto: 0, cfop: '1.102', unidade_id: await unidade(PRODUTOS.acima) },
        { produto_id: PRODUTOS.abaixo, quantidade: 5, valor_unitario: Math.round(abaixo * 100) / 100, valor_desconto: 0, cfop: '1.102', unidade_id: await unidade(PRODUTOS.abaixo) },
      ],
    });
  }

  const [qtd] = await u.sql(`SELECT COUNT(*) qtd FROM ${T('publico', 'cad_prod')} WHERE BLOQ_RECALC = 'S'`);
  ctx.contagem['Produtos bloqueados para recálculo'] = qtd.qtd;
  return qtd.qtd;
}

if (require.main === module) {
  (async () => {
    await u.prepararApi();
    const qtd = await gerar();
    console.log(`Desbloqueio de produtos: ${qtd} produto(s) bloqueado(s) pelas notas de entrada das transações 30 e 31.`);
  })().then(() => u.fechar()).catch(async (e) => { console.error(e); await u.fechar(); process.exit(1); });
}

module.exports = { gerar, PRODUTOS };
