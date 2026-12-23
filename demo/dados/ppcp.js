// PPCP (planejamento e controle da produção): a oficina de serralheria e montagem da empresa demo, com produtos
// fabricados (portões, grades, quadros elétricos montados e kits), a estrutura de cada um (com um semiacabado),
// cadastros da produção (células de trabalho, máquinas, recursos, ferramentas, conjuntos, motivos de perda e de
// parada, operadores), roteiros e 40 ordens de produção em ~6 meses: encerradas, em andamento (algumas atrasadas
// e uma pausada) e programadas (algumas urgentes), com operações, empenhos, entradas, apontamentos, paradas e perdas.
//
// Produtos e grupo são gravados pela API (com histórico) e reaproveitados quando já existem (NUM_ORIGINAL 'PCP-xx').
// O resto vai por SQL: as tabelas de produção do demo são só deste gerador e são esvaziadas em limpar().
// Os valores de situação seguem os gravados pelo desktop e pela API (operacao_producao: NÃO INICIADA, EM ANDAMENTO,
// PAUSADO, FINALIZADA; apontamento: NAO INICIADA, EM ANDAMENTO, PAUSADA, FINALIZADO; producoes: A/E).
// Sozinho: node demo/dados/ppcp.js [--limpar]   (depois de dados/produtos.js e dados/pedidos_venda.js)
const u = require('./util');

const TABELAS = ['apon_perda', 'apontamento_parada', 'apontamento_detalhe', 'apontamento_entrada', 'apontamento', 'ajuste_empenho',
  'operacao_producao', 'ped_prod', 'producoes', 'itemoperacao', 'operacoes', 'itemconjunto', 'conjunto', 'ferramentas', 'recursos',
  'operadores', 'maquinas_ferramentas', 'maquinas_conjunto', 'maquinas', 'celulas_trab', 'motivo_perda', 'motivo_parada', 'horario'];
const MOTIVOS_PAUSA = ['Falta de material', 'Manutenção da máquina', 'Troca de ferramenta', 'Intervalo para refeição'];
const PRIMEIRA_OP = 1001;

// ---------- produtos fabricados e matérias-primas (chave, descrição, unidade, NCM, preço, custo) ----------
const PRODUTOS = [
  ['MP_METALON20', 'Tubo metalon 20 x 20 mm chapa 18 barra 6 m', 'Matéria-prima', 'BR', '73066100', 89.9, 61.4],
  ['MP_METALON30', 'Tubo metalon 30 x 30 mm chapa 18 barra 6 m', 'Matéria-prima', 'BR', '73066100', 129.9, 88.2],
  ['MP_CHAPA', 'Chapa de aço galvanizada 0,65 mm 1,00 x 2,00 m', 'Matéria-prima', 'PC', '72104910', 189.9, 132.5],
  ['MP_ELETRODO', 'Eletrodo revestido E6013 2,5 mm', 'Matéria-prima', 'KG', '83111000', 32.9, 21.3],
  ['MP_ZARCAO', 'Fundo anticorrosivo zarcão 900 ml', 'Matéria-prima', 'UN', '32089010', 39.9, 24.8],
  ['SA_QUADRO', 'Quadro soldado do portão basculante (semiacabado)', 'Semiacabados', 'PC', '73083000', 0, 512.0],
  ['PA_BASCULANTE', 'Portão basculante de aço 3,00 x 2,20 m', 'Portões e grades', 'UN', '73083000', 2890, 1640],
  ['PA_GRADE', 'Grade de proteção para janela 1,20 x 1,00 m', 'Portões e grades', 'UN', '73089010', 389, 196],
  ['PA_SOCIAL', 'Portão social de aço 1,00 x 2,10 m', 'Portões e grades', 'UN', '73083000', 1290, 702],
  ['PA_QUADRO_ELETRICO', 'Quadro de distribuição montado 12 disjuntores', 'Kits montados', 'UN', '85371090', 690, 418],
  ['PA_CAVALETE', 'Kit cavalete de entrada de água 3/4"', 'Kits montados', 'KIT', '39174090', 159, 92],
  ['PA_ILUMINACAO', 'Kit iluminação de jardim com 4 refletores', 'Kits montados', 'KIT', '94054090', 590, 371],
];
const GRUPO = 'Produção própria';
const SUBGRUPOS = ['Matéria-prima', 'Semiacabados', 'Portões e grades', 'Kits montados'];

// Estrutura (com_prod): componente = chave de PRODUTOS ou código de produto que o demo já tem
const ESTRUTURA = {
  SA_QUADRO: [['MP_METALON30', 3], ['MP_METALON20', 4], ['MP_ELETRODO', 0.8]],
  PA_BASCULANTE: [['SA_QUADRO', 1], ['MP_CHAPA', 3], ['MP_ZARCAO', 2], [57, 1], [31, 1], [121, 0.1]],
  PA_GRADE: [['MP_METALON20', 2], ['MP_ELETRODO', 0.3], ['MP_ZARCAO', 1], [57, 0.5], [30, 0.1]],
  PA_SOCIAL: [['MP_METALON30', 2], ['MP_METALON20', 3], ['MP_CHAPA', 1], ['MP_ELETRODO', 0.5], ['MP_ZARCAO', 1], [31, 1], [32, 1]],
  PA_QUADRO_ELETRICO: [[16, 1], [15, 1], [79, 4], [80, 3], [81, 2], [67, 0.3], [68, 0.3], [17, 1]],
  PA_CAVALETE: [[106, 0.5], [11, 4], [12, 1], [127, 1]],
  PA_ILUMINACAO: [[40, 4], [14, 1], [17, 1], [30, 0.1]],
};

