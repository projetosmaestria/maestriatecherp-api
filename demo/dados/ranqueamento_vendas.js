// Ranqueamento de Vendas e Ranqueamento em Tempo Real (Vendas > Vendas) para os prints da wiki:
//   - vendedores no ranque ("Gerar ranque de vendas", como o desktop grava no cadastro do colaborador): Demonstração e
//     Carla (Vendas), Rafael e Juliana (Administrativo) e Patrícia (Compras);
//   - notas de venda e pedidos desta semana e de hoje, copiados das notas e pedidos fictícios do próprio demo (o resto do
//     demo tem vendas só até a data em que foi gerado): Carla na frente, Demonstração no ritmo, Rafael abaixo do mínimo
//     e Juliana sem venda;
//   - Parâmetros de Ranque de Vendas gravados pela API (Parâmetros do sistema, com histórico): devoluções descontadas,
//     mínimo pela meta, apelido do vendedor e a lista de transações com a venda da empresa 1.
// Pode rodar sozinho (com a API demo no ar): node demo/dados/ranqueamento_vendas.js — não duplica o que já existe.
const u = require('./util');

const MARCA = 'Demo: ranqueamento em tempo real';
const VENDEDORES = [1, 2, 3, 4, 7];
// Notas copiadas por vendedor: dias atrás (0 = hoje); Juliana (4) fica sem venda
const NOTAS = { 2: [0, 0, 1, 1, 2, 3], 1: [0, 1, 2, 3], 7: [0, 2], 3: [3] };
// Transações de venda da empresa 1 usadas pelas notas do demo (vão para a lista dos parâmetros)
const TRANSACOES = [1, 4, 19];
const PEDIDOS = { 2: [0, 0, 1], 1: [0, 2], 7: [1], 3: [] };

/** Copia uma linha (sem a chave autoincremento) com as trocas; devolve o código novo. */
async function copiar(banco, tabela, linha, trocas) {
  const nova = { ...linha, ...trocas };
  delete nova.CODIGO;
  return u.inserir(banco, tabela, [nova]);
}

async function copiarNotas(T) {
  let criadas = 0;
  const [{ prox }] = await u.sql(`SELECT IFNULL(MAX(NUMERO), 0) + 1 prox FROM ${T('principal', 'cad_nf')}`);
  let numero = Number(prox) || 1;
  for (const [vendedor, dias] of Object.entries(NOTAS)) {
    // As notas do vendedor com itens; sem nenhuma (há vendedores do demo só com o cabeçalho das notas), as de outro
    // vendedor com o vendedor trocado
    const buscar = (proprio) => u.sql(`SELECT CN.* FROM ${T('principal', 'cad_nf')} CN
        JOIN ${T('principal', 'transacoes')} TR ON TR.CODIGO = CN.TRANSACAO AND TR.FILIAL = CN.FILIAL
       WHERE CN.VEND1 ${proprio ? '=' : '<>'} ? AND CN.FILIAL = 1 AND CN.TRANSACAO IN (?) AND CN.TOTAL_NF > 0
         AND TR.TIPO = 'V' AND TR.ENT_SAI = 'S' AND CN.CANCELADA <> 'S' AND CN.SITUACAO_NFE <> 'D'
         AND EXISTS (SELECT 1 FROM ${T('principal', 'mvto_produtos')} MP WHERE MP.CHAVE_MVTO = CN.CODIGO AND MP.TIPO = 'F' AND MP.CANCELADA = 'N')
       ORDER BY ABS(CN.TOTAL_NF - 2700), CN.CODIGO DESC LIMIT ?`, [Number(vendedor), TRANSACOES, dias.length]);
    let modelos = await buscar(true);
    if (!modelos.length) modelos = await buscar(false);
    for (let i = 0; i < dias.length && modelos.length; i++) {
      const m = modelos[i % modelos.length];
      const data = u.dia(-dias[i]);
      const codigo = await copiar('principal', 'cad_nf', m, {
        NUMERO: numero++, VEND1: Number(vendedor), DATA_SAIDA_ENTRADA: data, DATA_EMISSAO: data, CHAVE_NFE: '', OBSERVACOES: MARCA,
      });
      const itens = await u.sql(`SELECT * FROM ${T('principal', 'mvto_produtos')} WHERE CHAVE_MVTO = ? AND TIPO = 'F'`, [m.CODIGO]);
      for (const it of itens) await copiar('principal', 'mvto_produtos', it, { CHAVE_MVTO: codigo, ...('DATA' in it ? { DATA: data } : {}) });
      criadas++;
    }
  }
  return criadas;
}

