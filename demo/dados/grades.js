// Grades para a listagem e o cadastro de Cadastros > Produtos > Grades (prints da wiki): complementa as 16 grades de
// dados/produtos.js com os casos que a tela precisa mostrar.
//  - Uniforme com 35 variações (tamanho x cor): a prévia mostra só as primeiras e avisa quantas faltam.
//  - Portão basculante fabricado: composição (subprodutos com perda) e serviço, para "Subprodutos que compõem a grade"
//    e o relatório da estrutura; estoque também num setor que não entra no estoque atual (Avarias).
//  - Rodapé sem preço na tabela padrão; grade antiga sem NCM; grade inativa com variação ativa; grade sem variação
//    (cadastros antigos do desktop, gravados direto no banco porque a API não aceita esses casos).
//  - Referência / outro código, fornecedor da última compra e datas de cadastro antigas em parte das grades.
// As grades novas são gravadas pela API (histórico real); o que a API não grava (composição, serviços, estoque e os
// casos inconsistentes) vai por SQL. Rodar de novo não duplica: grades já existentes (pela descrição) são puladas.
//
// Uso isolado: node demo/dados/grades.js
const u = require('./util');

const T = u.T;
const um = async (texto, valores) => (await u.sql(texto, valores))[0] || null;
const codigo = async (texto, valores) => { const l = await um(texto, valores); return l ? Number(Object.values(l)[0]) : 0; };

const grupo = (nome) => codigo(`SELECT CODIGO FROM ${T('publico', 'cad_pgru')} WHERE NOME = ? LIMIT 1`, [nome]);
const subgrupo = (g, nome) => codigo(`SELECT CODIGO FROM ${T('publico', 'subgrupos')} WHERE COD_GRUPO = ? AND DESCRICAO = ? LIMIT 1`, [g, nome]);
const marca = (nome) => codigo(`SELECT CODIGO FROM ${T('publico', 'cad_pmar')} WHERE DESCRICAO = ? LIMIT 1`, [nome]);
const unidade = (sigla) => codigo(`SELECT CODIGO FROM ${T('publico', 'cad_unid')} WHERE TRIM(SIGLA) = ? LIMIT 1`, [sigla]);
const categoriaDoGrupo = (g) => codigo(`SELECT COALESCE(CATEGORIA_PRODUTO_ID, 0) FROM ${T('publico', 'cad_pgru')} WHERE CODIGO = ?`, [g]).catch(() => 0);
async function ncm(cod) {
  const exato = await codigo(`SELECT MIN(CODIGO) FROM ${T('publico', 'class_fiscal')} WHERE REPLACE(NCM, '.', '') = ?`, [cod]);
  return exato || codigo(`SELECT MIN(CODIGO) FROM ${T('publico', 'class_fiscal')} WHERE REPLACE(NCM, '.', '') LIKE ?`, [cod.slice(0, 4) + '%']);
}
const existeGrade = (descricao) => codigo(`SELECT CODIGO FROM ${T('publico', 'grades')} WHERE DESCRICAO = ? LIMIT 1`, [descricao]);
const produtoPorDescricao = (inicio) => codigo(`SELECT CODIGO FROM ${T('publico', 'cad_prod')} WHERE DESCRICAO LIKE ? ORDER BY CODIGO LIMIT 1`, [inicio + '%']);

/** Característica de grade (cria pela API se não existir) e garante os valores. */
async function caracteristica(descricao, valores) {
  const atual = await codigo(`SELECT CODIGO FROM ${T('publico', 'carac_grade')} WHERE DESCRICAO = ? LIMIT 1`, [descricao]);
  if (atual) return atual;
  const r = await u.api('POST', '/carac_grade', { descricao, descricao_reduzida: descricao.slice(0, 20), ordem: null, valores: valores.map((v) => ({ valor: v, valor_reduzido: v })) });
  return u.idDe(r);
}

const combinar = (listas) => listas.reduce((acc, l) => acc.flatMap((a) => l.map((v) => [...a, v])), [[]]);

