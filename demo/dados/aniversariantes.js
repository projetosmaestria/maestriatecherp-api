// Clientes > Aniversariantes: datas de nascimento (pessoa física) e de fundação (jurídica) dos clientes, dos
// contatos e dos sócios fictícios, relativas a hoje — hoje, nesta semana, neste mês, perto da virada do ano,
// 29/02 e sem data (1899-12-30, como o desktop e a web gravam a data vazia) —, um contato inativo com
// aniversário hoje (não deve aparecer) e um cliente inativo. Os clientes são de vendedores diferentes (carteira).
// Reexecutável: atualiza as datas e recria os sócios. Rode sozinho com:
//   node -e "const u=require('./demo/dados/util');require('./demo/dados/aniversariantes').gerar({}).then(()=>u.fechar())"
const u = require('./util');

const SEM_DATA = '1899-12-30';
// Mesmo dia/mês de uma data relativa a hoje, num ano bissexto (29/02 sempre válido)
const nasc = (deslocamento, ano) => `${ano}${u.dia(deslocamento).slice(4)}`;

// Cliente: [código, data]
const CLIENTES = [
  [1, nasc(0, 1984)], [3, nasc(0, 1992)], [5, nasc(2, 1980)], [6, nasc(4, 1996)], [8, nasc(10, 1988)],
  [10, nasc(20, 1976)], [11, nasc(35, 2000)], [21, nasc(-3, 1984)], [25, nasc(45, 1988)], [26, nasc(60, 1992)],
  [28, nasc(90, 1980)], [30, nasc(150, 1996)], [31, nasc(200, 1976)],
  // Virada do ano e 29/02
  [13, '1972-12-28'], [15, '1988-01-03'], [16, '1992-12-31'], [23, '2000-02-29'],
  // Inativo com aniversário hoje (só aparece com a situação "Inativos" ou "Todos")
  [18, nasc(0, 1980)],
  // Sem data
  [20, SEM_DATA], [33, SEM_DATA],
  // Pessoas jurídicas: data de fundação
  [2, nasc(0, 2008)], [7, nasc(5, 2004)], [17, '2012-01-02'], [12, SEM_DATA],
];

// Contatos (cli_cont, já gravados pela etapa de clientes): [cliente, data, ativo]
const CONTATOS = [
  [2, nasc(1, 1988), 'S'], [7, nasc(0, 1976), 'S'], [14, nasc(6, 1992), 'S'], [17, '1984-12-30', 'S'],
  [22, nasc(12, 1996), 'S'], [29, nasc(3, 1980), 'S'],
  // Contato inativo com aniversário hoje: não entra na lista
  [24, nasc(0, 1984), 'N'],
];

// Sócios (cli_socios): [cliente, nome, data]
const SOCIOS = [
  [2, 'Rogério Mendonça Albuquerque', nasc(2, 1972)],
  [2, 'Vanessa Moretti Albuquerque', SEM_DATA],
  [7, 'Fábio Nascimento Vale', nasc(0, 1980)],
  [19, 'Luciana Prado Esteves', '1984-01-05'],
  [22, 'Marcelo Veiga Zanella', nasc(8, 1988)],
  [29, 'Simone Ferraz Guimarães', nasc(15, 1976)],
  [32, 'Paulo Henrique Sol', '1992-12-27'],
];

async function gerar(ctx = {}) {
  const T = u.T;
  for (const [codigo, data] of CLIENTES) {
    await u.sql(`UPDATE ${T('publico', 'cad_clie')} SET DATA_NASC = ? WHERE CODIGO = ?`, [data, codigo]);
  }
  for (const [cliente, data, ativo] of CONTATOS) {
    await u.sql(`UPDATE ${T('publico', 'cli_cont')} SET DATA_NASC = ?, ATIVO = ? WHERE CLIENTE = ? AND SEQUENCIA = 1`, [data, ativo, cliente]);
  }
  await u.sql(`DELETE FROM ${T('publico', 'cli_socios')}`);
  const sequencia = {};
  await u.inserir('publico', 'cli_socios', SOCIOS.map(([cliente, nome, data]) => ({
    CLIENTE: cliente, SEQUENCIA: (sequencia[cliente] = (sequencia[cliente] || 0) + 1), SOCIO: nome, CPF: u.cpf(), DATA_NASC: data, QUOTA: 50,
  })));

  // Carla (vendedora, sem 070.02 nem 001.18) acessa a consulta e vê só a própria carteira
  const [tem] = await u.sql(`SELECT COUNT(*) qtd FROM ${T('principal', 'permissoes')} WHERE VENDEDOR = 2 AND OPCOES = '070.01'`);
  if (!tem.qtd) await u.inserir('principal', 'permissoes', [{ VENDEDOR: 2, OPCOES: '070.01' }]);

  if (ctx.contagem) ctx.contagem['aniversariantes'] = CLIENTES.length + CONTATOS.length + SOCIOS.length;
}

module.exports = { gerar };
