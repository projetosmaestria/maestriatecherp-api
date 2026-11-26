// CRM e BI > Vendas e Faturamento > Segmentação de grade: 25 meses de notas de saída fictícias (cad_nf + mvto_produtos,
// por SQL) com as variações dos produtos com grade (cad_prod.GRADE, criados por dados/grades.js e dados/produtos.js),
// para o ranking por grade ter Pareto, curva ABC e a posição no ano anterior (as grades trocam de posição de um ano
// para o outro: umas sobem, outras caem e uma só começa a vender neste ano). Poucos clientes concentram as compras e
// algumas notas são canceladas. Nos últimos 45 dias, algumas vendas têm devolução de venda parcial (transação de
// devolução de venda, TIPO 'D' / ENT_SAI 'E'), para os painéis mostrarem o faturamento "líquido de devoluções".
// Tudo fictício e determinístico.
// Sozinho: node demo/dados/grades_analise.js [--limpar]   (depois de dados/pessoas.js, dados/faturamento.js e dados/grades.js)
const u = require('./util');

const MARCA = 'demo:grades';
const MESES = 25;
const r2 = (v) => Math.round(v * 100) / 100;
const DIA = 86400000;
const dataIso = (d) => new Date(d).toLocaleDateString('sv-SE');

// Sorteio próprio (não mexe na sequência dos outros geradores)
let semente = 20261118;
const sorteio = () => { semente = (semente * 1103515245 + 12345) % 2147483648; return semente / 2147483648; };
const entre = (min, max) => min + Math.floor(sorteio() * (max - min + 1));

async function limpar() {
  const T = u.T;
  const antigas = (await u.sql(`SELECT CODIGO FROM ${T('principal', 'cad_nf')} WHERE OBSERVACOES = ?`, [MARCA])).map((l) => l.CODIGO);
  if (antigas.length) {
    await u.sql(`DELETE FROM ${T('principal', 'mvto_produtos')} WHERE TIPO = 'F' AND CHAVE_MVTO IN (?)`, [antigas]);
    await u.sql(`DELETE FROM ${T('principal', 'vend_nf')} WHERE COD_NF IN (?)`, [antigas]);
    await u.sql(`DELETE FROM ${T('principal', 'cad_nf')} WHERE CODIGO IN (?)`, [antigas]);
  }
  return antigas.length;
}