/** Grava a grade pela API e devolve { codigo, corpo }. */
async function criarGrade({ descricao, grupo: nomeGrupo, subgrupo: nomeSub, marca: nomeMarca, ncm: codNcm, sigla, precos, eixos, valores, extras = {} }) {
  const ja = await existeGrade(descricao);
  if (ja) return { codigo: ja, existente: true };
  const g = await grupo(nomeGrupo);
  if (!g) throw new Error(`Grupo ${nomeGrupo} não encontrado no demo (rode dados/produtos.js antes).`);
  const variacoes = combinar(valores).map((vals) => ({ valores: Object.fromEntries(eixos.map((e, k) => [e, vals[k]])), num_fabricante: '', ativo: 'S' }));
  const corpo = {
    descricao, descr_reduz: descricao.slice(0, 60), tipo: 7, ativo: 'S', grupo: g, subgrupo: nomeSub ? await subgrupo(g, nomeSub) : 0,
    marca: nomeMarca ? await marca(nomeMarca) : 0, categoria: await categoriaDoGrupo(g), class_fiscal: await ncm(codNcm), origem: '0',
    mov_saldo: 'S', carac_descr: 'C', estoque_min: 0, estoque_max: 0,
    unidades: [{ codunid: await unidade(sigla), fator_qtde: 1, fator_val: 1, padr_ent: 'S', padr_sai: 'S', fracionavel: 'N' }],
    precos, eixos, variacoes, ...extras,
  };
  const r = await u.api('POST', '/grade', corpo);
  return { codigo: u.idDe(r, 'codigo', 'grade'), corpo };
}

/** Estoque das variações: Loja e Depósito central entram no estoque atual; Avarias não (EST_ATUAL vazio). */
async function estoque(grade, setores) {
  const produtos = await u.sql(`SELECT CODIGO codigo FROM ${T('publico', 'cad_prod')} WHERE GRADE = ? ORDER BY CODIGO`, [grade]);
  const linhas = [];
  for (const p of produtos) {
    for (const [setor, min, max] of setores) {
      if (!setor) continue; // setor que não existe no demo (prod_setor.SETOR tem chave estrangeira para setores)
      const [ja] = await u.sql(`SELECT 1 FROM ${T('principal', 'prod_setor')} WHERE SETOR = ? AND PRODUTO = ?`, [setor, p.codigo]);
      if (!ja) linhas.push({ SETOR: setor, PRODUTO: p.codigo, ESTOQUE: u.inteiro(min, max), LOCAL_PRODUTO: '' });
    }
  }
  if (linhas.length) await u.inserir('principal', 'prod_setor', linhas);
}

