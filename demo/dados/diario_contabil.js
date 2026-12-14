// Contábil > Relatório diário: um mês cheio de lançamentos fictícios (abril do ano atual, empresa 2) para o livro diário
// sair com várias folhas e o transporte de uma folha para a outra ("a transportar" / "de transporte") nos prints da wiki.
// Os históricos variam de tamanho (alguns quebram em duas ou três linhas no PDF) e alguns lançamentos têm documento.
// Roda depois de dados/lotes_contabeis.js, que recria os lotes fora das competências (inclusive estes), e usa as contas
// 9101 a 9110 que ele inclui no plano financeiro. A empresa 2 fica de fora dos prints do razão e dos lotes.
// Reexecutável: os lotes desta etapa (histórico "Diário demo: ...") são recriados.
const u = require('./util');

const PREFIXO = 'Diário demo: ';
const [CAIXA, BANCO, A_RECEBER, REPASSES, PROP_CC, REC_ALUGUEL, REC_TAXA, , , IPTU] = [9101, 9102, 9103, 9104, 9105, 9106, 9107, 9108, 9109, 9110];
const IMOVEIS = ['Sala Demo 101', 'Sala Demo 204', 'Loja Demo 12', 'Casa Demo Jardim', 'Apartamento Demo 305', 'Galpão Demo Norte', 'Sala Demo 610'];
const LOCATARIOS = ['Locatária Exemplo Ltda', 'Comércio Fictício ME', 'Pedro Exemplo da Silva', 'Clínica Demonstração', 'Escritório Modelo S/S'];

// Sequência fixa (os prints saem iguais a cada geração)
let semente = 20260401;
const sortear = (n) => {
  semente = (semente * 1103515245 + 12345) % 2147483648;
  return semente % n;
};
const valor = (min, max) => Math.round((min + sortear(Math.round((max - min) * 100)) / 100) * 100) / 100;

