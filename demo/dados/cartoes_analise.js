// CRM e BI > Financeiro > Cartões: 14 meses de vendas no cartão (cartao_mvtos, por SQL: a API não grava lançamento
// de cartão sem título) nos cartões do Banco do Brasil e do Sicredi criados por dados/conciliadora.js — à vista,
// parcelado (até 6x) e débito, com o que já foi recebido, o que falta receber (agenda) e alguns atrasados (crédito
// previsto que passou sem baixa). Tudo fictício; ficam marcados pelo histórico para serem refeitos.
// Sozinho: node demo/dados/cartoes_analise.js [--limpar]   (depois de dados/conciliadora.js)
const u = require('./util');

const HISTORICO = 'Análise de cartões (demo)';
const MESES = 14;
const r2 = (v) => Math.round(v * 100) / 100;

async function limpar() {
  await u.sql(`DELETE FROM ${u.T('financeiro', 'cartao_mvtos')} WHERE HISTORICO = ?`, [HISTORICO]);
}

async function gerar(ctx) {
  const T = u.T;
  await limpar();
  const cartoes = await u.sql(`SELECT c.CONTA conta, c.CARTAO cartao, c.NOME nome, c.TIPO_CAR tipo, c.JUROS juros FROM ${T('financeiro', 'ct_cartao')} c ORDER BY c.CONTA, c.CARTAO`);
  if (!cartoes.length) throw new Error('Análise de cartões: rode antes dados/conciliadora.js (cartões das contas)');
  // Peso de cada cartão nas vendas (Visa e Master vendem mais; Hipercard e o link do Sicredi, pouco)
  const peso = (c) => (/visa crédito$/i.test(c.nome) ? 5 : /master/i.test(c.nome) ? 4 : /elo/i.test(c.nome) ? 3 : /maestro/i.test(c.nome) ? 2 : 1);
  const sorteio = cartoes.flatMap((c) => Array(peso(c)).fill(c));

  const hoje = u.dia(0);
  const linhas = [];
  let nsu = 610000;
  for (let d = -MESES * 30; d <= 0; d++) {
    const venda = u.dia(d);
    const semana = new Date(`${venda}T12:00:00`).getDay();
    // Movimento cresce ao longo do tempo e é maior no fim de semana e em dezembro
    let vendas = u.inteiro(2, 5) + (semana === 5 || semana === 6 ? 3 : 0) + Math.floor((MESES * 30 + d) / 120);
    if (venda.slice(5, 7) === '12') vendas += 4;
    if (semana === 0) vendas = u.inteiro(0, 2);
    for (let v = 0; v < vendas; v++) {
      const c = u.escolher(sorteio);
      const debito = c.tipo === 'D';
      const parcelas = debito ? 1 : u.escolher([1, 1, 1, 2, 3, 3, 4, 5, 6]);
      const total = debito ? u.inteiro(1500, 18000) / 100 : u.inteiro(3000, 160000) / 100;
      const taxa = debito ? 1.49 : parcelas > 1 ? 3.79 : Number(c.juros) || 3.19;
      nsu += u.inteiro(1, 40);
      const autorizacao = String(u.inteiro(100000, 999999));
      for (let p = 1; p <= parcelas; p++) {
        const bruto = p === parcelas ? r2(total - r2(total / parcelas) * (parcelas - 1)) : r2(total / parcelas);
        const credito = debito ? u.dia(d + 1) : u.dia(d + 30 * p);
        // Recebido: crédito já passou (com 4% que ficaram sem baixa: atrasados); futuro: a receber
        const atrasado = credito < hoje && u.chance(credito > u.dia(-60) ? 0.12 : 0.02);
        linhas.push({
          CONTA: c.conta, CARTAO: c.cartao, PARCELA: p, VALOR_BRUTO: bruto, VALOR_LIQ: r2(bruto * (1 - taxa / 100)), JUROS: taxa,
          DATA_LANCAMENTO: venda, DATA_CREDITO: credito, HISTORICO, BAIXADO: credito < hoje && !atrasado ? 'S' : 'N',
          CLIENTE: 0, DOC_CARTAO: String(nsu), AUTORIZACAO_CARTAO: autorizacao,
        });
      }
    }
  }
  for (let i = 0; i < linhas.length; i += 500) await u.inserir('financeiro', 'cartao_mvtos', linhas.slice(i, i + 500));
  if (ctx && ctx.contagem) ctx.contagem['Cartões (análise)'] = `${linhas.length} lançamentos em ${MESES} meses`;
  return linhas.length;
}

module.exports = { gerar };

if (require.main === module) {
  (async () => {
    if (process.argv.includes('--limpar')) { await limpar(); console.log('Análise de cartões: lançamentos removidos'); return; }
    const qtd = await gerar();
    console.log(`Análise de cartões: ${qtd} lançamentos`);
  })().then(() => u.fechar()).catch((e) => { console.error(e); process.exit(1); });
}
