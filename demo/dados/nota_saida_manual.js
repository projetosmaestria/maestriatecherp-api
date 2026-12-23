// Nota de saída manual (etapa 2b do faturamento de saída) e número da nota na entrada:
//   - série "NT" 9 de terceiros (NUM_AUTO 3, numeração digitada) ligada à transação 2 - Compra para revenda da
//     empresa 1: a nota de entrada pede o número da nota do fornecedor (422 sem ele, 409 se repetir para o mesmo
//     fornecedor na série);
//   - série "NS" 8 de numeração automática e editável (NUM_AUTO 2) ligada à transação 6 - Remessa de entrega futura:
//     a nota de saída mostra o número sugerido e deixa trocar;
//   - cliente do exterior (UF EX) "Andes Importadora S.A.", para o card de exportação (local e UF de embarque).
//   - nota de serviços: transação "Prestação de serviços com impostos" (cópia da 19 que calcula tributos), regra de ISS
//     de 3 % com o item 14.06 e uma tributação do município, para ver ISS, PIS/COFINS e a NFS-e na tela.
// Reexecutável: o que já existe (pela série/nome) não é criado de novo. Rodar sozinho: node demo/dados/nota_saida_manual.js
const u = require('./util');

const SERIES = [
  { nome: 'NT', serie: '9', numAuto: '3', origem: 'T', transacao: 2, ultima: 0 },
  { nome: 'NS', serie: '8', numAuto: '2', origem: 'P', transacao: 6, ultima: 120 },
];

async function ligarSerie(transacao, codigoSerie) {
  const tabela = u.T('principal', 'transacoes');
  const [t] = await u.sql(`SELECT ID, SERIE1, SERIE2, SERIE3, SERIE4, SERIE5 FROM ${tabela} WHERE FILIAL = 1 AND CODIGO = ?`, [transacao]);
  if (!t) return false;
  const campos = ['SERIE1', 'SERIE2', 'SERIE3', 'SERIE4', 'SERIE5'];
  if (campos.some((c) => Number(t[c]) === codigoSerie)) return true;
  const livre = campos.find((c) => !Number(t[c]));
  if (!livre) return false;
  await u.sql(`UPDATE ${tabela} SET ${livre} = ? WHERE ID = ?`, [codigoSerie, t.ID]);
  return true;
}

async function gerar(ctx) {
  const series = u.T('principal', 'series');
  for (const s of SERIES) {
    let [linha] = await u.sql(`SELECT CODIGO FROM ${series} WHERE FILIAL = 1 AND NOME = ? AND SERIE = ?`, [s.nome, s.serie]);
    if (!linha) {
      await u.sql(
        `INSERT INTO ${series} (FILIAL, NOME, SERIE, MOD_SINTEGRA, MODELO, NUM_AUTO, ORIGEM, PRIM_NF, ULT_NF, GERAR, TIPO_IMPR) VALUES (1, ?, ?, '55', '55', ?, ?, 1, ?, 'S', 'DN')`,
        [s.nome, s.serie, s.numAuto, s.origem, s.ultima],
      );
      [linha] = await u.sql(`SELECT CODIGO FROM ${series} WHERE FILIAL = 1 AND NOME = ? AND SERIE = ?`, [s.nome, s.serie]);
    }
    if (!(await ligarSerie(s.transacao, linha.CODIGO))) ctx.avisos.push(`Nota de saída manual: não foi possível ligar a série ${s.nome}-${s.serie} à transação ${s.transacao}.`);
  }

  // Cliente do exterior: cópia de um cliente pessoa jurídica do demo com o endereço trocado (sem CNPJ, como o desktop)
  const clientes = u.T('publico', 'cad_clie');
  const [existe] = await u.sql(`SELECT CODIGO FROM ${clientes} WHERE NOME = 'Andes Importadora S.A.'`);
  if (!existe) {
    const [modelo] = await u.sql(`SELECT * FROM ${clientes} WHERE FIS_JUR = 'J' AND IFNULL(ATIVO, 'S') <> 'N' ORDER BY CODIGO LIMIT 1`);
    if (modelo) {
      const linha = { ...modelo };
      delete linha.CODIGO;
      Object.assign(linha, {
        NOME: 'Andes Importadora S.A.', APELIDO: 'Andes Importadora', CPF: '', RG: 'ISENTO', ESTADO: 'EX', CIDADE: 'EXTERIOR', PAIS: 'Chile',
        COD_CIDADE_IBGE: 9999999, CEP: '', ENDERECO: 'Avenida Libertador Bernardo O\'Higgins', NUMERO: '1449', BAIRRO: 'Santiago Centro',
        EMAIL: 'compras@andes-importadora.exemplo', EMAIL_FISCAL: 'nfe@andes-importadora.exemplo', BLOQUEADO: 'N',
      });
      await u.inserir('publico', 'cad_clie', [linha]);
      ctx.contagem['nota de saída: cliente EX'] = 1;
    } else ctx.avisos.push('Nota de saída manual: nenhum cliente pessoa jurídica para copiar o cliente do exterior.');
  }
  await gerarServicos(ctx);
}

