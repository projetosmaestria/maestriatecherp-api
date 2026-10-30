// Faturamento de vendas (notas fiscais de saída) dos últimos 13 meses para o painel da tela inicial de Vendas.
// Tudo fictício e determinístico (o demo sai igual a cada geração). Marca as transações de venda com "Gerar BI",
// cria departamentos para os colaboradores e libera para a Carla só parte do painel (prints de "Acesso Negado").
// Pode rodar sozinho: node demo/dados/faturamento.js (apaga e refaz só as notas geradas aqui).
const u = require('./util');

const DIA = 86400000;
const dataIso = (d) => new Date(d).toLocaleDateString('sv-SE');
const MARCA = 'demo:faturamento';

// Produtos que costumam ser comprados juntos (para a análise de cross-sell mostrar associações reais)
const COMPLEMENTOS = {
  1: [6, 7, 2], 2: [4, 1], 3: [4, 36], 36: [3, 4], 6: [1, 7], 8: [1, 6], 9: [11, 12], 10: [11, 13], 11: [9],
  14: [15, 17], 15: [16, 14], 16: [15, 14], 17: [18, 14], 25: [27, 26], 26: [27], 27: [25, 28], 28: [27, 25],
  31: [32], 32: [31], 23: [38], 24: [38], 33: [13, 34], 34: [12, 13], 35: [14, 15], 29: [30, 19], 19: [29],
};

// Sorteio determinístico
let semente = 20261030;
const sorteio = () => { semente = (semente * 1103515245 + 12345) % 2147483648; return semente / 2147483648; };
const entre = (min, max) => min + Math.floor(sorteio() * (max - min + 1));

// Preço de venda fictício por produto (o custo médio fica entre 55% e 75% do preço; alguns produtos em promoção
// ficam com margem baixa ou prejuízo, para a Lucratividade de pedidos ter o que destacar)
const preco = (produto) => Math.round((12 + ((produto * 37) % 260) + (produto % 7) * 9.9) * 100) / 100;
const custo = (produto) => Math.round(preco(produto) * (produto % 9 === 0 ? 0.9 + (produto % 4) * 0.05 : 0.55 + ((produto * 13) % 20) / 100) * 100) / 100;