async function gerar(ctx) {
  const T = u.T;
  await limpar();
  const [transacao] = await u.sql(`SELECT CODIGO, FILIAL FROM ${T('principal', 'transacoes')} WHERE TIPO = 'V' AND ENT_SAI = 'S' AND GERAR_BI = 'S' ORDER BY CODIGO LIMIT 1`);
  const clientes = (await u.sql(`SELECT CODIGO FROM ${T('publico', 'cad_clie')} ORDER BY CODIGO`)).map((l) => l.CODIGO);
  const variacoes = await u.sql(`SELECT p.CODIGO produto, p.GRADE grade FROM ${T('publico', 'cad_prod')} p
      JOIN ${T('publico', 'grades')} g ON g.CODIGO = p.GRADE WHERE p.GRADE <> 0 ORDER BY p.GRADE, p.CODIGO`);
  if (!transacao || !clientes.length || !variacoes.length) { console.warn('grades_analise: sem transação de venda com Gerar BI, clientes ou grades; nada gerado'); return 0; }

  const porGrade = new Map();
  for (const v of variacoes) {
    if (!porGrade.has(v.grade)) porGrade.set(v.grade, []);
    porGrade.get(v.grade).push(v.produto);
  }
  const grades = [...porGrade.keys()];
  // Peso de cada grade em cada ano (curva de Pareto) e preço base; no ano anterior a ordem é outra (umas sobem,
  // outras caem) e a última grade só passa a vender nos últimos 12 meses
  const peso = (indice, recente) => {
    const posicao = recente ? indice : (indice * 7 + 3) % grades.length;
    return Math.pow(0.78, posicao);
  };
  const novaNoAno = grades[grades.length - 1];
  const precoGrade = new Map(grades.map((g, i) => [g, 39.9 + ((g * 53 + i * 17) % 220)]));

  const hoje = new Date(); hoje.setHours(12, 0, 0, 0);
  const inicio = new Date(hoje.getFullYear(), hoje.getMonth() - (MESES - 1), 1, 12);
  const corte = new Date(hoje.getFullYear() - 1, hoje.getMonth(), hoje.getDate(), 12);
  const totalDias = Math.round((hoje - inicio) / DIA);
  let numero = 50001;
  let notas = 0;
  const recentes = []; // vendas dos últimos 45 dias (candidatas a devolução)
  const inicioDevolucao = new Date(hoje.getTime() - 45 * DIA);
  for (let d = 0; d <= totalDias; d++) {
    const data = new Date(inicio.getTime() + d * DIA);
    if (data.getDay() === 0) continue;
    const recente = data >= corte;
    // Sazonalidade: mais vendas antes do fim do ano e na volta às aulas
    const mes = data.getMonth();
    const fator = 1 + (mes >= 9 ? 0.6 : 0) + (mes <= 1 ? 0.3 : 0) + d / totalDias * 0.3;
    const qtdNotas = Math.max(0, Math.round(1.6 * fator + (sorteio() - 0.5) * 2));
    const disponiveis = grades.filter((g) => recente || g !== novaNoAno);
    const pesos = disponiveis.map((g) => peso(grades.indexOf(g), recente));
    const somaPesos = pesos.reduce((s, p) => s + p, 0);
    for (let k = 0; k < qtdNotas; k++) {
      const cliente = clientes[Math.floor(Math.pow(sorteio(), 2.4) * clientes.length)];
      const vendedor = sorteio() < 0.6 ? 2 : 1;
      const itens = [];
      const usados = new Set();
      for (let i = 0, n = entre(1, 3); i < n; i++) {
        let alvo = sorteio() * somaPesos;
        let grade = disponiveis[0];
        for (let j = 0; j < disponiveis.length; j++) { alvo -= pesos[j]; if (alvo <= 0) { grade = disponiveis[j]; break; } }
        const lista = porGrade.get(grade);
        // As primeiras variações (tamanhos/cores mais procurados) vendem mais
        const produto = lista[Math.floor(Math.pow(sorteio(), 1.8) * lista.length)];
        if (usados.has(produto)) continue;
        usados.add(produto);
        const quantidade = entre(1, 12);
        const unitario = r2(precoGrade.get(grade) * (recente ? 1.06 : 1));
        const total = r2(quantidade * unitario);
        itens.push({ produto, quantidade, unitario, total, desconto: sorteio() < 0.25 ? r2(total * entre(3, 10) / 100) : 0 });
      }
      if (!itens.length) continue;
      const bruto = r2(itens.reduce((s, i) => s + i.total, 0));
      const desconto = r2(itens.reduce((s, i) => s + i.desconto, 0));
      const dia = dataIso(data);
      const r = await u.sql(`INSERT INTO ${T('principal', 'cad_nf')} SET FILIAL = ?, SERIE = 1, NUMERO_NF = ?, TRANSACAO = ?, CLI_FOR = 'C',
          CODIGO_CLI_FOR = ?, DATA_EMISSAO = ?, DATA_SAIDA_ENTRADA = ?, DATA_CADASTRO = ?, SITUACAO_NFE = 'N',
          TOTAL_PRODUTOS = ?, DESC_PROD = ?, TOTAL_NF = ?, FORMA_PAGAMENTO = ?, VAL_PROD_MANIP = ?, VEND1 = ?, CANCELADA = ?, OBSERVACOES = ?`,
      [transacao.FILIAL, numero++, transacao.CODIGO, cliente, dia, dia, dia, bruto, desconto, r2(bruto - desconto),
        [2, 3, 4, 6][entre(0, 3)], bruto, vendedor, sorteio() < 0.02 ? 'S' : 'N', MARCA]);
      await u.inserir('principal', 'vend_nf', [{ COD_NF: r.insertId, VENDEDOR: vendedor, SEQ: 1, BASE_PROD: r2(bruto - desconto) }]);
      await u.inserir('principal', 'mvto_produtos', itens.map((i, n) => ({
        CHAVE_MVTO: r.insertId, ITEM: n + 1, TIPO: 'F', ENT_SAI: 'S', PRODUTO: i.produto, UNIDADE: 'UN', CFOP: '5.102',
        QUANTIDADE: i.quantidade, VALOR_UNITARIO: i.unitario, TOTAL: i.total, VALOR_DESCONTO: i.desconto,
        CUSTO_MEDIO: r2(i.unitario * 0.55), ULT_CUSTO: r2(i.unitario * 0.57), SETOR: 1, DATA_MVTO: dia, MOV_SALDO: 'N',
      })));
      if (data >= inicioDevolucao && itens.length) recentes.push({ nota: r.insertId, cliente, vendedor, itens, data });
      notas++;
    }
  }
  const devolucoes = await gerarDevolucoes(recentes, hoje);
  if (ctx && ctx.contagem) ctx.contagem['Grades (análise)'] = `${notas} notas em ${MESES} meses e ${devolucoes} devoluções de venda`;
  return notas;
}

