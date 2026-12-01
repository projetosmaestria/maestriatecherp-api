// Compras > Necessidade de compra (tela nova; API /necessidade_compra): 15 produtos FICTÍCIOS (referência NEC-01 a NEC-15)
// com os casos da proposta (docs/necessidade_compra/01_levantamento.md, seção 4.7):
//   consumo regular (faturamento e requisições nos últimos 4 meses, uma devolução de venda), abaixo do mínimo, estoque
//   máximo como teto, compra em caixa com 12 (fator 12), barra não fracionável, fio fracionável, lote econômico, pedido
//   de compra a receber, pedidos de venda reservando (um com mais de 1 ano), sobra no Depósito externo para a
//   transferência, solicitação aguardando (aviso), sem falta, prazo do fornecedor pelo histórico (pedido → nota) e pelo
//   cadastro. A empresa 1 passa a contar os pedidos a receber (CONSID_COMPRAS = S) e a Carla (2) só consulta (060.01).
// Os produtos são criados pela API (histórico real); movimentos, pedidos e saldos vão direto no banco (o demo fica fora
// da regra da rotina única de estoque). Reexecutável: apaga o que ele gravou (marca demo:necessidade) e o que as ações
// em lote da tela gravaram nos testes ("Gerada pela Necessidade de compra"), e mantém os produtos.
//   node demo/dados/necessidade_compra.js
const u = require('./util');

const MARCA = 'demo:necessidade';
const ORIGEM_TELA = 'Gerad_ pela Necessidade de compra%'; // solicitação, cotação e transferência "Gerada"; orçamento "Gerado"