async function gerar() {
  const T = u.T;
  const vendas = (await u.sql(`SELECT CODIGO, FILIAL FROM ${T('principal', 'transacoes')} WHERE TIPO = 'V' AND ENT_SAI = 'S' ORDER BY CODIGO`));
  if (!vendas.length) return console.warn('faturamento: sem transação de venda; nada gerado');
  await u.sql(`UPDATE ${T('principal', 'transacoes')} SET GERAR_BI = 'S' WHERE TIPO = 'V' AND ENT_SAI = 'S'`);

  // Departamentos dos colaboradores (o painel filtra "Meu departamento" por eles)
  if (!(await u.sql(`SELECT ID FROM ${T('principal', 'departamento')} LIMIT 1`)).length) {
    await u.inserir('principal', 'departamento', [
      { ID: 1, DESCRICAO: 'Vendas', DATA_CADASTRO: '2020-03-02', ATIVO: -1 },
      { ID: 2, DESCRICAO: 'Administrativo', DATA_CADASTRO: '2020-03-02', ATIVO: -1 },
    ]);
  }
  await u.sql(`UPDATE ${T('publico', 'cad_vend')} SET DEPARTAMENTO_ID = IF(CODIGO IN (1, 2), 1, 2)`);
  // Empresa liberada para os colaboradores (sem ela, quem não é supervisor não vê nenhuma nota)
  await u.sql(`INSERT INTO ${T('principal', 'usuario_filial')} (LIG_ID_USUARIO, LIG_ID_FILIAL, PRIORIDADE)
      SELECT v.CODIGO, 1, 1 FROM ${T('publico', 'cad_vend')} v
       WHERE NOT EXISTS (SELECT 1 FROM ${T('principal', 'usuario_filial')} f WHERE f.LIG_ID_USUARIO = v.CODIGO)`);

  // Carla: acessa o painel e vê o departamento; sem lucro/margem, sem todos os vendedores e sem escolher período
  const catalogo = new Set((await u.sql(`SELECT ITEM_IDX FROM ${T('principal', 'permissoes_funcoes')} WHERE ITEM_IDX LIKE '394.%'`)).map((l) => l.ITEM_IDX));
  for (const p of ['394.01', '394.02', '017.03', '019.03']) {
    if (catalogo.has(p) || !p.startsWith('394')) {
      await u.sql(`INSERT INTO ${T('principal', 'permissoes')} (VENDEDOR, OPCOES) SELECT 2, ? FROM DUAL
          WHERE NOT EXISTS (SELECT 1 FROM ${T('principal', 'permissoes')} WHERE VENDEDOR = 2 AND OPCOES = ?)`, [p, p]);
    }
  }

  // Refaz só as notas geradas aqui
  const antigas = (await u.sql(`SELECT CODIGO FROM ${T('principal', 'cad_nf')} WHERE OBSERVACOES = ?`, [MARCA])).map((l) => l.CODIGO);
  if (antigas.length) {
    await u.sql(`DELETE FROM ${T('principal', 'mvto_produtos')} WHERE TIPO = 'F' AND CHAVE_MVTO IN (?)`, [antigas]);
    await u.sql(`DELETE FROM ${T('principal', 'vend_nf')} WHERE COD_NF IN (?)`, [antigas]);
    await u.sql(`DELETE FROM ${T('principal', 'cad_nf')} WHERE CODIGO IN (?)`, [antigas]);
  }

  const clientes = (await u.sql(`SELECT CODIGO FROM ${T('publico', 'cad_clie')} ORDER BY CODIGO`)).map((l) => l.CODIGO);
  const produtos = (await u.sql(`SELECT CODIGO FROM ${T('publico', 'cad_prod')} WHERE CODIGO <= 40 ORDER BY CODIGO`)).map((l) => l.CODIGO);
  if (!clientes.length || !produtos.length) return console.warn('faturamento: sem clientes ou produtos; nada gerado');

  const hoje = new Date(); hoje.setHours(12, 0, 0, 0);
  const inicio = new Date(hoje.getFullYear(), hoje.getMonth() - 12, 1, 12);
  const totalDias = Math.round((hoje - inicio) / DIA);
  let numero = 1001;
  let notas = 0;
  for (let d = 0; d <= totalDias; d++) {
    const data = new Date(inicio.getTime() + d * DIA);
    const semana = data.getDay();
    if (semana === 0) continue;
    // Movimento cresce ao longo do ano, com sazonalidade e sábado mais fraco
    const tendencia = 1 + d / totalDias * 0.45 + 0.2 * Math.sin((data.getMonth() + 2) / 12 * 2 * Math.PI);
    const qtdNotas = Math.max(0, Math.round((semana === 6 ? 1.2 : 3) * tendencia + (sorteio() - 0.5) * 2));
    // A carteira de clientes vai crescendo (aparecem clientes novos a cada mês)
    const carteira = Math.min(clientes.length, 12 + Math.floor(d / totalDias * (clientes.length - 12)));
    for (let k = 0; k < qtdNotas; k++) {
      // Poucos clientes concentram a maior parte das compras (curva ABC realista); os novos entram aos poucos
      const cliente = clientes[sorteio() < 0.12 ? carteira - 1 - entre(0, 2) : Math.floor(Math.pow(sorteio(), 2.6) * carteira)];
      const vendedor = sorteio() < 0.62 ? 2 : 1;
      const nfce = sorteio() < 0.25;
      const transacao = nfce ? (vendas.find((t) => t.CODIGO === 4) || vendas[0]) : vendas[0];
      const itens = [];
      const usados = new Set();
      for (let i = 0, n = entre(1, 4); i < n; i++) {
        // Alguns produtos vendem muito mais que os outros (curva ABC de produtos)
        const produto = produtos[(Math.floor(Math.pow(sorteio(), 3.2) * produtos.length) * 7) % produtos.length];
        if (usados.has(produto)) continue;
        usados.add(produto);
        const quantidade = entre(1, preco(produto) > 150 ? 3 : 20);
        const unitario = preco(produto);
        itens.push({ produto, quantidade, unitario, total: Math.round(quantidade * unitario * 100) / 100 });
        // Em boa parte das vendas, leva junto um complemento do produto
        const opcoes = COMPLEMENTOS[produto];
        if (opcoes && sorteio() < 0.55) {
          const extra = opcoes[entre(0, opcoes.length - 1)];
          if (!usados.has(extra) && produtos.includes(extra)) {
            usados.add(extra);
            const q = entre(1, preco(extra) > 150 ? 2 : 10);
            itens.push({ produto: extra, quantidade: q, unitario: preco(extra), total: Math.round(q * preco(extra) * 100) / 100 });
          }
        }
      }
      // Desconto lançado nos itens (3% a 12% em parte das notas) e frete em parte das NF-e
      const pctDesconto = sorteio() < 0.3 ? entre(3, 12) / 100 : 0;
      for (const i of itens) i.desconto = Math.round(i.total * pctDesconto * 100) / 100;
      const bruto = Math.round(itens.reduce((s, i) => s + i.total, 0) * 100) / 100;
      const desconto = Math.round(itens.reduce((s, i) => s + i.desconto, 0) * 100) / 100;
      const frete = !nfce && sorteio() < 0.35 ? entre(25, 140) : 0;
      const dataNota = dataIso(data);
      const r = await u.sql(`INSERT INTO ${T('principal', 'cad_nf')} SET FILIAL = ?, SERIE = ?, NUMERO_NF = ?, TRANSACAO = ?, CLI_FOR = 'C',
          CODIGO_CLI_FOR = ?, DATA_EMISSAO = ?, DATA_SAIDA_ENTRADA = ?, DATA_CADASTRO = ?, SITUACAO_NFE = 'N',
          TOTAL_PRODUTOS = ?, DESC_PROD = ?, VALOR_FRETE = ?, TOTAL_NF = ?, VAL_PROD_MANIP = ?, VEND1 = ?, CANCELADA = ?, OBSERVACOES = ?`,
        [transacao.FILIAL, nfce ? 2 : 1, numero++, transacao.CODIGO, cliente, dataNota, dataNota, dataNota,
          bruto, desconto, frete, Math.round((bruto - desconto + frete) * 100) / 100, bruto, vendedor, sorteio() < 0.02 ? 'S' : 'N', MARCA]);
      await u.inserir('principal', 'vend_nf', [{ COD_NF: r.insertId, VENDEDOR: vendedor, SEQ: 1, BASE_PROD: bruto - desconto }]);
      await u.inserir('principal', 'mvto_produtos', itens.map((i, n) => ({
        CHAVE_MVTO: r.insertId, ITEM: n + 1, TIPO: 'F', ENT_SAI: 'S', PRODUTO: i.produto, UNIDADE: 'UN', CFOP: '5.102',
        QUANTIDADE: i.quantidade, VALOR_UNITARIO: i.unitario, TOTAL: i.total, VALOR_DESCONTO: i.desconto, CUSTO_MEDIO: custo(i.produto), ULT_CUSTO: Math.round(custo(i.produto) * 1.04 * 100) / 100, SETOR: 1, DATA_MVTO: dataNota, MOV_SALDO: 'N',
      })));
      notas++;
    }
  }
  // Custos no cadastro dos produtos (para os valores do estoque); as entradas de compra ganham o custo do produto
  const todos = (await u.sql(`SELECT CODIGO FROM ${T('publico', 'cad_prod')}`)).map((l) => l.CODIGO);
  for (const produto of todos) {
    await u.sql(`UPDATE ${T('publico', 'cad_prod')} SET CUSTO_MEDIO = ?, ULT_CUSTO = ? WHERE CODIGO = ?`,
      [custo(produto), Math.round(custo(produto) * 1.04 * 100) / 100, produto]);
    await u.sql(`UPDATE ${T('principal', 'mvto_produtos')} SET CUSTO_MEDIO = IF(CUSTO_MEDIO > 0, CUSTO_MEDIO, ?), ULT_CUSTO = IF(ULT_CUSTO > 0, ULT_CUSTO, ?)
        WHERE PRODUTO = ? AND TIPO <> 'F'`, [custo(produto), Math.round(custo(produto) * 1.04 * 100) / 100, produto]);
  }
  await reposicao(T, inicio, hoje);
  return notas;
}

