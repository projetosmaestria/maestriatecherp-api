// Vendas > Comissões > Gerador de comissões, modo Pedidos (comissão calculada sobre o pedido; prints da wiki e testes de
// tela): pedidos fictícios da empresa 1 faturados em notas de venda do demo, como o faturamento do desktop deixa
// (situação FI/FP, data de baixa no mês e vínculo pedidos_nf; o faturamento de pedidos só existe no desktop):
//   - pedido da Patrícia (7) com a comissão gravada a 4% (a regra dela hoje é 5%: a simulação mostra a diferença);
//   - pedido da Carla (2) ainda sem comissão gravada (regra geral de 3%);
//   - pedido faturado em parte (FP): o pedido tem o dobro da quantidade da nota, que leva metade da comissão;
//   - pedido com a comissão da nota já paga (não muda ao gerar);
//   - pedido baixado à mão (BM), sem nota;
//   - pedido de integração (código externo) sem vendedor gravado (vend_orca vazio), que o gerador pula ("Sem vendedor");
//   - pedido gravado pela web antes da lista de vendedores (vend_orca vazio, sem código externo): o gerador cria a lista com
//     o vendedor do pedido (decisão 12, item 9).
// Liga o parâmetro "Comissão calculada sobre" = pedido (COMIS_ORC = S), que mostra o seletor Pedidos/Faturamentos.
// Reexecutável: apaga e recria o que gerou (pedidos e linhas com SINCRONIZADO = 9).
// Rodar sozinho: node demo/dados/comissoes_pedido.js — depois de comissoes.js e faturamento_acoes.js.
const u = require('./util');

const MARCA = 9;
const PATRICIA = 7;
const CARLA = 2;

async function limpar() {
  const T = u.T;
  const pedidos = (await u.sql(`SELECT CODIGO c FROM ${T('principal', 'cad_orca')} WHERE SINCRONIZADO = ?`, [MARCA])).map((x) => x.c);
  if (pedidos.length) {
    await u.sql(`DELETE FROM ${T('principal', 'pedidos_nf')} WHERE COMP_VEND = 'V' AND PEDIDO IN (?)`, [pedidos]);
    await u.sql(`DELETE FROM ${T('principal', 'comis_gerorca')} WHERE COD_PED IN (?)`, [pedidos]);
    await u.sql(`DELETE FROM ${T('principal', 'vend_orca')} WHERE ORCAMENTO IN (?)`, [pedidos]);
    await u.sql(`DELETE FROM ${T('principal', 'pro_orca')} WHERE ORCAMENTO IN (?)`, [pedidos]);
    await u.sql(`DELETE FROM ${T('principal', 'par_orca')} WHERE ORCAMENTO IN (?)`, [pedidos]);
    await u.sql(`DELETE FROM ${T('principal', 'cad_orca')} WHERE CODIGO IN (?)`, [pedidos]);
  }
  await u.sql(`DELETE FROM ${T('principal', 'comis_pgto')} WHERE SINCRONIZADO = ?`, [MARCA]);
  await u.sql(`DELETE FROM ${T('principal', 'comis_ger')} WHERE SINCRONIZADO = ?`, [MARCA]);
  await u.sql(`DELETE FROM ${T('principal', 'vend_nf')} WHERE SINCRONIZADO = ?`, [MARCA]);
}