// ---------- cadastros da produção ----------
// [chave, nome, tipo I/E, informar perda]
const CELULAS = [
  ['CORTE', 'Corte e dobra', 'I', 'S'], ['SOLDA', 'Solda', 'I', 'S'], ['PINTURA', 'Pintura', 'I', 'S'],
  ['MECANICA', 'Montagem mecânica', 'I', 'N'], ['ELETRICA', 'Montagem elétrica', 'I', 'N'],
  ['TERCEIRO', 'Pintura eletrostática (terceirizada)', 'E', 'S'], ['USINAGEM', 'Usinagem', 'I', 'S'],
];
// [chave, descrição, célula, exige ferramenta]
const MAQUINAS = [
  ['SERRA', 'Serra de fita horizontal', 'CORTE', 'N'], ['GUILHOTINA', 'Guilhotina 2 m', 'CORTE', 'N'], ['DOBRADEIRA', 'Dobradeira manual 2 m', 'CORTE', 'N'],
  ['MIG', 'Máquina de solda MIG 250 A', 'SOLDA', 'N'], ['INVERSORA', 'Inversora de solda eletrodo 160 A', 'SOLDA', 'N'],
  ['COMPRESSOR', 'Compressor com pistola de pintura', 'PINTURA', 'N'], ['FURADEIRA_BANCADA', 'Furadeira de bancada', 'MECANICA', 'S'],
  ['BANCADA_TESTE', 'Bancada de testes elétricos', 'ELETRICA', 'N'],
];
// Operadores: colaboradores do demo (cad_vend) [chave, colaborador, situação]
const OPERADORES = [['CARLA', 2, 'A'], ['RAFAEL', 3, 'A'], ['JULIANA', 4, 'A'], ['MARCOS', 5, 'A'], ['DEMO', 1, 'I']];
// Recursos: máquinas (M) e operadores (O) [chave, nome, tipo, máquina/operador]
const RECURSOS = [
  ['R_SERRA', 'Serra de fita', 'M', 'SERRA'], ['R_GUILHOTINA', 'Guilhotina', 'M', 'GUILHOTINA'], ['R_DOBRADEIRA', 'Dobradeira', 'M', 'DOBRADEIRA'],
  ['R_MIG', 'Solda MIG', 'M', 'MIG'], ['R_INVERSORA', 'Solda eletrodo', 'M', 'INVERSORA'], ['R_PINTURA', 'Cabine de pintura', 'M', 'COMPRESSOR'],
  ['R_FURADEIRA', 'Furadeira de bancada', 'M', 'FURADEIRA_BANCADA'], ['R_TESTE', 'Bancada de testes', 'M', 'BANCADA_TESTE'],
  ['R_MONTADOR', 'Montador (Rafael)', 'O', 'RAFAEL'], ['R_ELETRICISTA', 'Eletricista (Marcos)', 'O', 'MARCOS'],
];
// Ferramentas: produtos do demo [chave, produto, vida útil, tipo da vida, custo/hora, referência, quantidade]
const FERRAMENTAS = [
  ['F_ESMERILHADEIRA', 23, 600, 'HORAS', 4.5, 'FER-001', 2], ['F_SERRA_CIRCULAR', 24, 800, 'HORAS', 5.2, 'FER-002', 1],
  ['F_FURADEIRA', 85, 1000, 'HORAS', 2.8, 'FER-003', 2], ['F_PARAFUSADEIRA', 87, 24, 'MESES', 1.9, 'FER-004', 3],
];
const CONJUNTOS = [
  ['Kit de corte e desbaste', 'CJ-001', 'Gabarito do quadro do portão', 'Usado no corte e no acabamento das soldas', [[23, 1], [24, 1], [19, 1]]],
  ['Kit de montagem elétrica', 'CJ-002', '', 'Ferramentas da bancada de quadros elétricos', [[21, 1], [20, 1], [87, 1]]],
];
const MOTIVOS_PERDA = ['Corte fora de medida', 'Solda com defeito', 'Falha na pintura', 'Material com defeito do fornecedor', 'Avaria no manuseio', 'Erro de montagem'];

// Roteiros: [descrição, célula, recurso, minutos por unidade, setup (min), ferramenta]
const ROTEIROS = {
  SA_QUADRO: [['Corte dos tubos', 'CORTE', 'R_SERRA', 25, 15], ['Solda do quadro', 'SOLDA', 'R_MIG', 60, 10], ['Esmerilhamento das soldas', 'SOLDA', 'R_MONTADOR', 20, 0, 'F_ESMERILHADEIRA']],
  PA_BASCULANTE: [['Corte das chapas', 'CORTE', 'R_GUILHOTINA', 30, 15], ['Dobra das chapas', 'CORTE', 'R_DOBRADEIRA', 30, 10],
    ['Solda das chapas no quadro', 'SOLDA', 'R_MIG', 90, 10], ['Pintura de fundo', 'PINTURA', 'R_PINTURA', 40, 15],
    ['Pintura de acabamento', 'PINTURA', 'R_PINTURA', 45, 10], ['Montagem da fechadura e conferência', 'MECANICA', 'R_FURADEIRA', 35, 5, 'F_FURADEIRA']],
  PA_GRADE: [['Corte dos tubos', 'CORTE', 'R_SERRA', 15, 10], ['Solda da grade', 'SOLDA', 'R_INVERSORA', 30, 5],
    ['Pintura', 'PINTURA', 'R_PINTURA', 20, 10], ['Inspeção final', 'MECANICA', 'R_MONTADOR', 8, 0]],
  PA_SOCIAL: [['Corte dos tubos e da chapa', 'CORTE', 'R_SERRA', 30, 15], ['Dobra da chapa', 'CORTE', 'R_DOBRADEIRA', 20, 10],
    ['Solda do portão', 'SOLDA', 'R_MIG', 60, 10], ['Pintura eletrostática', 'TERCEIRO', 'R_MONTADOR', 30, 0],
    ['Montagem da fechadura e dobradiças', 'MECANICA', 'R_FURADEIRA', 30, 5, 'F_FURADEIRA']],
  PA_QUADRO_ELETRICO: [['Preparação dos cabos', 'ELETRICA', 'R_ELETRICISTA', 20, 5], ['Fixação dos disjuntores', 'ELETRICA', 'R_ELETRICISTA', 25, 5, 'F_PARAFUSADEIRA'],
    ['Ligação e identificação dos circuitos', 'ELETRICA', 'R_ELETRICISTA', 40, 0], ['Teste elétrico', 'ELETRICA', 'R_TESTE', 15, 5]],
  PA_CAVALETE: [['Corte dos tubos', 'MECANICA', 'R_MONTADOR', 6, 5, 'F_SERRA_CIRCULAR'], ['Montagem das conexões', 'MECANICA', 'R_MONTADOR', 12, 0],
    ['Teste de estanqueidade', 'MECANICA', 'R_MONTADOR', 5, 5]],
  PA_ILUMINACAO: [['Separação dos materiais', 'ELETRICA', 'R_ELETRICISTA', 5, 0], ['Montagem dos cabos e conectores', 'ELETRICA', 'R_ELETRICISTA', 20, 5],
    ['Teste de funcionamento', 'ELETRICA', 'R_TESTE', 6, 5]],
};
// Quantidade típica de cada OP
const QTDE = { SA_QUADRO: [1, 4], PA_BASCULANTE: [1, 3], PA_GRADE: [2, 10], PA_SOCIAL: [1, 4], PA_QUADRO_ELETRICO: [2, 8], PA_CAVALETE: [5, 20], PA_ILUMINACAO: [3, 10] };
const SORTEIO_PRODUTOS = ['PA_BASCULANTE', 'PA_BASCULANTE', 'PA_GRADE', 'PA_GRADE', 'PA_GRADE', 'PA_SOCIAL', 'PA_SOCIAL', 'PA_QUADRO_ELETRICO', 'PA_QUADRO_ELETRICO', 'PA_CAVALETE', 'PA_ILUMINACAO', 'SA_QUADRO'];