async function copiarPedidos(T) {
  let criados = 0;
  for (const [vendedor, dias] of Object.entries(PEDIDOS)) {
    if (!dias.length) continue;
    const modelos = await u.sql(`SELECT * FROM ${T('principal', 'cad_orca')} WHERE VENDEDOR = ? AND SITUACAO IN ('AP', 'AI', 'FI', 'FP')
       AND IFNULL(TIPO_PEDIDO, 0) <> 1 AND TOTAL_PRODUTOS > 0 ORDER BY CODIGO DESC LIMIT ?`, [Number(vendedor), dias.length]);
    for (let i = 0; i < dias.length && modelos.length; i++) {
      const m = modelos[i % modelos.length];
      const data = u.dia(-dias[i]);
      await copiar('principal', 'cad_orca', m, { DATA_PEDIDO: data, SITUACAO: 'AP', OBSERVACOES: MARCA });
      criados++;
    }
  }
  return criados;
}

async function gerar(ctx = { contagem: {}, avisos: [] }) {
  const T = u.T;
  await u.sql(`UPDATE ${T('publico', 'cad_vend')} SET GERAR_RANQUE_VENDAS = IF(CODIGO IN (?), 'S', 'N')`, [VENDEDORES]);

  const [{ qtd }] = await u.sql(`SELECT COUNT(*) qtd FROM ${T('principal', 'cad_nf')} WHERE OBSERVACOES = ?`, [MARCA]);
  let notas = 0;
  let pedidos = 0;
  if (!Number(qtd)) {
    notas = await copiarNotas(T);
    pedidos = await copiarPedidos(T);
  }

  // Parâmetros pela API (Parâmetros > Parâmetros do sistema): a primeira gravação cria a linha, a segunda muda a lista
  // de transações (o histórico mostra as duas)
  const vendaEmpresa1 = await u.sql(`SELECT CODIGO c FROM ${T('principal', 'transacoes')} WHERE FILIAL = 1 AND TIPO = 'V' AND ENT_SAI = 'S' AND CODIGO IN (?) ORDER BY CODIGO`, [TRANSACOES]);
  const devolucao1 = await u.sql(`SELECT CODIGO c FROM ${T('principal', 'transacoes')} WHERE FILIAL = 1 AND TIPO = 'D' AND ENT_SAI = 'E' ORDER BY CODIGO LIMIT 1`);
  const [linha] = await u.sql(`SELECT ID_RANQUE FROM ${T('principal', 'parametros_ranquevendas')} LIMIT 1`).catch(() => []);
  if (!linha) {
    await u.api('PUT', '/parametros_sistema/sistema', {
      ranque_descontar_devolucoes: 'S', ranque_exibir_apelido: 'S', ranque_casas_decimais: '2', ranque_divisor: '1',
      ranque_tipo_minimo: 'CADASTRO_METAS', ranque_valor_minimo: '0',
      ranque_transacoes: vendaEmpresa1.map((t) => `1-${t.c}`).join(','),
    }, { tolerar: true });
    if (devolucao1.length) {
      await u.api('PUT', '/parametros_sistema/sistema', {
        ranque_transacoes: [...vendaEmpresa1.map((t) => `1-${t.c}`), `1-${devolucao1[0].c}`].join(','),
      }, { tolerar: true });
    }
  }
  ctx.contagem['Ranqueamento: notas da semana'] = notas;
  ctx.contagem['Ranqueamento: pedidos da semana'] = pedidos;
  return ctx;
}

module.exports = { gerar };

if (require.main === module) {
  require('dotenv').config({ path: require('path').join(__dirname, '..', '..', '.env') });
  (async () => {
    await u.prepararApi();
    const ctx = await gerar();
    console.log(ctx.contagem, u.falhas);
    await u.fechar();
  })().catch((e) => { console.error(e); process.exit(1); });
}