async function gerar(ctx = { contagem: {}, avisos: [] }) {
  const T = u.T;
  await limpar();
  const r2 = (v) => Math.round(v * 100) / 100;
  const hoje = u.dia(0);
  const mes = (d) => `${hoje.slice(0, 8)}${String(Math.min(d, 28)).padStart(2, '0')}`;
  // Baixa no mês corrente e até hoje (o filtro inicial da tela é do dia 1 até hoje)
  const baixa = (k) => { const d = u.dia(-k); return d < mes(1) ? mes(1) : d; };

  // Pedido modelo (as colunas que o desktop preenche) e notas de venda da empresa 1 com produtos, sem comissão nem pedido
  const [modelo] = await u.sql(`SELECT * FROM ${T('principal', 'cad_orca')} WHERE FILIAL = 1 AND TIPO = '1' AND SITUACAO IN ('FI', 'AI') ORDER BY SITUACAO = 'FI' DESC, CODIGO LIMIT 1`);
  const [itemModelo] = modelo ? await u.sql(`SELECT * FROM ${T('principal', 'pro_orca')} WHERE ORCAMENTO = ? LIMIT 1`, [modelo.CODIGO]) : [];
  const notas = await u.sql(`SELECT N.CODIGO nota, N.CODIGO_CLI_FOR cliente, N.TOTAL_NF total FROM ${T('principal', 'cad_nf')} N
    JOIN ${T('principal', 'transacoes')} TR ON TR.CODIGO = N.TRANSACAO AND TR.FILIAL = N.FILIAL
    WHERE N.FILIAL = 1 AND N.CLI_FOR = 'C' AND TR.TIPO = 'V' AND TR.ENT_SAI = 'S' AND TR.COMISSAO = 'S' AND IFNULL(N.CANCELADA, 'N') <> 'S'
      AND N.CODIGO NOT IN (SELECT COD_NF FROM ${T('principal', 'comis_pgto')})
      AND N.CODIGO NOT IN (SELECT COD_NF FROM ${T('principal', 'comis_ger')})
      AND N.CODIGO NOT IN (SELECT NF FROM ${T('principal', 'pedidos_nf')})
      AND EXISTS (SELECT 1 FROM ${T('principal', 'mvto_produtos')} M WHERE M.CHAVE_MVTO = N.CODIGO AND M.TIPO = 'F')
    ORDER BY N.DATA_EMISSAO DESC, N.CODIGO DESC LIMIT 5`);
  if (!modelo || !itemModelo || notas.length < 5) {
    ctx.avisos.push(`Comissões sobre pedido: faltam pedido modelo ou notas no demo (${notas.length} notas); nada gerado.`);
    return 'nada gerado';
  }

  const pedidos = [];
  /** Pedido com os itens da nota (fator = quantas vezes a quantidade da nota o pedido tem). */
  async function novoPedido({ nota = null, cliente, situacao, baixa, vendedor, fator = 1, lista = true, externo = 0 }) {
    const cab = { ...modelo };
    delete cab.CODIGO;
    Object.assign(cab, {
      CLIENTE: cliente, VENDEDOR: vendedor || modelo.VENDEDOR, SITUACAO: situacao, SINCRONIZADO: MARCA, DATA_BAIXA: baixa, HORA_BAIXA: '10:00:00',
      DATA_PEDIDO: mes(1), DATA_APROV: mes(1), LOTE_PED: 0, COD_EXTERNO: externo,
    });
    const codigo = await u.inserir('principal', 'cad_orca', [cab]);
    const itens = nota
      ? await u.sql(`SELECT PRODUTO, UNIDADE, ITEM_UNID, FATOR_VAL, FATOR_QTDE, QUANTIDADE, VALOR_UNITARIO, VALOR_DESCONTO
          FROM ${T('principal', 'mvto_produtos')} WHERE CHAVE_MVTO = ? AND TIPO = 'F' ORDER BY ITEM`, [nota])
      : await u.sql(`SELECT PRODUTO, UNIDADE, ITEM_UNID, FATOR_VAL, FATOR_QTDE, QUANTIDADE, UNITARIO VALOR_UNITARIO, DESCONTO VALOR_DESCONTO
          FROM ${T('principal', 'pro_orca')} WHERE ORCAMENTO = ? ORDER BY SEQUENCIA`, [modelo.CODIGO]);
    const linhas = itens.map((i, n) => {
      const qtd = Number(i.QUANTIDADE) * fator;
      const { CODIGO: _codigo, ...semCodigo } = itemModelo;
      return {
        ...semCodigo, ORCAMENTO: codigo, SEQUENCIA: n + 1, PRODUTO: i.PRODUTO, GRADE: 0, PADRONIZADO: 0, COMPLEMENTO: '',
        UNIDADE: i.UNIDADE, ITEM_UNID: i.ITEM_UNID, FATOR_VAL: i.FATOR_VAL, FATOR_QTDE: i.FATOR_QTDE, QUANTIDADE: qtd,
        QTDE_SEPARADA: Number(i.QUANTIDADE), QTDE_MOV: 0, QTDE_FATURADA: nota ? Number(i.QUANTIDADE) : 0,
        UNITARIO: i.VALOR_UNITARIO, UNIT_ORIG: i.VALOR_UNITARIO, PRECO_TABELA: i.VALOR_UNITARIO, DESCONTO: r2(Number(i.VALOR_DESCONTO || 0) * fator),
        TOTAL_LIQ: r2(qtd * Number(i.VALOR_UNITARIO) - Number(i.VALOR_DESCONTO || 0) * fator),
      };
    });
    if (linhas.length) await u.inserir('principal', 'pro_orca', linhas);
    const total = r2(linhas.reduce((s, l) => s + Number(l.TOTAL_LIQ), 0));
    await u.sql(`UPDATE ${T('principal', 'cad_orca')} SET TOTAL_PRODUTOS = ?, TOTAL_GERAL = ? WHERE CODIGO = ?`, [total, total, codigo]);
    // Duas parcelas (a comissão por parcela do demo divide a comissão do pedido entre elas)
    const metade = r2(total / 2);
    const idParcela = await u.inserir('principal', 'par_orca', [1, 2].map((n) => ({
      ORCAMENTO: codigo, PARCELA: n, VALOR: n === 1 ? metade : r2(total - metade), VENCIMENTO: u.dia(30 * n), TIPO_RECEB: 1, ORDEM_FATUR: 0,
      FATURADO: nota ? 'S' : 'N', SINCRONIZADO: MARCA,
    })));
    const parcelas = [{ id: idParcela, seq: 1, valor: metade }, { id: idParcela + 1, seq: 2, valor: r2(total - metade) }];
    if (nota) await u.inserir('principal', 'pedidos_nf', [{ PEDIDO: codigo, NF: nota, COMP_VEND: 'V' }]);
    if (vendedor && lista) {
      await u.inserir('principal', 'vend_orca', [{ ORCAMENTO: codigo, VENDEDOR: vendedor, SEQ: 1, BASE_PROD: 0, BASE_SERV: 0, COMIS_PROD: 0, COMIS_SERV: 0, COMISSIONADO: 'S', SINCRONIZADO: MARCA }]);
      // O faturamento do desktop leva o vendedor do pedido para a nota
      if (nota) {
        await u.sql(`DELETE FROM ${T('principal', 'vend_nf')} WHERE COD_NF = ?`, [nota]);
        await u.inserir('principal', 'vend_nf', [{ COD_NF: nota, VENDEDOR: vendedor, SEQ: 1, BASE_PROD: 0, COMIS_PROD: 0, BASE_SERV: 0, COMIS_SERV: 0, COMISSIONADO: 'S', SINCRONIZADO: MARCA }]);
      }
    }
    pedidos.push(codigo);
    return { codigo, linhas, parcelas, total };
  }

  /** Comissão gravada antes (como o desktop deixou): itens do pedido, totais e a nota com a mesma comissão. */
  async function gravarComissao({ codigo, linhas, parcelas, total }, { vendedor, percentual, nota, paga = false }) {
    const ger = linhas.map((l) => ({
      COD_PED: codigo, VEND: vendedor, ITEM: l.SEQUENCIA, TIPO: 'P', CHAVE: l.PRODUTO, BASE: l.TOTAL_LIQ, COMISSAO: r2(l.TOTAL_LIQ * percentual / 100),
      SINCRONIZADO: MARCA,
    }));
    // comis_gerorca: uma linha por item e parcela, na proporção da parcela (como o desktop grava a comissão por parcela)
    await u.inserir('principal', 'comis_gerorca', ger.flatMap((g) => parcelas.map((p) => ({
      ...g, BASE: r2(g.BASE * p.valor / total), COMISSAO: r2(g.COMISSAO * p.valor / total), SEQUENCIA_PARCELA: p.seq, PARCELA_ID: p.id,
    }))));
    const base = r2(ger.reduce((s, g) => s + g.BASE, 0));
    const comissao = r2(ger.reduce((s, g) => s + g.COMISSAO, 0));
    await u.sql(`UPDATE ${T('principal', 'vend_orca')} SET BASE_PROD = ?, COMIS_PROD = ? WHERE ORCAMENTO = ? AND VENDEDOR = ?`, [base, comissao, codigo, vendedor]);
    if (!nota) return;
    await u.inserir('principal', 'comis_ger', ger.map((g) => ({
      COD_PED: codigo, COD_NF: nota, VEND: vendedor, ITEM: g.ITEM, TIPO: 'P', CHAVE: g.CHAVE, BASE: g.BASE, COMISSAO: g.COMISSAO, CONTA_RECEBER_ID: null, SINCRONIZADO: MARCA,
    })));
    await u.sql(`UPDATE ${T('principal', 'vend_nf')} SET BASE_PROD = ?, COMIS_PROD = ? WHERE COD_NF = ? AND VENDEDOR = ?`, [base, comissao, nota, vendedor]);
    await u.inserir('principal', 'comis_pgto', [{
      COD_NF: nota, VEND: vendedor, COD_REC: 0, BASE: base, COMISSAO: comissao, LIBERADO: 'S', TIPO_LIB: 'A', DATA_LIB: baixa(0), DATA_CADASTRO: baixa(0), VENCIMENTO: u.dia(30),
      comis_paga: paga ? comissao : 0, DATA_PGTO: paga ? baixa(0) : '0000-00-00', SINCRONIZADO: MARCA,
    }]);
  }

  const [n1, n2, n3, n4, n5] = notas;
  const p1 = await novoPedido({ nota: n1.nota, cliente: n1.cliente, situacao: 'FI', baixa: baixa(2), vendedor: PATRICIA });
  await gravarComissao(p1, { vendedor: PATRICIA, percentual: 4, nota: n1.nota });
  await novoPedido({ nota: n2.nota, cliente: n2.cliente, situacao: 'FI', baixa: baixa(4), vendedor: CARLA });
  await novoPedido({ nota: n3.nota, cliente: n3.cliente, situacao: 'FP', baixa: baixa(6), vendedor: CARLA, fator: 2 });
  const p4 = await novoPedido({ nota: n4.nota, cliente: n4.cliente, situacao: 'FI', baixa: baixa(1), vendedor: PATRICIA });
  await gravarComissao(p4, { vendedor: PATRICIA, percentual: 5, nota: n4.nota, paga: true });
  await novoPedido({ cliente: n5.cliente, situacao: 'BM', baixa: baixa(7), vendedor: CARLA });
  await novoPedido({ nota: n5.nota, cliente: n5.cliente, situacao: 'FI', baixa: baixa(8), vendedor: 0, externo: 100231 });
  await novoPedido({ cliente: n2.cliente, situacao: 'BM', baixa: baixa(9), vendedor: CARLA, lista: false });

  // Comissão calculada sobre o pedido (Parâmetros do sistema): mostra o seletor Pedidos/Faturamentos no gerador
  await u.sql(`UPDATE ${T('principal', 'parametros')} SET COMIS_ORC = 'S'`);
  ctx.contagem['Comissões sobre pedido'] = pedidos.length;
  return `${pedidos.length} pedidos (${pedidos.join(', ')}) com baixa no mês e comissão sobre o pedido ligada`;
}

if (require.main === module) {
  (async () => {
    await u.prepararApi();
    const ctx = { contagem: {}, avisos: [] };
    console.log(`Comissões sobre pedido: ${await gerar(ctx)}`);
    [...ctx.avisos, ...u.falhas].forEach((f) => console.log('  ! ' + f));
  })().then(() => u.fechar()).catch(async (e) => { console.error(e); await u.fechar(); process.exit(1); });
}

module.exports = { gerar, limpar };