// ---------- datas e horas (jornada das 8h às 17h, de segunda a sexta) ----------
const pad = (n) => String(n).padStart(2, '0');
const dataHora = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
const soData = (d) => dataHora(d).slice(0, 10);
const soHora = (d) => dataHora(d).slice(11);
const hhmmss = (min) => `${pad(Math.floor(min / 60))}:${pad(Math.floor(min % 60))}:00`;
const r4 = (v) => Math.round(v * 10000) / 10000;
function emJornada(d) {
  const x = new Date(d);
  for (;;) {
    if (x.getDay() === 0 || x.getDay() === 6 || x.getHours() >= 17) { x.setDate(x.getDate() + 1); x.setHours(8, 0, 0, 0); continue; }
    if (x.getHours() < 8) { x.setHours(8, 0, 0, 0); continue; }
    return x;
  }
}
function avancar(inicio, minutos) {
  let d = emJornada(inicio);
  let resta = minutos;
  while (resta > 0) {
    d = emJornada(d);
    const fim = new Date(d); fim.setHours(17, 0, 0, 0);
    const usa = Math.min(resta, (fim - d) / 60000);
    d = new Date(d.getTime() + usa * 60000);
    resta -= usa;
  }
  return d;
}
const diaHora = (deslocamento, hora, minuto = 0) => { const d = new Date(`${u.dia(deslocamento)}T00:00:00`); d.setHours(hora, minuto, 0, 0); return d; };
// Código de barras filho (entrada = 1, apontamento = 2), como o desktop e controllers/ppcp/apontamento.js
const barrasFilho = (barras, sufixo, id) => `${String(barras).slice(-6)}${sufixo}${String(id).padStart(6, '0').slice(-6)}`;

async function limpar() {
  for (const t of TABELAS) await u.sql(`DELETE FROM ${u.T('producao', t)}`);
  // Retalhos apontados no painel (tabela de scripts_banco/script_ppcp_apontamento.sql; base sem o script não tem)
  await u.sql(`DELETE FROM ${u.T('producao', 'apon_retalho')}`).catch(() => {});
  const produtos = await u.sql(`SELECT CODIGO FROM ${u.T('publico', 'cad_prod')} WHERE NUM_ORIGINAL LIKE 'PCP-%'`);
  if (produtos.length) await u.sql(`DELETE FROM ${u.T('publico', 'com_prod')} WHERE PRODUTO IN (?)`, [produtos.map((p) => p.CODIGO)]);
  await u.sql(`DELETE FROM ${u.T('publico', 'cad_status')} WHERE MOSTRAR_MOTIVO_PAUSA = 'True' AND DESCRICAO IN (?)`, [MOTIVOS_PAUSA]);
}

async function idDoBanco(sql, valores) { const [l] = await u.sql(sql, valores); return l ? Number(l.id) : null; }

/** Produtos fabricados e matérias-primas: cria pela API o que ainda não existe (grupo "Produção própria"). */
async function garantirProdutos() {
  const T = u.T;
  const codigos = {};
  const faltam = [];
  for (const [i, p] of PRODUTOS.entries()) {
    const id = await idDoBanco(`SELECT CODIGO id FROM ${T('publico', 'cad_prod')} WHERE NUM_ORIGINAL = ? LIMIT 1`, [`PCP-${pad(i + 1)}`]);
    if (id) codigos[p[0]] = id; else faltam.push([i, p]);
  }
  if (!faltam.length) return codigos;
  await u.prepararApi();
  let grupo = await idDoBanco(`SELECT CODIGO id FROM ${T('publico', 'cad_pgru')} WHERE NOME = ? LIMIT 1`, [GRUPO]);
  const categoria = await idDoBanco(`SELECT CODIGO id FROM ${T('publico', 'cad_categ')} WHERE DESCRICAO = 'Ferragens' LIMIT 1`);
  if (!grupo) grupo = u.idDe(await u.api('POST', '/grupo', { nome: GRUPO, nome_reduzido: 'Produção', categoria_produto_id: categoria, ativo: 'S' }));
  const sub = {};
  for (const s of SUBGRUPOS) {
    sub[s] = await idDoBanco(`SELECT CODIGO id FROM ${T('publico', 'subgrupos')} WHERE COD_GRUPO = ? AND DESCRICAO = ? LIMIT 1`, [grupo, s]);
    if (!sub[s]) {
      await u.api('POST', '/subgrupo', { descricao: s, descricao_reduzida: s.slice(0, 20), cod_grupo: grupo, ativo: 'S' });
      sub[s] = await idDoBanco(`SELECT CODIGO id FROM ${T('publico', 'subgrupos')} WHERE COD_GRUPO = ? AND DESCRICAO = ? LIMIT 1`, [grupo, s]);
    }
  }
  for (const [i, [chave, descricao, subgrupo, sigla, ncm, preco, custo]] of faltam) {
    const unid = await idDoBanco(`SELECT CODIGO id FROM ${T('publico', 'cad_unid')} WHERE SIGLA = ? LIMIT 1`, [sigla]);
    let classe = await idDoBanco(`SELECT MIN(CODIGO) id FROM ${T('publico', 'class_fiscal')} WHERE REPLACE(NCM, '.', '') = ?`, [ncm]);
    if (!classe) classe = await idDoBanco(`SELECT MIN(CODIGO) id FROM ${T('publico', 'class_fiscal')} WHERE REPLACE(NCM, '.', '') LIKE ?`, [ncm.slice(0, 4) + '%']);
    const corpo = {
      descricao, descr_reduz: descricao.slice(0, 60), tipo: 1, ativo: 'S', grupo, subgrupo: sub[subgrupo] || 0, marca: 0, categoria,
      class_fiscal: classe, num_fabricante: '', num_original: `PCP-${pad(i + 1)}`, origem: '0', estoque_min: 0, estoque_max: 0, mov_saldo: 'S', peso: 0,
      unidades: [{ codunid: unid, fator_qtde: 1, fator_val: 1, padr_ent: 'S', padr_sai: 'S', fracionavel: ['KG', 'M'].includes(sigla) ? 'S' : 'N' }],
      precos: preco ? [{ tabela: 1, preco }, { tabela: 2, preco: Number((preco * 0.9).toFixed(2)) }] : [],
    };
    codigos[chave] = u.idDe(await u.api('POST', '/produto', corpo));
    // Custo médio de partida (viria das compras) e saldo nos setores, para o empenho e a prévia não ficarem zerados
    await u.sql(`UPDATE ${T('publico', 'cad_prod')} SET CUSTO_MEDIO = ?, ULT_CUSTO = ? WHERE CODIGO = ?`, [custo, custo, codigos[chave]]);
    const saldo = chave.startsWith('MP_') ? u.inteiro(20, 120) : u.inteiro(0, 6);
    await u.sql(`INSERT INTO ${T('principal', 'prod_setor')} (SETOR, PRODUTO, ESTOQUE, LOCAL_PRODUTO) VALUES (2, ?, ?, 'Oficina') ON DUPLICATE KEY UPDATE ESTOQUE = VALUES(ESTOQUE)`, [codigos[chave], saldo]);
  }
  return codigos;
}

