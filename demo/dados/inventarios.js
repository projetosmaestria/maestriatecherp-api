// Contábil e Escrita > Inventário > Inventários: inventários fictícios para a listagem, a geração, os itens, a prévia,
// o livro de inventário, as diferenças do bloco K280 e os bloqueios (prints da wiki). Roda depois das notas (as
// quantidades e os custos saem das compras e vendas da empresa 1).
//   - regras de CFOP 102 de entrada e de saída marcadas para o inventário (o banco demo vem sem regras de CFOP);
//   - empresa 1: inventário de abertura encerrado (como o desktop grava, antes da primeira nota), um gerado pela API no
//     meio do período, com as quantidades negativas zeradas, encerrado e com as diferenças do bloco K280, e o do mês
//     passado gerado pela API, aberto, com uma contagem corrigida, um produto incluído e produtos com estoque negativo;
//   - empresa 2: inventário de abertura encerrado e um com erro na geração (bloqueia a próxima geração dela).
//   - Correção inventário SPED: duas correções lançadas à mão pela API no inventário encerrado (uma alterada depois) e
//     uma diferença do K280 marcada como já usada no bloco K (não pode ser alterada nem excluída).
// As quantidades da abertura cobrem as vendas do período, menos as de alguns produtos, que ficam negativos no aberto.
// Reexecutável: os inventários, os itens, as diferenças do K280 e os custos fiscais do demo são recriados.
const u = require('./util');

const CFOPS = [
  { CFOP: '102', ENT_SAI: 'E', DESCRICAO: 'Compra para comercialização' },
  { CFOP: '102', ENT_SAI: 'S', DESCRICAO: 'Venda de mercadoria adquirida ou recebida de terceiros' },
];
const FALTAS = 4; // produtos que ficam negativos no inventário aberto

