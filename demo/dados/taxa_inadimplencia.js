// Contábil > Taxa de inadimplência: o condomínio fictício (empresa 4) e o fundo de publicidade (empresa 3) faturando
// os lojistas todo mês, no molde do ALAC:
//   - contas próprias no plano demo (9140 a 9142): faturamento a receber (sintética 1.1.40) com o condomínio e o fundo
//     de publicidade a receber;
//   - lotes de faturamento ("Taxa demo: ...") de janeiro do ano passado até o mês atual: débito na conta a receber
//     da empresa e crédito na receita (9035), status pela competência (encerrada ou aberta);
//   - títulos a receber dos lojistas (documento "TX-DEMO-..."): a maioria paga no vencimento, alguns pagos com atraso
//     (meses depois, para a posição histórica mudar de mês para mês) e alguns em aberto (vencidos e a vencer);
//   - o parâmetro "Contas do faturamento" das duas empresas pela API (com o log de alterações): a empresa 4 com a
//     analítica 9141 e a 3 com a sintética 9140 trocada depois para a 9142, para o histórico.
// Rodar depois de dados/demonstrativo_anual.js (contas 9035 e competências das empresas 3 e 4). Reexecutável: lotes e
// títulos de uma geração anterior são apagados.
const u = require('./util');

const PREFIXO = 'Taxa demo: ';
const DOC = 'TX-DEMO-';
const RECEITA = 9035;
const EMPRESAS = [
  // filial, conta a receber, valor base por lojista, nome do faturamento
  [4, 9141, 1850, 'Taxa condominial'],
  [3, 9142, 420, 'Fundo de publicidade'],
];
const CONTAS = [
  [9140, '1.1.40', 'Faturamento a receber dos lojistas', 'S'],
  [9141, '1.1.40.01', 'Condomínio a receber', 'A'],
  [9142, '1.1.40.02', 'Fundo de publicidade a receber', 'A'],
];

let semente = 20261212;
const sortear = (n) => {
  semente = (semente * 1103515245 + 12345) % 2147483648;
  return semente % n;
};
const mm = (m) => String(m).padStart(2, '0');
const iso = (ano, m, d) => {
  const fim = new Date(Date.UTC(ano, m, 0)).getUTCDate();
  return `${ano}-${mm(m)}-${String(Math.min(d, fim)).padStart(2, '0')}`;
};
const somarMeses = (ano, m, n) => {
  const t = ano * 12 + (m - 1) + n;
  return [Math.floor(t / 12), (t % 12) + 1];
};

async function criarContas() {
  const T = u.T;
  for (const [codigo, cod, nome, anaSin] of CONTAS) {
    const [x] = await u.sql(`SELECT COUNT(*) qtd FROM ${T('principal', 'plano_contabil')} WHERE CODIGO = ?`, [codigo]);
    if (!x.qtd) {
      await u.inserir('principal', 'plano_contabil', [{
        FILIAL: 1, CODIGO: codigo, NOME: nome, ANA_SIN: anaSin, NIVEL: cod.split('.').length, COD_CONTABIL: cod, TIPO_CONTA: 'A', ATIVA: 'S',
        COD_RELACIONAL: String(codigo), DEB_CRE: 'D', ID_CONTA_TITULAR: 0, REL_BALANCETE: 'T', DATA_CADASTRO: u.dia(-60), DATA_ALTERACAO: u.dia(-60),
      }]);
    }
  }
}

async function limpar() {
  const T = u.T;
  const antigos = await u.sql(`SELECT ID_LOTE FROM ${T('principal', 'contabil_lote')} WHERE HISTORICO LIKE ?`, [`${PREFIXO}%`]);
  if (antigos.length) {
    const ids = antigos.map((l) => l.ID_LOTE);
    await u.sql(`DELETE FROM ${T('principal', 'contabil_lote_mvto')} WHERE LIG_ID_LOTE IN (?)`, [ids]);
    await u.sql(`DELETE FROM ${T('principal', 'contabil_lote')} WHERE ID_LOTE IN (?)`, [ids]);
  }
  await u.sql(`DELETE FROM ${T('financeiro', 'ct_receb')} WHERE DOCUMENTO LIKE ?`, [`${DOC}%`]);
}