// [ref, descrição, grupo, marca, unidades [[sigla, fator, padr_ent, padr_sai, fracionável]], preço, custo, mínimo, máximo, lote econômico,
//  fornecedor (último), outros fornecedores, estoque {setor: qtd}, consumo por mês [4 meses atrás .. 1 mês atrás], como consome]
const PRODUTOS = [
  ['NEC-01', 'Cimento CP V ARI 40 kg', 1, 8, [['SC', 1, 'S', 'S', 'N']], 38.9, 29.4, 0, 0, 0, 1, [7], { 1: 30, 2: 40 }, [110, 125, 118, 121], 'F'],
  ['NEC-02', 'Argamassa colante AC-III 20 kg', 1, 8, [['SC', 1, 'S', 'S', 'N']], 42.5, 31.2, 80, 0, 0, 7, [1], { 1: 15, 2: 10 }, [9, 12, 10, 11], 'F'],
  ['NEC-03', 'Cal hidratada CH-III 20 kg', 1, 8, [['SC', 1, 'S', 'S', 'N']], 18.9, 12.7, 0, 150, 0, 1, [], { 2: 40 }, [190, 210, 205, 198], 'F'],
  ['NEC-04', 'Lâmpada LED bulbo 9 W bivolt', 20, 12, [['UN', 1, 'N', 'S', 'N'], ['CX', 12, 'S', 'N', 'N']], 12.9, 6.8, 0, 0, 0, 13, [4], { 1: 0 }, [36, 38, 35, 37], 'F'],
  ['NEC-05', 'Tubo esgoto PVC 100 mm barra 6 m', 3, 4, [['BR', 1, 'S', 'S', 'N']], 89.9, 61.5, 0, 0, 0, 2, [], { 2: 3 }, [10, 12, 11, 10], 'F'],
  ['NEC-06', 'Fio flexível 2,5 mm² azul', 5, 6, [['M', 1, 'S', 'S', 'S']], 2.35, 1.42, 0, 0, 0, 4, [], { 1: 45.5, 2: 60 }, [228.5, 241, 236.25, 230.75], 'F'],
  ['NEC-07', 'Rejunte flexível cinza platina 1 kg', 1, 9, [['UN', 1, 'S', 'S', 'N']], 14.9, 7.9, 0, 0, 50, 7, [], { 1: 1 }, [6, 5, 7, 6], 'F'],
  ['NEC-08', 'Tinta acrílica fosca branco neve 18 L', 10, 5, [['GL', 1, 'S', 'S', 'N']], 389, 241, 0, 0, 0, 3, [], { 1: 5 }, [19, 21, 20, 22], 'F'],
  ['NEC-09', 'Torneira de jardim 1/2" metal cromado', 15, 4, [['UN', 1, 'S', 'S', 'N']], 34.9, 18.6, 0, 0, 0, 2, [], { 1: 12 }, [5, 6, 7, 6], 'F'],
  ['NEC-10', 'Luva de raspa cano curto', 18, 11, [['PAR', 1, 'S', 'S', 'N']], 16.5, 8.9, 0, 0, 0, 12, [], { 1: 2, 6: 150 }, [18, 22, 20, 21], 'F1'],
  ['NEC-11', 'Lixa d\'água grão 120', 11, 7, [['UN', 1, 'S', 'S', 'N']], 2.9, 1.1, 0, 0, 0, 5, [], { 1: 10 }, [38, 42, 40, 41], 'F'],
  ['NEC-12', 'Broca aço rápido 8 mm', 8, 7, [['UN', 1, 'S', 'S', 'N']], 19.9, 9.8, 0, 0, 0, 5, [], { 1: 30 }, [2, 1, 3, 2], 'F'],
  ['NEC-13', 'Fita isolante 19 mm x 20 m', 5, 6, [['RL', 1, 'S', 'S', 'N']], 8.9, 4.1, 0, 0, 0, 4, [], { 1: 20 }, [48, 52, 50, 51], 'Q'],
  ['NEC-14', 'Disjuntor DIN unipolar 20 A', 6, 6, [['UN', 1, 'S', 'S', 'N']], 21.9, 11.3, 0, 0, 0, 4, [], { 1: 10 }, [30, 28, 32, 31], 'FD'],
  ['NEC-15', 'Prego 18 x 27 com cabeça', 12, 1, [['KG', 1, 'S', 'S', 'S']], 22.5, 14.2, 0, 0, 0, 5, [14], { 2: 30 }, [44, 46, 45, 47], 'F'],
];
// Prazo do fornecedor: Cimentex (1) pelo histórico de pedidos → notas; Ferrabrás (5) e Hidrotec (2) pelo cadastro
const ENTREGAS_CIMENTEX = [[-200, 5], [-160, 7], [-120, 6], [-75, 8], [-40, 6]]; // [dias atrás do pedido, dias até a nota]
const PRAZO_CADASTRO = { 5: 10, 2: 12 };

const dataIso = (d) => d.toLocaleDateString('sv-SE');
const base = () => (process.env.DEMO_DATA_BASE ? new Date(process.env.DEMO_DATA_BASE + 'T12:00:00') : new Date());
/** Dia `dia` do mês que ficou `meses` para trás (1 = mês passado). */
function diaDoMes(meses, dia) {
  const b = base();
  return dataIso(new Date(b.getFullYear(), b.getMonth() - meses, dia, 12));
}

