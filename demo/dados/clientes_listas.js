// Listas do cadastro de clientes que só existiam no desktop (controllers/geral/cliente_complemento.js): sócios com
// escritório/contador, restrições e nº da consulta, avalistas, especialidades, descontos por produto (o cliente com
// desconto fica "em uso" e não pode ser excluído), inscrições estaduais e municipais adicionais e transação/série por
// empresa (uma da empresa 2, que some para quem só tem a empresa 1 liberada). Tudo fictício, para os testes e os prints.
// Reexecutável: apaga e regrava só as listas dos clientes abaixo. Rode sozinho com:
//   node -e "const u=require('./demo/dados/util');require('./demo/dados/clientes_listas').gerar({}).then(()=>u.fechar())"
const u = require('./util');
const { ieValida } = require('../../utils/inscricao_estadual');

const SEM_DATA = '1899-12-30';
const ESPECIALIDADES = [
  ['Arquitetura', 'Projetos residenciais'], ['Engenharia civil', 'Obras e reformas'], ['Design de interiores', null],
  ['Paisagismo', null], ['Elétrica predial', 'Instalações de baixa tensão'], ['Saúde', 'Clínicas e consultórios'],
];

// Primeira inscrição estadual válida a partir de um número-base (as regras da UF, como o desktop confere)
function inscricao(base, uf) {
  for (let n = Number(base); n < Number(base) + 100000; n++) {
    const t = String(n).padStart(String(base).length, '0');
    if (ieValida(t, uf)) return t;
  }
  throw new Error(`Sem inscrição válida para ${uf}`);
}

