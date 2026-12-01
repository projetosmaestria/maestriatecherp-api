// CRM e BI > Vendas e Faturamento > Serviços: 14 meses de notas de serviço fictícias (cad_nf + mvto_servicos, por SQL)
// na transação "Prestação de serviços" (Gerar BI), com grupos e serviços de uma loja de materiais de construção:
// contratos mensais (manutenção predial, assistência e locação de equipamentos — alguns começam no meio do período
// e um é encerrado), serviços avulsos (instalação, montagem, corte e dobra) com poucos clientes concentrando o
// faturamento, custo nos itens (lucro e margem) e algumas notas canceladas. Tudo fictício e determinístico.
// Sozinho: node demo/dados/servicos_analise.js [--limpar]   (depois de dados/pessoas.js e dados/faturamento.js)
const u = require('./util');

const MARCA = 'demo:servicos';
const MESES = 14;
const TRANSACAO = 19;
const r2 = (v) => Math.round(v * 100) / 100;

// Sorteio próprio (não mexe na sequência dos outros geradores)
let semente = 20261031;
const sorteio = () => { semente = (semente * 1103515245 + 12345) % 2147483648; return semente / 2147483648; };
const entre = (min, max) => min + Math.floor(sorteio() * (max - min + 1));

const GRUPOS = [[1, 'Instalação e montagem'], [2, 'Locação de equipamentos'], [3, 'Contratos de manutenção'], [4, 'Oficina e corte']];
// [código, nome, grupo, preço, custo (% do preço), unidade de quantidade: horas/unidades]
const SERVICOS = [
  [1, 'Instalação hidráulica', 1, 95, 0.52],
  [2, 'Instalação elétrica', 1, 110, 0.5],
  [3, 'Montagem de esquadrias', 1, 180, 0.48],
  [4, 'Entrega e montagem de móveis planejados', 1, 420, 0.55],
  [5, 'Locação de betoneira (mensal)', 2, 650, 0.3],
  [6, 'Locação de andaime (mensal)', 2, 890, 0.28],
  [7, 'Locação de compactador (diária)', 2, 160, 0.35],
  [8, 'Manutenção predial (contrato mensal)', 3, 2400, 0.46],
  [9, 'Assistência técnica de bombas (contrato mensal)', 3, 980, 0.4],
  [10, 'Corte e dobra de ferro', 4, 14, 0.62],
  [11, 'Corte de vidro sob medida', 4, 38, 0.58],
  [12, 'Projeto de instalação (orçamento técnico)', 1, 750, 0.2],
];

async function limpar() {
  const T = u.T;
  const antigas = (await u.sql(`SELECT CODIGO FROM ${T('principal', 'cad_nf')} WHERE OBSERVACOES = ?`, [MARCA])).map((l) => l.CODIGO);
  if (antigas.length) {
    await u.sql(`DELETE FROM ${T('principal', 'mvto_servicos')} WHERE CHAVE_MVTO IN (?)`, [antigas]);
    await u.sql(`DELETE FROM ${T('principal', 'vend_nf')} WHERE COD_NF IN (?)`, [antigas]);
    await u.sql(`DELETE FROM ${T('principal', 'cad_nf')} WHERE CODIGO IN (?)`, [antigas]);
  }
  return antigas.length;
}