async function gerar(ctx) {
  const T = u.T;
  for (const [banco, tabela] of [['principal', 'contabil_lote'], ['principal', 'plano_contabil'], ['principal', 'empresa_parametros'], ['financeiro', 'ct_receb']]) {
    if (!(await u.existeTabela(banco, tabela))) {
      ctx.avisos.push(`Taxa de inadimplência: o banco demo não tem a tabela ${tabela}.`);
      return;
    }
  }
  const [receita] = await u.sql(`SELECT COUNT(*) qtd FROM ${T('principal', 'plano_contabil')} WHERE CODIGO = ?`, [RECEITA]);
  if (!receita.qtd) {
    ctx.avisos.push('Taxa de inadimplência: falta a conta 9035 no plano demo (rode dados/resumo_balancete.js antes).');
    return;
  }
  await criarContas();
  await limpar();

  // Lojistas: os 16 primeiros clientes ativos do demo
  const lojistas = await u.sql(`SELECT CODIGO FROM ${T('publico', 'cad_clie')} WHERE CODIGO > 0 ORDER BY CODIGO LIMIT 16`);
  // Plano, tipo de recebimento, departamento e vendedor de um título que já existe (as chaves estrangeiras do ct_receb)
  const [modelo] = await u.sql(`SELECT CENTRO_CUSTO, TIPO_RECEBIMENTO, DEPART, VENDEDOR FROM ${T('financeiro', 'ct_receb')}
    WHERE TIPO_RECEBIMENTO > 0 AND DOCUMENTO NOT LIKE ? ORDER BY CODIGO LIMIT 1`, [`${DOC}%`]);
  if (!modelo) {
    ctx.avisos.push('Taxa de inadimplência: o demo não tem nenhum título a receber para copiar o tipo de recebimento.');
    return;
  }
  const hoje = u.dia(0);
  const anoAtual = Number(hoje.slice(0, 4));
  const mesAtual = Number(hoje.slice(5, 7));
  let lancamentos = 0;
  let titulos = 0;

  for (const [filial, conta, base, nome] of EMPRESAS) {
    const competencias = await u.sql(`SELECT CODIGO, EXERCICIO, COMPETENCIA, STATUS FROM ${T('principal', 'contabil_competencia')} WHERE FILIAL = ?`, [filial]);
    const porPeriodo = new Map(competencias.map((c) => [c.EXERCICIO * 100 + c.COMPETENCIA, c]));
    for (let [ano, m] = [anoAtual - 1, 1]; ano * 100 + m <= anoAtual * 100 + mesAtual; [ano, m] = somarMeses(ano, m, 1)) {
      const comp = porPeriodo.get(ano * 100 + m);
      const status = comp && comp.STATUS === 'E' ? 'E' : (comp ? 'A' : 'E');
      // Reajuste em janeiro do ano atual e lojistas a mais no fim de ano
      const reajuste = ano === anoAtual ? 1.06 : 1;
      const valores = lojistas.map((l, i) => Math.round(base * reajuste * (0.8 + (i % 5) * 0.12) * 100) / 100);
      const total = Math.round(valores.reduce((s, v) => s + v, 0) * 100) / 100;
      const dia = iso(ano, m, 1);
      const id = await u.inserir('principal', 'contabil_lote', [{
        FILIAL: filial, EXERCICIO: ano, COMPETENCIA: m, DATA_LANCAMENTO: dia, DATA_CADASTRO: dia, DATA_ALTERACAO: dia,
        LIG_ID_COMPETENCIA: comp ? comp.CODIGO : 0, TOTAL_LOTE: total, STATUS: status, LIG_ID_HISTORICO: 0,
        HISTORICO: `${PREFIXO}${nome.toLowerCase()} ${mm(m)}/${ano}`, CONTA_DEBITO: 0, CONTA_CREDITO: 0, MODULO: 'M', LIG_ID_CHAVE: 0, LIG_ID_CODBAIXA: 0, BAIXA_MULTIPLA: 'N',
      }]);
      await u.inserir('principal', 'contabil_lote_mvto', [{
        LIG_ID_LOTE: id, EXERCICIO: ano, COMPETENCIA: m, DEB_CRE: 'D', LIG_ID_DEBITO: conta, LIG_ID_CREDITO: RECEITA,
        VALOR: total, HISTORICO: `${nome} dos lojistas ${mm(m)}/${ano}`, STATUS: status, CHAVE_MVTO: 0, DOCUMENTO: '',
        COD_BAIXA: 0, TIPO_LANCAMENTO: 'D', LOTE_EXPORTACAO: 0, LIG_ID_HISTORICO: 0,
      }]);
      lancamentos += 1;

      // Títulos: vencem no dia 10 do mês; ~80% pagos em dia, ~12% pagos com 1 a 4 meses de atraso, ~8% em aberto
      for (const [i, l] of lojistas.entries()) {
        const vencimento = iso(ano, m, 10);
        const sorte = sortear(100);
        let pago = null;
        if (sorte < 80) pago = iso(ano, m, 8 + sortear(4));
        else if (sorte < 92) {
          const [a2, m2] = somarMeses(ano, m, 1 + sortear(4));
          pago = iso(a2, m2, 5 + sortear(20));
        }
        if (pago && pago > hoje) pago = null;
        await u.sql(`INSERT INTO ${T('financeiro', 'ct_receb')} (FILIAL, DOCUMENTO, CLIENTE, VALOR, VENCIMENTO, HISTORICO, CENTRO_CUSTO, SERIE, DEPART,
          VALOR_PAGO, DATA_PGTO, TIPO_RECEBIMENTO, COMPETENCIA, VENDEDOR, DATA_LANCAMENTO, CHAVE_MVTO, PARCELA, AGRUP_ORIGEM, AGRUP_DESTINO)
          VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?, ?, ?, ?, 0, 1, 0, 0)`,
        [filial, `${DOC}${filial}-${ano}${mm(m)}-${i + 1}`, l.CODIGO, valores[i], vencimento, `${nome} ${mm(m)}/${ano} (demo)`, modelo.CENTRO_CUSTO, modelo.DEPART,
          pago ? valores[i] : 0, pago || '0000-00-00', modelo.TIPO_RECEBIMENTO, `${mm(m)}/${ano}`, modelo.VENDEDOR, iso(ano, m, 1)]);
        titulos += 1;
      }
    }
  }

  // Parâmetro das empresas pela API (log de alterações): a 3 passa pela sintética antes de ficar com a analítica
  await u.api('PUT', '/parametros_sistema/empresa/4', { inadimplencia_contas_faturamento: '9141' });
  await u.api('PUT', '/parametros_sistema/empresa/3', { inadimplencia_contas_faturamento: '9140' });
  await u.api('PUT', '/parametros_sistema/empresa/3', { inadimplencia_contas_faturamento: '9142' });

  ctx.contagem['Lançamentos do faturamento da taxa de inadimplência (empresas 3 e 4)'] = lancamentos;
  ctx.contagem['Títulos dos lojistas da taxa de inadimplência'] = titulos;
}

module.exports = { gerar };