async function gerar() {
  const T = u.T;
  const existem = (await u.sql(`SELECT CODIGO FROM ${T('publico', 'cad_clie')} WHERE CODIGO IN (4, 9, 12, 14, 39, 9001)`)).map((c) => Number(c.CODIGO));
  if (!existem.includes(4)) return;
  const clientes = [4, 9, 12, 14, 39, 9001].filter((c) => existem.includes(c));

  // Limpa só as listas destes clientes
  await u.sql(`DELETE FROM ${T('publico', 'cli_socios')} WHERE CLIENTE IN (?)`, [clientes]);
  await u.sql(`DELETE FROM ${T('publico', 'cli_aval')} WHERE CLIENTE IN (?)`, [clientes]);
  await u.sql(`DELETE FROM ${T('publico', 'cliente_especialidade')} WHERE CLIENTE_ID IN (?)`, [clientes]);
  await u.sql(`DELETE FROM ${T('publico', 'desc_prod')} WHERE CLIENTE IN (?)`, [clientes]);
  await u.sql(`DELETE FROM ${T('publico', 'multiplas_inscricoes')} WHERE TIPO = 'CLIENTE' AND TIPO_ID IN (?)`, [clientes]);
  await u.sql(`DELETE FROM ${T('publico', 'inscricoes_cmc')} WHERE CLIENTE_ID IN (?)`, [clientes]);
  await u.sql(`DELETE FROM ${T('principal', 'cliente_transacoes_series')} WHERE CLIENTE_ID IN (?)`, [clientes]);

  // Catálogo de especialidades (só inclui as que faltam)
  for (const [descricao, especificacao] of ESPECIALIDADES) {
    await u.sql(`INSERT INTO ${T('publico', 'especialidades')} (DESCRICAO, ESPECIFICACAO) SELECT ?, ? FROM DUAL
      WHERE NOT EXISTS (SELECT 1 FROM ${T('publico', 'especialidades')} WHERE DESCRICAO = ?)`, [descricao, especificacao, descricao]);
  }
  const esp = Object.fromEntries((await u.sql(`SELECT ID, DESCRICAO FROM ${T('publico', 'especialidades')}`)).map((e) => [e.DESCRICAO, e.ID]));

  // Sócios e escritório/contador (Reformas Bom Lar com 100% das quotas; Elétrica Faísca com restrição na consulta)
  await u.inserir('publico', 'cli_socios', [
    { CLIENTE: 4, SEQUENCIA: 1, SOCIO: 'Gustavo Lemos Pacheco', CPF: u.cpf(), DATA_NASC: '1979-06-14', QUOTA: 60 },
    { CLIENTE: 4, SEQUENCIA: 2, SOCIO: 'Mariana Lemos Pacheco', CPF: u.cpf(), DATA_NASC: '1983-09-02', QUOTA: 40 },
    ...(existem.includes(9) ? [
      { CLIENTE: 9, SEQUENCIA: 1, SOCIO: 'Otávio Ribas Monteiro', CPF: u.cpf(), DATA_NASC: SEM_DATA, QUOTA: 70 },
      { CLIENTE: 9, SEQUENCIA: 2, SOCIO: 'Renata Ribas Monteiro', CPF: '', DATA_NASC: SEM_DATA, QUOTA: 20 },
    ] : []),
  ]);
  await u.sql(`UPDATE ${T('publico', 'cad_clie')} SET CONTABIL = 'Contabilidade Exemplo Prisma', CONTABIL_TEL = '(44) 3226-1408', RESTRICOES = 'N', NUM_CONSULTA = 0 WHERE CODIGO = 4`);
  if (existem.includes(9)) await u.sql(`UPDATE ${T('publico', 'cad_clie')} SET CONTABIL = 'Escritório Contábil Exemplo Norte', CONTABIL_TEL = '(44) 3031-2290', RESTRICOES = 'S', NUM_CONSULTA = 20261187 WHERE CODIGO = 9`);

  // Avalistas
  await u.inserir('publico', 'cli_aval', [
    { CLIENTE: 4, SEQUENCIA: 1, NOME: 'Heitor Pacheco Ramos', TELEFONE: '(44) 3225-7781', RAMAL: '', FAX: '', CELULAR: '(44) 99812-4417', EMAIL: 'heitor.pacheco@exemplo.com.br', OBSERVACOES: 'Pai do sócio Gustavo; imóvel próprio em garantia.', SETOR: 'Família' },
    ...(existem.includes(12) ? [{ CLIENTE: 12, SEQUENCIA: 1, NOME: 'Clara Nogueira Bastos', TELEFONE: '(44) 3029-4410', RAMAL: '21', FAX: '', CELULAR: '', EMAIL: 'clara.bastos@exemplo.com.br', OBSERVACOES: '', SETOR: 'Financeiro' }] : []),
  ]);

  // Especialidades
  const espClientes = [[4, ['Engenharia civil', 'Design de interiores']], [14, ['Arquitetura']], [39, ['Saúde']], [9, ['Elétrica predial']]];
  await u.inserir('publico', 'cliente_especialidade', espClientes.filter(([c]) => existem.includes(c))
    .flatMap(([c, l]) => l.map((d) => ({ CLIENTE_ID: c, ESPECIALIDADE_ID: esp[d] }))));

  // Descontos especiais por produto (deixam o cliente "em uso": a exclusão responde 409)
  const produtos = (await u.sql(`SELECT CODIGO FROM ${T('publico', 'cad_prod')} ORDER BY CODIGO LIMIT 5`)).map((p) => p.CODIGO);
  await u.inserir('publico', 'desc_prod', [
    ...produtos.slice(0, 3).map((p, i) => ({ CLIENTE: 4, PRODUTO: p, DESCONTO: [5, 3.5, 8][i] })),
    ...(existem.includes(9) ? produtos.slice(3, 5).map((p, i) => ({ CLIENTE: 9, PRODUTO: p, DESCONTO: [2, 12.5][i] })) : []),
  ]);

  // Inscrições adicionais: a revenda de SP com filiais em MG e RJ (uma inativa); Reformas Bom Lar com uma em SC e duas municipais
  const [revenda] = await u.sql(`SELECT CPF FROM ${T('publico', 'cad_clie')} WHERE CODIGO = 9001`);
  const [bomLar] = await u.sql(`SELECT CPF FROM ${T('publico', 'cad_clie')} WHERE CODIGO = 4`);
  const ies = [{ TIPO_ID: 4, INSCRICAO_ESTADUAL: inscricao('251234560', 'SC'), ESTADO: 'SC', ATIVA: 'S', CNPJ: bomLar.CPF, TIPO: 'CLIENTE' }];
  if (revenda) {
    ies.push({ TIPO_ID: 9001, INSCRICAO_ESTADUAL: inscricao('0623079040081', 'MG'), ESTADO: 'MG', ATIVA: 'S', CNPJ: revenda.CPF, TIPO: 'CLIENTE' });
    ies.push({ TIPO_ID: 9001, INSCRICAO_ESTADUAL: inscricao('81265872', 'RJ'), ESTADO: 'RJ', ATIVA: 'N', CNPJ: revenda.CPF, TIPO: 'CLIENTE' });
  }
  await u.inserir('publico', 'multiplas_inscricoes', ies);
  await u.inserir('publico', 'inscricoes_cmc', [
    { CLIENTE_ID: 4, INSCRICAO_CMC: '410987-3', ATIVA: 'S' },
    { CLIENTE_ID: 4, INSCRICAO_CMC: '388120-5', ATIVA: 'N' },
  ]);

  // Transação e série por empresa (só as que existem: transação ativa com a série da própria empresa)
  const pares = [[1, 1, 1], [1, 4, 2], [2, 1, 21]];
  const validas = [];
  for (const [f, t, s] of pares) {
    const [ok] = await u.sql(`SELECT 1 x FROM ${T('principal', 'transacoes')} tr JOIN ${T('principal', 'series')} se ON se.CODIGO = ? AND se.FILIAL = tr.FILIAL
      WHERE tr.FILIAL = ? AND tr.CODIGO = ? AND ? IN (tr.SERIE1, tr.SERIE2, tr.SERIE3, tr.SERIE4, tr.SERIE5)`, [s, f, t, s]);
    if (ok) validas.push({ FILIAL: f, CLIENTE_ID: 4, TRANSACAO_ID: t, SERIE_ID: s });
  }
  await u.inserir('principal', 'cliente_transacoes_series', validas);
}

module.exports = { gerar };