async function gerar(ctx) {
  const T = u.T;
  await limpar();

  // Grupos e serviços (cadastros) e a transação de prestação de serviços com "Gerar BI"
  for (const [codigo, nome] of GRUPOS) {
    await u.sql(`INSERT INTO ${T('publico', 'cad_sgru')} (CODIGO, NOME, DATA_CADASTRO) VALUES (?, ?, '2021-03-01')
        ON DUPLICATE KEY UPDATE NOME = VALUES(NOME)`, [codigo, nome]);
  }
  for (const [codigo, nome, grupo, valor, custo] of SERVICOS) {
    await u.sql(`INSERT INTO ${T('publico', 'cad_serv')} (CODIGO, APLICACAO, GRUPO, VALOR, CUSTO_MEDIO, ULT_CUSTO, DATA_CADASTRO, ATIVO)
        VALUES (?, ?, ?, ?, ?, ?, '2021-03-01', 'S')
        ON DUPLICATE KEY UPDATE APLICACAO = VALUES(APLICACAO), GRUPO = VALUES(GRUPO), VALOR = VALUES(VALOR), CUSTO_MEDIO = VALUES(CUSTO_MEDIO)`,
    [codigo, nome, grupo, valor, r2(valor * custo), r2(valor * custo * 1.03)]);
  }
  if (!(await u.sql(`SELECT ID FROM ${T('principal', 'transacoes')} WHERE FILIAL = 1 AND CODIGO = ?`, [TRANSACAO])).length) {
    await u.sql(`INSERT INTO ${T('principal', 'transacoes')} (FILIAL, CODIGO, NOME, NATUREZA, TIPO, ENT_SAI, CLI_FOR, PRODUTOS, SERVICOS,
        GERA_FINANCEIRO, COMISSAO, GERAR_BI, ATIVA, ID_RELATORIO_COBRANCA)
        VALUES (1, ?, 'Prestação de serviços', 'PRESTACAO DE SERVICOS', 'V', 'S', 'C', 'N', 'S', 'S', 'S', 'S', 'S', 0)`, [TRANSACAO]);
  } else {
    await u.sql(`UPDATE ${T('principal', 'transacoes')} SET GERAR_BI = 'S', SERVICOS = 'S' WHERE FILIAL = 1 AND CODIGO = ?`, [TRANSACAO]);
  }

  const clientes = (await u.sql(`SELECT CODIGO FROM ${T('publico', 'cad_clie')} ORDER BY CODIGO`)).map((l) => l.CODIGO);
  if (clientes.length < 10) throw new Error('Serviços: rode antes dados/pessoas.js (clientes)');
  const servico = (codigo) => SERVICOS.find((s) => s[0] === codigo);

  // Contratos mensais: [cliente (posição), serviço, valor, mês de início (0 = primeiro), mês do fim (null = ativo)]
  const contratos = [
    [0, 8, 2400, 0, null], [3, 8, 2650, 0, null], [6, 9, 980, 0, null], [9, 9, 980, 2, null], [12, 5, 650, 0, 8],
    [1, 6, 890, 4, null], [15, 6, 1780, 9, null], [4, 8, 3100, 11, null], [18, 9, 1150, 12, null], [7, 5, 650, 6, null],
  ];

  const hoje = new Date(`${u.dia(0)}T12:00:00`);
  const inicio = new Date(hoje.getFullYear(), hoje.getMonth() - (MESES - 1), 1, 12);
  let numero = 5001;
  let notas = 0;
  const gravar = async (data, cliente, itens, vendedor) => {
    const bruto = r2(itens.reduce((s, i) => s + i.total, 0));
    const desconto = r2(itens.reduce((s, i) => s + i.desconto, 0));
    const dataNota = data.toLocaleDateString('sv-SE');
    if (dataNota > u.dia(0)) return;
    const cancelada = sorteio() < 0.02 ? 'S' : 'N';
    const r = await u.sql(`INSERT INTO ${T('principal', 'cad_nf')} SET FILIAL = 1, SERIE = 1, NUMERO_NF = ?, TRANSACAO = ?, CLI_FOR = 'C',
        CODIGO_CLI_FOR = ?, DATA_EMISSAO = ?, DATA_SAIDA_ENTRADA = ?, DATA_CADASTRO = ?, SITUACAO_NFE = 'N',
        TOTAL_SERVICOS = ?, DESC_SERV = ?, TOTAL_NF = ?, VAL_SERV_MANIP = ?, FORMA_PAGAMENTO = ?, VEND1 = ?, CANCELADA = ?, OBSERVACOES = ?`,
    [numero++, TRANSACAO, cliente, dataNota, dataNota, dataNota, bruto, desconto, r2(bruto - desconto), bruto, [2, 3, 4][entre(0, 2)], vendedor, cancelada, MARCA]);
    await u.inserir('principal', 'vend_nf', [{ COD_NF: r.insertId, VENDEDOR: vendedor, SEQ: 1, BASE_SERV: r2(bruto - desconto) }]);
    await u.inserir('principal', 'mvto_servicos', itens.map((i, n) => ({
      CHAVE_MVTO: r.insertId, ITEM: n + 1, SERVICO: i.servico, COMPLEMENTO: '', QUANTIDADE: i.quantidade, VALOR_UNITARIO: i.unitario,
      VALOR_DESCONTO: i.desconto, TOTAL: i.total, CFOP: '5.933', DATA_MVTO: dataNota, PRECO_TABELA: servico(i.servico)[3],
      CUSTO_MEDIO: r2(servico(i.servico)[3] * servico(i.servico)[4]), ULT_CUSTO: r2(servico(i.servico)[3] * servico(i.servico)[4] * 1.03), CANCELADA: 'N',
    })));
    notas++;
  };

  for (let m = 0; m < MESES; m++) {
    const ano = inicio.getFullYear();
    const mes = inicio.getMonth() + m;
    // Mensalidades: emitidas entre os dias 5 e 8
    for (const [pos, codigo, valor, de, ate] of contratos) {
      if (m < de || (ate !== null && m > ate)) continue;
      await gravar(new Date(ano, mes, entre(5, 8), 12), clientes[pos], [{ servico: codigo, quantidade: 1, unitario: valor, total: valor, desconto: 0 }], pos % 3 === 0 ? 1 : 2);
    }
    // Avulsos: cresce ao longo do tempo, mais forte no segundo semestre
    const sazonal = 1 + 0.35 * Math.sin(((mes % 12) - 3) / 12 * 2 * Math.PI);
    const qtd = Math.round((14 + m * 0.8) * sazonal) + entre(-3, 3);
    for (let k = 0; k < qtd; k++) {
      const cliente = clientes[Math.floor(Math.pow(sorteio(), 2.4) * Math.min(clientes.length, 14 + m * 2))];
      const itens = [];
      const usados = new Set();
      for (let i = 0, n = sorteio() < 0.3 ? 2 : 1; i < n; i++) {
        const opcoes = [1, 1, 2, 2, 3, 4, 7, 10, 10, 11, 12, 1, 2];
        const codigo = opcoes[entre(0, opcoes.length - 1)];
        if (usados.has(codigo)) continue;
        usados.add(codigo);
        const s = servico(codigo);
        const quantidade = codigo === 10 ? entre(80, 900) : codigo === 11 ? entre(2, 25) : [1, 2].includes(codigo) ? entre(2, 16) : codigo === 7 ? entre(1, 5) : 1;
        const unitario = r2(s[3] * (0.95 + sorteio() * 0.12));
        const total = r2(quantidade * unitario);
        itens.push({ servico: codigo, quantidade, unitario, total, desconto: sorteio() < 0.25 ? r2(total * entre(3, 10) / 100) : 0 });
      }
      await gravar(new Date(ano, mes, entre(1, 28), 12), cliente, itens, sorteio() < 0.6 ? 2 : 1);
    }
  }
  if (ctx && ctx.contagem) ctx.contagem['Serviços (análise)'] = `${notas} notas em ${MESES} meses`;
  return notas;
}

module.exports = { gerar };

if (require.main === module) {
  (async () => {
    if (process.argv.includes('--limpar')) { console.log(`Serviços: ${await limpar()} notas removidas`); return; }
    console.log(`Serviços: ${await gerar()} notas`);
  })().then(() => u.fechar()).catch((e) => { console.error(e); process.exit(1); });
}