async function limpar() {
  const T = u.T;
  const produtos = (await u.sql(`SELECT CODIGO c FROM ${T('publico', 'cad_prod')} WHERE NUM_ORIGINAL LIKE 'NEC-%'`)).map((l) => l.c);
  const notas = (await u.sql(`SELECT CODIGO c FROM ${T('principal', 'cad_nf')} WHERE OBSERVACOES = ?`, [MARCA])).map((l) => l.c);
  if (notas.length) {
    await u.sql(`DELETE FROM ${T('principal', 'mvto_produtos')} WHERE TIPO = 'F' AND CHAVE_MVTO IN (?)`, [notas]);
    await u.sql(`DELETE FROM ${T('principal', 'cad_nf')} WHERE CODIGO IN (?)`, [notas]);
  }
  if (produtos.length) {
    await u.sql(`DELETE FROM ${T('principal', 'mvto_produtos')} WHERE TIPO = 'Q' AND CHAVE_MVTO = 0 AND PRODUTO IN (?)`, [produtos]);
    await u.sql(`DELETE FROM ${T('principal', 'for_prod')} WHERE PRODUTO IN (?)`, [produtos]);
    await u.sql(`DELETE FROM ${T('principal', 'prod_setor')} WHERE PRODUTO IN (?)`, [produtos]);
  }
  // Pedidos de compra do histórico de entregas e a receber
  const pedidos = (await u.sql(`SELECT CODIGO c FROM ${T('principal', 'cad_comp')} WHERE IDENTIFICACAO_INTERNA = ? OR OBSERVACOES LIKE ?`, [MARCA, ORIGEM_TELA])).map((l) => l.c);
  if (pedidos.length) {
    for (const t of ['pro_comp', 'par_comp', 'ser_comp']) await u.sql(`DELETE FROM ${T('principal', t)} WHERE ORDEM IN (?)`, [pedidos]);
    await u.sql(`DELETE FROM ${T('principal', 'cad_comp')} WHERE CODIGO IN (?)`, [pedidos]);
    await u.sql(`DELETE FROM ${T('xlog', 'log_alteracao')} WHERE TABELA = 'cad_comp' AND REGISTRO_ID IN (?)`, [pedidos.map(String)]).catch(() => {});
  }
  // Pedidos de venda reservando
  const vendas = (await u.sql(`SELECT CODIGO c FROM ${T('principal', 'cad_orca')} WHERE OBSERVACOES = ?`, [MARCA])).map((l) => l.c);
  if (vendas.length) {
    await u.sql(`DELETE FROM ${T('principal', 'pro_orca')} WHERE ORCAMENTO IN (?)`, [vendas]);
    await u.sql(`DELETE FROM ${T('principal', 'cad_orca')} WHERE CODIGO IN (?)`, [vendas]);
  }
  // Cotações, transferências em aberto e solicitações gravadas pelas ações em lote da tela nos testes
  const cotacoes = (await u.sql(`SELECT CODIGO c FROM ${T('principal', 'cad_cota')} WHERE OBSERVACOES LIKE ?`, [ORIGEM_TELA])).map((l) => l.c);
  if (cotacoes.length) {
    for (const t of ['cotacao_fornecedor_resposta', 'cotacao_resposta_item', 'cotacao_complemento', 'valor_cota', 'for_cota', 'pro_cota', 'ser_cota']) {
      await u.sql(`DELETE FROM ${T('principal', t)} WHERE COTACAO IN (?)`, [cotacoes]).catch(() => {});
    }
    await u.sql(`UPDATE ${T('principal', 'solic_compra')} SET LIG_ID_COTACAO = 0 WHERE LIG_ID_COTACAO IN (?)`, [cotacoes]);
    await u.sql(`DELETE FROM ${T('principal', 'cad_cota')} WHERE CODIGO IN (?)`, [cotacoes]);
  }
  const transferencias = (await u.sql(`SELECT CODIGO c FROM ${T('principal', 'movinterno')} WHERE TIPO_MOV = 'T' AND SITUACAO = 'A' AND HISTORICO LIKE ?`, [ORIGEM_TELA])).map((l) => l.c);
  if (transferencias.length) {
    for (const t of ['lotes_series_movint', 'prod_movint']) await u.sql(`DELETE FROM ${T('principal', t)} WHERE CODIGO IN (?)`, [transferencias]);
    await u.sql(`DELETE FROM ${T('principal', 'movinterno')} WHERE CODIGO IN (?)`, [transferencias]);
  }
  await u.sql(`DELETE FROM ${T('principal', 'solic_compra')} WHERE CAST(CONVERT(OBSERVACAO USING latin1) AS CHAR) LIKE ?`, ['%Gerada pela Necessidade de compra%'] /* só solicitações */);
  if (produtos.length) await u.sql(`DELETE FROM ${T('principal', 'solic_compra')} WHERE PRODUTO IN (?)`, [produtos]);
  return produtos;
}