/** Nota de serviços com impostos: transação que calcula tributos, tributação do município e regra de ISS. */
async function gerarServicos(ctx) {
  const transacoes = u.T('principal', 'transacoes');
  const NOME = 'Prestação de serviços com impostos';
  const [existe] = await u.sql(`SELECT ID FROM ${transacoes} WHERE FILIAL = 1 AND NOME = ?`, [NOME]);
  if (!existe) {
    const [modelo] = await u.sql(`SELECT * FROM ${transacoes} WHERE FILIAL = 1 AND CODIGO = 19`);
    if (!modelo) { ctx.avisos.push('Nota de saída manual: transação 19 não encontrada para copiar a de serviços com impostos.'); return; }
    const [{ proximo }] = await u.sql(`SELECT MAX(CODIGO) + 1 proximo FROM ${transacoes}`);
    const linha = { ...modelo, CODIGO: proximo, NOME, TRIBUT: 'S', CENTRO_CUSTO: modelo.CENTRO_CUSTO || 3 };
    delete linha.ID;
    await u.inserir('principal', 'transacoes', [linha]);
  }
  const [item] = await u.sql(`SELECT CODIGO FROM ${u.T('publico', 'lista_servicos')} WHERE CODIGO_SERVICO = '14.06' LIMIT 1`);
  if (!item) { ctx.avisos.push('Nota de saída manual: item 14.06 da lista de serviços não encontrado.'); return; }
  const municipio = u.T('principal', 'tributacao_municipio');
  let [trib] = await u.sql(`SELECT ID FROM ${municipio} WHERE CODIGO_SERVICO_ID = ? LIMIT 1`, [item.CODIGO]);
  if (!trib) {
    await u.inserir('principal', 'tributacao_municipio', [{ CODIGO_SERVICO_ID: item.CODIGO, CODIGO_TRIBUTACAO_MUNICIPIO: '1406', DESCRICAO: 'Instalação e montagem de aparelhos e equipamentos' }]);
    [trib] = await u.sql(`SELECT ID FROM ${municipio} WHERE CODIGO_SERVICO_ID = ? LIMIT 1`, [item.CODIGO]);
  }
  const regras = u.T('publico', 'regras_issqn');
  const [regra] = await u.sql(`SELECT CODIGO FROM ${regras} WHERE DESCRICAO = 'ISS de instalação e montagem' LIMIT 1`);
  if (!regra) {
    await u.inserir('publico', 'regras_issqn', [{
      DESCRICAO: 'ISS de instalação e montagem', REGIME_EMIT: 'N', DATA_REGRA: '2026-01-01 00:00:00', ALIQ_ISSQN: 3,
      ITEM_LISTA_SERVICO: item.CODIGO, TRIBUTACAO_MUNICIPIO_ID: trib.ID,
    }]);
  }
}

if (require.main === module) {
  (async () => {
    const ctx = { contagem: {}, avisos: [] };
    await gerar(ctx);
    console.log('Nota de saída manual: séries de numeração digitada/editável e cliente do exterior no demo.');
    [...ctx.avisos, ...u.falhas].forEach((f) => console.log('  ! ' + f));
  })().then(() => u.fechar()).catch(async (e) => { console.error(e); await u.fechar(); process.exit(1); });
}

module.exports = { gerar };
