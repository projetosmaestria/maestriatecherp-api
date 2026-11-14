// Características de grade para a listagem e o cadastro de Cadastros > Produtos > Características de grade (prints da
// wiki), complementando as características de dados/produtos.js e dados/grades.js:
//  - Estampa (enviada para o site): valores Lisa, Listrada (com estrutura do item: dois produtos do demo), Xadrez, Camuflada
//    (sem uso) e Personalizada, usada na grade "Camiseta estampada" com o modelo de nome [ESTAMPA.VALOR];
//  - o valor Personalizada é renomeado para "Personaliz." direto no banco, como o SAX desktop fazia (sem atualizar as
//    variações): as variações ficam com o texto antigo e aparecem em "Variações com valor fora da lista";
//  - Sabor: característica sem uso em grade nenhuma (filtro pronto "Sem uso").
// Gravado pela API (histórico real); só a renomeação "do desktop" vai por SQL. Rodar de novo não duplica.
//
// Uso isolado: node demo/dados/caracteristicas_grade.js
const u = require('./util');

const T = u.T;
const um = async (texto, valores) => (await u.sql(texto, valores))[0] || null;
const codigo = async (texto, valores) => { const l = await um(texto, valores); return l ? Number(Object.values(l)[0]) : 0; };

async function caracteristica(corpo) {
  const atual = await codigo(`SELECT CODIGO FROM ${T('publico', 'carac_grade')} WHERE DESCRICAO = ? LIMIT 1`, [corpo.descricao]);
  if (atual) return { codigo: atual, existente: true };
  const r = await u.api('POST', '/carac_grade', corpo);
  return { codigo: u.idDe(r) };
}

async function gerar(ctx) {
  let novas = 0;
  const estampa = await caracteristica({
    descricao: 'Estampa', descricao_reduzida: 'Est.', site: 'S', caracteristica_visual: 'S',
    valores: ['Lisa', 'Listrada', 'Xadrez', 'Personalizada', 'Camuflada'].map((v, i) => ({ valor: v, valor_reduzido: v.slice(0, 3).toUpperCase(), id_externo: `EST${i + 1}` })),
  });
  if (!estampa.existente) novas++;
  const sabor = await caracteristica({
    descricao: 'Sabor', descricao_reduzida: 'Sabor',
    valores: ['Morango', 'Chocolate', 'Baunilha'].map((v) => ({ valor: v, valor_reduzido: v })),
  });
  if (!sabor.existente) novas++;

  // Grade com o modelo de nome usando a estampa
  const descricao = 'Camiseta estampada de algodão';
  if (!await codigo(`SELECT CODIGO FROM ${T('publico', 'grades')} WHERE DESCRICAO = ? LIMIT 1`, [descricao])) {
    const tamanho = await codigo(`SELECT CODIGO FROM ${T('publico', 'carac_grade')} WHERE DESCRICAO = 'Tamanho de roupa' LIMIT 1`);
    const grupo = await codigo(`SELECT CODIGO FROM ${T('publico', 'cad_pgru')} WHERE NOME = 'EPI' LIMIT 1`);
    const unidade = await codigo(`SELECT CODIGO FROM ${T('publico', 'cad_unid')} WHERE TRIM(SIGLA) = 'UN' LIMIT 1`);
    const ncm = await codigo(`SELECT MIN(CODIGO) FROM ${T('publico', 'class_fiscal')} WHERE REPLACE(NCM, '.', '') LIKE '6109%'`);
    if (!tamanho || !grupo) {
      ctx.avisos.push('Características de grade: falta "Tamanho de roupa" ou o grupo EPI (rode dados/produtos.js e dados/grades.js antes).');
    } else {
      const variacoes = [];
      for (const e of ['Lisa', 'Listrada', 'Personalizada']) for (const t of ['P', 'M', 'G']) variacoes.push({ valores: { [estampa.codigo]: e, [tamanho]: t }, num_fabricante: '', ativo: 'S' });
      await u.api('POST', '/grade', {
        descricao, descr_reduz: 'Camiseta estampada', tipo: 7, ativo: 'S', grupo, subgrupo: 0, marca: 0, categoria: 0, class_fiscal: ncm, origem: '0',
        mov_saldo: 'S', carac_descr: 'N', estoque_min: 0, estoque_max: 0, tipo_identificacao: 0,
        configuracao_nome_produto: '[GRADE.DESCRIÇÃO] [ESTAMPA.VALOR] tam. [TAMANHO DE ROUPA.VALOR]',
        unidades: [{ codunid: unidade, fator_qtde: 1, fator_val: 1, padr_ent: 'S', padr_sai: 'S', fracionavel: 'N' }],
        precos: [{ tabela: 1, preco: 59.9 }], eixos: [tamanho, estampa.codigo], variacoes,
      });
    }
  }

  // Estrutura do item da estampa Listrada: dois produtos sem grade do demo (fictícios)
  const atual = await u.api('GET', `/carac_grade/${estampa.codigo}`);
  const listrada = atual.valores.find((v) => v.valor === 'Listrada');
  if (listrada && !listrada.estrutura.length) {
    const insumos = await u.sql(`SELECT CODIGO codigo FROM ${T('publico', 'cad_prod')} WHERE GRADE = 0 AND ATIVO = 'S' ORDER BY CODIGO LIMIT 2`);
    if (insumos.length === 2) {
      await u.api('PUT', `/carac_grade/${estampa.codigo}`, {
        descricao: atual.descricao, descricao_reduzida: atual.descricao_reduzida, ordem: atual.ordem,
        valores: atual.valores.map((v) => ({
          codigo: v.codigo, valor: v.valor, valor_reduzido: v.valor_reduzido, id_externo: v.id_externo,
          estrutura: v.codigo === listrada.codigo ? [{ subproduto: insumos[0].codigo, quantidade: 0.35, perda: 0.02 }, { subproduto: insumos[1].codigo, quantidade: 1 }] : undefined,
        })),
      });
    }
  }

  // Renomeação "pelo desktop": o valor muda e as variações ficam com o texto antigo (fora da lista)
  await u.sql(`UPDATE ${T('publico', 'itens_carac')} SET VALOR = 'Personaliz.' WHERE CARAC = ? AND VALOR = 'Personalizada'`, [estampa.codigo]);

  ctx.contagem.caracteristicas_grade = (ctx.contagem.caracteristicas_grade || 0) + novas;
}

if (require.main === module) {
  (async () => {
    await u.prepararApi();
    const ctx = { contagem: {}, avisos: [] };
    await gerar(ctx);
    console.log(`Características de grade: ${ctx.contagem.caracteristicas_grade || 0} nova(s) no demo.`);
    [...ctx.avisos, ...u.falhas].forEach((f) => console.log('  ! ' + f));
  })().then(() => u.fechar()).catch(async (e) => { console.error(e); await u.fechar(); process.exit(1); });
}

module.exports = { gerar };