async function gerar(ctx) {
  const T = u.T;
  await limpar();
  const produto = await garantirProdutos();
  // Marca (fictícia) nos produtos fabricados, para a coluna "Marca" da Planilha diária de controle
  for (const [marca, chaves] of [['Serra Norte Esquadrias', ['PA_BASCULANTE', 'PA_GRADE', 'PA_SOCIAL', 'SA_QUADRO']], ['Lumina Instalações', ['PA_QUADRO_ELETRICO', 'PA_CAVALETE', 'PA_ILUMINACAO']]]) {
    const buscar = () => idDoBanco(`SELECT CODIGO id FROM ${T('publico', 'cad_marc')} WHERE DESCRICAO = ? LIMIT 1`, [marca]);
    let id = await buscar();
    if (!id) { await u.inserir('publico', 'cad_marc', [{ DESCRICAO: marca }]); id = await buscar(); }
    await u.sql(`UPDATE ${T('publico', 'cad_prod')} SET MARCA = ? WHERE CODIGO IN (?) AND IFNULL(MARCA, 0) = 0`, [id, chaves.map((c) => produto[c])]);
  }
  const comp = (c) => (typeof c === 'number' ? c : produto[c]);
  const [empresa] = await u.sql(`SELECT MIN(FILIAL) filial FROM ${T('principal', 'empresas')}`);
  const filial = Number(empresa.filial);
  // Setor do produto acabado (parâmetro do sistema): Depósito
  await u.sql(`UPDATE ${T('principal', 'parametros')} SET SETOR_PRODUTO_ACABADO_PCP_ID = 2`);

  // ---------- estrutura (com_prod) ----------
  const estrutura = [];
  for (const [chave, itens] of Object.entries(ESTRUTURA)) {
    itens.forEach(([c, qtd], i) => estrutura.push({ PRODUTO: produto[chave], SEQ: i + 1, SUBPRODUTO: comp(c), QUANTIDADE: qtd, PERDA: 0, ORIGEM: 'ESTRUTURA' }));
  }
  await u.inserir('publico', 'com_prod', estrutura);
  const custos = Object.fromEntries((await u.sql(`SELECT CODIGO, CUSTO_MEDIO FROM ${T('publico', 'cad_prod')} WHERE CODIGO IN (?)`, [[...new Set(estrutura.map((e) => e.SUBPRODUTO))]]))
    .map((p) => [p.CODIGO, Number(p.CUSTO_MEDIO) || 0]));

  // ---------- cadastros (códigos fixos: as tabelas são só do gerador) ----------
  const cod = {};
  const seq = (lista) => lista.forEach(([chave], i) => { cod[chave] = i + 1; });
  seq(CELULAS); seq(MAQUINAS); seq(OPERADORES); seq(RECURSOS); seq(FERRAMENTAS);
  await u.inserir('producao', 'celulas_trab', CELULAS.map(([chave, nome, tipo, perda]) => ({
    CODIGO: cod[chave], NOME: nome, TIPO: tipo, CALENDARIO: 1, TEMPO_CELULA: tipo === 'E' ? '24:00:00' : '00:00:00', INFORMAR_PERDA: perda, TIPO_TEMPO: 'CONTINUO',
  })));
  await u.inserir('producao', 'maquinas', MAQUINAS.map(([chave, descricao, celula, exige]) => ({
    CODIGO: cod[chave], DESCRICAO: descricao, CELULA_TRAB: cod[celula], N_OPERACAO: 1, N_OPERADORES: 1, EXIGE_FERRAMENTA: exige,
  })));
  const colaboradores = Object.fromEntries((await u.sql(`SELECT CODIGO, NOME FROM ${T('publico', 'cad_vend')}`)).map((c) => [c.CODIGO, c.NOME]));
  await u.inserir('producao', 'operadores', OPERADORES.map(([chave, colab, situacao]) => ({
    CODIGO: cod[chave], DESCRICAO: colaboradores[colab] || `Colaborador ${colab}`, STATUS: situacao, OPERADOR: colab,
  })));
  await u.inserir('producao', 'recursos', RECURSOS.map(([chave, nome, tipo, ref]) => ({ CODIGO: cod[chave], NOME: nome, CALENDARIO: 1, TIPO: tipo, COD_TIPO: cod[ref] })));
  await u.inserir('producao', 'ferramentas', FERRAMENTAS.map(([chave, prod, vida, tipoVida, custoHora, ref, qtd], i) => ({
    CODIGO: cod[chave], PRODUTO: prod, VIDA_UTIL: vida, TIPO_VIDA: tipoVida, DT_AQUISICAO: u.dia(-400 + i * 70), VIDA_ACUMULATIVA: 'S', CUSTO_HORA: custoHora, REFERENCIA: ref, QUANTIDADE: qtd,
  })));
  await u.inserir('producao', 'conjunto', CONJUNTOS.map(([descricao, ref, gabarito, obs], i) => ({ CODIGO: i + 1, DESCRICAO: descricao, REF_CONJUNTO: ref, GABARITO: gabarito, OBS: obs })));
  await u.inserir('producao', 'itemconjunto', CONJUNTOS.flatMap(([, , , , itens], i) => itens.map(([prod, qtd]) => ({ CONJUNTO: i + 1, COD_PROD: prod, QTDE_TOTAL: qtd }))));
  // Calendário das células e recursos (CALENDARIO = 1) e as ferramentas/conjuntos de duas máquinas (com prioridade)
  await u.inserir('producao', 'horario', [{ CODIGO: 1, Descricao: 'Comercial (segunda a sexta, 8h às 17h)' }]);
  await u.inserir('producao', 'maquinas_ferramentas', [
    { ID_MAQUINA: cod.FURADEIRA_BANCADA, ID_FERRAMENTA: cod.F_FURADEIRA, PRIORIDADE: 1 }, { ID_MAQUINA: cod.FURADEIRA_BANCADA, ID_FERRAMENTA: cod.F_PARAFUSADEIRA, PRIORIDADE: 2 },
    { ID_MAQUINA: cod.SERRA, ID_FERRAMENTA: cod.F_SERRA_CIRCULAR, PRIORIDADE: 1 },
  ]);
  await u.inserir('producao', 'maquinas_conjunto', [{ ID_MAQUINA: cod.BANCADA_TESTE, ID_CONJUNTO: 2, PRIORIDADE: 1 }, { ID_MAQUINA: cod.SERRA, ID_CONJUNTO: 1, PRIORIDADE: 1 }]);
  await u.inserir('producao', 'motivo_perda', MOTIVOS_PERDA.map((d, i) => ({ CODIGO: i + 1, DESCRICAO: d })));
  await u.inserir('producao', 'motivo_parada', MOTIVOS_PAUSA.map((d, i) => ({ CODIGO: i + 1, DESCRICAO: d })));
  // Motivos de pausa do apontamento (o apontamento usa os status marcados como "motivo de pausa")
  await u.inserir('publico', 'cad_status', MOTIVOS_PAUSA.map((d, i) => ({ DESCRICAO: d, COR: [33023, 8421504, 16744448, 32768][i], SITUACAO: 'True', DATA_CADASTRO: u.dia(-200), DATA_ALTERACAO: u.dia(-200), MOSTRAR_MOTIVO_PAUSA: 'True' })));
  const pausas = (await u.sql(`SELECT CODIGO FROM ${T('publico', 'cad_status')} WHERE MOSTRAR_MOTIVO_PAUSA = 'True' AND DESCRICAO IN (?) ORDER BY CODIGO`, [MOTIVOS_PAUSA])).map((s) => s.CODIGO);

  // ---------- roteiros (setor = de onde sai o estoque; a OP usa o roteiro do produto em qualquer setor, como o desktop) ----------
  const roteiro = {};
  let codOperacao = 0; let codItem = 0;
  const operacoes = []; const itens = [];
  // Roteiro 2 da grade (pintura terceirizada), sem OP gerada: alternativa do produto e caso de exclusão liberada
  const ROTEIROS_EXTRAS = { PA_GRADE: [['Corte dos tubos', 'CORTE', 'R_SERRA', 15, 10], ['Solda da grade', 'SOLDA', 'R_MIG', 25, 5],
    ['Pintura eletrostática', 'TERCEIRO', 'R_MONTADOR', 20, 0], ['Inspeção final', 'MECANICA', 'R_MONTADOR', 8, 0]] };
  for (const [chave, etapas, numero] of [...Object.entries(ROTEIROS), ...Object.entries(ROTEIROS_EXTRAS).map(([c, e]) => [c, e, 2])]) {
    codOperacao++;
    operacoes.push({ CODIGO: codOperacao, COD_PRODUTO: produto[chave], ROTEIRO: numero || 1, SETOR: codOperacao % 3 === 0 ? 1 : 2 });
    if (numero) { // só o cadastro: as OPs usam o roteiro 1
      etapas.forEach(([descricao, celula, recurso, minutos, setup, ferramenta], i) => {
        codItem++;
        itens.push({
          CODIGO: codItem, OPERACAO: codOperacao, TEMPO_PREV: hhmmss(minutos), COD_RECURSO: cod[recurso], COD_CELULA_TER: cod[celula], CEL_TER: 'C',
          SETUP: hhmmss(setup), LOTE_PADRAO: 1, FERRAMENTA: ferramenta ? cod[ferramenta] : 0, DESCRICAO: descricao, TIPO_LINHA: '0', LINHA_PRODUCAO: '0',
          TEMPO_PADRAO: hhmmss(minutos), SEQUENCIA: i + 1, SOBREPOSICAO: 'SIM', TEMPO_SOBRE: '00:00:00', MODELO_LOTE: null,
        });
      });
      continue;
    }
    roteiro[chave] = { operacao: codOperacao, etapas: [] };
    etapas.forEach(([descricao, celula, recurso, minutos, setup, ferramenta], i) => {
      codItem++;
      const item = {
        CODIGO: codItem, OPERACAO: codOperacao, TEMPO_PREV: hhmmss(minutos), COD_RECURSO: cod[recurso], COD_CELULA_TER: cod[celula], CEL_TER: 'C',
        SETUP: hhmmss(setup), LOTE_PADRAO: 1, FERRAMENTA: ferramenta ? cod[ferramenta] : 0, DESCRICAO: descricao, TIPO_LINHA: '0', LINHA_PRODUCAO: '0',
        TEMPO_PADRAO: hhmmss(minutos), SEQUENCIA: i + 1, SOBREPOSICAO: 'SIM', TEMPO_SOBRE: '00:00:00', MODELO_LOTE: null,
      };
      itens.push(item);
      roteiro[chave].etapas.push({ ...item, minutos, setup, externa: celula === 'TERCEIRO', informaPerda: CELULAS.find((c) => c[0] === celula)[3] === 'S' });
    });
  }
  await u.inserir('producao', 'operacoes', operacoes);
  // Valor da unidade produzida dos produtos com etapa terceirizada: a conta a pagar do fornecedor no apontamento da célula
  // externa (parâmetro "Conta a pagar no apontamento de terceiros") tem valor no demo
  const comTerceiro = Object.entries(roteiro).filter(([, r]) => r.etapas.some((e) => e.externa)).map(([chave]) => produto[chave]);
  if (comTerceiro.length) await u.sql(`UPDATE ${T('publico', 'cad_prod')} SET VALOR_UNIDADE_PRODUZIDA = 12.5 WHERE CODIGO IN (?)`, [comTerceiro]);
  await u.inserir('producao', 'itemoperacao', itens);

  // ---------- ordens de produção ----------
  // 26 encerradas (há ~6 meses até ~2 semanas), 8 em andamento (3 atrasadas, 1 pausada) e 6 programadas (2 urgentes)
  const pedidos = (await u.sql(`SELECT CODIGO FROM ${T('principal', 'cad_orca')} WHERE SITUACAO IN ('AI', 'BM', 'FI', 'FP', 'EA') ORDER BY CODIGO`)).map((p) => p.CODIGO);
  const usuarios = [1, 1, 1, 2, 3];
  const producoes = []; const pedProd = []; const opProd = []; const apont = []; const detalhes = []; const entradas = []; const paradas = []; const empenhos = []; const perdas = [];
  let idOpProd = 0; let idApont = 0; let idDetalhe = 0; let idEntrada = 0; let idParada = 0;
  const agora = new Date(`${u.dia(0)}T00:00:00`); agora.setHours(new Date().getHours(), new Date().getMinutes(), 0, 0);
  const casos = {};
  for (let n = 0; n < 40; n++) {
    const codigo = PRIMEIRA_OP + n;
    const chave = n === 26 ? 'PA_BASCULANTE' : u.escolher(SORTEIO_PRODUTOS);
    const qtd = u.inteiro(...QTDE[chave]);
    const etapas = roteiro[chave].etapas;
    let tipo; let inicio; let feitas;
    if (n < 26) { tipo = 'E'; inicio = diaHora(-178 + n * 6 + u.inteiro(0, 3), 8, u.escolher([0, 15, 30])); feitas = etapas.length; }
    else if (n < 34) { tipo = 'A'; inicio = diaHora(-(n < 29 ? u.inteiro(14, 20) : u.inteiro(2, 6)), 8, 0); feitas = Math.min(etapas.length - 1, (n % 3) + 1); }
    else { tipo = 'P'; inicio = diaHora(n === 34 ? -2 : u.inteiro(1, 15), 8, 0); feitas = 0; }
    inicio = emJornada(inicio);
    // Programação das etapas (setup + minutos por unidade x quantidade), em sequência
    let cursor = inicio;
    const plano = etapas.map((e) => { const ini = cursor; const fim = avancar(ini, e.setup + e.minutos * qtd); cursor = fim; return { ini, fim }; });
    // As atrasadas (3 primeiras em andamento) tinham prazo curto: a previsão já passou
    const previsao = tipo === 'A' && n < 29 ? avancar(inicio, Math.max(60, Math.round((plano[plano.length - 1].fim - inicio) / 60000 * 0.4))) : plano[plano.length - 1].fim;
    // Execução real: as encerradas às vezes atrasam um pouco em relação ao plano
    let real = inicio;
    const execucao = plano.map((p, i) => {
      if (i >= feitas + (tipo === 'A' ? 1 : 0)) return null;
      const ini = real; const fim = avancar(ini, Math.round((p.fim - p.ini) / 60000 * (0.9 + u.aleatorio() * 0.5)) || 30); real = fim; return { ini, fim };
    });
    const termino = tipo === 'E' ? execucao[execucao.length - 1].fim : null;
    // Agenda de cada etapa: as feitas pelo real; nas em andamento em dia, a etapa atual termina depois de agora e
    // as seguintes vêm em sequência; nas atrasadas, o fim previsto da etapa atual já passou
    const atrasada = tipo === 'A' && n < 29;
    const agenda = plano.map((p, i) => (execucao[i] && !(tipo === 'A' && i === feitas) ? execucao[i] : { ...p }));
    if (tipo === 'A') {
      const atual = agenda[feitas];
      atual.ini = execucao[feitas].ini;
      atual.fim = atrasada ? new Date(Math.min(plano[feitas].fim, agora - 3600000 * u.inteiro(3, 30)))
        : avancar(new Date(Math.max(atual.ini, agora)), Math.max(60, Math.round((plano[feitas].fim - plano[feitas].ini) / 120000)));
      if (!atrasada) for (let i = feitas + 1; i < agenda.length; i++) { agenda[i].ini = agenda[i - 1].fim; agenda[i].fim = avancar(agenda[i].ini, Math.round((plano[i].fim - plano[i].ini) / 60000)); }
    }
    const previsaoFinal = tipo === 'A' && !atrasada ? agenda[agenda.length - 1].fim : previsao;
    const urgente = tipo === 'P' && (n === 35 || n === 37) ? 'S' : tipo === 'A' && n === 28 ? 'S' : 'N';
    producoes.push({
      CODIGO: codigo, PRODUTO: produto[chave], QUANTIDADE: qtd, LOTE: '', INICIO: dataHora(inicio), PREVISAO: dataHora(previsaoFinal), URGENTE: urgente,
      OBSERVACOES: urgente === 'S' ? 'Cliente aguardando: priorizar.' : '', SITUACAO: tipo === 'E' ? 'E' : 'A', TERMINO: termino ? dataHora(termino) : '0000-00-00 00:00:00',
      COD_PRODUCAO: String(codigo).padStart(7, '0'), obs_inspecao: '', FILIAL: filial, SETOR_PRODUTO_ACABADO_ID: 2, PRODUCAO_USUARIO_ID: n === 26 ? 1 : u.escolher(usuarios),
    });
    // Pedidos de venda: as mais recentes vêm de pedidos
    if (n >= 22 && pedidos.length && u.chance(0.6)) pedProd.push({ PRODUCAO: codigo, PEDIDO: u.escolher(pedidos), ITEM: null, QUANTIDADE: qtd });

    // Operações da OP, cabeçalho do apontamento (1 por operação) e histórico
    let produzidoTotal = 0;
    etapas.forEach((e, i) => {
      idOpProd++; idApont++;
      const barras = String(codigo) + String(e.CODIGO).padStart(13 - String(codigo).length, '0');
      const ex = execucao[i];
      const emCurso = tipo === 'A' && i === feitas;
      const pausada = emCurso && n === 31;
      const terminada = ex && !emCurso;
      const sitOp = terminada ? 'FINALIZADA' : pausada ? 'PAUSADO' : emCurso ? 'EM ANDAMENTO' : 'NÃO INICIADA';
      const sitAp = terminada ? 'FINALIZADO' : pausada ? 'PAUSADA' : emCurso ? 'EM ANDAMENTO' : 'NAO INICIADA';
      // Em andamento: a etapa atual começou há pouco; nas atrasadas o fim previsto já passou
      const ini = agenda[i].ini;
      const fimPrev = agenda[i].fim;
      opProd.push({
        Id: idOpProd, PRODUCAO: codigo, COD_BARRAS: barras, SEQUENCIA: e.SEQUENCIA, CODIGO_OP: e.CODIGO, OPERACAO: roteiro[chave].operacao, TEMPO_PREV: e.TEMPO_PREV,
        COD_RECURSO: e.COD_RECURSO, COD_CELULA_TER: e.COD_CELULA_TER, SETUP: e.SETUP, LOTE_PADRAO: 1, FERRAMENTA: e.FERRAMENTA, DESCRICAO: e.DESCRICAO,
        TIPO_LINHA: '0', LINHA_PRODUCAO: '0', TEMPO_PADRAO: e.TEMPO_PADRAO, SOBREPOSICAO: 'SIM', TEMPO_SOBRE: '00:00:00', SITUACAO: sitOp,
        DATA_INICIO: dataHora(ini), DATA_FIM: dataHora(terminada ? ex.fim : fimPrev),
      });
      const gasto = terminada ? Math.round((ex.fim - ex.ini) / 60000) : 0;
      apont.push({
        ID_REGISTRO: idApont, PRODUCAO: codigo, ITEM: i + 1, COD_BARRAS: barras, OPERACAO: e.CODIGO,
        DATA_INICIO: ex ? soData(ex.ini) : '0000-00-00', DATA_TERMINO: terminada ? soData(ex.fim) : '0000-00-00',
        HORA_INICIO: ex ? soHora(ex.ini) : '00:00:00', HORA_TERMINO: terminada ? soHora(ex.fim) : '00:00:00',
        TEMPO_PREV: e.TEMPO_PREV, TEMPO_GASTO: hhmmss(Math.min(gasto, 838 * 60)), PRIORIDADE: i + 1, SITUACAO: sitAp, OBSERVACAO: null, OPERACAO_PRODUCAO_ID: idOpProd,
      });
      if (!ex) return;
      // Entrada da quantidade na operação (o que chegou para ser trabalhado)
      idEntrada++;
      entradas.push({ ID_ENTRADA: idEntrada, LIG_ID_OPERACAO: barras, QUANTIDADE: qtd, DATA_ENTRADA: soData(ex.ini), HORA_ENTRADA: soHora(ex.ini), DATA_CADASTRO: soData(ex.ini), COD_FORNECEDOR: 0, COD_BARRAS_ENTRADA: barrasFilho(barras, '1', idEntrada) });
      // Apontamentos (produzido/perdido): um ou dois por operação terminada; na em curso, um parcial ou aberto
      const partes = terminada ? (qtd >= 4 && u.chance(0.5) ? 2 : 1) : 1;
      let resta = qtd;
      for (let k = 0; k < partes; k++) {
        idDetalhe++;
        const fimParte = terminada ? (k === partes - 1 ? ex.fim : avancar(ex.ini, Math.round((ex.fim - ex.ini) / 120000))) : null;
        const iniParte = k === 0 ? ex.ini : avancar(ex.ini, Math.round((ex.fim - ex.ini) / 120000));
        const produzido = terminada ? (k === partes - 1 ? resta : Math.floor(qtd / 2)) : 0;
        resta -= produzido;
        const perdido = terminada && e.informaPerda && u.chance(0.15) ? 1 : 0;
        produzidoTotal += i === etapas.length - 1 ? produzido : 0;
        detalhes.push({
          ID_APONTAMENTO: idDetalhe, LIG_ID_OPERACAO: barras, DATA_INICIO: soData(iniParte), DATA_FIM: fimParte ? soData(fimParte) : null,
          HORA_INICIO: soHora(iniParte), HORA_FIM: fimParte ? soHora(fimParte) : null, PRODUZIDO: produzido, PERDIDO: perdido, DATA_CADASTRO: soData(iniParte),
          COD_FORNECEDOR: 0, COD_BARRAS_APONTAMENTO: barrasFilho(barras, '2', idDetalhe), COD_BARRAS_ENTRADA: barrasFilho(barras, '1', idEntrada),
          ENCERRAMENTO_PARCIAL: 'N', LOTE: null, PRODUCAO: codigo, OPERACAO: e.CODIGO,
        });
        if (perdido) {
          const componentes = ESTRUTURA[chave];
          // apon_perda como o desktop: PRODUTO_ORIGINAL = componente perdido, PRODUTO_PERDA = destino (no apontamento, o próprio componente)
          const componentePerdido = comp(u.escolher(componentes)[0]);
          perdas.push({ PRODUCAO: codigo, PRODUTO_ORIGINAL: componentePerdido, PRODUTO_PERDA: componentePerdido, QTDE: 1, LOTE: null, MOTIVO: u.inteiro(1, MOTIVOS_PERDA.length - 1) });
        }
      }
      // Paradas: algumas nas encerradas (já fechadas) e a aberta da operação pausada
      if ((terminada && u.chance(0.12)) || pausada) {
        idParada++;
        const iniP = pausada ? new Date(agora - 3600000 * 2) : avancar(ex.ini, 30);
        paradas.push({ ID_PARADA: idParada, LIG_ID_OPERACAO: barras, LIG_ID_STATUS: pausada ? pausas[0] : u.escolher(pausas), DATA_INICIO: soData(iniP), HORA_INICIO: soHora(iniP), HORA_FIM: pausada ? null : soHora(avancar(iniP, u.inteiro(10, 50))), DATA_CADASTRO: soData(iniP) });
      }
    });
    // Empenho dos componentes (quantidade necessária; nas encerradas, o utilizado e o perdido), no setor 2 (Oficina), onde
    // as matérias-primas têm saldo: a perda apontada e o encerramento baixam de lá
    const perdasOp = perdas.filter((p) => p.PRODUCAO === codigo);
    ESTRUTURA[chave].forEach(([c, q], i) => {
      const quantidade = r4(q * qtd);
      const perdido = perdasOp.filter((p) => p.PRODUTO_ORIGINAL === comp(c)).reduce((s, p) => s + p.QTDE, 0);
      const utilizado = tipo === 'E' ? r4(quantidade + perdido) : tipo === 'A' ? r4(quantidade * (feitas / etapas.length)) : 0;
      empenhos.push({ PRODUCAO: codigo, PRODUTO: comp(c), ITEM: i + 1, CUSTO: custos[comp(c)] || 0, QUANTIDADE: quantidade, UTILIZADO: utilizado, PERDIDO: perdido, DEVOLVIDO: 0, SUBST: 0, PROD_SUBST: 0, QTDE_PROD: tipo === 'E' ? qtd : 0, LOTE_PRODUTO: '0', SETOR: 2, ULTIMO_VALOR: null });
    });
    if (n === 0) casos.encerrada = codigo;
    if (n === 26) casos.atrasada = codigo;
    if (n === 31) casos.pausada = codigo;
    if (n === 32) casos.andamento = codigo;
    if (n === 35) casos.urgente = codigo;
    if (n === 34) casos.inicioAtrasado = codigo;
  }
  // Numeração das perdas por OP
  const proxItem = {};
  perdas.forEach((p) => { proxItem[p.PRODUCAO] = (proxItem[p.PRODUCAO] || 0) + 1; p.ITEM = proxItem[p.PRODUCAO]; });

  const lotes = async (tabela, linhas) => { for (let i = 0; i < linhas.length; i += 500) await u.inserir('producao', tabela, linhas.slice(i, i + 500)); };
  await lotes('producoes', producoes);
  // Uma OP com dois pedidos de vendedores diferentes: no relatório por período sai numa linha só, com os dois juntos
  const comPedido = pedProd[pedProd.length - 1];
  if (comPedido) {
    const [outro] = await u.sql(`SELECT o.CODIGO FROM ${T('principal', 'cad_orca')} o JOIN ${T('principal', 'cad_orca')} x ON x.CODIGO = ? WHERE o.CODIGO IN (?) AND o.VENDEDOR <> x.VENDEDOR AND o.CLIENTE <> x.CLIENTE ORDER BY o.CODIGO LIMIT 1`, [comPedido.PEDIDO, pedidos]);
    if (outro) pedProd.push({ ...comPedido, PEDIDO: outro.CODIGO });
  }
  await lotes('ped_prod', pedProd);
  await lotes('operacao_producao', opProd);
  await lotes('apontamento', apont);
  await lotes('apontamento_entrada', entradas);
  await lotes('apontamento_detalhe', detalhes);
  await lotes('apontamento_parada', paradas);
  await lotes('ajuste_empenho', empenhos);
  await lotes('apon_perda', perdas.map(({ ITEM, PRODUCAO, PRODUTO_ORIGINAL, PRODUTO_PERDA, QTDE, LOTE, MOTIVO }) => ({ ITEM, PRODUCAO, PRODUTO_ORIGINAL, PRODUTO_PERDA, QTDE, LOTE, MOTIVO })));

  // Rafael (3) usa o PPCP sem "Visualiza todas as produções" (400.12): na tela Ordens de produção vê só as OPs dele;
  // consulta, relatório e etiquetas liberados; encerrar, estornar, excluir e etiquetas acima da quantidade (703.01) não
  const PERMISSOES_RAFAEL = ['424.01', '424.04', '400.01', '400.08'];
  await u.sql(`DELETE FROM ${u.T('principal', 'permissoes')} WHERE VENDEDOR = 3 AND (OPCOES LIKE '424.%' OR OPCOES LIKE '400.%' OR OPCOES LIKE '703.%')`);
  await u.inserir('principal', 'permissoes', PERMISSOES_RAFAEL.map((p) => ({ VENDEDOR: 3, OPCOES: p })));

  const resumo = {
    produtos: PRODUTOS.length, estrutura: estrutura.length, celulas: CELULAS.length, maquinas: MAQUINAS.length, recursos: RECURSOS.length, ferramentas: FERRAMENTAS.length,
    operadores: OPERADORES.length, roteiros: operacoes.length, etapas: itens.length, ops: producoes.length, encerradas: producoes.filter((p) => p.SITUACAO === 'E').length,
    pedidos: pedProd.length, operacoes: opProd.length, apontamentos: detalhes.length, entradas: entradas.length, paradas: paradas.length, empenhos: empenhos.length, perdas: perdas.length,
    casos, barras: opProd.find((o) => o.PRODUCAO === casos.andamento && o.SITUACAO === 'EM ANDAMENTO')?.COD_BARRAS,
  };
  if (ctx && ctx.contagem) ctx.contagem.PPCP = `${resumo.ops} ordens de produção (${resumo.encerradas} encerradas), ${resumo.operacoes} operações, ${resumo.etapas} etapas de roteiro`;
  return resumo;
}

module.exports = { gerar, limpar };

if (require.main === module) {
  (async () => {
    if (process.argv.includes('--limpar')) { await limpar(); console.log('PPCP: dados de produção removidos (os produtos "Produção própria" ficam para serem reaproveitados)'); return; }
    console.log('PPCP:', JSON.stringify(await gerar(), null, 1));
  })().then(() => u.fechar()).catch((e) => { console.error(e); process.exit(1); });
}