async function gerar(ctx) {
  const contagem = { novas: 0 };
  const setor = async (nome) => codigo(`SELECT CODIGO FROM ${T('principal', 'setores')} WHERE NOME = ? LIMIT 1`, [nome]);
  // A base do demo cria Loja, Depósito e Mostruário; "Depósito central" e "Avarias" só existem se alguém os cadastrou
  const [loja, deposito, avarias] = [await setor('Loja'), (await setor('Depósito central')) || (await setor('Depósito')), await setor('Avarias')];

  // 1. Uniforme com 35 variações (a prévia mostra até 30 e avisa o restante)
  const tamanho = await caracteristica('Tamanho de roupa', ['PP', 'P', 'M', 'G', 'GG', 'XG', 'XXG']);
  const cor = await codigo(`SELECT CODIGO FROM ${T('publico', 'carac_grade')} WHERE DESCRICAO = 'Cor' LIMIT 1`);
  const uniforme = await criarGrade({
    descricao: 'Camiseta profissional com refletivo', grupo: 'EPI', subgrupo: null, marca: 'Protege EPI', ncm: '61091000', sigla: 'UN',
    precos: [{ tabela: 1, preco: 49.9 }, { tabela: 2, preco: 42.5 }], eixos: [tamanho, cor],
    valores: [['PP', 'P', 'M', 'G', 'GG', 'XG', 'XXG'], ['Branco', 'Preto', 'Azul', 'Cinza', 'Verde']],
    extras: { num_original: 'UNI-2026', outro_cod: 'CAM-REF', estoque_min: 20, peso: 0.2 },
  });
  if (!uniforme.existente && uniforme.codigo) {
    contagem.novas++;
    await estoque(uniforme.codigo, [[loja, 0, 25], [deposito, 10, 80]]);
    // Uma variação inativa (tamanho fora de linha)
    await u.sql(`UPDATE ${T('publico', 'cad_prod')} SET ATIVO = 'N' WHERE GRADE = ? AND DESCRICAO LIKE '%XXG Verde%'`, [uniforme.codigo]);
  }

  // 2. Portão basculante fabricado: composição, serviço e estoque também em Avarias (fora do estoque atual)
  const largura = await caracteristica('Largura do portão', ['2,50 m', '3,00 m', '3,50 m']);
  const corPortao = cor;
  const portao = await criarGrade({
    descricao: 'Portão basculante de aço com pintura', grupo: 'Esquadrias metálicas', subgrupo: null, marca: 'Metalúrgica Ouro Verde', ncm: '73083000', sigla: 'UN',
    precos: [{ tabela: 1, preco: 2890 }, { tabela: 2, preco: 2650 }], eixos: [largura, corPortao],
    valores: [['2,50 m', '3,00 m', '3,50 m'], ['Branco', 'Preto', 'Grafite']],
    extras: { num_original: 'PB-AÇO', estoque_min: 2, estoque_max: 12, peso: 95, garantia: 12 },
  });
  if (!portao.existente && portao.codigo) {
    contagem.novas++;
    await estoque(portao.codigo, [[loja, 0, 3], [deposito, 0, 6], [avarias, 1, 2]]);
    const insumos = [
      // unidade não fracionável (barra, peça, caixa...) só aceita quantidade e perda inteiras; o eletrodo (kg) é fracionável
      ['Tubo metalon 30 x 30', 6, 1], ['Tubo metalon 20 x 20', 8, 1], ['Chapa de aço galvanizada', 4, 0],
      ['Eletrodo revestido', 2.5, 0.25], ['Fundo anticorrosivo', 3, 0], ['Dobradiça 3"', 4, 0], ['Fechadura externa', 1, 0],
      ['Parafuso chipboard', 1, 0],
    ];
    const itens = [];
    for (const [inicio, quantidade, perda] of insumos) {
      const sub = await produtoPorDescricao(inicio);
      if (sub) itens.push({ GRADE: portao.codigo, SEQ: itens.length + 1, SUBPRODUTO: sub, QUANTIDADE: quantidade, PERDA: perda });
    }
    await u.inserir('publico', 'com_grade', itens);
    const montagem = await codigo(`SELECT CODIGO FROM ${T('publico', 'cad_serv')} WHERE APLICACAO LIKE 'Montagem de esquadrias%' LIMIT 1`);
    const eletrica = await codigo(`SELECT CODIGO FROM ${T('publico', 'cad_serv')} WHERE APLICACAO LIKE 'Instalação elétrica%' LIMIT 1`);
    const servicos = [montagem, eletrica].filter(Boolean).map((s, i) => ({ GRADE: portao.codigo, SEQ: i + 1, SERVICO: s, QUANTIDADE: i ? 0.5 : 1 }));
    await u.inserir('publico', 'com_serv_grade', servicos);
  }

  // 3. Rodapé sem preço na tabela padrão (só na tabela de atacado)
  const rodape = await criarGrade({
    descricao: 'Rodapé de poliestireno 10 cm (barra 2,4 m)', grupo: 'Pisos cerâmicos', subgrupo: null, marca: 'Pisoforte', ncm: '39189000', sigla: 'PC',
    precos: [{ tabela: 2, preco: 31.9 }], eixos: [cor], valores: [['Branco', 'Preto', 'Cinza']],
    extras: { outro_cod: 'ROD-10' },
  });
  if (!rodape.existente && rodape.codigo) { contagem.novas++; await estoque(rodape.codigo, [[deposito, 0, 120]]); }

  // 4. Grade antiga sem NCM (o desktop permitia): criada pela API e a classificação zerada no banco
  const calca = await criarGrade({
    descricao: 'Calça de brim profissional', grupo: 'EPI', subgrupo: null, marca: 'Protege EPI', ncm: '62034200', sigla: 'UN',
    precos: [{ tabela: 1, preco: 79.9 }, { tabela: 2, preco: 69.9 }], eixos: [tamanho], valores: [['P', 'M', 'G', 'GG']],
  });
  if (!calca.existente && calca.codigo) {
    contagem.novas++;
    await u.sql(`UPDATE ${T('publico', 'grades')} SET CLASS_FISCAL = 0, DATA_CADASTRO = ? WHERE CODIGO = ?`, [u.dia(-400), calca.codigo]);
  }

  // 5. Grade inativa com variação ativa (inconsistência herdada do desktop: a grade foi inativada direto no banco)
  const luvaG = await codigo(`SELECT CODIGO FROM ${T('publico', 'grades')} WHERE DESCRICAO = 'Luva de vaqueta' LIMIT 1`);
  if (luvaG) await u.sql(`UPDATE ${T('publico', 'grades')} SET ATIVO = 'N' WHERE CODIGO = ?`, [luvaG]);

  // 6. Grade sem variação (cadastro antigo interrompido no desktop)
  const semVariacao = 'Bota de PVC cano longo (cadastro incompleto)';
  if (!(await existeGrade(semVariacao))) {
    const g = await grupo('EPI');
    await u.sql(`INSERT INTO ${T('publico', 'grades')} (GRUPO, DESCRICAO, DESCR_REDUZ, NUM_ORIGINAL, DATA_CADASTRO, DATA_LANCAMENTO, MARCA, ATIVO, TIPO, CLASS_FISCAL, ORIGEM, SUBGRUPO, MOV_SALDO, CARAC_DESCR)
      VALUES (?, ?, ?, '', ?, ?, ?, 'S', 7, ?, '0', 0, 'S', 'C')`, [g, semVariacao, semVariacao.slice(0, 60), u.dia(-120), u.dia(-120), await marca('Protege EPI'), await ncm('64019200')]);
    contagem.novas++;
  }

  // 7. Dados para as colunas opcionais: referência e outro código, último fornecedor e datas antigas em parte das grades
  const fornecedor = await codigo(`SELECT MIN(CODIGO) FROM ${T('publico', 'cad_forn')} WHERE RAZAO_SOCIAL LIKE 'Brilho%'`);
  const tintas = await codigo(`SELECT MIN(CODIGO) FROM ${T('publico', 'cad_forn')} WHERE RAZAO_SOCIAL LIKE '%Construmax%'`);
  const antigas = await u.sql(`SELECT CODIGO codigo, DESCRICAO descricao FROM ${T('publico', 'grades')} WHERE CODIGO <= 16 ORDER BY CODIGO`);
  for (const [i, g] of antigas.entries()) {
    const dias = i % 2 ? -(45 + i * 20) : -(5 + i);
    const ref = i % 3 === 0 ? `GR-${String(1000 + g.codigo)}` : '';
    const ult = /^Fio|^Disjuntor|^Lâmpada/.test(g.descricao) ? fornecedor : /^Tinta|^Esmalte/.test(g.descricao) ? tintas : 0;
    await u.sql(`UPDATE ${T('publico', 'grades')} SET DATA_CADASTRO = ?, DATA_LANCAMENTO = ?, NUM_ORIGINAL = IF(TRIM(NUM_ORIGINAL) = '', ?, NUM_ORIGINAL), ULT_FORNECEDOR = ? WHERE CODIGO = ?`,
      [u.dia(dias), u.dia(dias + 3), ref, ult || 0, g.codigo]);
  }

  ctx.contagem.grades_tela = (ctx.contagem.grades_tela || 0) + contagem.novas;
}

if (require.main === module) {
  (async () => {
    await u.prepararApi();
    const ctx = { contagem: {}, avisos: [] };
    await gerar(ctx);
    console.log(`Grades: ${ctx.contagem.grades_tela || 0} grade(s) nova(s) no demo.`);
    [...ctx.avisos, ...u.falhas].forEach((f) => console.log('  ! ' + f));
  })().then(() => u.fechar()).catch(async (e) => { console.error(e); await u.fechar(); process.exit(1); });
}

module.exports = { gerar };
