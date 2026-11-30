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
          TOTAL_PRODUTOS = ?, DESC_PROD = ?, VALOR_FRETE = ?, TOTAL_NF = ?, FORMA_PAGAMENTO = ?, VAL_PROD_MANIP = ?, VEND1 = ?, CANCELADA = ?, OBSERVACOES = ?`,
        [transacao.FILIAL, nfce ? 2 : 1, numero++, transacao.CODIGO, cliente, dataNota, dataNota, dataNota,
          bruto, desconto, frete, Math.round((bruto - desconto + frete) * 100) / 100, nfce ? (sorteio() < 0.6 ? 1 : 8) : [2, 3, 4, 6, 5][entre(0, 4)], bruto, vendedor, sorteio() < 0.02 ? 'S' : 'N', MARCA]);
      await u.inserir('principal', 'vend_nf', [{ COD_NF: r.insertId, VENDEDOR: vendedor, SEQ: 1, BASE_PROD: bruto - desconto }]);
      await u.inserir('principal', 'mvto_produtos', itens.map((i, n) => ({
        CHAVE_MVTO: r.insertId, ITEM: n + 1, TIPO: 'F', ENT_SAI: 'S', PRODUTO: i.produto, UNIDADE: 'UN', CFOP: '5.102',
        QUANTIDADE: i.quantidade, VALOR_UNITARIO: i.unitario, TOTAL: i.total, VALOR_DESCONTO: i.desconto, CUSTO_MEDIO: custo(i.produto), ULT_CUSTO: Math.round(custo(i.produto) * 1.04 * 100) / 100, SETOR: 1, DATA_MVTO: dataNota, MOV_SALDO: 'N',
      })));
      notas++;
    }
  }
  // Custos no cadastro dos produtos (para os valores do estoque); as entradas de compra ganham o custo do produto.
  // O custo do cadastro sai do preço da tabela 1 do próprio produto (55% a 75% dele), para nunca passar do preço de
  // venda; sem preço na tabela 1, vale o preço fictício das notas.
  const todos = await u.sql(`SELECT p.CODIGO, COALESCE(t.PRECO, 0) PRECO FROM ${T('publico', 'cad_prod')} p
      LEFT JOIN ${T('publico', 'prod_tabprecos')} t ON t.PRODUTO = p.CODIGO AND t.TABELA = 1`);
  for (const { CODIGO: produto, PRECO } of todos) {
    const base = Number(PRECO) > 0 ? Number(PRECO) : preco(produto);
    const custoCadastro = Math.round(base * (0.55 + ((produto * 13) % 20) / 100) * 100) / 100;
    const ultimo = Math.round(custoCadastro * 1.04 * 100) / 100;
    await u.sql(`UPDATE ${T('publico', 'cad_prod')} SET CUSTO_MEDIO = ?, ULT_CUSTO = ? WHERE CODIGO = ?`, [custoCadastro, ultimo, produto]);
    await u.sql(`UPDATE ${T('principal', 'mvto_produtos')} SET CUSTO_MEDIO = IF(CUSTO_MEDIO > 0, CUSTO_MEDIO, ?), ULT_CUSTO = IF(ULT_CUSTO > 0, ULT_CUSTO, ?)
        WHERE PRODUTO = ? AND TIPO <> 'F'`, [custoCadastro, ultimo, produto]);
  }
  await reposicao(T, inicio, hoje);
  await fluxoFinanceiro(T, inicio, hoje);
  // Primeira e última compra no cadastro do cliente, como o SAX desktop atualiza ao faturar
  await u.sql(`UPDATE ${T('publico', 'cad_clie')} c
      JOIN (SELECT CODIGO_CLI_FOR cliente, MIN(DATA_EMISSAO) primeira, MAX(DATA_EMISSAO) ultima
              FROM ${T('principal', 'cad_nf')} WHERE CLI_FOR = 'C' AND CANCELADA <> 'S' GROUP BY CODIGO_CLI_FOR) n ON n.cliente = c.CODIGO
       SET c.PRIMEIRA_COMPRA = n.primeira, c.ULTIMA_COMPRA = n.ultima,
           c.VALOR_PRIM_COMPRA = (SELECT TOTAL_NF FROM ${T('principal', 'cad_nf')} f WHERE f.CLI_FOR = 'C' AND f.CODIGO_CLI_FOR = c.CODIGO AND f.CANCELADA <> 'S' ORDER BY f.DATA_EMISSAO, f.CODIGO LIMIT 1),
           c.VALOR_ULT_COMPRA = (SELECT TOTAL_NF FROM ${T('principal', 'cad_nf')} f WHERE f.CLI_FOR = 'C' AND f.CODIGO_CLI_FOR = c.CODIGO AND f.CANCELADA <> 'S' ORDER BY f.DATA_EMISSAO DESC, f.CODIGO DESC LIMIT 1)`);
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
      const quantidade = Math.max(1, Math.round(Number(v.qtd) * (0.7 + sorteio() * 0.3)));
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

// Fluxo financeiro do ano (para o Fluxo de caixa realizado): saldo de abertura, recebimento das notas de venda,
// pagamento dos pedidos de reposição e despesas fixas do mês, com o lançamento conciliado na conta e o vínculo
const FLUXO = '[demo:fluxo]';
const DESPESAS_FIXAS = [
  ['03.02.001', 'Aluguel da loja', 5, 3800, 22], ['03.01.001', 'Folha de pagamento', 5, 12400, 21], ['03.01.002', 'INSS e FGTS', 20, 3950, 21],
  ['03.02.002', 'Energia elétrica', 12, 920, 22], ['03.02.003', 'Telefone e internet', 15, 289.9, 23], ['03.02.004', 'Honorários contábeis', 10, 1250, 21],
  ['04.01.001', 'Simples Nacional', 20, 7200, 21], ['03.04.001', 'Propaganda e marketing', 25, 650, 25],
];
async function fluxoFinanceiro(T, inicio, hoje) {
  // Limpa a geração anterior
  const lancs = (await u.sql(`SELECT CODIGO FROM ${T('financeiro', 'mv_conta')} WHERE HISTORICO LIKE ?`, [`%${FLUXO}%`])).map((l) => l.CODIGO);
  if (lancs.length) {
    await u.sql(`DELETE FROM ${T('financeiro', 'contas_mvtos')} WHERE MVTO_CONTA IN (?)`, [lancs]);
    await u.sql(`DELETE FROM ${T('financeiro', 'mv_conta')} WHERE CODIGO IN (?)`, [lancs]);
  }
  await u.sql(`DELETE FROM ${T('financeiro', 'ct_receb')} WHERE HISTORICO LIKE ?`, [`%${FLUXO}%`]);
  await u.sql(`DELETE FROM ${T('financeiro', 'ct_pagar')} WHERE HISTORICO LIKE ?`, [`%${FLUXO}%`]);

  const planos = new Map((await u.sql(`SELECT CODIGO, COD_CONTABIL FROM ${T('principal', 'plano_financeiro')}`)).map((p) => [p.COD_CONTABIL, p.CODIGO]));
  const [bb] = await u.sql(`SELECT CODIGO FROM ${T('financeiro', 'ct_mvto')} WHERE NOME LIKE 'Banco do Brasil%' LIMIT 1`);
  const [sicredi] = await u.sql(`SELECT CODIGO FROM ${T('financeiro', 'ct_mvto')} WHERE NOME LIKE 'Sicredi%' LIMIT 1`);
  if (!bb) return;
  const BB = bb.CODIGO;
  const SIC = sicredi ? sicredi.CODIGO : BB;
  const ate = dataIso(hoje);
  const receber = []; const pagar = []; const lanc = []; const vinculos = [];
  const novoLanc = (l) => { lanc.push({ CONCILIADO: 'S', LANCAMENTO_DIRETO: 'N', ID_PROJETO: 0, ID_ATIVIDADE: 0, LIG_ID_CENTROCUSTO: 1, DEPART: 0, ...l }); return lanc.length; };
  const somaDias = (d, n) => dataIso(Date.parse(`${d}T12:00:00`) + n * 86400000);
  const r2 = (v) => Math.round(v * 100) / 100;

  // Saldo de abertura (antes do período)
  const abertura = somaDias(dataIso(inicio), -1);
  novoLanc({ CONTA: BB, DATA_MVTO: abertura, CREDITO_DEBITO: 'C', VALOR: 185000, HISTORICO: `Saldo de abertura ${FLUXO}`, CENTRO_CUSTO: planos.get('05.01'), LANCAMENTO_DIRETO: 'S', DATA_CONCILIACAO: abertura, COMPETENCIA: abertura.slice(0, 7) });
  novoLanc({ CONTA: SIC, DATA_MVTO: abertura, CREDITO_DEBITO: 'C', VALOR: 62000, HISTORICO: `Saldo de abertura ${FLUXO}`, CENTRO_CUSTO: planos.get('05.01'), LANCAMENTO_DIRETO: 'S', DATA_CONCILIACAO: abertura, COMPETENCIA: abertura.slice(0, 7) });

  // Recebimento das notas de venda (NFC-e à vista; NF-e para 28 dias, pago com alguns dias de diferença)
  const notas = await u.sql(`SELECT CODIGO, CODIGO_CLI_FOR, DATA_EMISSAO, TOTAL_NF, SERIE, VEND1, NUMERO_NF, FORMA_PAGAMENTO FROM ${T('principal', 'cad_nf')} WHERE OBSERVACOES = ? AND CANCELADA <> 'S'`, [MARCA]);
  for (const nf of notas) {
    const emissao = String(nf.DATA_EMISSAO).slice(0, 10);
    // Prazo pela forma de pagamento da nota (à vista e entrada no dia; cartão em 30 dias; 28 ou 30 dias nas demais)
    const prazo = { 1: 0, 5: 0, 8: 30, 6: 28 }[Number(nf.FORMA_PAGAMENTO)] ?? 30;
    const venc = somaDias(emissao, prazo);
    const pagamento = prazo === 0 ? emissao : somaDias(venc, entre(-3, 6));
    const pago = pagamento <= ate && sorteio() < 0.96;
    const plano = planos.get(Number(nf.SERIE) === 2 ? '01.01.001' : (Number(nf.CODIGO_CLI_FOR) % 4 === 0 ? '01.01.002' : '01.01.001'));
    receber.push({ FILIAL: 1, DOCUMENTO: `${nf.NUMERO_NF}-1`, CHAVE_MVTO: nf.CODIGO, CLIENTE: nf.CODIGO_CLI_FOR, VALOR: nf.TOTAL_NF, VENCIMENTO: venc, HISTORICO: `Venda NF ${nf.NUMERO_NF} ${FLUXO}`,
      CENTRO_CUSTO: plano, DEPART: 1, VALOR_PAGO: pago ? nf.TOTAL_NF : 0, DATA_PGTO: pago ? pagamento : '0000-00-00', TIPO_RECEBIMENTO: 2, VENDEDOR: nf.VEND1,
      DATA_LANCAMENTO: emissao, PARCELA: '1/1', COMPETENCIA: emissao.slice(0, 7) });
    if (pago) {
      const l = novoLanc({ CONTA: Number(nf.SERIE) === 2 ? SIC : BB, DATA_MVTO: pagamento, CREDITO_DEBITO: 'C', VALOR: nf.TOTAL_NF, HISTORICO: `Recebimento NF ${nf.NUMERO_NF} ${FLUXO}`, CENTRO_CUSTO: plano, DATA_CONCILIACAO: pagamento, COMPETENCIA: pagamento.slice(0, 7) });
      vinculos.push({ tipo: 'R', titulo: receber.length, lanc: l });
    }
  }

  // Pagamento dos pedidos de reposição (30 dias depois do recebimento da mercadoria)
  const pedidos = await u.sql(`SELECT CODIGO, FORNECEDOR, TOTAL_GERAL, DATA_RECEB FROM ${T('principal', 'cad_comp')} WHERE IDENTIFICACAO_INTERNA = ?`, [REPOSICAO]);
  for (const pc of pedidos) {
    const venc = somaDias(String(pc.DATA_RECEB).slice(0, 10), 30);
    const pago = venc <= ate;
    pagar.push({ FILIAL: 1, DOCUMENTO: `PC${pc.CODIGO}/1`, FORNECEDOR: pc.FORNECEDOR, COMPRADOR: 3, VALOR: pc.TOTAL_GERAL, VENCIMENTO: venc, HISTORICO: `Pedido de compra ${pc.CODIGO} ${FLUXO}`,
      CENTRO_CUSTO: planos.get('02.01.001'), DEPART: 3, VALOR_PAGO: pago ? pc.TOTAL_GERAL : 0, DATA_PGTO: pago ? venc : '0000-00-00', DATA_LANCAMENTO: String(pc.DATA_RECEB).slice(0, 10),
      PARCELA: '1/1', TIPO_PAGAMENTO: 2, COMPETENCIA: venc.slice(0, 7), LIBERADO_PAGAMENTO: 'S' });
    if (pago) {
      const l = novoLanc({ CONTA: BB, DATA_MVTO: venc, CREDITO_DEBITO: 'D', VALOR: pc.TOTAL_GERAL, HISTORICO: `Pagamento pedido de compra ${pc.CODIGO} ${FLUXO}`, CENTRO_CUSTO: planos.get('02.01.001'), DATA_CONCILIACAO: venc, COMPETENCIA: venc.slice(0, 7), LIG_ID_CENTROCUSTO: 3 });
      vinculos.push({ tipo: 'P', titulo: pagar.length, lanc: l });
    }
  }

  // Despesas fixas de cada mês
  for (let d = new Date(inicio); d <= hoje; d.setMonth(d.getMonth() + 1)) {
    const mes = dataIso(d).slice(0, 7);
    for (const [plano, historico, dia, valor, fornecedor] of DESPESAS_FIXAS) {
      const venc = `${mes}-${String(dia).padStart(2, '0')}`;
      if (venc > ate) continue;
      const v = r2(valor * (0.95 + sorteio() * 0.1));
      pagar.push({ FILIAL: 1, DOCUMENTO: `${historico.slice(0, 3).toUpperCase()}${mes.replace('-', '')}`, FORNECEDOR: fornecedor, COMPRADOR: 1, VALOR: v, VENCIMENTO: venc,
        HISTORICO: `${historico} ${mes.slice(5)}/${mes.slice(0, 4)} ${FLUXO}`, CENTRO_CUSTO: planos.get(plano), DEPART: 3, VALOR_PAGO: v, DATA_PGTO: venc, DATA_LANCAMENTO: venc,
        PARCELA: '1/1', TIPO_PAGAMENTO: 2, COMPETENCIA: mes, LIBERADO_PAGAMENTO: 'S' });
      const l = novoLanc({ CONTA: plano.startsWith('03.01') ? SIC : BB, DATA_MVTO: venc, CREDITO_DEBITO: 'D', VALOR: v, HISTORICO: `${historico} ${FLUXO}`, CENTRO_CUSTO: planos.get(plano), DATA_CONCILIACAO: venc, COMPETENCIA: mes, LIG_ID_CENTROCUSTO: 3 });
      vinculos.push({ tipo: 'P', titulo: pagar.length, lanc: l });
    }
  }

  // Títulos antigos não recebidos viram inadimplentes (90 dias depois do vencimento); alguns a vencer são provisão
  for (const t of receber) {
    if (!t.VALOR_PAGO && t.VENCIMENTO < somaDias(ate, -120)) t.INADIMPLENCIA = somaDias(t.VENCIMENTO, 90);
    else if (!t.VALOR_PAGO && t.VENCIMENTO > ate && sorteio() < 0.1) t.PROVISAO = 'S';
    if (!t.INADIMPLENCIA) t.INADIMPLENCIA = '0000-00-00';
    if (!t.PROVISAO) t.PROVISAO = 'N';
  }
  const lote = async (tabela, linhas) => { let primeiro = null; for (let i = 0; i < linhas.length; i += 500) { const id = await u.inserir('financeiro', tabela, linhas.slice(i, i + 500)); if (primeiro === null) primeiro = id; } return primeiro; };
  const idReceb = await lote('ct_receb', receber);
  const idPagar = await lote('ct_pagar', pagar);
  const idLanc = await lote('mv_conta', lanc);
  await lote('contas_mvtos', vinculos.map((v) => ({ CT_PAGAR_RECEB: (v.tipo === 'R' ? idReceb : idPagar) + v.titulo - 1, MVTO_CONTA: idLanc + v.lanc - 1, PAGAR_RECEB: v.tipo, COD_BAIXA: 0 })));
  await u.sql(`UPDATE ${T('financeiro', 'ct_mvto')} c SET
      SALDO_SISTEMA = (SELECT COALESCE(SUM(IF(m.CREDITO_DEBITO = 'C', m.VALOR, -m.VALOR)), 0) FROM ${T('financeiro', 'mv_conta')} m WHERE m.CONTA = c.CODIGO),
      SALDO_CONCILIADO = (SELECT COALESCE(SUM(IF(m.CREDITO_DEBITO = 'C', m.VALOR, -m.VALOR)), 0) FROM ${T('financeiro', 'mv_conta')} m WHERE m.CONTA = c.CODIGO AND m.CONCILIADO = 'S')`);
}