// Último fornecedor dos produtos (pela marca, quando há fornecedor com o mesmo nome) e reposição mensal: uma nota de
// entrada por fornecedor e mês com cerca do que foi vendido, para a evolução do estoque não só cair
const FORNECEDORES_PADRAO = [1, 2, 3, 4, 5, 6, 7, 11, 14];
const REPOSICAO = 'demo:reposicao';
const FORMAS_PAGAMENTO = [2, 3, 4, 6, 1, 3, 4, 5];
async function reposicao(T, inicio, hoje) {
  await u.sql(`UPDATE ${T('publico', 'cad_prod')} p
      LEFT JOIN ${T('publico', 'cad_pmar')} m ON m.CODIGO = p.MARCA
      SET p.ULT_FORNECEDOR = IFNULL((SELECT f.CODIGO FROM ${T('publico', 'cad_forn')} f
          WHERE m.DESCRICAO <> '' AND f.NOME_FANTASIA LIKE CONCAT(SUBSTRING_INDEX(m.DESCRICAO, ' ', 1), '%') ORDER BY f.CODIGO LIMIT 1), 0)`);
  const semFornecedor = (await u.sql(`SELECT CODIGO FROM ${T('publico', 'cad_prod')} WHERE ULT_FORNECEDOR = 0`)).map((l) => l.CODIGO);
  for (const produto of semFornecedor) {
    await u.sql(`UPDATE ${T('publico', 'cad_prod')} SET ULT_FORNECEDOR = ? WHERE CODIGO = ?`, [FORNECEDORES_PADRAO[produto % FORNECEDORES_PADRAO.length], produto]);
  }

  const pedidosAntigos = (await u.sql(`SELECT CODIGO FROM ${T('principal', 'cad_comp')} WHERE IDENTIFICACAO_INTERNA = ?`, [REPOSICAO])).map((l) => l.CODIGO);
  if (pedidosAntigos.length) {
    await u.sql(`DELETE FROM ${T('principal', 'pro_comp')} WHERE ORDEM IN (?)`, [pedidosAntigos]);
    await u.sql(`DELETE FROM ${T('principal', 'cad_comp')} WHERE CODIGO IN (?)`, [pedidosAntigos]);
  }
  const antigas = (await u.sql(`SELECT CODIGO FROM ${T('principal', 'cad_nf')} WHERE OBSERVACOES = ?`, [REPOSICAO])).map((l) => l.CODIGO);
  if (antigas.length) {
    await u.sql(`DELETE FROM ${T('principal', 'mvto_produtos')} WHERE TIPO = 'F' AND CHAVE_MVTO IN (?)`, [antigas]);
    await u.sql(`DELETE FROM ${T('principal', 'cad_nf')} WHERE CODIGO IN (?)`, [antigas]);
  }
  const [transacao] = await u.sql(`SELECT CODIGO, FILIAL FROM ${T('principal', 'transacoes')} WHERE TIPO = 'C' AND ENT_SAI = 'E' ORDER BY CODIGO LIMIT 1`);
  if (!transacao) return;
  const vendidos = await u.sql(`SELECT DATE_FORMAT(m.DATA_MVTO, '%Y-%m') mes, m.PRODUTO produto, SUM(m.QUANTIDADE) qtd, MAX(p.ULT_FORNECEDOR) fornecedor
      FROM ${T('principal', 'mvto_produtos')} m JOIN ${T('publico', 'cad_prod')} p ON p.CODIGO = m.PRODUTO
     WHERE m.TIPO = 'F' AND m.ENT_SAI = 'S' AND m.DATA_MVTO BETWEEN ? AND ? GROUP BY mes, m.PRODUTO`, [dataIso(inicio), dataIso(hoje)]);
  const porNota = new Map();
  for (const v of vendidos) {
    const k = `${v.mes}|${v.fornecedor}`;
    if (!porNota.has(k)) porNota.set(k, []);
    porNota.get(k).push(v);
  }
  let numero = 9001;
  for (const [k, itens] of porNota) {
    const [mes, fornecedor] = k.split('|');
    const data = `${mes}-${String(entre(3, 25)).padStart(2, '0')}`;
    if (data > dataIso(hoje)) continue;
    const linhas = itens.map((v) => {
      const quantidade = Math.max(1, Math.round(Number(v.qtd) * (0.8 + sorteio() * 0.45)));
      const unitario = custo(v.produto);
      return { produto: v.produto, quantidade, unitario, total: Math.round(quantidade * unitario * 100) / 100 };
    });
    const total = Math.round(linhas.reduce((s, l) => s + l.total, 0) * 100) / 100;
    const r = await u.sql(`INSERT INTO ${T('principal', 'cad_nf')} SET FILIAL = ?, SERIE = 1, NUMERO_NF = ?, TRANSACAO = ?, CLI_FOR = 'F',
        CODIGO_CLI_FOR = ?, DATA_EMISSAO = ?, DATA_SAIDA_ENTRADA = ?, DATA_CADASTRO = ?, SITUACAO_NFE = 'N',
        TOTAL_PRODUTOS = ?, TOTAL_NF = ?, VAL_PROD_MANIP = ?, VEND1 = 3, OBSERVACOES = ?`,
      [transacao.FILIAL, numero++, transacao.CODIGO, Number(fornecedor) || 1, data, data, data, total, total, total, REPOSICAO]);
    // Pedido de compra que originou a reposição: feito alguns dias antes, finalizado (ou baixado) no recebimento
    const pedido = dataIso(Date.parse(`${data}T12:00:00`) - entre(3, 12) * 86400000);
    const forma = FORMAS_PAGAMENTO[(Number(fornecedor) + Number(mes.slice(5, 7))) % FORMAS_PAGAMENTO.length];
    const situacao = sorteio() < 0.12 ? 'BM' : 'FI';
    const pc = await u.sql(`INSERT INTO ${T('principal', 'cad_comp')} SET FILIAL = ?, FORNECEDOR = ?, FORMA_PAGAMENTO = ?, QTDE_PGTO = 1, PRIMEIRO_PGTO = 30,
        INTERVALO_PGTO = 30, TOTAL_PRODUTOS = ?, TOTAL_GERAL = ?, DATA_CADASTRO = ?, DATA_PEDIDO = ?, DATA_RECEB = ?, COMPRADOR = ?,
        SITUACAO = ?, OBSERVACOES = '', OBSERVACOES2 = '', IDENTIFICACAO_INTERNA = ?`,
      [transacao.FILIAL, Number(fornecedor) || 1, forma, total, total, pedido, pedido, data, sorteio() < 0.7 ? 3 : 1, situacao, REPOSICAO]);
    await u.inserir('principal', 'pro_comp', linhas.map((l, n) => ({
      ORDEM: pc.insertId, SEQUENCIA: n + 1, PRODUTO: l.produto, UNIDADE: 'UND', QUANTIDADE: l.quantidade, QTDE_MOV: l.quantidade,
      UNITARIO: l.unitario, DESCONTO: 0, APROVADO: 'A',
    })));
    await u.inserir('principal', 'mvto_produtos', linhas.map((l, n) => ({
      CHAVE_MVTO: r.insertId, ITEM: n + 1, TIPO: 'F', ENT_SAI: 'E', PRODUTO: l.produto, UNIDADE: 'UN', CFOP: '1.102',
      QUANTIDADE: l.quantidade, VALOR_UNITARIO: l.unitario, TOTAL: l.total, CUSTO_MEDIO: custo(l.produto),
      ULT_CUSTO: l.unitario, SETOR: 1, DATA_MVTO: data, MOV_SALDO: 'N',
    })));
  }
}

module.exports = { gerar };

if (require.main === module) {
  require('dotenv').config({ path: require('path').join(__dirname, '..', '..', '.env') });
  gerar().then((qtd) => console.log(`faturamento: ${qtd} notas de venda geradas`)).then(() => u.fechar()).catch((e) => { console.error(e); process.exit(1); });
}