async function gerar(ctx) {
  const T = u.T;
  for (const tabela of ['contabil_competencia', 'contabil_lote', 'contabil_lote_mvto', 'plano_financeiro']) {
    if (!(await u.existeTabela('principal', tabela))) { ctx.avisos.push(`Relatório diário: o banco demo não tem a tabela ${tabela}.`); return; }
  }
  const ano = Number(u.dia(0).slice(0, 4));
  const [comp] = await u.sql(`SELECT CODIGO, STATUS FROM ${T('principal', 'contabil_competencia')} WHERE FILIAL = 2 AND EXERCICIO = ? AND COMPETENCIA = 4`, [ano]);
  if (!comp) { ctx.avisos.push(`Relatório diário: a competência 04/${ano} da empresa 2 não existe (rode dados/competencias.js antes).`); return; }
  const contas = await u.sql(`SELECT CODIGO FROM ${T('principal', 'plano_financeiro')} WHERE CODIGO BETWEEN 9101 AND 9110`);
  if (contas.length < 10) { ctx.avisos.push('Relatório diário: as contas 9101 a 9110 não estão no plano financeiro (rode dados/lotes_contabeis.js antes).'); return; }

  const antigos = await u.sql(`SELECT ID_LOTE FROM ${T('principal', 'contabil_lote')} WHERE HISTORICO LIKE ?`, [`${PREFIXO}%`]);
  if (antigos.length) {
    const ids = antigos.map((l) => l.ID_LOTE);
    await u.sql(`DELETE FROM ${T('principal', 'contabil_lote_mvto')} WHERE LIG_ID_LOTE IN (?)`, [ids]);
    await u.sql(`DELETE FROM ${T('principal', 'contabil_lote')} WHERE ID_LOTE IN (?)`, [ids]);
  }

  // Dias úteis de abril
  const dias = [];
  for (let d = 1; d <= 30; d++) {
    const data = new Date(Date.UTC(ano, 3, d));
    if (data.getUTCDay() !== 0 && data.getUTCDay() !== 6) dias.push(`${ano}-04-${String(d).padStart(2, '0')}`);
  }

  let lotes = 0;
  let lancamentos = 0;
  for (const [i, dia] of dias.entries()) {
    const imovel = IMOVEIS[sortear(IMOVEIS.length)];
    const locatario = LOCATARIOS[sortear(LOCATARIOS.length)];
    const aluguel = valor(1200, 6800);
    const taxa = Math.round(aluguel * 8) / 100;
    const doc = `REC${String(4100 + i).padStart(6, '0')}`;
    const itens = [
      {
        debito: BANCO, credito: A_RECEBER, valor: aluguel, documento: doc,
        historico: i % 4 === 0
          ? `Recebimento do aluguel de 04/${ano} do imóvel ${imovel} com multa de 2% e juros de mora por atraso de ${3 + sortear(15)} dias, conforme contrato de locação de ${locatario}`
          : `Aluguel 04/${ano} ${imovel} LOC: ${locatario}`,
      },
      { debito: PROP_CC, credito: REC_TAXA, valor: taxa, documento: doc, historico: `Taxa de administração ${imovel} REF: 04/${ano}` },
    ];
    if (i % 3 === 0) itens.push({ debito: REPASSES, credito: BANCO, valor: Math.round((aluguel - taxa) * 100) / 100, documento: `REP${String(700 + i).padStart(5, '0')}`, historico: `Repasse ao proprietário do imóvel ${imovel} REF: 04/${ano}` });
    if (i % 5 === 2) itens.push({ debito: PROP_CC, credito: IPTU, valor: valor(80, 420), documento: '', historico: `IPTU ${ano} parcela 4/10 ${imovel}` });
    if (i % 7 === 4) itens.push({ debito: BANCO, credito: CAIXA, valor: valor(300, 2500), documento: '', historico: 'Depósito do caixa no banco' });
    if (i % 6 === 1) itens.push({ debito: A_RECEBER, credito: REC_ALUGUEL, valor: valor(1500, 5200), documento: '', historico: `Provisão do aluguel de 05/${ano} do imóvel ${imovel} a receber de ${locatario} (vencimento no dia 10)` });

    const total = Math.round(itens.reduce((s, l) => s + l.valor, 0) * 100) / 100;
    const id = await u.inserir('principal', 'contabil_lote', [{
      FILIAL: 2, EXERCICIO: ano, COMPETENCIA: 4, DATA_LANCAMENTO: dia, DATA_CADASTRO: dia, DATA_ALTERACAO: dia,
      LIG_ID_COMPETENCIA: comp.CODIGO, TOTAL_LOTE: total, STATUS: 'A', LIG_ID_HISTORICO: 0, HISTORICO: `${PREFIXO}movimento de ${dia.split('-').reverse().join('/')}`,
      CONTA_DEBITO: 0, CONTA_CREDITO: 0, MODULO: 'M', LIG_ID_CHAVE: 0, LIG_ID_CODBAIXA: 0, BAIXA_MULTIPLA: 'N',
    }]);
    await u.inserir('principal', 'contabil_lote_mvto', itens.map((l) => ({
      LIG_ID_LOTE: id, EXERCICIO: ano, COMPETENCIA: 4, DEB_CRE: 'D', LIG_ID_DEBITO: l.debito, LIG_ID_CREDITO: l.credito,
      VALOR: l.valor, HISTORICO: l.historico, STATUS: 'A', CHAVE_MVTO: 0, DOCUMENTO: l.documento,
      COD_BAIXA: 0, TIPO_LANCAMENTO: 'D', LOTE_EXPORTACAO: 0, LIG_ID_HISTORICO: 0,
    })));
    lotes++;
    lancamentos += itens.length;
  }
  ctx.contagem['Lotes do relatório diário (empresa 2, abril)'] = lotes;
  ctx.contagem['Lançamentos do relatório diário (empresa 2, abril)'] = lancamentos;
}

module.exports = { gerar };