async function unidade(sigla) {
  const [l] = await u.sql(`SELECT CODIGO c FROM ${u.T('publico', 'cad_unid')} WHERE SIGLA = ? LIMIT 1`, [sigla]);
  return l ? l.c : 1;
}

/** Produto da referência (cria pela API se ainda não existe). */
async function produto([ref, descricao, grupo, marca, unids, preco]) {
  const T = u.T;
  const [existe] = await u.sql(`SELECT CODIGO c FROM ${T('publico', 'cad_prod')} WHERE NUM_ORIGINAL = ?`, [ref]);
  if (existe) return existe.c;
  const [modelo] = await u.sql(`SELECT CATEGORIA, CLASS_FISCAL FROM ${T('publico', 'cad_prod')} WHERE GRUPO = ? AND CLASS_FISCAL > 0 ORDER BY CODIGO LIMIT 1`, [grupo]);
  const [qualquer] = await u.sql(`SELECT CATEGORIA, CLASS_FISCAL FROM ${T('publico', 'cad_prod')} WHERE CLASS_FISCAL > 0 ORDER BY CODIGO LIMIT 1`);
  const m = modelo || qualquer || {};
  const unidades = [];
  for (const [sigla, fator, ent, sai, frac] of unids) unidades.push({ codunid: await unidade(sigla), fator_qtde: fator, fator_val: fator, padr_ent: ent, padr_sai: sai, fracionavel: frac });
  const corpo = {
    descricao, descr_reduz: descricao.slice(0, 60), tipo: 1, ativo: 'S', grupo, subgrupo: 0, marca, categoria: m.CATEGORIA || 0, class_fiscal: m.CLASS_FISCAL || 0,
    num_fabricante: `7895550${ref.replace(/\D/g, '').padStart(6, '0')}`, num_original: ref, origem: '0', estoque_min: 0, estoque_max: 0, mov_saldo: 'S', peso: 1,
    unidades, precos: [{ tabela: 1, preco }, { tabela: 2, preco: Number((preco * 0.9).toFixed(2)) }],
  };
  return u.idDe(await u.api('POST', '/produto', corpo));
}