/**
 * Devolução de venda parcial de 4 vendas recentes (a primeira, duas do meio e a penúltima das candidatas): metade
 * (pelo menos 1) da quantidade do primeiro item, 3 dias depois da venda (nunca depois de hoje), pela transação de
 * devolução de venda da empresa. Vale o mesmo critério dos painéis: transação TIPO 'D' com ENT_SAI 'E'.
 */
async function gerarDevolucoes(recentes, hoje) {
  const T = u.T;
  const [tx] = await u.sql(`SELECT CODIGO, FILIAL FROM ${T('principal', 'transacoes')} WHERE TIPO = 'D' AND ENT_SAI = 'E' AND ATIVA = 'S' AND FILIAL = 1 ORDER BY CODIGO LIMIT 1`);
  if (!tx || recentes.length < 4) return 0;
  const escolhidas = [0, Math.floor(recentes.length / 3), Math.floor((recentes.length * 2) / 3), recentes.length - 2].map((i) => recentes[i]);
  let numero = 59001;
  let feitas = 0;
  for (const v of escolhidas) {
    const item = v.itens[0];
    const quantidade = Math.max(1, Math.floor(item.quantidade / 2));
    const total = r2(quantidade * item.unitario);
    const desconto = item.desconto ? r2(item.desconto * quantidade / item.quantidade) : 0;
    const dia = dataIso(Math.min(hoje.getTime(), v.data.getTime() + 3 * DIA));
    const r = await u.sql(`INSERT INTO ${T('principal', 'cad_nf')} SET FILIAL = ?, SERIE = 1, NUMERO_NF = ?, TRANSACAO = ?, CLI_FOR = 'C',
        CODIGO_CLI_FOR = ?, DATA_EMISSAO = ?, DATA_SAIDA_ENTRADA = ?, DATA_CADASTRO = ?, SITUACAO_NFE = 'N',
        TOTAL_PRODUTOS = ?, DESC_PROD = ?, TOTAL_NF = ?, FORMA_PAGAMENTO = 2, VAL_PROD_MANIP = ?, VEND1 = ?, CANCELADA = 'N', OBSERVACOES = ?`,
    [tx.FILIAL, numero++, tx.CODIGO, v.cliente, dia, dia, dia, total, desconto, r2(total - desconto), total, v.vendedor, MARCA]);
    await u.inserir('principal', 'vend_nf', [{ COD_NF: r.insertId, VENDEDOR: v.vendedor, SEQ: 1, BASE_PROD: r2(total - desconto) }]);
    await u.inserir('principal', 'mvto_produtos', [{
      CHAVE_MVTO: r.insertId, ITEM: 1, TIPO: 'F', ENT_SAI: 'E', PRODUTO: item.produto, UNIDADE: 'UN', CFOP: '1.202',
      QUANTIDADE: quantidade, VALOR_UNITARIO: item.unitario, TOTAL: total, VALOR_DESCONTO: desconto,
      CUSTO_MEDIO: r2(item.unitario * 0.55), ULT_CUSTO: r2(item.unitario * 0.57), SETOR: 1, DATA_MVTO: dia, MOV_SALDO: 'N',
    }]);
    feitas++;
  }
  return feitas;
}

module.exports = { gerar };

if (require.main === module) {
  (async () => {
    if (process.argv.includes('--limpar')) { console.log(`Grades: ${await limpar()} notas removidas`); return; }
    console.log(`Grades: ${await gerar()} notas`);
  })().then(() => u.fechar()).catch((e) => { console.error(e); process.exit(1); });
}
