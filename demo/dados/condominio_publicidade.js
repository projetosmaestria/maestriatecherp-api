// Contábil > Condomínio e publicidade a receber: completa os títulos da Taxa de inadimplência (empresas 4 e 3) com o
// que aquela tela não tem: parcelas que vencem nos próximos três meses, algumas já pagas (recebido antecipado), e um
// título pago em parte (o pago fica com o valor recebido e o que falta é um título novo, lançado no dia da baixa).
// Documentos "CP-DEMO-...". Rodar depois de dados/taxa_inadimplencia.js. Pode rodar de novo: apaga e recria.
const u = require('./util');

const DOC = 'CP-DEMO-';
const EMPRESAS = [[4, 1850, 'Taxa condominial'], [3, 420, 'Fundo de publicidade']];

async function gerar(ctx) {
  const T = u.T;
  await u.sql(`DELETE FROM ${T('financeiro', 'ct_receb')} WHERE DOCUMENTO LIKE ?`, [`${DOC}%`]);
  const lojistas = await u.sql(`SELECT CODIGO FROM ${T('publico', 'cad_clie')} WHERE CODIGO > 0 ORDER BY CODIGO LIMIT 6`);
  const [modelo] = await u.sql(`SELECT CENTRO_CUSTO, TIPO_RECEBIMENTO, DEPART, VENDEDOR FROM ${T('financeiro', 'ct_receb')} WHERE DOCUMENTO LIKE 'TX-DEMO-%' LIMIT 1`);
  if (!modelo) {
    ctx.avisos.push('Condomínio e publicidade a receber: rode dados/taxa_inadimplencia.js antes.');
    return;
  }
  const hoje = u.dia(0);
  let titulos = 0;
  const titulo = async (filial, documento, cliente, valor, vencimento, historico, { pago = null, lancado = hoje, parcial = 'N' } = {}) => {
    await u.sql(`INSERT INTO ${T('financeiro', 'ct_receb')} (FILIAL, DOCUMENTO, CLIENTE, VALOR, VENCIMENTO, HISTORICO, CENTRO_CUSTO, SERIE, DEPART,
      VALOR_PAGO, DATA_PGTO, TIPO_RECEBIMENTO, COMPETENCIA, VENDEDOR, DATA_LANCAMENTO, CHAVE_MVTO, PARCELA, AGRUP_ORIGEM, AGRUP_DESTINO, PARCIAL)
      VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?, ?, ?, ?, 0, 1, 0, 0, ?)`,
    [filial, documento, cliente, valor, vencimento, historico, modelo.CENTRO_CUSTO, modelo.DEPART, pago ? valor : 0, pago || '0000-00-00',
      modelo.TIPO_RECEBIMENTO, `${vencimento.slice(5, 7)}/${vencimento.slice(0, 4)}`, modelo.VENDEDOR, lancado, parcial]);
    titulos += 1;
  };
  for (const [filial, base, nome] of EMPRESAS) {
    for (let m = 1; m <= 3; m += 1) {
      const d = new Date(Date.UTC(Number(hoje.slice(0, 4)), Number(hoje.slice(5, 7)) - 1 + m, 10)).toISOString().slice(0, 10);
      for (const [i, l] of lojistas.entries()) {
        // Lançados há 60 dias; os dois primeiros lojistas já pagaram a parcela do mês que vem
        await titulo(filial, `${DOC}${filial}-${m}-${i + 1}`, l.CODIGO, base + i * 45.5, d, `${nome} ${d.slice(5, 7)}/${d.slice(0, 4)} (demo)`, { lancado: u.dia(-60), pago: m === 1 && i < 2 ? u.dia(-5) : null });
      }
    }
    // Vencido há 40 dias e pago em parte há 10
    const venc = u.dia(-40);
    const doc = `${DOC}${filial}-PARCIAL`;
    await titulo(filial, doc, lojistas[2].CODIGO, base * 0.4, venc, `${nome} (demo, parte paga)`, { pago: u.dia(-10), lancado: u.dia(-70), parcial: 'S' });
    await titulo(filial, doc, lojistas[2].CODIGO, base * 0.6, venc, `${nome} (demo, saldo)`, { lancado: u.dia(-10) });
  }
  ctx.contagem['Títulos a vencer, antecipados e pagos em parte (condomínio e publicidade)'] = titulos;
}

module.exports = { gerar };
if (require.main === module) {
  const ctx = { avisos: [], contagem: {} };
  gerar(ctx).then(() => { console.log(ctx); process.exit(0); }).catch((e) => { console.error(e); process.exit(1); });
}