const fimDoMes = (ano, mes) => new Date(Date.UTC(ano, mes, 0)).toISOString().slice(0, 10); // mes de 1 a 12
const somarDias = (data, dias) => { const d = new Date(`${data}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + dias); return d.toISOString().slice(0, 10); };
const partes = (data) => data.split('-').map(Number);

async function gerar(ctx) {
  const T = u.T;
  for (const [banco, tabela] of [['principal', 'inventarios'], ['principal', 'itens_inventario'], ['publico', 'regras_cfop']]) {
    if (!(await u.existeTabela(banco, tabela))) { ctx.avisos.push(`Inventários: o banco demo não tem a tabela ${tabela}.`); return; }
  }

  // Reexecução: apaga o que esta etapa grava (no demo, só ela grava nessas tabelas)
  const antigos = await u.sql(`SELECT IF(CODIGO > 0, CODIGO, ID) numero FROM ${T('principal', 'inventarios')}`);
  if (antigos.length) {
    await u.sql(`DELETE FROM ${T('principal', 'mvto_produtos')} WHERE TIPO = 'I' AND CHAVE_MVTO IN (?)`, [antigos.map((a) => a.numero)]);
  }
  await u.sql(`DELETE FROM ${T('principal', 'itens_inventario')}`);
  await u.sql(`DELETE FROM ${T('principal', 'inventarios')}`);
  if (await u.existeTabela('principal', 'mvto_custo_inventario')) await u.sql(`DELETE FROM ${T('principal', 'mvto_custo_inventario')}`);
  for (const tabela of ['inventarios', 'itens_inventario']) await u.sql(`ALTER TABLE ${T('principal', tabela)} AUTO_INCREMENT = 1`);
  await u.sql(`DELETE FROM ${T('xlog', 'log_alteracao')} WHERE TABELA = 'inventarios'`).catch(() => {});

  // Regras de CFOP que o inventário considera (as notas do demo usam 1102/2102 nas compras e 5102/6102 nas vendas)
  for (const regra of CFOPS) {
    const [existe] = await u.sql(`SELECT CODIGO FROM ${T('publico', 'regras_cfop')} WHERE CFOP = ? AND ENT_SAI = ?`, [regra.CFOP, regra.ENT_SAI]);
    if (existe) await u.sql(`UPDATE ${T('publico', 'regras_cfop')} SET CONSID_INVENT = 'S' WHERE CODIGO = ?`, [existe.CODIGO]);
    else await u.inserir('publico', 'regras_cfop', [{ ...regra, APLIC_PROD: 'G', CONSID_INVENT: 'S', ATIVO: 'S' }]);
  }

  // Períodos: abertura no fim do mês anterior à primeira nota com produtos da empresa 1 (as mais antigas do demo não
  // têm itens), o aberto no fim do mês passado e um no meio
  const [notas] = await u.sql(`SELECT DATE_FORMAT(MIN(N.DATA_SAIDA_ENTRADA), '%Y-%m-%d') inicio
    FROM ${T('principal', 'cad_nf')} N JOIN ${T('principal', 'mvto_produtos')} M ON M.CHAVE_MVTO = N.CODIGO AND M.TIPO = 'F'
    WHERE N.FILIAL = 1 AND N.DATA_SAIDA_ENTRADA > '2000-01-01' AND SUBSTR(M.CFOP, -3) = '102'`);
  if (!notas || !notas.inicio) { ctx.avisos.push('Inventários: a empresa 1 do demo não tem notas com produtos (rode as etapas de vendas e compras antes).'); return; }
  const [anoIni, mesIni] = partes(notas.inicio);
  const abertura = fimDoMes(anoIni, mesIni - 1);
  const [anoHoje, mesHoje] = partes(u.dia(0));
  const aberto = fimDoMes(anoHoje, mesHoje - 1);
  const meses = (anoHoje - anoIni) * 12 + (mesHoje - mesIni);
  if (meses < 3) { ctx.avisos.push('Inventários: as notas do demo cobrem menos de três meses; os inventários não foram gerados.'); return; }
  const meio = fimDoMes(anoIni, mesIni + Math.floor(meses / 2) - 1);

  // Saldo (entradas − saídas) por produto em cada período, com o mesmo filtro de notas da geração
  const saldos = async (de, ate) => new Map((await u.sql(`SELECT M.PRODUTO produto,
      SUM(IF(T.ENT_SAI = 'E', M.QUANTIDADE, -M.QUANTIDADE)) saldo
    FROM ${T('principal', 'mvto_produtos')} M
    JOIN ${T('principal', 'cad_nf')} N ON N.CODIGO = M.CHAVE_MVTO
    JOIN ${T('principal', 'series')} S ON S.CODIGO = N.SERIE
    JOIN ${T('principal', 'transacoes')} T ON T.CODIGO = N.TRANSACAO AND T.FILIAL = N.FILIAL
    JOIN ${T('publico', 'cad_prod')} P ON P.CODIGO = M.PRODUTO
    WHERE N.FILIAL = 1 AND M.TIPO = 'F' AND M.CANCELADA = 'N' AND S.GERAR = 'S' AND P.TIPO = 1
      AND SUBSTR(M.CFOP, -3) = '102' AND N.DATA_SAIDA_ENTRADA > ? AND N.DATA_SAIDA_ENTRADA <= ?
    GROUP BY M.PRODUTO`, [de, ate])).map((l) => [Number(l.produto), Number(l.saldo)]));
  const saldoMeio = await saldos(abertura, meio);
  const saldoAberto = await saldos(meio, aberto);

  const produtos = await u.sql(`SELECT CODIGO codigo, ULT_CUSTO ult_custo, CUSTO_MEDIO custo_medio
    FROM ${T('publico', 'cad_prod')} WHERE TIPO = 1 ORDER BY CODIGO`);
  if (!produtos.length) { ctx.avisos.push('Inventários: o demo não tem produtos do tipo mercadoria para revenda.'); return; }
  // Produtos que ficam negativos no aberto: a abertura só cobre as vendas do primeiro período
  const ficaNegativo = (p) => Math.max(0, -(saldoMeio.get(p) || 0)) + (saldoMeio.get(p) || 0) + (saldoAberto.get(p) || 0);
  const faltas = new Set(produtos.map((p) => p.codigo).filter((p) => ficaNegativo(p) < 0)
    .sort((a, b) => ficaNegativo(a) - ficaNegativo(b)).slice(0, FALTAS));
  if (!faltas.size) ctx.avisos.push('Inventários: nenhum produto vende mais do que compra no último período; o inventário aberto fica sem itens negativos.');

  const custoDe = (p) => Math.round(Number(p.custo_medio || p.ult_custo || 0) * 100) / 100;
  const quantidadeAbertura = (p) => {
    const a = saldoMeio.get(p.codigo) || 0;
    if (faltas.has(p.codigo)) return Math.ceil(Math.max(0, -a));
    const b = saldoAberto.get(p.codigo) || 0;
    return Math.ceil(Math.max(0, -a, -(a + b))) + u.inteiro(8, 60);
  };

  // Inventário como o desktop grava: com erro (código 0) até os itens entrarem, depois aberto/encerrado com o código = ID
  const inserirInventario = async ({ filial, inicial, final, cadastro, tipoCusto, situacao, itens }) => {
    const id = await u.inserir('principal', 'inventarios', [{
      FILIAL: filial, CODIGO: 0, DATA_CADASTRO: cadastro, DATA_INICIAL: inicial, DATA_FINAL: final, TIPO_CUSTO_BASE: tipoCusto, SITUACAO: 'X',
    }]);
    if (situacao === 'X') return id;
    if (itens.length) {
      await u.inserir('principal', 'itens_inventario', itens.map((i) => ({
        FILIAL: filial, INVENTARIO: id, PRODUTO: i.produto, QUANTIDADE: i.quantidade, CUSTO_MEDIO: i.custo, CUSTO_DIGIT: i.custo,
      })));
    }
    await u.sql(`UPDATE ${T('principal', 'inventarios')} SET CODIGO = ?, SITUACAO = ? WHERE ID = ?`, [id, situacao, id]);
    return id;
  };

  // Empresa 1: abertura (último custo), antes da primeira nota
  await inserirInventario({
    filial: 1, inicial: somarDias(abertura, -364), final: abertura, cadastro: somarDias(abertura, 3), tipoCusto: 'U', situacao: 'E',
    itens: produtos.map((p) => ({ produto: p.codigo, quantidade: quantidadeAbertura(p), custo: custoDe(p) })).filter((i) => i.quantidade > 0),
  });
  // Empresa 2: abertura com poucos produtos
  const daEmpresa2 = u.alguns(produtos, 15, 15);
  await inserirInventario({
    filial: 2, inicial: somarDias(abertura, -364), final: abertura, cadastro: somarDias(abertura, 5), tipoCusto: 'M', situacao: 'E',
    itens: daEmpresa2.map((p) => ({ produto: p.codigo, quantidade: u.inteiro(5, 80), custo: custoDe(p) })).filter((i) => i.custo > 0),
  });

  // Empresa 1, meio do período, pela API (custo médio): zera os negativos, encerra e grava as diferenças do K280
  const gerados = [];
  let encerrado = null;
  const doMeio = await u.api('POST', '/contabil_inventario', {
    filial: 1, data_final: meio, data_cadastro: somarDias(meio, 4), tipos: [1, 7, 8], tipo_custo: 'M', multiplicador: 1,
  }, { tolerar: true });
  if (doMeio) {
    gerados.push(doMeio.id);
    if (doMeio.inventario && doMeio.inventario.negativos > 0) await u.api('POST', `/contabil_inventario/${doMeio.id}/zerar_negativos`, {}, { tolerar: true });
    encerrado = await u.api('POST', `/contabil_inventario/${doMeio.id}/encerrar`, {}, { tolerar: true });
    if (encerrado) await u.api('POST', `/contabil_inventario/${doMeio.id}/diferencas_k280`, {}, { tolerar: true });
  }

  // Correção inventário SPED: duas correções lançadas à mão pela API (uma entrada e uma saída, para o histórico ter
  // inclusão e alteração reais) e uma diferença já usada no bloco K de um SPED gerado (STATUS K, como o desktop marca
  // ao gerar o SPED), que não pode ser alterada nem excluída
  let manuais = 0;
  if (doMeio && encerrado) {
    const itens = await u.api('GET', `/contabil_inventario/${doMeio.id}/itens?estoque=positivo&ordem=descricao&direcao=asc&limit=6`, undefined, { tolerar: true });
    const lista = (itens && itens.data) || [];
    const correcoes = [
      { item: lista[2], ent_sai: 'E', quantidade: 4, depois: 5 },
      { item: lista[4], ent_sai: 'S', quantidade: 2 },
    ];
    for (const c of correcoes) {
      if (!c.item) continue;
      const gravado = await u.api('POST', '/contabil_correcao_inventario', {
        inventario_id: doMeio.id, produto: c.item.produto, quantidade: c.quantidade, ent_sai: c.ent_sai, data_mvto: somarDias(meio, -3),
      }, { tolerar: true });
      if (!gravado) continue;
      manuais += 1;
      if (c.depois) {
        await u.api('PUT', `/contabil_correcao_inventario/${gravado.codigo}`, {
          inventario_id: doMeio.id, produto: c.item.produto, quantidade: c.depois, ent_sai: c.ent_sai, data_mvto: meio,
        }, { tolerar: true });
      }
    }
    await u.sql(`UPDATE ${T('principal', 'mvto_produtos')} SET STATUS = 'K' WHERE TIPO = 'I' AND CHAVE_MVTO = ? ORDER BY ITEM LIMIT 1`, [doMeio.codigo]);
  }

  // Empresa 1, mês passado, pela API: fica aberto, com uma contagem corrigida e um produto incluído à mão
  const doMes = doMeio && await u.api('POST', '/contabil_inventario', {
    filial: 1, data_final: aberto, data_cadastro: u.dia(0) < somarDias(aberto, 2) ? u.dia(0) : somarDias(aberto, 2),
    tipos: [1, 7, 8], tipo_custo: 'M', multiplicador: 1,
  }, { tolerar: true });
  if (doMes) {
    gerados.push(doMes.id);
    const itens = await u.api('GET', `/contabil_inventario/${doMes.id}/itens?estoque=positivo&ordem=total&direcao=desc&limit=5`, undefined, { tolerar: true });
    const contado = itens && itens.data && itens.data[1];
    if (contado) {
      // Contagem física menor que o estoque do sistema (quebra no depósito)
      const quantidade = Math.max(1, Math.floor(Number(contado.quantidade) * 0.9));
      await u.api('PUT', `/contabil_inventario/${doMes.id}/itens/${contado.produto}`, { quantidade, custo: Number(contado.custo_digit || contado.custo) }, { tolerar: true });
    }
    const [fora] = await u.sql(`SELECT p.CODIGO codigo, p.ULT_CUSTO ult_custo, p.CUSTO_MEDIO custo_medio FROM ${T('publico', 'cad_prod')} p
      WHERE p.TIPO = 1 AND NOT EXISTS (SELECT 1 FROM ${T('principal', 'itens_inventario')} i WHERE i.FILIAL = 1 AND i.INVENTARIO = ? AND i.PRODUTO = p.CODIGO)
      ORDER BY p.CODIGO LIMIT 1`, [doMes.codigo]);
    if (fora) await u.api('PUT', `/contabil_inventario/${doMes.id}/itens/${fora.codigo}`, { quantidade: 12, custo: custoDe(fora) }, { tolerar: true });
  }

  // Empresa 2: geração que falhou (código 0, situação "com erro"), que bloqueia a próxima geração da empresa
  await inserirInventario({
    filial: 2, inicial: somarDias(abertura, 1), final: meio, cadastro: somarDias(meio, 2), tipoCusto: 'M', situacao: 'X', itens: [],
  });

  const [{ qtd }] = await u.sql(`SELECT COUNT(*) qtd FROM ${T('principal', 'inventarios')}`);
  const [{ k280 }] = await u.sql(`SELECT COUNT(*) k280 FROM ${T('principal', 'mvto_produtos')} WHERE TIPO = 'I'`);
  const [{ negativos }] = await u.sql(`SELECT COUNT(*) negativos FROM ${T('principal', 'itens_inventario')} WHERE QUANTIDADE < 0`);
  ctx.contagem['Inventários'] = qtd;
  ctx.contagem['Inventários: gerados pela API'] = gerados.length;
  ctx.contagem['Inventários: itens negativos'] = negativos;
  ctx.contagem['Inventários: diferenças do K280'] = k280;
  ctx.contagem['Inventários: correções lançadas à mão'] = manuais;
}

module.exports = { gerar };