async function gerar(ctx = { contagem: {}, avisos: [] }) {
  const T = u.T;
  await limpar();
  await u.sql(`INSERT IGNORE INTO ${T('principal', 'permissoes')} (VENDEDOR, OPCOES) VALUES (2, '060.01')`);
  await u.sql(`UPDATE ${T('principal', 'empresas')} SET CONSID_COMPRAS = 'S' WHERE FILIAL = 1`);
  for (const [f, dias] of Object.entries(PRAZO_CADASTRO)) await u.sql(`UPDATE ${T('publico', 'cad_forn')} SET PRAZO_PREVISAO_ENTREGA_DIAS = ? WHERE CODIGO = ?`, [dias, Number(f)]);
  const [venda] = await u.sql(`SELECT CODIGO, FILIAL FROM ${T('principal', 'transacoes')} WHERE TIPO = 'V' ORDER BY CODIGO LIMIT 1`);
  const [devolucao] = await u.sql(`SELECT CODIGO, FILIAL FROM ${T('principal', 'transacoes')} WHERE TIPO = 'D' AND ENT_SAI = 'E' ORDER BY CODIGO LIMIT 1`);
  const [compra] = await u.sql(`SELECT CODIGO, FILIAL FROM ${T('principal', 'transacoes')} WHERE TIPO = 'C' AND ENT_SAI = 'E' ORDER BY CODIGO LIMIT 1`);
  const [cliente] = await u.sql(`SELECT CODIGO FROM ${T('publico', 'cad_clie')} ORDER BY CODIGO LIMIT 1`);
  const [serie] = await u.sql(`SELECT CODIGO FROM ${T('principal', 'series')} ORDER BY CODIGO LIMIT 1`);
  let numero = 88001;
  const nota = async (transacao, cliFor, participante, data, total, extra = {}) => {
    const r = await u.sql(`INSERT INTO ${T('principal', 'cad_nf')} SET FILIAL = ?, SERIE = ?, NUMERO_NF = ?, TRANSACAO = ?, CLI_FOR = ?, CODIGO_CLI_FOR = ?,
        DATA_EMISSAO = ?, DATA_SAIDA_ENTRADA = ?, DATA_CADASTRO = ?, SITUACAO_NFE = 'N', TOTAL_PRODUTOS = ?, TOTAL_NF = ?, VAL_PROD_MANIP = ?,
        VEND1 = 2, CANCELADA = 'N', PEDIDO = ?, OBSERVACOES = ?`,
      [transacao.FILIAL, serie ? serie.CODIGO : 1, numero++, transacao.CODIGO, cliFor, participante, data, data, data, total, total, total, extra.pedido || 0, MARCA]);
    return r.insertId;
  };

  const codigos = {};
  for (const p of PRODUTOS) {
    const [ref, , , , unids, preco, custo, minimo, maximo, lote, fornecedor, outros, estoque, consumo, modo] = p;
    const cod = await produto(p);
    if (!cod) { ctx.avisos && ctx.avisos.push(`Necessidade de compra: não foi possível criar o produto ${ref}.`); continue; }
    codigos[ref] = cod;
    const sigla = unids.find((x) => x[1] === 1)[0];
    await u.sql(`UPDATE ${T('publico', 'cad_prod')} SET ESTOQUE_MIN = ?, ESTOQUE_MAX = ?, LOTE_ECONOMICO = ?, ULT_FORNECEDOR = ?, ULT_CUSTO = ?, CUSTO_MEDIO = ?, ULT_COMPRA = ?
        WHERE CODIGO = ?`, [minimo, maximo, lote, fornecedor, custo, custo, diaDoMes(1, 3), cod]);
    // Fornecedores do produto (o último primeiro) e saldos por setor (unidade base)
    await u.inserir('principal', 'for_prod', [fornecedor, ...outros].map((f, i) => ({ FORNECEDOR: f, PRODUTO: cod, ULT_CUSTO: Number((custo * (1 + i * 0.06)).toFixed(2)), ULT_COMPRA: diaDoMes(1 + i * 2, 3), COD_PROD: '' })));
    for (const [setor, qtd] of Object.entries(estoque)) {
      await u.sql(`INSERT INTO ${T('principal', 'prod_setor')} (SETOR, PRODUTO, LIG_COD_REFERENCIA, ESTOQUE, FATOR_QTDE, LOCAL_PRODUTO) VALUES (?, ?, 0, ?, 1, '')
          ON DUPLICATE KEY UPDATE ESTOQUE = VALUES(ESTOQUE), FATOR_QTDE = 1`, [Number(setor), cod, qtd]);
    }
    // Consumo dos 4 meses completos anteriores (e um pouco do mês atual, que fica fora da média)
    const meses = [4, 3, 2, 1];
    for (const [i, qtd] of consumo.entries()) {
      const data = diaDoMes(meses[i], 12);
      if (modo === 'Q') {
        await u.sql(`INSERT INTO ${T('principal', 'mvto_produtos')} SET CHAVE_MVTO = 0, ITEM = 1, TIPO = 'Q', ENT_SAI = 'S', PRODUTO = ?, UNIDADE = ?, QUANTIDADE = ?,
            VALOR_UNITARIO = 0, TOTAL = 0, SETOR = 1, DATA_MVTO = ?, MOV_SALDO = 'N', CANCELADA = 'N'`, [cod, sigla, qtd, data]);
        continue;
      }
      const setor = modo === 'F1' ? 1 : (estoque[1] !== undefined ? 1 : 2);
      const total = Number((qtd * preco).toFixed(2));
      const nf = await nota(venda, 'C', cliente ? cliente.CODIGO : 1, data, total);
      await u.sql(`INSERT INTO ${T('principal', 'mvto_produtos')} SET CHAVE_MVTO = ?, ITEM = 1, TIPO = 'F', ENT_SAI = 'S', PRODUTO = ?, UNIDADE = ?, CFOP = '5.102',
          QUANTIDADE = ?, VALOR_UNITARIO = ?, TOTAL = ?, CUSTO_MEDIO = ?, ULT_CUSTO = ?, SETOR = ?, DATA_MVTO = ?, MOV_SALDO = 'N', CANCELADA = 'N'`,
        [nf, cod, sigla, qtd, preco, total, custo, custo, setor, data]);
      // Devolução de venda no mês passado: subtrai do consumo
      if (modo === 'FD' && meses[i] === 1 && devolucao) {
        const dev = await nota(devolucao, 'C', cliente ? cliente.CODIGO : 1, diaDoMes(1, 20), Number((6 * preco).toFixed(2)));
        await u.sql(`INSERT INTO ${T('principal', 'mvto_produtos')} SET CHAVE_MVTO = ?, ITEM = 1, TIPO = 'F', ENT_SAI = 'E', PRODUTO = ?, UNIDADE = ?, CFOP = '1.202',
            QUANTIDADE = 6, VALOR_UNITARIO = ?, TOTAL = ?, CUSTO_MEDIO = ?, ULT_CUSTO = ?, SETOR = 1, DATA_MVTO = ?, MOV_SALDO = 'N', CANCELADA = 'N'`,
          [dev, cod, sigla, preco, Number((6 * preco).toFixed(2)), custo, custo, diaDoMes(1, 20)]);
      }
    }
    // Mês atual (incompleto): não entra na média
    if (modo !== 'Q') {
      const nf = await nota(venda, 'C', cliente ? cliente.CODIGO : 1, diaDoMes(0, 1), preco);
      await u.sql(`INSERT INTO ${T('principal', 'mvto_produtos')} SET CHAVE_MVTO = ?, ITEM = 1, TIPO = 'F', ENT_SAI = 'S', PRODUTO = ?, UNIDADE = ?, CFOP = '5.102',
          QUANTIDADE = 1, VALOR_UNITARIO = ?, TOTAL = ?, CUSTO_MEDIO = ?, ULT_CUSTO = ?, SETOR = ?, DATA_MVTO = ?, MOV_SALDO = 'N', CANCELADA = 'N'`,
        [nf, cod, sigla, preco, preco, custo, custo, estoque[1] !== undefined ? 1 : 2, diaDoMes(0, 1)]);
    }
  }

  // Prazo pelo histórico: pedidos da Cimentex recebidos por nota (cad_nf.PEDIDO)
  if (codigos['NEC-01'] && compra) {
    for (const [diasPedido, demora] of ENTREGAS_CIMENTEX) {
      const pedido = u.dia(diasPedido);
      const entrada = u.dia(diasPedido + demora);
      const pc = await u.sql(`INSERT INTO ${T('principal', 'cad_comp')} SET FILIAL = 1, FORNECEDOR = 1, FORMA_PAGAMENTO = 3, QTDE_PGTO = 1, PRIMEIRO_PGTO = 28, INTERVALO_PGTO = 0,
          TOTAL_PRODUTOS = 0, TOTAL_GERAL = 0, DATA_CADASTRO = ?, DATA_PEDIDO = ?, DATA_RECEB = ?, COMPRADOR = 3, SITUACAO = 'FI', SETOR = 2,
          OBSERVACOES = '', OBSERVACOES2 = '', IDENTIFICACAO_INTERNA = ?`, [pedido, pedido, entrada, MARCA]);
      await u.inserir('principal', 'pro_comp', [{ ORDEM: pc.insertId, SEQUENCIA: 1, PRODUTO: codigos['NEC-01'], UNIDADE: 'SC', QUANTIDADE: 120, QTDE_MOV: 120, FATOR_QTDE: 1, UNITARIO: 29.4, DESCONTO: 0, APROVADO: 'A' }]);
      await nota(compra, 'F', 1, entrada, 3528, { pedido: pc.insertId });
    }
  }

  // Pedido de compra a receber (aprovado, em aberto) da tinta
  if (codigos['NEC-08']) {
    const pc = await u.sql(`INSERT INTO ${T('principal', 'cad_comp')} SET FILIAL = 1, FORNECEDOR = 3, FORMA_PAGAMENTO = 3, QTDE_PGTO = 1, PRIMEIRO_PGTO = 28, INTERVALO_PGTO = 0,
        TOTAL_PRODUTOS = 3615, TOTAL_GERAL = 3615, DATA_CADASTRO = ?, DATA_PEDIDO = ?, DATA_RECEB = ?, COMPRADOR = 3, SITUACAO = 'AI', SETOR = 1,
        OBSERVACOES = '', OBSERVACOES2 = '', IDENTIFICACAO_INTERNA = ?`, [u.dia(-5), u.dia(-5), u.dia(7), MARCA]);
    await u.inserir('principal', 'pro_comp', [{ ORDEM: pc.insertId, SEQUENCIA: 1, PRODUTO: codigos['NEC-08'], UNIDADE: 'GL', QUANTIDADE: 15, QTDE_MOV: 0, QTDE_SEPARADA: 0, FATOR_QTDE: 1, UNITARIO: 241, DESCONTO: 0, APROVADO: 'A' }]);
  }

  // Pedidos de venda em aberto reservando a torneira: um recente e um com mais de 1 ano (o cliente não baixou)
  if (codigos['NEC-09'] && cliente) {
    for (const [dias, qtd] of [[-6, 5], [-410, 8]]) {
      const r = await u.sql(`INSERT INTO ${T('principal', 'cad_orca')} SET TIPO = '1', FILIAL = 1, CLIENTE = ?, VENDEDOR = 2, SITUACAO = 'AI', STATUS = 0,
          DATA_CADASTRO = ?, DATA_PEDIDO = ?, DATA_APROV = ?, TOTAL_PRODUTOS = ?, TOTAL_GERAL = ?, VAL_PROD_MANIP = ?, SIT_SEPAR = 'N', OBSERVACOES = ?, OBSERVACOES2 = '', SETOR = 1, LIG_ID_USUARIO = 2`,
        [cliente.CODIGO, u.dia(dias), u.dia(dias), u.dia(dias), qtd * 34.9, qtd * 34.9, qtd * 34.9, MARCA]);
      await u.inserir('principal', 'pro_orca', [{ ORCAMENTO: r.insertId, SEQUENCIA: 1, PRODUTO: codigos['NEC-09'], UNIDADE: 'UN', ITEM_UNID: 1, FATOR_QTDE: 1, FATOR_VAL: 1,
        QUANTIDADE: qtd, UNITARIO: 34.9, UNIT_ORIG: 34.9, PRECO_TABELA: 34.9, DESCONTO: 0, TOTAL_LIQ: qtd * 34.9, APROVADO: 'A', QTDE_MOV: 0, QTDE_SEPARADA: 0 }]);
    }
  }

  // Solicitação aguardando da lixa (o aviso de "já tem compra em andamento"), pela API
  if (codigos['NEC-11']) {
    await u.api('POST', '/solicitacoes_compra/', { filial: 1, solicitante: 2, itens: [{ produto: codigos['NEC-11'], quantidade: 50, observacao: 'Reposição da loja: lixas do setor de pintura' }] }, { tolerar: true });
  }

  const total = Object.keys(codigos).length;
  if (ctx.contagem) ctx.contagem['necessidade de compra'] = total;
  return `${total} produtos (${Object.entries(codigos).map(([r, c]) => `${r}=${c}`).join(', ')})`;
}

if (require.main === module) {
  (async () => {
    await u.prepararApi();
    const ctx = { contagem: {}, avisos: [] };
    console.log(`Necessidade de compra: ${await gerar(ctx)}`);
    [...ctx.avisos, ...u.falhas].forEach((f) => console.log('  ! ' + f));
  })().then(() => u.fechar()).catch(async (e) => { console.error(e); await u.fechar(); process.exit(1); });
}

module.exports = { gerar, limpar };
